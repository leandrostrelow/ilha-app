import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const html = await readFile(new URL('../adm/index.html', import.meta.url), 'utf8');
const billScript = await readFile(new URL('../adm/bar-bill.js', import.meta.url), 'utf8');
const functions = [
  'currentBarBill', 'verifyBarBill', 'barBillAvailable', 'syncBarBillButton', 'printBarBillAction',
  'beginBarAction', 'finishBarAction', 'barOrderById', 'barOrderIsOpen', 'barActiveItemsForOrder',
  'barItemsForOrder', 'barOrderCustomerDetails', 'barReceivedPaymentsForOrder', 'barFinanceIsSettled',
  'barFinanceIsConfirmed', 'barTableById', 'barAccessCardById', 'barOrderReceivedTotal',
  'barCommandMoneyValue', 'barOrderSubtotal', 'barCheckoutFinalTotal', 'mapBarOrderRow',
  'mapBarOrderItemRow', 'mapBarFinanceRow', 'normalizeMatchText', 'isUuid'
].map(name => {
  const start = html.search(new RegExp('^    (?:async )?function ' + name + '\\(', 'm'));
  assert.ok(start >= 0, name);
  return html.slice(start, html.indexOf('\n    }', start) + 6);
}).join('\n');

function setup() {
  const id = '0481003e-830b-45ba-ad2a-2208548d6af9';
  const order = { id, command_number: 91, table_id: 'mesa', bar_tables: { name: 'Mesa 2' },
    customer_name: 'Teste', source: 'QR_MESA', status: 'ABERTA', payment_status: 'PARCIAL' };
  const item = { order_id: id, quantity: 2, unit_price: 11, product_name: 'Long neck', status: 'ENTREGUE' };
  const entry = { order_id: id, amount: 12, type: 'RECEITA', status: 'RECEBIDO' };
  const label = {};
  const button = { querySelector: () => label, setAttribute() {}, removeAttribute() {} };
  const elements = {
    barPrintBillBtn: button, barCheckoutService: { value: '1,50' }, barCheckoutDiscount: { value: '2,00' },
    barCommandModal: { classList: { contains: name => name === 'show' } },
  };
  const printed = [], messages = [];
  const state = { selectedBarOrderId: id, barCommandTab: 'checkout' };
  const context = {
    adminSessionEpoch: 2, $: key => elements[key], barActionLocks: new Set(), opsState: state,
    canUseBarPermission: () => true, requireAdminSession() {}, isAdminDemoMode: () => false,
    toast: msg => messages.push(msg),
    async supabaseRest(path, options) {
      assert.equal(options, undefined);
      assert.match(path, /^bar_orders\?select=/);
      assert.ok(path.endsWith(id));
      return [order];
    },
    async supabaseRestAll(path, options) {
      assert.equal(options, undefined);
      assert.ok(path.includes('order_id=eq.' + id));
      if (path.startsWith('bar_order_items?select=')) return [item];
      assert.match(path, /^bar_financial_entries\?select=/);
      return [entry, { ...entry, status: 'CANCELADO' }];
    },
    BarFichasPrint: {
      supportsUSB: () => true, prepareUSB() {},
      async printBill(bill, demo, verify) {
        assert.equal(demo, false);
        await verify();
        printed.push(bill);
      }
    }
  };
  context.window = context;
  vm.runInNewContext(billScript + '\n' + functions, context);
  context.opsData = {
    barOrders: [context.mapBarOrderRow(order)], barTables: [{ id: 'mesa', name: 'Mesa 2' }],
    barOrderItems: [context.mapBarOrderItemRow(item)], barFinance: [context.mapBarFinanceRow(entry)]
  };
  return { context, item, order, entry, button, state, elements, printed, messages };
}

test('imprime antes de pagar, em uma linha de ações, sem gravar nem duplicar o clique', async () => {
  const actions = html.match(/<div class="bar-command-payment-actions">([\s\S]*?)<\/div>/)[1];
  assert.deepEqual([...actions.matchAll(/id="([^"]+)"/g)].map(hit => hit[1]),
    ['barPrintBillBtn', 'barOrderPayBtn', 'barOrderCloseBtn']);
  const { context, button, printed } = setup();
  const before = JSON.stringify(context.opsData);
  await Promise.all([context.printBarBillAction(), context.printBarBillAction()]);
  assert.equal(printed.length, 1);
  assert.equal(printed[0].total - printed[0].received, 950);
  assert.equal(button.disabled, false);
  assert.equal(JSON.stringify(context.opsData), before);
});

test('cancela se a sessão, mesa, cliente, consumo, pagamento ou comanda mudarem durante a impressão', async () => {
  for (const mutate of [
    s => s.context.adminSessionEpoch++, s => { s.order.bar_tables.name = 'Mesa 5'; },
    s => { s.order.customer_name = 'Outra pessoa'; }, s => s.item.quantity++, s => s.entry.amount++,
    s => { s.state.selectedBarOrderId = ''; }, s => { s.order.status = 'CANCELADA'; },
    s => { s.elements.barCheckoutDiscount.value = '5,00'; },
    s => { s.context.canUseBarPermission = () => false; }
  ]) {
    const s = setup();
    const promise = s.context.printBarBillAction();
    mutate(s);
    await promise;
    assert.equal(s.printed.length, 0, String(mutate));
    assert.equal(s.messages.length, 1);
    assert.equal(s.context.barActionLocks.size, 0);
  }
});
