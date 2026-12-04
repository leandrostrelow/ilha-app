(function (root) {
  'use strict';
  const ZONE = 'America/Sao_Paulo';
  const ENDPOINT = 'https://api.met.no/weatherapi/locationforecast/2.0/compact?lat=-19.54&lon=-40.63';
  const CACHE_KEY = 'ilha-tv-colatina-weather-v1';
  const HOUR = 3600000;
  const MIN_REFRESH = 3 * HOUR; // MET's minimum interval for locations outside the Nordic region.
  const escape = value => String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));

  function clock(now) {
    return new Intl.DateTimeFormat('pt-BR', { timeZone: ZONE, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(now || new Date());
  }

  function condition(symbol) {
    const code = String(symbol || '').replace(/_(day|night|polartwilight)$/, '');
    if (!/^[a-z]+$/.test(code)) return { label: 'Previsão indisponível', icon: 'cloud' };
    if (code.includes('thunder')) return { label: 'Trovoadas', icon: 'storm' };
    if (code.includes('sleet') || code.includes('snow')) return { label: 'Precipitação de inverno', icon: 'rain' };
    if (code.includes('rain')) return { label: code.includes('showers') ? 'Pancadas de chuva' : 'Chuva', icon: 'rain' };
    return ({ clearsky: { label: 'Céu limpo', icon: 'sun' }, fair: { label: 'Poucas nuvens', icon: 'sun' }, partlycloudy: { label: 'Parcialmente nublado', icon: 'cloud' }, cloudy: { label: 'Nublado', icon: 'cloud' }, fog: { label: 'Neblina', icon: 'cloud' } })[code] || { label: 'Previsão indisponível', icon: 'cloud' };
  }

  function forecastAt(payload, now) {
    const time = +(now || new Date());
    const meta = payload && payload.properties && payload.properties.meta;
    const issued = Date.parse(meta && meta.updated_at);
    if (!Number.isFinite(issued) || issued > time + 10 * 60000 || time - issued > 12 * HOUR || !meta.units || meta.units.air_temperature !== 'celsius') return null;
    const series = payload.properties.timeseries;
    if (!Array.isArray(series)) return null;
    // Prefer the interval covering now; a point from over an hour ago must not look current.
    const points = series.map(point => ({ point, time: Date.parse(point && point.time) })).filter(item => Number.isFinite(item.time) && item.time <= time && time - item.time <= HOUR).sort((a, b) => b.time - a.time);
    if (!points.length) return null;
    const selected = points[0], data = selected.point.data;
    const temperature = data && data.instant && data.instant.details && data.instant.details.air_temperature;
    if (typeof temperature !== 'number' || !Number.isFinite(temperature) || temperature < -30 || temperature > 60) return null;
    const forecast = data.next_6_hours || data.next_1_hours;
    const hours = data.next_6_hours ? 6 : 1;
    const description = condition(forecast && forecast.summary && forecast.summary.symbol_code);
    return { temperature: Math.round(temperature), condition: description.label, icon: description.icon, hours, issuedAt: issued, validAt: selected.time };
  }

  function icon(kind) {
    const paths = {
      sun: '<circle cx="16" cy="16" r="6"/><path d="M16 2v3m0 22v3M2 16h3m22 0h3M6 6l2 2m16 16 2 2M6 26l2-2M24 8l2-2"/>',
      cloud: '<path d="M8 25h17a5 5 0 0 0 0-10 9 9 0 0 0-17-3 6.5 6.5 0 0 0 0 13Z"/>',
      rain: '<path d="M8 21h17a5 5 0 0 0 0-10 9 9 0 0 0-17-3 6.5 6.5 0 0 0 0 13ZM10 25l-2 4m10-4-2 4m10-4-2 4"/>',
      storm: '<path d="M8 20H6a5 5 0 0 1 0-10 9 9 0 0 1 17-2 6.5 6.5 0 0 1 2 12h-3M18 16l-6 8h5l-4 7"/>'
    };
    return '<svg viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (paths[kind] || paths.cloud) + '</svg>';
  }

  function renderHeader(snapshot, now) {
    const date = now || new Date();
    const weather = snapshot && snapshot.weather;
    const source = '<span class="beer-weather-source"><a href="https://www.met.no/en" target="_blank" rel="noopener noreferrer" title="Previsão de modelo, traduzida para português">MET Norway</a> · <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener noreferrer">CC BY 4.0</a></span>';
    return '<div class="beer-ranking-date-row"><span data-beer-date>' + escape(date.toLocaleDateString('pt-BR', { timeZone: ZONE, day: '2-digit', month: 'long' })) + '</span><time data-beer-clock datetime="' + date.toISOString() + '">' + clock(date) + '</time></div>' +
      '<div class="beer-ranking-weather' + (weather ? '' : ' beer-weather-unavailable') + '" data-beer-weather>' + (weather
        ? '<span class="beer-weather-icon">' + icon(weather.icon) + '</span><strong class="beer-weather-temp" title="Temperatura prevista em graus Celsius">' + weather.temperature + '°</strong><div class="beer-weather-details"><b>Colatina · previsão</b><span>Próximas ' + weather.hours + 'h: ' + escape(weather.condition) + '</span></div>' + source
        : '<div class="beer-weather-details"><b>Colatina</b><span>' + (snapshot && snapshot.loading ? 'Consultando o clima…' : 'Clima indisponível') + '</span></div>') + '</div>';
  }

  function create(onChange, dependencies) {
    const deps = dependencies || {};
    const now = deps.now || Date.now;
    const fetcher = deps.fetch || root.fetch.bind(root);
    let storage = deps.storage;
    if (storage === undefined) { try { storage = root.localStorage; } catch (_) {} }
    let cached = null, nextRequest = 0, inFlight = false;
    try {
      const saved = JSON.parse(storage && storage.getItem(CACHE_KEY) || 'null');
      if (saved && Number.isFinite(saved.fetchedAt) && saved.fetchedAt <= now() && now() - saved.fetchedAt < 24 * HOUR && Number.isFinite(saved.nextRequest)) {
        cached = saved.payload;
        nextRequest = saved.nextRequest;
      }
    } catch (_) {}
    function snapshot(date) {
      return { weather: forecastAt(cached, date || new Date(now())), loading: inFlight };
    }
    async function refresh() {
      if (inFlight || now() < nextRequest) return;
      inFlight = true;
      nextRequest = now() + MIN_REFRESH;
      try { if (storage) storage.setItem(CACHE_KEY, JSON.stringify({ payload: cached, fetchedAt: now(), nextRequest })); } catch (_) {}
      const abort = new AbortController();
      const timeout = setTimeout(() => abort.abort(), 10000);
      try {
        // A simple CORS GET identifies this low-volume browser client through Origin.
        const response = await fetcher(ENDPOINT, { signal: abort.signal, credentials: 'omit' });
        if (!response.ok) {
          const retry = response.headers.get('Retry-After');
          const retryAt = /^\d+$/.test(retry || '') ? now() + Number(retry) * 1000 : Date.parse(retry);
          if (Number.isFinite(retryAt)) nextRequest = Math.max(nextRequest, retryAt);
          try { if (storage) storage.setItem(CACHE_KEY, JSON.stringify({ payload: cached, fetchedAt: now(), nextRequest })); } catch (_) {}
          throw new Error('Weather unavailable');
        }
        const payload = await response.json();
        if (!forecastAt(payload, new Date(now()))) throw new Error('Weather data is not current');
        const expires = Date.parse(response.headers.get('Expires'));
        const fetchedAt = now();
        nextRequest = Math.max(fetchedAt + MIN_REFRESH, Number.isFinite(expires) ? expires : 0) + Math.floor(Math.random() * 60000);
        cached = payload;
        try { if (storage) storage.setItem(CACHE_KEY, JSON.stringify({ payload, fetchedAt, nextRequest })); } catch (_) {}
      } catch (_) {
        // Keep the minimum request interval even when offline/rate-limited. Expired data is hidden by snapshot().
      } finally {
        clearTimeout(timeout);
        inFlight = false;
        if (onChange) onChange();
      }
    }
    return Object.freeze({ snapshot, refresh });
  }
  root.IlhaTvWeather = Object.freeze({ clock, condition, forecastAt, renderHeader, create });
})(globalThis);
