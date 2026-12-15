import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';

const html = await readFile(new URL('../adm/index.html', import.meta.url), 'utf8');
const fichas = new vm.Script(await readFile(new URL('../adm/bar-fichas.js', import.meta.url), 'utf8'));
function source(name) {
  const start = html.search(new RegExp('^    (?:async )?function ' + name + '\\(', 'm'));
  assert.ok(start >= 0, name);
  return html.slice(start, html.indexOf('\n    }', start) + 6);
}

const functions = [
  'beginBarAction', 'finishBarAction', 'isUuid', 'localId', 'barCanPersist', 'mapBarOrderRow',
  'pad2', 'clubDateTimeParts', 'localDateString', 'shiftDateKey', 'barOperationalDateString', 'barOperationalDateKey',
  'normalizeMatchText', 'barProductById', 'barOrderById', 'barProductCategoryKey', 'barProductRequiresProduction',
  'barKitchenIsPortionItem', 'barFinancePaymentLabel', 'barDayClosingMethodMatches', 'barCounterTodayOrders',
  'barCounterHistoryOrders', 'barCounterOrderRevisionItems', 'barCounterOrderHasStartedProduction',
  'barCounterOriginalQuantity', 'barCounterOrderItemSummary', 'barCounterCartTotal', 'resetBarCounterRequest',
  'ensureBarCounterRequest', 'closeBarCounterSaleModal', 'openBarCounterSaleForEdit', 'completeBarCounterSaleAction',
  'cancelBarCounterSaleAction', 'barFinanceIsSettled', 'barFinanceIsConfirmed', 'barReceivedPaymentsForOrder',
  'barDayClosingPaymentsForOrder', 'barDayClosingAmountForOrder', 'setBarCounterMode',
  'barItemsForOrder', 'openBarFichasReceipt', 'verifiedBarFichasReceipt', 'mapBarOrderItemRow',
  'resetBarCounterSaleFields',
];
const actions = new vm.Script(functions.map(source).join('\n'));

function setup({ demo = false, asArray = false } = {}) {
  const product = { id: randomUUID(), name: 'Água', category: 'Bebidas', active: true, stock: 10, salePrice: 4 };
  const state = {
    barSchemaReady: true, barCounterFichas: true, barCounterPaymentMethod: 'PIX',
    barCounterCart: [{ productId: product.id, quantity: 5 }], barCounterHistoryDate: '',
  };
  const data = { barProducts: [product], barOrders: [], barOrderItems: [], barFinance: [] };
  const writes = [], receipts = [], errors = [], messages = [];
  const elements = new Map();
  function $(id) {
    if (!elements.has(id)) elements.set(id, {
      value: '', focus() {}, setAttribute() {}, classList: { add() {}, remove() {}, toggle() {}, contains: () => true },
      parentElement: {}, querySelector: () => ({}),
    });
    return elements.get(id);
  }
  $('barCounterNotes').value = 'Torneio';
  const context = vm.createContext({
    crypto: { randomUUID }, Date, Intl, CLUB_TIME_ZONE: 'America/Sao_Paulo', BAR_OPERATION_DAY_START_HOUR: 6,
    BAR_COUNTER_REQUEST_KEY: 'test', barActionLocks: new Set(), opsState: state, opsData: data, $,
    adminSessionEpoch: 1, isAdminDemoMode: () => demo, requireAdminSession() {}, setTimeout() {},
    money: String, toast(message) { messages.push(message); },
    renderBarModule() {}, renderBarCounterSaleModal() {}, renderBarCounterHistoryModal() {},
    setBarCounterModalTab() {}, openBarCounterHistoryModal() {}, closeBarCounterCancelModal() {},
    loadBarData: async () => true, loadBarCounterHistoryData: async () => true,
    reportActionError(error) { errors.push(error.message); },
    async supabaseRest(path, { body }) {
      writes.push({ path, body });
      const row = {
        id: randomUUID(), source: 'BALCAO', status: 'FECHADA', payment_status: 'PAGO',
        payment_method: body.p_payment_method, counter_request_id: body.p_request_id, notes: body.p_notes,
        command_number: '127', closed_at: '2026-12-19T14:00:00Z', total: 20, subtotal: 20,
      };
      data.barOrders.push(context.mapBarOrderRow(row));
      data.barOrderItems.push({ id: randomUUID(), orderId: row.id, productId: product.id, productName: product.name,
        status: 'ENTREGUE', quantity: 5, unitPrice: 4, source: 'BALCAO' });
      return asArray ? [row] : row;
    },
  });
  context.window = context;
  fichas.runInContext(context);
  context.BarFichas.show = (order, options) => receipts.push({ order, ...options });
  actions.runInContext(context);
  return { context, $, state, data, writes, receipts, errors, messages, product };
}

