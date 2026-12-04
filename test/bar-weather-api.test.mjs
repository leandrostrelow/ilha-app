import test from 'node:test';
import assert from 'node:assert/strict';
import { createWeatherHandler, hasSharedRuntimeCache } from '../api/bar-weather.js';

const start = Date.parse('2026-12-04T18:00:00Z');
const hour = 3600000;
const request = () => new Request('https://app.ilhatenis.com/api/bar-weather');
const forecast = (at = start) => ({ properties: {
  meta: { updated_at: new Date(at - hour).toISOString(), units: { air_temperature: 'celsius' } },
  timeseries: Array.from({ length: 12 }, (_, i) => ({ time: new Date(at + i * hour).toISOString(), data: {
    instant: { details: { air_temperature: 27 } }, next_6_hours: { summary: { symbol_code: 'partlycloudy_day' } }
  } }))
} });
function cache() {
  const rows = new Map();
  return { rows, get: async key => rows.get(key), set: async (key, value) => { rows.set(key, structuredClone(value)); } };
}

test('proxy é fixo, identificado e compartilha cache entre instâncias e publicações', async () => {
  let time = start, calls = 0;
  const store = cache();
  const fetcher = async (url, options) => {
    calls++;
    assert.equal(url, 'https://api.met.no/weatherapi/locationforecast/2.0/compact?lat=-19.54&lon=-40.63');
    assert.match(options.headers['User-Agent'], /https:\/\/ilhatenis.com/);
    assert.equal(options.redirect, 'error');
    return Response.json(forecast(time), { headers: { Expires: new Date(time + hour).toUTCString(), 'Last-Modified': new Date(time - hour).toUTCString() } });
  };
  const handler = createWeatherHandler({ cache: store, fetcher, now: () => time, log() {} });
  const [first, second] = await Promise.all([handler(request()), handler(request())]);
  assert.equal(calls, 1);
  assert.equal(first.status, 200);
  assert.equal(second.status, 200);
  assert.match(first.headers.get('Cache-Control'), /s-maxage=10800/);
  time += 2 * hour;
  const coldStart = createWeatherHandler({ cache: store, fetcher, now: () => time, log() {} });
  assert.equal((await coldStart(request())).status, 200);
  assert.equal(calls, 1, 'novo processo lê Runtime Cache já existente');
  time += hour + 1;
  assert.equal((await coldStart(request())).status, 200);
  assert.equal(calls, 2);
});

test('não aceita métodos ou parâmetros para virar proxy aberto ou driblar cache', async () => {
  let calls = 0;
  const handler = createWeatherHandler({ cache: cache(), fetcher: async () => { calls++; }, now: () => start, log() {} });
  const post = await handler(new Request(request().url, { method: 'POST' }));
  assert.equal(post.status, 405);
  assert.equal(post.headers.get('Allow'), 'GET');
  const query = await handler(new Request(request().url + '?url=https://example.com'));
  assert.equal(query.status, 400);
  assert.equal(calls, 0);
});

test('cache indisponível falha fechado sem repetir chamadas ao provedor', async () => {
  let calls = 0;
  for (const broken of ['get', 'set']) {
    const store = cache();
    store[broken] = async () => { throw new Error('cache offline'); };
    const handler = createWeatherHandler({ cache: store, fetcher: async () => { calls++; }, now: () => start, log() {} });
    assert.equal((await handler(request())).status, 503);
  }
  assert.equal(calls, 0);
});

test('falha silenciosa do SDK e reserva substituída não consultam o provedor', async () => {
  let calls = 0;
  const noop = { get: async () => null, set: async () => undefined };
  let reads = 0;
  const displaced = { get: async () => ++reads === 1 ? null : { reservation: 'outro-processo', nextFetchAt: start + 60000 }, set: async () => undefined };
  for (const store of [noop, displaced]) {
    const handler = createWeatherHandler({ cache: store, fetcher: async () => { calls++; }, now: () => start, log() {} });
    assert.equal((await handler(request())).status, 503);
  }
  assert.equal(calls, 0);
});

