import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const html = await readFile(new URL('../adm/index.html', import.meta.url), 'utf8');
const logScript = await readFile(new URL('../adm/bar-kitchen-log.js', import.meta.url), 'utf8');
const functions = [
  'barKitchenTicketDetails', 'sendBarKitchenTicket', 'barKitchenPrintButton',
  'barKitchenItemInQueue', 'barKitchenPrintData', 'currentBarKitchenTicket', 'verifyBarKitchenTicket',
  'printBarKitchenAction', 'barKitchenDailySequenceMap', 'barKitchenIsPortionItem',
  'barKitchenChronologicalCompare', 'barKitchenQueueTimestamp', 'barKitchenDayKey',
  'barKitchenDateTimeLabel', 'barKitchenTimeLabel', 'barOperationalDateString', 'clubDateTimeParts',
  'shiftDateKey', 'pad2', 'barProductById', 'barProductRequiresProduction', 'barProductCategoryKey',
  'normalizeMatchText', 'isUuid', 'isPublicBarItem', 'barOrderById', 'barOrderIsOpen', 'barTableById',
  'barAccessCardById', 'mapBarOrderRow', 'mapBarOrderItemRow', 'beginBarAction', 'finishBarAction'
].map(name => {
  const start = html.search(new RegExp('^    (?:async )?function ' + name + '\\(', 'm'));
  assert.ok(start >= 0, name);
  return html.slice(start, html.indexOf('\n    }', start) + 6);
}).join('\n');

function setup({ orderPatch, itemPatch, storage = new Map() } = {}) {
  const order = {
    id: '27fa8331-fccc-4f9c-a3cc-04ec08dea310', source: 'QR_MESA', status: 'ABERTA',
    command_number: 91, table_id: 'mesa', bar_tables: { name: 'Mesa 2' },
    customer_name: 'Titular', customer_phone: 'telefone da comanda', notes: 'nota interna'
  };
  const item = {
    id: 'c68c4587-8388-481f-9c92-7cc775223897', order_id: order.id, source: 'QR_MESA',
    status: 'EM_PREPARO', quantity: 2, product_name: 'Filé de boi com fritas',
    bar_products: { category: 'Porções' }, created_at: '2026-12-15T19:20:33Z',
    customer_name: 'Ana Teste', customer_phone: 'telefone pessoal', unit_price: 51.99,
    notes: 'Sem cebola', delivery_location: 'Deck', bar_orders: order
  };
  Object.assign(order, orderPatch);
  Object.assign(item, itemPatch);
  const printed = [], messages = [], queries = [];
  const button = {
    dataset: { barKitchenPrint: item.id, ticketNumber: '2' },
    disabled: false, setAttribute() {}, removeAttribute() {}
  };
  const context = {
    localStorage: { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) },
    renderBarKitchenQueue() {}, escapeHtml: value => String(value),
    CLUB_TIME_ZONE: 'America/Sao_Paulo', BAR_OPERATION_DAY_START_HOUR: 6,
    adminSessionEpoch: 2, opsState: { barTab: 'kitchen' }, barActionLocks: new Set(),
    canUseBarPermission: key => key === 'bar.kitchen', requireAdminSession() {},
    isAdminDemoMode: () => false, toast: message => messages.push(message),
    async supabaseRest(path, options) {
      queries.push(path);
      assert.equal(options, undefined);
      assert.match(path, /^bar_order_items\?select=/);
      assert.ok(path.includes('&id=eq.' + item.id) && path.includes('&order_id=eq.' + order.id));
      return [item];
    },
    BarFichasPrint: {
      supportsUSB: () => true,
      async printKitchen(ticket, demo, verify, usb) {
        assert.equal(demo, false);
        assert.equal(usb, true);
        await verify();
        printed.push(ticket);
      }
    }
  };
  context.window = context;
  vm.runInNewContext(logScript + '\n' + functions, context);
  const first = { ...item, id: 'primeiro', source: 'EQUIPE', status: 'ENTREGUE',
    product_name: 'Batata', bar_products: { category: 'Porções' }, created_at: '2026-12-15T18:00:00Z' };
  context.opsData = {
    barOrders: [context.mapBarOrderRow(order)], barTables: [], barProducts: [], barAccessCards: [],
    barOrderItems: [item, first, { ...first, id: 'cota', billing_only: true },
      { ...first, id: 'ontem', created_at: '2026-12-14T18:00:00Z' }].map(context.mapBarOrderItemRow)
  };
  return { context, item, order, button, printed, messages, queries };
}

