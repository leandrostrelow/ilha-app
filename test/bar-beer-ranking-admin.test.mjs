import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';

const html = await readFile(new URL('../adm/index.html', import.meta.url), 'utf8');
function source(name) {
  const start = html.search(new RegExp('    (?:async )?function ' + name + '\\('));
  assert.ok(start >= 0, name);
  return html.slice(start, html.indexOf('\n    }', start) + 6);
}
function setup({ fail = false, rows = true, ready = true } = {}) {
  const calls = [], errors = [], notices = [], nodes = new Map();
  const initial = { id: true, beer_ranking_enabled: false, beer_ranking_duration_seconds: 20, slides: [{ media_type: 'video', media_url: 'video.mp4', active: true }], menu_duration_seconds: 17, transition_url: 'effect.webm', transition_active: true };
  const context = {
    Date, Boolean, Number, Object, String, Math,
    opsData: { barTvEventArt: null }, adminProfile: { id: 'staff-id' },
    requireAdminSession() {}, isAdminDemoMode: () => false, barCanPersist: () => ready,
    $: (id) => { if (!nodes.has(id)) nodes.set(id, {}); return nodes.get(id); },
    supabaseRest: async (url, options) => { calls.push({ url, ...options }); if (fail) throw new Error('Falha de rede'); return rows ? [{ ...initial, ...options.body }] : []; },
    broadcastAppChange() {}, reportActionError: e => errors.push(e.message), toast: text => notices.push(text), renderBarBeerRankingSettings() {}
  };
  vm.createContext(context);
  vm.runInContext('let barBeerRankingSaving = false;\n' + source('mapBarTvEventArtRow') + '\n' + source('saveBarBeerRankingSettings'), context);
  context.opsData.barTvEventArt = context.mapBarTvEventArtRow(initial);
  return { context, calls, errors, notices };
}

test('ativar ranking salva só campos próprios e preserva mídias, transição e tempo do cardápio', async () => {
  const t = setup();
  await t.context.saveBarBeerRankingSettings({ enabled: true });
  assert.equal(t.calls.length, 1);
  assert.deepEqual(Object.keys(t.calls[0].body).sort(), ['beer_ranking_enabled', 'updated_at', 'updated_by']);
  assert.equal(t.context.opsData.barTvEventArt.beerRankingEnabled, true);
  assert.equal(t.context.opsData.barTvEventArt.slides[0].mediaUrl, 'video.mp4');
  assert.equal(t.context.opsData.barTvEventArt.menuDurationSeconds, 17);
  assert.equal(t.context.opsData.barTvEventArt.transitionActive, true);
});

test('erro de rede ou falta de permissão não deixa toggle salvo nem exibe sucesso', async () => {
  for (const options of [{ fail: true }, { rows: false }, { ready: false }]) {
    const t = setup(options);
    await t.context.saveBarBeerRankingSettings({ enabled: true });
    assert.equal(t.context.opsData.barTvEventArt.beerRankingEnabled, false);
    assert.equal(t.notices.length, 0);
    assert.equal(t.errors.length, 1);
    if (options.ready === false) assert.equal(t.calls.length, 0);
  }
});

test('tempo inválido não grava e duração válida não altera ativação nem slideshow', async () => {
  const t = setup();
  for (const duration of ['', 0, 4, 301, 6.5, 'NaN']) await t.context.saveBarBeerRankingSettings({ duration });
  assert.equal(t.calls.length, 0);
  await t.context.saveBarBeerRankingSettings({ duration: '30' });
  assert.equal(t.calls.length, 1);
  assert.equal(t.calls[0].body.beer_ranking_duration_seconds, 30);
  assert.equal('beer_ranking_enabled' in t.calls[0].body, false);
  assert.equal(t.context.opsData.barTvEventArt.beerRankingEnabled, false);
});

function volumeSetup({ fail = false, raw = '330' } = {}) {
  const calls = [], errors = [], notices = [];
  const product = { id: 'beer-id', beerVolumeMl: 600 };
  const input = { value: raw, disabled: false, setCustomValidity(message) { this.validation = message; }, reportValidity() {} };
  const button = { disabled: false, textContent: 'Salvar', blur() {} };
  const row = { dataset: { beerProduct: 'beer-id' }, querySelector: selector => selector.includes('save') ? button : input };
  const context = {
    Date, Number, String, Array, Object, encodeURIComponent,
    $: () => ({ querySelectorAll: () => [row] }), barProductById: () => product,
    requireAdminSession() {}, isAdminDemoMode: () => false, barCanPersist: () => true,
    supabaseRest: async (url, options) => { calls.push({ url, ...options }); if (fail) throw new Error('Falha de rede'); return [{ id: product.id, name: 'Cerveja', ...options.body }]; },
    broadcastAppChange() {}, reportActionError: e => errors.push(e.message), toast: text => notices.push(text), renderBarBeerRankingSettings() {}
  };
  vm.createContext(context);
  vm.runInContext('let barBeerVolumeSaving = false;\n' + source('mapBarProductRow') + '\n' + source('saveBarBeerVolume'), context);
  return { context, product, calls, errors, notices, input, button };
}
test('ml salva só volume do produto, vazio remove e não altera estoque/preço', async () => {
  for (const [raw, expected] of [['330', 330], ['', null]]) {
    const t = volumeSetup({ raw });
    await t.context.saveBarBeerVolume('beer-id');
    assert.equal(t.calls.length, 1);
    assert.deepEqual(Object.keys(t.calls[0].body).sort(), ['beer_volume_ml', 'updated_at']);
    assert.equal(t.calls[0].body.beer_volume_ml, expected);
    assert.equal(t.product.beerVolumeMl, expected);
    assert.equal(t.notices.length, 1);
  }
});
test('ml inválido ou rede indisponível não muda volume salvo e libera controles', async () => {
  for (const raw of ['0', '-1', '330.5', '10001', 'abc']) {
    const t = volumeSetup({ raw });
    await t.context.saveBarBeerVolume('beer-id');
    assert.equal(t.calls.length, 0);
    assert.equal(t.product.beerVolumeMl, 600);
    assert.ok(t.input.validation);
  }
  const t = volumeSetup({ fail: true });
  await t.context.saveBarBeerVolume('beer-id');
  assert.equal(t.product.beerVolumeMl, 600);
  assert.equal(t.notices.length, 0);
  assert.equal(t.errors.length, 1);
  assert.equal(t.input.disabled, false);
  assert.equal(t.button.disabled, false);
});
