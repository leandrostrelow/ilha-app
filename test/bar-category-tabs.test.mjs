import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';

const html = await readFile(new URL('../adm/index.html', import.meta.url), 'utf8');
const functions = [
  'normalizeMatchText', 'barProductCategoryKey', 'barProductCategoryLabel', 'barProductCategoryIcon',
  'barProductCategoryPriority', 'barProductRequiresProduction', 'barCounterProductPriority',
  'renderBarOrderProductPicker', 'renderBarCounterSaleModal',
];
const script = new vm.Script(functions.map(name => {
  const start = html.indexOf('    function ' + name + '(');
  assert.ok(start > 0, name);
  return html.slice(start, html.indexOf('\n    }', start) + 6);
}).join('\n'));

function setup() {
  const categories = ['Lanches', 'Doces', 'Águas', 'Cervejas', 'Beach', 'Refrigerantes', 'Bebidas', 'Porções', 'Refeição'];
  const barProducts = categories.map((category, i) => ({ id: i, name: category, category, active: true, stock: 1, salePrice: 10 }));
  barProducts.push({ category: 'Arquivada', active: false });
  const nodes = new Map();
  function $(id) {
    if (!nodes.has(id)) nodes.set(id, { dataset: {}, querySelectorAll: () => [], querySelector: () => ({}) });
    return nodes.get(id);
  }
  const context = vm.createContext({
    $, document: { querySelectorAll: () => [] }, opsData: { barProducts },
    opsState: { barCounterCategory: '__all__', barOrderProductCategory: '' },
    money: String, escapeHtml: String, barProductImageSource: () => '', barCounterCartItem: () => null,
    barCounterOriginalQuantity: () => 0, barCounterCartTotal: () => 0, renderBarCounterHeading() {},
  });
  script.runInContext(context);
  return { $, context, categories };
}

test('abas do bar usam símbolos de contorno distintos para os grupos de produto', () => {
  const { context, categories } = setup();
  const ids = categories.map(category => context.barProductCategoryIcon(category).match(/href="#([^"]+)"/)[1]);
  assert.equal(new Set(ids).size, categories.length);
  for (const id of ids) assert.ok(html.includes('<symbol id="' + id + '"'), id);
  assert.match(html, /\.bar-order-product-tab svg,[^{]+\{[^}]*fill: none;[^}]*stroke: currentColor;/);
});

for (const mode of ['fichas', 'balcão', 'comanda']) {
  test('Seletor de ' + mode + ' mantém Todos por último e filtra apenas os itens ativos', () => {
    const { $, context, categories } = setup();
    const order = mode === 'comanda';
    context.opsState.barCounterFichas = mode === 'fichas';
    const render = order ? context.renderBarOrderProductPicker : context.renderBarCounterSaleModal;
    const selection = order ? 'barOrderProductCategory' : 'barCounterCategory';
    const tabs = $(order ? 'barOrderProductTabs' : 'barCounterCategoryTabs');
    const grid = $(order ? 'barOrderProductGrid' : 'barCounterProductGrid');
    render();
    assert.equal(context.opsState[selection], order ? 'Cervejas' : '__all__');
    assert.match(tabs.innerHTML, /<span>Todos<\/span><small>9<\/small><\/button>$/);
    assert.doesNotMatch(tabs.innerHTML, /Arquivada/);
    context.opsState[selection] = 'Águas';
    render();
    assert.equal(grid.innerHTML.match(/role="option"/g).length, 1);
    assert.match(grid.innerHTML, /<strong>Águas<\/strong>/);
    context.opsState[selection] = '__all__';
    render();
    assert.equal(grid.innerHTML.match(/role="option"/g).length, categories.length);
    assert.match(tabs.innerHTML, /aria-(?:pressed|selected)="true"[^>]+category="__all__"/);
  });
}
