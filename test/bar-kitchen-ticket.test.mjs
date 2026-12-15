import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';

const window = {};
const document = {
  createElement(tag) {
    assert.equal(tag, 'canvas');
    const labels = [];
    const context = {
      fillRect() {},
      measureText(value) { return { width: [...value].length * 16 }; },
      fillText(value, x, y) {
        labels.push({ value, x, y, size: Number(this.font.match(/(\d+)px/)[1]) });
      },
    };
    return { labels, getContext: () => context };
  },
};
vm.runInNewContext(await readFile(new URL('../adm/bar-kitchen-ticket.js', import.meta.url), 'utf8'), { window, document });
const ticket = {
  number: 14, requested: '15/12 às 16:20:33', command: 2331, location: 'Mesa 10', name: 'Marina Teste',
  product: 'Filé de boi com fritas', quantity: '2', notes: 'Carne bem passada. Molho à parte.', delivery: 'Quadra 2',
  unitPrice: 53.16, total: 106.32, customerPhone: 'telefone privado', paymentMethod: 'Pix',
};
const render = (changes = {}, demo = false) => window.BarKitchenTicket.draw({ ...ticket, ...changes }, 58 * 8, demo);
const text = page => page.labels.map(label => label.value).join(' ');

test('via de cozinha destaca a fila, o destino e o prato, sem preços ou contato', () => {
  const pages = render();
  assert.equal(pages.length, 1);
  const [page] = pages;
  const output = text(page);
  for (const label of ['COZINHA', '#14', ticket.requested, 'Comanda #2331', ticket.location, ticket.name,
    'Entrega · ' + ticket.delivery, '2x ' + ticket.product, ticket.notes]) assert.ok(output.includes(label), label);
  assert.doesNotMatch(output, /R\$|53[.,]16|106[.,]32|telefone privado|Pix|DEMONSTRAÇÃO|PRONTO|2ª VIA|ALTERADO/i);
  const sizeOf = prefix => page.labels.find(row => row.value.startsWith(prefix)).size;
  assert.ok(sizeOf('#14') >= 64);
  assert.ok(sizeOf(ticket.requested) >= 25 && sizeOf('Comanda') >= 25);
  assert.ok(sizeOf(ticket.location) >= 40 && sizeOf(ticket.name) >= 36);
  assert.ok(sizeOf('Entrega') >= 32 && sizeOf('Obs.') >= 35);
  assert.ok(sizeOf('2x ') >= 46);
});

test('comanda avulsa e mesa sem nome dispensam linhas vazias e repetidas', () => {
  const [page] = render({ location: '', command: '', delivery: '', notes: '', ready: true }, true);
  assert.match(text(page), /DEMONSTRAÇÃO.*PRONTO.*Marina Teste/);
  assert.doesNotMatch(text(page), /Comanda|Entrega|Obs\.|Mesa|undefined/);
  assert.ok(page.height < render()[0].height);
  const [table] = render({ name: ticket.location, delivery: ticket.location });
  assert.equal(text(table).match(/Mesa 10/g)?.length, 1);
});

test('preserva instruções e nomes longos em trechos inteiros com a mesma fila e a marca de demonstração', () => {
  const name = 'A'.repeat(95);
  const notes = 'Palavra'.repeat(400);
  const pages = render({ name, notes, copy: true, amended: true, ready: true }, true);
  assert.ok(pages.length > 1);
  for (const [index, page] of pages.entries()) {
    assert.equal(page.width, 464);
    assert.ok(page.height <= 1440 && page.height % 8 === 0);
    assert.ok(text(page).includes('COZINHA ' + (index + 1) + '/' + pages.length));
    assert.match(text(page), /#14.*DEMONSTRAÇÃO • JÁ PRONTO.*2ª VIA • ALTERADO/);
    const status = page.labels.find(row => row.value.includes('DEMONSTRAÇÃO'));
    const notice = page.labels.find(row => row.value.includes('2ª VIA'));
    assert.ok(notice.size >= 30 && notice.y - notice.size / 2 > status.y + status.size / 2);
    for (const { x, y, size } of page.labels) {
      assert.ok(x >= 34 && x <= page.width - 34);
      assert.ok(y > size / 2 && y + size / 2 < page.height);
    }
  }
  const rows = pages.flatMap(page => page.labels.map(row => row.value));
  assert.equal(rows.filter(value => /^A+$/.test(value)).join(''), name);
  assert.equal(rows.filter(value => /^[Palvr]+$/.test(value)).join(''), notes);
  assert.equal(rows.filter(value => value.startsWith('2x ')).length, 1);
});

test('distingue segunda via e pedido alterado, mesmo sem status adicional', () => {
  const [copy] = render({ copy: true, delivery: 'Deck' });
  assert.match(text(copy), /2ª VIA.*Entrega · Deck/);
  assert.doesNotMatch(text(copy), /ALTERADO/);
  const [amended] = render({ amended: true });
  assert.match(text(amended), /ALTERADO/);
  assert.doesNotMatch(text(amended), /2ª VIA/);
});