for (const asArray of [false, true]) {
  test('fichas usam a venda paga devolvida pela RPC ' + (asArray ? 'em lista' : 'como objeto') + ', mesmo com clique duplo', async () => {
    const { context, data, state, writes, receipts, errors, product } = setup({ asArray });
    data.barOrders.push({ id: 'outro-caixa', source: 'BALCAO', status: 'FECHADA', notes: '[Fichas]' });
    await Promise.all([context.completeBarCounterSaleAction(), context.completeBarCounterSaleAction()]);
    assert.deepEqual(errors, []);
    assert.equal(writes.length, 1);
    const [{ path, body }] = writes;
    assert.equal(path, 'rpc/bar_complete_counter_sale');
    assert.equal(body.p_payment_method, 'PIX');
    assert.equal(body.p_notes, '[Fichas] Torneio');
    assert.deepEqual(structuredClone(body.p_items), [{ product_id: product.id, quantity: 5 }]);
    assert.equal(receipts.length, 1);
    assert.equal(receipts[0].copy, false);
    assert.equal(receipts[0].order.id, data.barOrders[1].id);
    assert.equal(receipts[0].order.items[0].quantity, 5);
    assert.equal(receipts[0].order.total, 2000);
    assert.equal(state.barCounterCart.length, 0);
    assert.equal(state.barCounterSaving, false);
    assert.equal(product.stock, 10, 'estoque real é atualizado pela RPC, sem débito local');
  });
}

test('atualização automática em andamento não impede primeira via nem bloqueia as abas', async () => {
  const { context, data, receipts, writes, $ } = setup();
  let snapshot;
  let reads = 0;
  context.loadBarData = async () => {
    snapshot = context.BarFichas.receipt(data.barOrders[0], data.barOrderItems);
    data.barOrderItems = [];
    return false;
  };
  context.verifiedBarFichasReceipt = async id => {
    assert.equal(id, snapshot.id);
    reads++;
    return snapshot;
  };
  context.renderBarCounterSaleModal = () => {
    $('barCounterSaleTab').disabled = true;
    $('barCounterHistoryTab').disabled = true;
  };
  await context.completeBarCounterSaleAction();
  assert.equal(writes.length, 1);
  assert.equal(receipts[0].copy, false);
  assert.equal(receipts[0].order, snapshot);
  assert.equal(reads, 1);
  await receipts[0].verify();
  assert.equal(reads, 2);
  assert.equal($('barCounterSaleTab').disabled, false);
  assert.equal($('barCounterHistoryTab').disabled, false);
});

test('impressão revalida o pedido no caixa e bloqueia cancelamento feito por outro atendente', async () => {
  const { context, receipts, writes, data } = setup();
  await context.completeBarCounterSaleAction();
  const [{ order, verify }] = receipts;
  const row = {
    id: order.id, command_number: order.number, source: 'BALCAO', status: 'FECHADA', payment_status: 'PAGO',
    payment_method: 'PIX', total: 20, closed_at: '2026-12-19T14:00:00Z', notes: '[Fichas] Torneio',
  };
  const item = { id: data.barOrderItems[0].id, order_id: row.id, product_id: data.barProducts[0].id, product_name: 'Água', unit_price: 4, quantity: 5, status: 'ENTREGUE' };
  context.supabaseRest = async path => {
    if (path.startsWith('bar_orders?') && path.includes('&id=eq.' + row.id)) return [row];
    if (path.startsWith('bar_order_items?') && path.includes('&order_id=eq.' + row.id)) {
      assert.match(path, /,product_id,/);
      return [item];
    }
    assert.fail('Consulta inesperada: ' + path);
  };
  assert.deepEqual(await verify(), order);
  assert.equal(receipts[0].productById(order.items[0].productId), data.barProducts[0]);
  row.status = 'CANCELADA';
  await assert.rejects(verify(), /paga e ativa/);
  assert.equal(writes.length, 1);
});