test('um clique manual envia só o cartão escolhido, com o número da fila e sem dados de cobrança', async () => {
  const { context, button, printed, messages, queries } = setup({ itemPatch: { split_group_id: 'divisao' } });
  const before = JSON.stringify(context.opsData);
  await Promise.all([context.printBarKitchenAction(button), context.printBarKitchenAction(button)]);
  assert.equal(printed.length, 1, messages.join(' '));
  assert.equal(queries.length, 1);
  const [ticket] = printed;
  assert.equal(String(ticket.number), '2');
  assert.equal(String(ticket.command), '91');
  assert.equal(ticket.name, 'Ana Teste');
  assert.equal(ticket.location, 'Mesa 2');
  assert.equal(ticket.delivery, 'Deck');
  assert.equal(ticket.product, 'Filé de boi com fritas');
  assert.equal(ticket.quantity, '2');
  assert.equal(ticket.notes, 'Sem cebola');
  assert.match(ticket.requested, /15\/12.*16:20:33/);
  assert.doesNotMatch(JSON.stringify(ticket), /telefone|nota interna|51[.,]99|price|phone|Batata/i);
  assert.equal(JSON.stringify(context.opsData), before);
  assert.equal(button.disabled, false);
});

test('balcão fechado ainda imprime item de produção e comanda avulsa preserva o titular', async () => {
  for (const counter of [true, false]) {
    const source = counter ? 'BALCAO' : 'EQUIPE';
    const s = setup({
      orderPatch: { source, status: counter ? 'FECHADA' : 'ABERTA', payment_status: counter ? 'PAGO' : 'ABERTO',
        customer_name: counter ? 'Balcão' : 'Titular', table_id: null, bar_tables: null },
      itemPatch: { source, status: counter ? 'SOLICITADO' : 'PRONTO', requires_production: true,
        counter_revision: counter ? 1 : 0, customer_name: '', delivery_location: '' }
    });
    await s.context.printBarKitchenAction(s.button);
    assert.equal(s.printed.length, 1, s.messages.join(' '));
    const [ticket] = s.printed;
    assert.match(ticket.location + ' ' + ticket.name, counter ? /Balcão/ : /Titular/);
    assert.equal(ticket.ready, !counter);
  }
});

test('não imprime QR pendente, cópia de rateio nem cartão com número desatualizado', async () => {
  for (const patch of [{ status: 'SOLICITADO' }, { billing_only: true }, { status: 'CANCELADO' }, null]) {
    const s = setup({ itemPatch: patch });
    if (!patch) s.button.dataset.ticketNumber = '3';
    await s.context.printBarKitchenAction(s.button);
    assert.equal(s.printed.length, 0);
    assert.equal(s.queries.length, 0);
  }
});

test('interrompe o envio se a sessão, permissão, mesa ou item mudar durante a impressão', async () => {
  for (const mutate of [
    s => s.context.adminSessionEpoch++, s => { s.context.canUseBarPermission = () => false; },
    s => { s.order.bar_tables.name = 'Mesa 3'; }, s => { s.order.status = 'CANCELADA'; },
    s => { s.item.status = 'ENTREGUE'; }, s => { s.item.notes = 'Outro preparo'; },
    s => s.item.quantity++, s => { s.context.opsData.barOrderItems[0].status = 'CANCELADO'; },
    s => { s.item.bar_orders = null; }, s => { s.context.opsData.barOrderItems.splice(1, 1); }
  ]) {
    const s = setup();
    const pending = s.context.printBarKitchenAction(s.button);
    mutate(s);
    await pending;
    assert.equal(s.printed.length, 0, String(mutate));
    assert.equal(s.context.barActionLocks.size, 0);
    assert.equal(s.messages.length, 1);
  }
});

test('só abre o diálogo alternativo com confirmação e sem risco de segunda via', async () => {
  for (const [mayHavePrinted, confirm, expected] of [[true, true, [true]], [false, false, [true]], [false, true, [true, false]]]) {
    const { context, button } = setup();
    const attempts = [];
    let prompts = 0;
    context.confirm = () => { prompts++; return confirm; };
    context.BarFichasPrint.printKitchen = async (ticket, demo, verify, usb) => {
      attempts.push(usb);
      if (usb) throw Object.assign(new Error('Falha USB'), { usbUnavailable: true, mayHavePrinted });
      await verify();
    };
    await context.printBarKitchenAction(button);
    assert.deepEqual(attempts, expected);
    assert.equal(prompts, mayHavePrinted ? 0 : expected.length);
    assert.equal(button.disabled, false);
  }
});