test('guarda bloqueia fallback em memória e aceita apenas cache da plataforma', () => {
  assert.equal(hasSharedRuntimeCache({}, {}), false);
  assert.equal(hasSharedRuntimeCache({}, { cache: cache() }), true);
  const env = { RUNTIME_CACHE_ENDPOINT: 'https://cache.example.test', RUNTIME_CACHE_HEADERS: '{"Authorization":"synthetic"}' };
  assert.equal(hasSharedRuntimeCache(env, {}), true);
  assert.equal(hasSharedRuntimeCache({ ...env, RUNTIME_CACHE_DISABLE_BUILD_CACHE: 'true' }, {}), false);
  assert.equal(hasSharedRuntimeCache({ ...env, RUNTIME_CACHE_HEADERS: 'invalid-json' }, {}), false);
  assert.equal(hasSharedRuntimeCache({ ...env, RUNTIME_CACHE_HEADERS: 'null' }, {}), false);
  assert.equal(hasSharedRuntimeCache({ ...env, RUNTIME_CACHE_HEADERS: '{}' }, {}), false);
});

test('falha silenciosa na escrita final preserva o intervalo do provedor', async () => {
  const store = cache(), set = store.set;
  let writes = 0, calls = 0, time = start;
  store.set = async (...args) => { if (++writes === 1) await set(...args); };
  const deps = { cache: store, now: () => time, log() {}, fetcher: async () => { calls++; return Response.json(forecast()); } };
  assert.equal((await createWeatherHandler(deps)(request())).status, 200);
  time += 60001;
  const result = await createWeatherHandler(deps)(request());
  assert.equal(result.status, 503);
  assert.equal(result.headers.get('Retry-After'), '60');
  assert.equal(calls, 1);
});

test('erro de rede é guardado brevemente e se recupera sem pedido por visitante', async () => {
  let time = start, calls = 0;
  const store = cache();
  const handler = createWeatherHandler({ cache: store, now: () => time, log() {}, fetcher: async () => {
    calls++;
    if (calls === 1) throw new Error('network');
    return Response.json(forecast(time));
  } });
  const failed = await handler(request());
  assert.equal(failed.status, 503);
  assert.equal(failed.headers.get('Retry-After'), '60');
  await handler(request());
  assert.equal(calls, 1);
  time += 60001;
  assert.equal((await handler(request())).status, 200);
  assert.equal(calls, 2);
});

test('forecast válido anterior permanece disponível durante falha com expiry curto', async () => {
  let time = start, calls = 0;
  const handler = createWeatherHandler({ cache: cache(), now: () => time, log() {}, fetcher: async () => {
    calls++;
    if (calls === 1) return Response.json(forecast());
    return new Response('', { status: 503, headers: { 'Retry-After': '120' } });
  } });
  await handler(request());
  time += 3 * hour + 1;
  const fallback = await handler(request());
  assert.equal(fallback.status, 200);
  assert.match(fallback.headers.get('Cache-Control'), /s-maxage=120/);
  assert.equal((await fallback.json()).properties.meta.updated_at, new Date(start - hour).toISOString());
});

test('403/429 e Retry-After prolongado são respeitados entre processos', async () => {
  let time = start, calls = 0;
  const store = cache();
  const deps = { cache: store, now: () => time, log() {}, fetcher: async () => { calls++; return new Response('', { status: 429, headers: { 'Retry-After': '18000' } }); } };
  assert.equal((await createWeatherHandler(deps)(request())).headers.get('Retry-After'), '18000');
  time += 4 * hour;
  assert.equal((await createWeatherHandler(deps)(request())).status, 503);
  assert.equal(calls, 1);
});

test('Expires maior que3h e304 preservam validação condicional e o intervalo', async () => {
  let time = start, calls = 0;
  const handler = createWeatherHandler({ cache: cache(), now: () => time, log() {}, fetcher: async (_url, options) => {
    calls++;
    if (calls === 1) return Response.json(forecast(), { headers: { Expires: new Date(start + 4 * hour).toUTCString(), 'Last-Modified': new Date(start - hour).toUTCString() } });
    assert.equal(options.headers['If-Modified-Since'], new Date(start - hour).toUTCString());
    return new Response(null, { status: 304 });
  } });
  await handler(request());
  time += 3.5 * hour;
  await handler(request());
  assert.equal(calls, 1);
  time = start + 4 * hour + 1;
  assert.equal((await handler(request())).status, 200);
  assert.equal(calls, 2);
});

test('dados inválidos ou modelo vencido não são servidos como previsão', async () => {
  for (const body of [{}, forecast(start - 13 * hour)]) {
    const handler = createWeatherHandler({ cache: cache(), now: () => start, log() {}, fetcher: async () => Response.json(body) });
    const result = await handler(request());
    assert.equal(result.status, 503);
    assert.deepEqual(await result.json(), { error: 'weather_unavailable' });
  }
});