test('modo demonstração vende, edita e cancela fichas no mesmo pedido sem somar revisões ao caixa', async () => {
  const { context, state, data, product, $, writes, errors, receipts } = setup({ demo: true });
  const received = () => data.barFinance.filter(row => row.status === 'RECEBIDO').map(row => row.amount);
  await context.completeBarCounterSaleAction();
  assert.deepEqual(errors, []);
  const [order] = data.barOrders;
  assert.equal(order.notes, '[Fichas] Torneio');
  assert.equal(order.paymentStatus, 'PAGO');
  assert.equal(product.stock, 5);
  assert.deepEqual(received(), [20]);
  assert.equal(context.barDayClosingAmountForOrder(order, 'PIX'), 20);
  assert.equal(context.barDayClosingAmountForOrder(order, 'DINHEIRO'), 0);
  context.openBarCounterSaleForEdit(order.id);
  assert.equal($('barCounterNotes').value, 'Torneio');
  $('barCounterNotes').value = 'Final';
  state.barCounterCart[0].quantity = 2;
  state.barCounterPaymentMethod = 'DINHEIRO';
  await context.completeBarCounterSaleAction();
  assert.deepEqual(errors, []);
  assert.equal(data.barOrders.length, 1);
  assert.equal(order.notes, '[Fichas] Final');
  assert.equal(context.barCounterOrderItemSummary(order), '2x Água');
  assert.equal(product.stock, 8);
  assert.deepEqual(received(), [8]);
  assert.equal(context.barDayClosingAmountForOrder(order, 'PIX'), 0);
  assert.equal(context.barDayClosingAmountForOrder(order, 'DINHEIRO'), 8);
  assert.equal(receipts.length, 1, 'editar não reimprime sozinho');
  context.openBarFichasReceipt(order, true);
  assert.equal(receipts[1].copy, true);
  assert.equal(receipts[1].order.items.length, 1);
  assert.equal(receipts[1].order.items[0].quantity, 2);
  assert.equal(receipts[1].order.total, 800);
  state.barCounterCancelOrderId = order.id;
  $('barCounterCancelPin').value = '4567';
  $('barCounterCancelReason').value = 'Teste de cancelamento';
  await context.cancelBarCounterSaleAction();
  assert.deepEqual(errors, []);
  assert.equal(product.stock, 10);
  assert.deepEqual(received(), []);
  assert.equal(context.barDayClosingAmountForOrder(order, 'TODOS'), 0);
  assert.equal(order.status, 'CANCELADA');
  await assert.rejects(receipts[1].verify(), /paga e ativa/);
  context.openBarFichasReceipt(order, true);
  assert.equal(receipts.length, 2, 'cancelamento impede reimpressão');
  assert.equal(context.barCounterTodayOrders().length, 0);
  assert.equal(writes.length, 0);
});