test('check sobrevive à recarga e à mudança para pronto, sem repetir o envio sem confirmação', async () => {
  const storage = new Map();
  const first = setup({ storage });
  const second = setup({ storage });
  const card = s => s.context.barKitchenPrintButton(s.context.opsData.barOrderItems[0], s.context.opsData.barOrders[0], 2);
  assert.match(card(second), />Imprimir</);
  await first.context.printBarKitchenAction(first.button);
  assert.match(card(first), /is-printed.*bar-icon-check.*Impresso/);
  assert.match(card(second), /is-printed/);
  assert.doesNotMatch([...storage.values()].join(), /Ana Teste|Filé|cebola|Mesa 2|telefone/);
  const refreshed = setup({ storage, itemPatch: { status: 'PRONTO' } });
  assert.match(card(refreshed), /is-printed/);
  const prompts = [];
  refreshed.context.confirm = message => { prompts.push(message); return false; };
  await refreshed.context.printBarKitchenAction(refreshed.button);
  assert.match(prompts[0], /segunda via/);
  assert.equal(refreshed.printed.length, 0);
  assert.equal(refreshed.queries.length, 0);
  refreshed.context.confirm = () => true;
  await refreshed.context.printBarKitchenAction(refreshed.button);
  assert.equal(refreshed.printed[0].copy, true);
  assert.equal(refreshed.printed[0].ready, true);
  const changed = setup({ storage, itemPatch: { quantity: 3, notes: 'Sem sal' } });
  assert.match(card(changed), /is-amended.*Alterado/);
  changed.context.confirm = message => /mudou/.test(message);
  await changed.context.printBarKitchenAction(changed.button);
  assert.equal(changed.printed[0].amended, true);
  assert.equal(changed.printed[0].copy, false);
  assert.match(card(changed), /is-printed/);
  assert.match(card(setup({ storage, itemPatch: { id: 'outro' } })), />Imprimir</);
});

test('falha na USB ou cancelamento no sistema não cria check falso', async () => {
  for (const result of ['falha', 'cancelada', 'confirmada']) {
    const { context, button } = setup();
    context.BarFichasPrint.supportsUSB = () => result === 'falha';
    context.BarFichasPrint.printKitchen = async (ticket, demo, verify, usb) => {
      await verify();
      if (usb) throw new Error('Sem impressora');
    };
    context.confirm = message => result === 'confirmada' && message.includes('saiu no papel');
    await context.printBarKitchenAction(button);
    const snapshot = context.currentBarKitchenTicket(button.dataset.barKitchenPrint);
    assert.equal(Boolean(context.BarKitchenLog.check(snapshot)), result === 'confirmada');
  }
});

test('trava de outra aba impede novo envio e falha ao persistir conserva o check na aba', async () => {
  const { context, button, printed, messages } = setup();
  context.navigator = { locks: { request: (key, options, action) => {
    assert.equal(key, context.BarKitchenLog.key);
    assert.equal(options.ifAvailable, true);
    return action(null);
  } } };
  await context.printBarKitchenAction(button);
  assert.equal(printed.length, 0);
  assert.match(messages[0], /outra aba/);
  context.navigator = {};
  context.localStorage.setItem = () => { throw new Error('Indisponível'); };
  await context.printBarKitchenAction(button);
  assert.equal(printed.length, 1);
  assert.match(messages.at(-1), /só nesta aba/);
  context.confirm = () => false;
  await context.printBarKitchenAction(button);
  assert.equal(printed.length, 1);
});

test('edição do balcão que recria os itens não libera outra primeira via do mesmo prato', async () => {
  const storage = new Map();
  const counter = {
    storage, orderPatch: { source: 'BALCAO', status: 'FECHADA', payment_status: 'PAGO' },
    itemPatch: { source: 'BALCAO', status: 'SOLICITADO', counter_revision: 1, requires_production: true, product_id: 'prato' }
  };
  const first = setup(counter);
  await first.context.printBarKitchenAction(first.button);
  assert.equal(first.printed.length, 1);
  const after = setup({ ...counter, itemPatch: { ...counter.itemPatch,
    id: 'ab6df357-fbce-41c2-a1bc-535670371491', counter_revision: 2, created_at: '2026-12-15T19:30:00Z' } });
  const prompts = [];
  after.context.confirm = message => { prompts.push(message); return false; };
  await after.context.printBarKitchenAction(after.button);
  assert.equal(after.printed.length, 0);
  assert.match(prompts[0], /mudou/);
  const other = setup({ ...counter, itemPatch: { ...counter.itemPatch, product_id: 'outro-prato' } });
  await other.context.printBarKitchenAction(other.button);
  assert.equal(other.printed.length, 1);
});
