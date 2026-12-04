import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const context = vm.createContext({ Intl, Date, AbortController, setTimeout, clearTimeout });
vm.runInContext(await readFile(new URL('../menu/tv-weather.js', import.meta.url), 'utf8'), context);
const weather = context.IlhaTvWeather;
const start = Date.parse('2026-12-04T18:00:00Z');
const hour = 3600000;
const forecast = (issued = start - hour) => ({ properties: {
  meta: { updated_at: new Date(issued).toISOString(), units: { air_temperature: 'celsius' } },
  timeseries: Array.from({ length: 15 }, (_, i) => ({ time: new Date(start + (i - 1) * hour).toISOString(), data: {
    instant: { details: { air_temperature: 24 + i } }, next_6_hours: { summary: { symbol_code: 'lightrainshowers_day' } }
  } }))
} });
const response = (body, expires = start) => ({ ok: true, json: async () => body, headers: { get: () => new Date(expires).toUTCString() } });

test('temperatura acompanha a hora atual da série em cache; previsão tem período explícito', () => {
  const data = forecast();
  assert.equal(weather.forecastAt(data, new Date(start + 30 * 60000)).temperature, 25);
  assert.equal(weather.forecastAt(data, new Date(start + 2 * hour)).temperature, 27);
  assert.equal(weather.forecastAt(data, new Date(start)).condition, 'Pancadas de chuva');
  const html = weather.renderHeader({ weather: weather.forecastAt(data, new Date(start)) }, new Date(start));
  assert.match(html, /Próximas 6h/);
  assert.match(html, /Colatina · previsão/);
  assert.match(html, /CC BY 4.0/);
});

test('dados vencidos, de hora futura, unidade incorreta e temperatura inválida não viram números na TV', () => {
  assert.equal(weather.forecastAt(forecast(start - 13 * hour), new Date(start)), null);
  assert.equal(weather.forecastAt(forecast(start + hour), new Date(start)), null);
  const data = forecast();
  data.properties.meta.units.air_temperature = 'fahrenheit';
  assert.equal(weather.forecastAt(data, new Date(start)), null);
  data.properties.meta.units.air_temperature = 'celsius';
  data.properties.timeseries = data.properties.timeseries.slice(2);
  assert.equal(weather.forecastAt(data, new Date(start)), null);
  data.properties.timeseries[0].time = new Date(start).toISOString();
  data.properties.timeseries[0].data.instant.details.air_temperature = null;
  assert.equal(weather.forecastAt(data, new Date(start)), null);
  assert.match(weather.renderHeader({ weather: null }, new Date(start)), /Clima indisponível/);
});

test('relógio e data usam Colatina inclusive na virada do dia', () => {
  const before = new Date('2026-12-05T02:59:00Z'), after = new Date('2026-12-05T03:00:00Z');
  assert.equal(weather.clock(before), '23:59');
  assert.equal(weather.clock(after), '00:00');
  assert.match(weather.renderHeader(null, before), /04 de dezembro/);
  assert.match(weather.renderHeader(null, after), /05 de dezembro/);
});

test('cache persiste na recarga e respeita três horas e Expires sem chamadas paralelas', async () => {
  let time = start, calls = 0;
  const saved = new Map();
  const storage = { getItem: key => saved.get(key), setItem: (key, value) => saved.set(key, value) };
  const dependencies = { now: () => time, storage, fetch: async () => { calls++; return response(forecast(), start + 4 * hour); } };
  const first = weather.create(null, dependencies);
  await Promise.all([first.refresh(), first.refresh()]);
  assert.equal(calls, 1);
  time += 2 * hour;
  const reloaded = weather.create(null, dependencies);
  await reloaded.refresh();
  assert.equal(calls, 1);
  assert.equal(reloaded.snapshot().weather.temperature, 27);
  time = start + 3.5 * hour;
  await reloaded.refresh();
  assert.equal(calls, 1, 'Expires posterior a três horas prevalece');
  time = start + 4 * hour + 60001;
  await reloaded.refresh();
  assert.equal(calls, 2);
});

test('falha do clima é isolada, sem loop de requisições nem rejeição solta', async () => {
  let calls = 0, changes = 0;
  const client = weather.create(() => changes++, { now: () => start, storage: null, fetch: async () => { calls++; throw new Error('offline'); } });
  await client.refresh();
  await client.refresh();
  assert.equal(calls, 1);
  assert.equal(changes, 1);
  assert.equal(client.snapshot().weather, null);
  assert.equal(client.snapshot().loading, false);
});

test('limite do provedor com Retry-After maior que três horas é respeitado', async () => {
  let time = start, calls = 0;
  const client = weather.create(null, { now: () => time, storage: null, fetch: async () => {
    calls++; return { ok: false, status: 429, headers: { get: () => '18000' } };
  } });
  await client.refresh();
  time += 4 * hour;
  await client.refresh();
  assert.equal(calls, 1);
  time += hour + 1;
  await client.refresh();
  assert.equal(calls, 2);
});
