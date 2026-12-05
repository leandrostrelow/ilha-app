import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
const context = vm.createContext({ Intl, Date });
vm.runInContext(await readFile(new URL('../menu/beer-ranking.js', import.meta.url), 'utf8'), context);
const ranking = context.IlhaBeerRanking;
const day = '2026-12-04';
const payload = entries => ({ enabled: true, day, duration_seconds: 20, updated_at: day + 'T12:00:00-03:00', entries });

test('volume usa ml abaixo de um litro e preserva medidas como 1,065 L', () => {
  assert.equal(ranking.formatVolume(350), '350 ml');
  assert.equal(ranking.formatVolume(1000), '1 L');
  assert.equal(ranking.formatVolume(1065), '1,065 L');
  assert.equal(ranking.formatVolume(1450), '1,45 L');
  assert.equal(ranking.formatVolume(-1), '0 ml');
  assert.equal(ranking.formatVolume(Infinity), '0 ml');
});
test('dia civil troca à meia-noite de São Paulo independente do fuso da TV', () => {
  assert.equal(ranking.dayKey(new Date('2026-12-05T02:59:59Z')), day);
  assert.equal(ranking.dayKey(new Date('2026-12-05T03:00:00Z')), '2026-12-05');
});
test('ranking desativado ou de ontem não expõe entradas e rejeita volumes inválidos', () => {
  const data = payload([{ rank: 1, display_name: 'Cliente teste', total_ml: 600 }]);
  assert.equal(ranking.normalize({ ...data, enabled: false }, day), null);
  assert.equal(ranking.normalize(data, '2026-12-05'), null);
  assert.equal(ranking.normalize({ ...data, entries: [{ rank: 1, total_ml: -1 }, { rank: 2, total_ml: 'NaN' }, { rank: 0, total_ml: 100 }] }, day).entries.length, 0);
});
test('empates mantêm a posição do servidor, nomes são escapados e páginas preservam os destaques', () => {
  const entries = Array.from({ length: 17 }, (_, i) => ({ rank: i < 2 ? 1 : i, display_name: i === 0 ? '<img src=x onerror=alert(1)>' : 'Pessoa ' + (i + 1), total_ml: 12000 - i * 350 }));
  const data = ranking.normalize(payload(entries), day);
  assert.equal(ranking.pageCount(data), 3);
  const first = ranking.render(data, 0), second = ranking.render(data, 1), third = ranking.render(data, 2);
  for (const html of [first, second, third]) {
    assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
    assert.doesNotMatch(html, /<img src=x/);
    assert.match(html, /Pessoa 2/);
    assert.equal((html.match(/aria-label="Posição 1"/g) || []).length, 2);
  }
  assert.match(first, /Pessoa 4/); assert.doesNotMatch(first, /Pessoa 10/);
  assert.match(second, /Pessoa 10/); assert.doesNotMatch(second, /Pessoa 4/);
  assert.match(third, /Pessoa 17/);
});
test('estados vazios e indisponíveis são explícitos sem dados guardados', () => {
  assert.match(ranking.render(ranking.normalize(payload([]), day)), /Nenhuma cerveja lançada/);
  assert.match(ranking.render(ranking.normalize(payload([]), day)), /<h1 class="beer-ranking-title beer-ranking-lager-title"><img[^>]*alt="Lager Cup"[^>]*><span>REI DO MALTE<\/span><\/h1>/);
  assert.match(ranking.render(null, 0, 'disabled'), /BEER SCORE desativado/);
  assert.match(ranking.render(null, 0, 'unavailable'), /Reconectando/);
  assert.doesNotMatch(ranking.render(null, 0, 'unavailable'), /beer-ranking-entry/);
});

test('ciclo preserva cardápio entre imagem, vídeo e ranking; desligar remove apenas o ranking', async () => {
  const html = await readFile(new URL('../menu/index.html', import.meta.url), 'utf8');
  const source = name => {
    const start = html.indexOf('      function ' + name + '(');
    assert.ok(start > 0);
    return html.slice(start, html.indexOf('\n      }', start) + 8);
  };
  const seen = [];
  const sandbox = vm.createContext({
    currentEventSlides: [{ mediaType: 'image' }, { mediaType: 'video' }],
    currentBeerRanking: { duration_seconds: 20 }, eventSlideshowIndex: 0,
    playTvTransition: callback => callback(), showMenuSlideshowItem: () => seen.push('menu'), showEventArtSlide: slide => seen.push(slide.mediaType)
  });
  vm.runInContext(source('tvSlides') + '\n' + source('showNextEventSlideshowItem'), sandbox);
  for (let i = 0; i < 6; i += 1) sandbox.showNextEventSlideshowItem();
  assert.deepEqual(seen, ['image', 'menu', 'video', 'menu', 'beer-ranking', 'menu']);
  seen.length = 0;
  sandbox.currentBeerRanking = null;
  for (let i = 0; i < 4; i += 1) sandbox.showNextEventSlideshowItem();
  assert.deepEqual(seen, ['image', 'menu', 'video', 'menu']);
  sandbox.currentEventSlides = [];
  seen.length = 0;
  sandbox.showNextEventSlideshowItem();
  assert.deepEqual(seen, ['menu']);
});

test('saída do slide avança a próxima página mesmo com duração curta e preserva top 3', async () => {
  const html = await readFile(new URL('../menu/index.html', import.meta.url), 'utf8');
  const start = html.indexOf('      function resetEventArtMedia(');
  const source = html.slice(start, html.indexOf('\n      }', start) + 8);
  const frame = { hidden: false };
  const media = { classList: { add() {} }, removeAttribute() {}, pause() {}, load() {} };
  const data = ranking.normalize(payload(Array.from({ length: 20 }, (_, i) => ({ rank: i + 1, display_name: 'Pessoa ' + (i + 1), total_ml: 10000 - i * 350 }))), day);
  const sandbox = vm.createContext({
    clearInterval() {}, beerRankingPageTimer: 0, beerRankingPage: 0, currentBeerRanking: data,
    RANKING_ONLY_VIEW: false, IlhaBeerRanking: ranking,
    document: { getElementById: id => id === 'menuBeerRanking' ? frame : media }
  });
  vm.runInContext(source, sandbox);
  sandbox.resetEventArtMedia();
  assert.equal(sandbox.beerRankingPage, 1);
  assert.equal(frame.hidden, true);
  assert.match(ranking.render(data, sandbox.beerRankingPage), /Pessoa 10/);
  assert.match(ranking.render(data, sandbox.beerRankingPage), /Pessoa 1</);
  frame.hidden = false;
  sandbox.resetEventArtMedia();
  assert.equal(sandbox.beerRankingPage, 2);
  assert.match(ranking.render(data, sandbox.beerRankingPage), /Pessoa 20/);
  frame.hidden = false;
  sandbox.resetEventArtMedia();
  assert.equal(sandbox.beerRankingPage, 0);
  sandbox.resetEventArtMedia();
  assert.equal(sandbox.beerRankingPage, 0, 'um slide já oculto não avança de novo');
});
