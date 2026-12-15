import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';

const window = {};
const logo = {};
const document = {
  createElement(tag) {
    assert.equal(tag, 'canvas');
    const texts = [], labels = [], images = [];
    const context = {
      drawImage(image, ...args) {
        assert.equal(image, logo);
        const [x, y, width, height] = args.slice(-4);
        images.push({ x, y, width, height });
      },
      fillRect() {},
      fillText(value, x, y) {
        texts.push(value);
        labels.push({ value, x, y, size: Number(this.font.match(/([\d.]+)px/)[1]) });
      },
      measureText(text) { return { width: text.length * 12 }; },
    };
    return { texts, labels, images, getContext: () => context };
  },
};
vm.runInNewContext(await readFile(new URL('../adm/bar-bill.js', import.meta.url), 'utf8'), { window, document });
const { snapshot, sameBill, draw } = window.BarBill;
const order = { id: 'comanda-123456', commandNumber: 73, status: 'ABERTA', source: 'EQUIPE' };
const customer = { names: ['  Ana   Teste  '], location: 'Mesa 3', phone: 'telefone privado' };
const item = { orderId: order.id, productName: 'Água', quantity: 1, unitPrice: 4.10, notes: 'nota interna' };
const bill = (items = [item], changes = {}) => snapshot({ ...order, ...changes }, items, customer, 0, 0, 0);
const render = (data, demo = false) => draw(data, logo, 58 * 8, demo, new Date('2026-12-16T01:05:00Z'));
const text = data => render(data).flatMap(page => page.texts).join(' ');

test('agrupa preços iguais, separa cotas e ignora cancelados e itens de outras comandas', () => {
  const data = bill([item, { ...item, quantity: 2 }, { ...item, unitPrice: 5 },
    { ...item, splitGroupId: 'grupo' }, { ...item, billingOnly: true },
    { ...item, status: 'CANCELADO' }, { ...item, orderId: 'outra' }]);
  assert.equal(data.lines.length, 3);
  assert.equal(data.lines.find(line => line.share).quantity, 2);
  assert.equal(data.lines.find(line => !line.share && line.unit === 410).quantity, 3);
  assert.equal(data.subtotal, 2550);
  assert.match(text(data), /cota/i);
  assert.doesNotMatch(text(data), /telefone privado|nota interna/);
});

test('recusa balcão, comanda cancelada, conta vazia e valores inconsistentes', () => {
  for (const patch of [{ source: 'BALCAO' }, { status: 'CANCELADA' }, { paymentStatus: 'CANCELADO' }, { paymentStatus: 'PARCIAL' }, { id: '' }]) {
    assert.throws(() => bill([item], patch));
  }
  for (const patch of [{ status: 'CANCELADO' }, { quantity: 0 }, { quantity: 1.0001 },
    { unitPrice: -1 }, { unitPrice: NaN }, { productName: ' ' }]) {
    assert.throws(() => bill([{ ...item, ...patch }]));
  }
  assert.throws(() => bill([]));
  for (const args of [[5, 0, 0], [0, -1, 0], [0, 0, 5], [0, Infinity, 0]]) {
    assert.throws(() => snapshot(order, [item], customer, ...args));
  }
  assert.throws(() => snapshot({ ...order, paymentStatus: 'PAGO' }, [item], customer, 1, 0, 0));
  assert.throws(() => snapshot({ ...order, paymentStatus: 'PAGO' }, [item], customer, 0, 0, 0));
});

test('desconta os recebimentos uma vez e mostra ajustes e saldo em centavos', () => {
  const data = snapshot(order, [{ ...item, quantity: 3 }], customer, 5.25, 1.20, 0.50);
  assert.equal(data.subtotal, 1230);
  assert.equal(data.total, 1300);
  assert.equal(data.received, 525);
  const printed = text(data);
  for (const value of ['12,30', '1,20', '-0,50', '13,00', '5,25', '7,75']) assert.ok(printed.includes(value), value);
  assert.match(printed, /a pagar/i);
  const paid = snapshot({ ...order, paymentStatus: 'PAGO', status: 'FECHADA' }, [item], customer, 4.10, 0, 0);
  assert.match(text(paid), /pago/i);
  assert.doesNotMatch(text(paid), /a pagar/i);
});