test('exclusão confirmada remove pedido e recebimento dos totais mesmo com leitura anterior ao estorno', async () => {
  const { context, data, state, $, writes, product, errors } = setup();
  await context.completeBarCounterSaleAction();
  const [order] = data.barOrders;
  order.updatedAt = '2026-12-19T14:01:00Z';
  state.barCounterCancelOrderId = order.id;
  state.barCounterCancelUpdatedAt = order.updatedAt;
  $('barCounterCancelPin').value = '4567';
  $('barCounterCancelReason').value = 'Teste de impressão';
  data.barFinance.push({ orderId:order.id, status:'RECEBIDO', amount:20 }, { orderId:'outra', status:'RECEBIDO', amount:7 });
  context.loadBarData = async () => false;
  context.loadBarCounterHistoryData = async () => false;
  context.supabaseRest = async (path, {body}) => {
    writes.push({path,body});
    return [{ id:order.id, source:'BALCAO', status:'CANCELADA', payment_status:'CANCELADO', notes:order.notes,
      closed_at:order.closedAt, counter_cancel_reason:body.p_reason, counter_cancelled_at:order.updatedAt, total:20 }];
  };
  await Promise.all([context.cancelBarCounterSaleAction(), context.cancelBarCounterSaleAction()]);
  assert.deepEqual(errors, []);
  assert.equal(writes.length, 2);
  assert.equal(writes[1].path, 'rpc/bar_cancel_counter_sale_with_pin');
  assert.equal(writes[1].body.p_pin, '4567');
  assert.equal($('barCounterCancelPin').value, '');
  assert.equal(writes[1].body.p_reason, 'Teste de impressão');
  assert.equal(writes[1].body.p_expected_updated_at, '2026-12-19T14:01:00Z');
  assert.equal(order.status, 'CANCELADA');
  assert.equal(data.barOrderItems[0].status, 'CANCELADO');
  assert.equal(data.barFinance[0].status, 'CANCELADO');
  assert.equal(data.barFinance[1].status, 'RECEBIDO');
  assert.equal(product.stock, 10, 'a devolução ao estoque é executada no banco uma única vez');
  assert.equal(context.barDayClosingAmountForOrder(order, 'TODOS'), 0);
});

test('histórico de fichas cruza o dia operacional às 06h, pagamento, status e busca sem perder vendas no balcão', () => {
  const { context, state, data } = setup();
  function add(id, changes = {}) {
    data.barOrders.push({ id, source: 'BALCAO', status: 'FECHADA', paymentMethod: 'PIX',
      notes: '[Fichas] Torneio', closedAt: '2026-12-20T08:59:59Z', ...changes });
  }
  add('ficha');
  add('debito', { paymentMethod: 'CARTAO_DEBITO' });
  add('cancelada', { status: 'CANCELADA' });
  add('amanha', { closedAt: '2026-12-20T09:00:00Z' });
  add('balcao', { notes: 'Sem fichas' });
  add('comanda', { source: 'EQUIPE' });
  data.barOrderItems.push({ orderId: 'ficha', productName: 'Água mineral', quantity: 5 });
  const ids = () => Array.from(context.barCounterHistoryOrders(), row => row.id).sort();
  state.barCounterHistoryDate = '2026-12-19';
  assert.deepEqual(ids(), ['cancelada', 'debito', 'ficha']);
  state.barCounterHistoryPayment = 'PIX';
  assert.deepEqual(ids(), ['cancelada', 'ficha']);
  state.barCounterHistoryStatus = 'FECHADA';
  assert.deepEqual(ids(), ['ficha']);
  state.barCounterHistoryDate = '';
  assert.deepEqual(ids(), ['amanha', 'ficha']);
  state.barCounterHistorySearch = 'agua';
  assert.deepEqual(ids(), ['ficha']);
  context.setBarCounterMode(false);
  assert.deepEqual(ids(), ['balcao']);
  context.setBarCounterMode(true);
  assert.equal(state.barCounterHistoryDate, context.barOperationalDateString());
  state.barCounterHistoryDate = '';
  assert.equal(state.barCounterHistoryStatus, 'FECHADA');
  assert.deepEqual(ids(), ['amanha', 'debito', 'ficha']);
  state.barCounterHistoryStatus = 'CANCELADA';
  assert.deepEqual(ids(), ['cancelada']);
  state.barCounterHistoryStatus = 'TODOS';
  assert.deepEqual(ids(), ['amanha', 'cancelada', 'debito', 'ficha']);
});

test('tela de venda não oferece teste de impressão e senha é mascarada', () => {
  assert.doesNotMatch(html, /barFichasTestBtn|barFichasTestReason|Testar impressão/);
  assert.match(html, /id="barCounterCancelPin" type="password" inputmode="numeric"/);
});

