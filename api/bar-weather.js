import { getCache } from '@vercel/functions';
import { randomUUID } from 'node:crypto';

const PROVIDER_URL = 'https://api.met.no/weatherapi/locationforecast/2.0/compact?lat=-19.54&lon=-40.63';
const USER_AGENT = 'IlhaBarWeather/1.0 (+https://ilhatenis.com)';
const CACHE_KEY = 'colatina-v1';
const HOUR = 3600000;
const REFRESH = 3 * HOUR;
const MAX_AGE = 12 * HOUR;
const RETRY = 60000;

// @vercel/functions 3.12.1 silently falls back to process-local memory when
// neither platform cache path exists. Recheck this guard when upgrading the SDK.
export function hasSharedRuntimeCache(env = process.env, context) {
  try {
    const runtime = context === undefined ? globalThis[Symbol.for('@vercel/request-context')]?.get?.() : context;
    if (typeof runtime?.cache?.get === 'function' && typeof runtime?.cache?.set === 'function') return true;
    if (env.RUNTIME_CACHE_DISABLE_BUILD_CACHE === 'true' || !env.RUNTIME_CACHE_ENDPOINT || !env.RUNTIME_CACHE_HEADERS) return false;
    const headers = JSON.parse(env.RUNTIME_CACHE_HEADERS);
    return new URL(env.RUNTIME_CACHE_ENDPOINT).protocol === 'https:' && headers !== null && typeof headers === 'object' && !Array.isArray(headers) && Object.keys(headers).length > 0 && Object.values(headers).every(value => typeof value === 'string');
  } catch (_) { return false; }
}

function validForecast(payload, time) {
  const meta = payload?.properties?.meta;
  const issued = Date.parse(meta?.updated_at);
  if (!Number.isFinite(issued) || issued > time + 600000 || time - issued >= MAX_AGE || meta?.units?.air_temperature !== 'celsius') return false;
  return Array.isArray(payload?.properties?.timeseries) && payload.properties.timeseries.some(point => {
    const at = Date.parse(point?.time), temperature = point?.data?.instant?.details?.air_temperature;
    return Number.isFinite(at) && at <= time && time - at <= HOUR && typeof temperature === 'number' && Number.isFinite(temperature) && temperature >= -30 && temperature <= 60;
  });
}

function futureHeader(value, now) {
  if (!value) return 0;
  const time = /^\d+$/.test(value) ? now + Number(value) * 1000 : Date.parse(value);
  return Number.isFinite(time) && time > now ? time : 0;
}

function errorResponse(status = 503, retryAt = Date.now() + RETRY, now = Date.now()) {
  return Response.json({ error: 'weather_unavailable' }, {
    status,
    headers: { 'Cache-Control': 'no-store', 'Retry-After': String(Math.max(1, Math.ceil((retryAt - now) / 1000))) }
  });
}

function forecastResponse(state, now) {
  const retryAt = state?.reservation ? now + RETRY : state?.nextFetchAt;
  if (!validForecast(state?.payload, now)) return errorResponse(503, retryAt, now);
  const modelExpires = Date.parse(state.payload.properties.meta.updated_at) + MAX_AGE;
  const ttl = Math.max(1, Math.floor(Math.min(REFRESH, retryAt - now, modelExpires - now) / 1000));
  return Response.json(state.payload, { headers: {
    'Cache-Control': `public, max-age=0, s-maxage=${ttl}`,
    'Vercel-CDN-Cache-Control': `public, max-age=${ttl}`,
    'Expires': new Date(now + ttl * 1000).toUTCString(),
    'X-Content-Type-Options': 'nosniff'
  } });
}