test('identifica mesa, cartão ou comanda e usa a data local do clube na virada do dia', () => {
  const data = bill([item], { tableId: 't3' });
  assert.equal(data.name, 'Ana Teste');
  assert.equal(data.location, 'Mesa 3');
  const printed = text(data);
  for (const value of ['Ana Teste', 'Mesa 3', '#73', '15/12/2026', '22:05']) assert.ok(printed.includes(value), value);
  const card = snapshot({ ...order, publicAccessId: 'qr' }, [item], { names: [], location: 'Cartão 7' }, 0, 0, 0);
  assert.match(text(card), /Cartão 7/);
  const loose = snapshot({ ...order, customerName: 'Iara' }, [item], { names: [] }, 0, 0, 0);
  assert.match(text(loose), /Iara/);
  assert.match(render(loose, true)[0].texts.join(' '), /demonstração/i);
});

test('reordenar os itens não muda a conta, mas alterações no pedido e no saldo invalidam a impressão', () => {
  const other = { ...item, productName: 'Suco' };
  const original = bill([item, other]);
  assert.ok(sameBill(original, bill([other, item])));
  for (const changed of [bill([item]), bill([item, other], { serviceCharge: 2 }),
    bill([item, other], { tableId: 'outra' }), snapshot(order, [item, other], customer, 2, 0, 0),
    snapshot(order, [item, other], customer, 0, 1, 1)]) {
    assert.ok(!sameBill(original, changed));
  }
});

test('adapta o papel de 58 mm e continua contas grandes sem duplicar itens nem o total', () => {
  const items = Array.from({ length: 105 }, (_, i) => ({ ...item, productName: 'Produto-' + i, unitPrice: 1 }));
  const pages = render(bill(items));
  assert.ok(pages.length > 1);
  assert.ok(pages.every(page => page.width === 464 && page.height > 0 && page.height % 8 === 0));
  assert.ok(render(bill())[0].height < render(bill(items.slice(0, 5)))[0].height);
  const printed = pages.flatMap(page => page.texts);
  for (const line of items) assert.equal(printed.filter(t => t === line.productName).length, 1);
  assert.equal(printed.filter(t => t.includes('105,00')).length, 1);
  assert.match(pages.at(-1).texts.join(' '), /105,00/);
});

test('aceita frações do estoque, sem arredondar quantidade para unidade inteira', () => {
  const data = bill([{ ...item, quantity: 0.5 }, { ...item, quantity: 0.25 }]);
  assert.equal(data.subtotal, 308);
  assert.match(text(data), /0,75x/);
  assert.match(text(data), /R\$ 3,08/);
});

test('conta de cinco produtos destaca a logo e os valores na bobina de 58 mm', () => {
  const names = ['Água', 'Suco', 'Café', 'Pão', 'Chá'];
  const items = names.map((productName, i) => ({ ...item, productName, unitPrice: 4 + i }));
  const pages = render(snapshot(order, items, { names: ['Alex Teste da Ilha'] }, 0, 0, 0));
  assert.equal(pages.length, 1);
  const { width, height, images, labels } = pages[0];
  assert.equal(width, 58 * 8);
  // A folga de 18 mm é adicionada pelo transporte, depois do desenho.
  assert.ok(height / 8 >= 58 && height / 8 <= 69, 'comprimento impresso de ' + height / 8 + ' mm');
  const mark = images[0];
  assert.ok(mark.width > 162 && mark.height > 56);
  assert.ok(Math.abs(mark.x + mark.width / 2 - width / 2) <= 1, 'logo centralizada');
  assert.ok(labels.every(label => label.y > mark.y + mark.height), 'logo acima dos textos');
  const total = labels.find(label => label.value.includes('30,00'));
  assert.ok(total?.size >= 42, 'total em destaque');
  for (const { productName, unitPrice } of items) {
    const product = labels.find(label => label.value === productName);
    const price = labels.find(label => label.value === unitPrice + ',00');
    assert.ok(product?.size >= 24 && price?.size >= 25, 'nome e preço legíveis para ' + productName);
    assert.ok(total.y > product.y && total.y > price.y, 'total após os produtos');
  }
});