for (const fichas of [true, false]) {
  test('exclusão exige senha e preserva a venda após erro em ' + (fichas ? 'fichas' : 'balcão'), async () => {
    const { context, data, state, $, writes, errors } = setup();
    state.barCounterFichas = fichas;
    await context.completeBarCounterSaleAction();
    const order = data.barOrders[0];
    state.barCounterCancelOrderId = order.id;
    $('barCounterCancelReason').value = 'Erro de lançamento';
    for (const invalid of ['', '12', 'aaaa']) {
      $('barCounterCancelPin').value = invalid;
      await context.cancelBarCounterSaleAction();
      assert.match($('barCounterPinError').textContent, /4 dígitos/);
      assert.equal(writes.length, 1);
    }
    for (const [code,msg] of [['INVALID_PIN', /incorreta/], ['PIN_LOCKED', /5 minutos/], ['PIN_NOT_CONFIGURED', /indisponível/]]) {
      $('barCounterCancelPin').value = '9876';
      context.supabaseRest = async (path, {body}) => {
        assert.equal(path, 'rpc/bar_cancel_counter_sale_with_pin');
        assert.equal(body.p_pin, '9876');
        assert.equal(body.p_reason, 'Erro de lançamento');
        return { code };
      };
      await context.cancelBarCounterSaleAction();
      assert.equal(order.status, 'FECHADA');
      assert.equal(order.paymentStatus, 'PAGO');
      assert.equal($('barCounterCancelPin').value, '');
      assert.match($('barCounterPinError').textContent, msg);
      assert.equal(state.barCounterSaving, false);
      assert.deepEqual(errors, []);
    }
  });
}

test('venda comum mantém observação original e não abre impressão', async () => {
  const { context, state, writes, errors, receipts } = setup();
  state.barCounterFichas = false;
  await context.completeBarCounterSaleAction();
  assert.deepEqual(errors, []);
  assert.equal(writes[0].body.p_notes, 'Torneio');
  assert.deepEqual(receipts, []);
});

test('falta de estoque impede confirmação e impressão', async () => {
  const { context, product, errors, receipts, writes } = setup();
  product.stock = 4;
  await context.completeBarCounterSaleAction();
  assert.match(errors.join(' '), /estoque insuficiente/i);
  assert.deepEqual(receipts, []);
  assert.deepEqual(writes, []);
});

test('caixa indisponível não permite uma venda simulada fora do modo demonstração', async () => {
  const { context, product, state, data, errors, receipts, writes } = setup();
  state.barSchemaReady = false;
  await context.completeBarCounterSaleAction();
  assert.match(errors.join(' '), /caixa/i);
  assert.deepEqual(data.barOrders, []);
  assert.equal(product.stock, 10);
  assert.deepEqual(receipts, []);
  assert.deepEqual(writes, []);
});

test('falha de atualização após pagamento orienta consultar o histórico e não permite repetir o carrinho', async () => {
  const { context, state, messages, receipts, writes, errors } = setup();
  context.loadBarData = async () => { throw new Error('Atualização indisponível'); };
  await context.completeBarCounterSaleAction();
  assert.match(messages.join(' '), /venda registrada.*histórico/i);
  assert.deepEqual(errors, []);
  assert.equal(state.barCounterCart.length, 0);
  assert.equal(state.barCounterSaving, false);
  await context.completeBarCounterSaleAction();
  assert.equal(writes.length, 1);
  assert.deepEqual(receipts, []);
});

test('falha de comunicação não libera impressão nem troca a chave de um novo envio do mesmo pedido', async () => {
  const { context, state, receipts, errors, writes } = setup();
  const confirm = context.supabaseRest;
  let requestId;
  context.supabaseRest = async (_path, { body }) => {
    requestId = body.p_request_id;
    throw new Error('Conexão interrompida');
  };
  await context.completeBarCounterSaleAction();
  assert.deepEqual(errors, ['Conexão interrompida']);
  assert.ok(requestId);
  assert.equal(state.barCounterCart.length, 1);
  assert.deepEqual(receipts, []);
  context.supabaseRest = confirm;
  await context.completeBarCounterSaleAction();
  assert.equal(writes.length, 1);
  assert.equal(writes[0].body.p_request_id, requestId);
  assert.equal(receipts.length, 1);
});