// Runtime Cache is shared by the fixed region and survives releases. The local
// promise only coalesces concurrent calls within an already-running instance.
export function createWeatherHandler({ cache, fetcher = fetch, now = Date.now, log = console.warn } = {}) {
  const store = cache || getCache({ namespace: 'ilha-bar-weather' });
  let pending = null;

  async function save(state) {
    const ttl = Math.max(MAX_AGE / 1000, Math.ceil((state.nextFetchAt - now()) / 1000));
    await store.set(CACHE_KEY, state, { ttl, tags: ['ilha-bar-weather'], name: 'colatina-forecast' });
  }

  async function load() {
    if (!cache && !hasSharedRuntimeCache()) {
      log('bar_weather_shared_cache_unavailable');
      return { nextFetchAt: now() + RETRY };
    }
    let state;
    try { state = await store.get(CACHE_KEY); }
    catch (_) {
      log('bar_weather_cache_unavailable');
      return { nextFetchAt: now() + RETRY };
    }
    if (state && Number.isFinite(state.nextFetchAt) && now() < state.nextFetchAt) return state;

    const previous = validForecast(state?.payload, now()) ? state : null;
    let next = { payload: previous?.payload || null, nextFetchAt: now() + RETRY, lastModified: previous?.lastModified || null };
    // Read back a unique reservation: the SDK can swallow write errors. This
    // detects silent failure and displaced owners; get/set is not an atomic lock.
    // Keep the provider interval if the process dies or the final write fails.
    const reservation = { ...next, nextFetchAt: now() + REFRESH, reservation: randomUUID() };
    try {
      await save(reservation);
      const persisted = await store.get(CACHE_KEY);
      if (persisted?.reservation !== reservation.reservation) {
        log('bar_weather_cache_reservation_unconfirmed');
        return persisted && Number.isFinite(persisted.nextFetchAt) ? persisted : next;
      }
    }
    catch (_) {
      log('bar_weather_cache_unavailable');
      return next;
    }

    const abort = new AbortController();
    const timeout = setTimeout(() => abort.abort(), 10000);
    try {
      const headers = { 'User-Agent': USER_AGENT, Accept: 'application/json' };
      if (previous?.lastModified) headers['If-Modified-Since'] = previous.lastModified;
      const response = await fetcher(PROVIDER_URL, { headers, signal: abort.signal, redirect: 'error' });
      const expiresAt = futureHeader(response.headers.get('Expires'), now());
      if (!response.ok && response.status !== 304) {
        const retryAt = futureHeader(response.headers.get('Retry-After'), now());
        const minimum = response.status === 403 || response.status === 429 ? REFRESH : RETRY;
        next.nextFetchAt = Math.max(now() + minimum, retryAt, expiresAt);
        log('bar_weather_upstream_unavailable', { status: response.status });
      } else {
        let payload = previous?.payload;
        if (response.status !== 304) {
          if (Number(response.headers.get('Content-Length')) > 1000000) throw new Error('oversized');
          const body = await response.text();
          if (body.length > 1000000) throw new Error('oversized');
          payload = JSON.parse(body);
        }
        if (!validForecast(payload, now())) throw new Error('invalid_forecast');
        next = {
          payload,
          fetchedAt: now(),
          nextFetchAt: Math.max(now() + REFRESH, expiresAt),
          lastModified: response.headers.get('Last-Modified') || previous?.lastModified || null
        };
      }
    } catch (_) {
      log('bar_weather_upstream_unavailable', { reason: 'network_or_invalid_forecast' });
    } finally { clearTimeout(timeout); }
    try { await save(next); }
    catch (_) { log('bar_weather_cache_write_failed'); }
    return next;
  }

  return async function handle(request) {
    if (request.method !== 'GET') return new Response(null, { status: 405, headers: { Allow: 'GET', 'Cache-Control': 'no-store' } });
    if (new URL(request.url).search) return Response.json({ error: 'query_not_supported' }, { status: 400, headers: { 'Cache-Control': 'no-store' } });
    if (!pending) pending = load().finally(() => { pending = null; });
    const state = await pending;
    return forecastResponse(state, now());
  };
}

export default { fetch: createWeatherHandler() };
