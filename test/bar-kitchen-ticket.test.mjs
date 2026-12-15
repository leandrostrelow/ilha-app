import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';

const window = {};
const logo = { naturalWidth: 1486, naturalHeight: 511 };
const document = {
  createElement(tag) {
    assert.equal(tag, 'canvas');
    const labels = [], images = [];
    const context = {
      drawImage(image, x, y, width, height) {
        assert.equal(image, logo);
        images.push({ x, y, width, height });
      },
      fillRect() {
        if (this.globalCompositeOperation === 'source-in' && this.fillStyle === 'black') {
          images.at(-1).monochrome = true;
        }
      },
      measureText(value) { return { width: [...value].length * 16 }; },
      fillText(value, x, y) {
        labels.push({ value, x, y, align: this.textAlign, size: Number(this.font.match(/(\d+)px/)[1]) });
      },
    };
    return { labels, images, getContext: () => context };
  },
};
vm.runInNewContext(await readFile(new URL('../adm/bar-kitchen-ticket.js', import.meta.url), 'utf8'), { window, document });
const ticket = {
  number: 14, requested: '15/12 às 16:20:33', command: 2331, location: 'Mesa 10', name: 'Marina Teste',
  product: 'Filé de boi com fritas', quantity: '2', notes: 'Carne bem passada. Molho à parte.', delivery: 'Quadra 2',
  unitPrice: 53.16, total: 106.32, customerPhone: 'telefone privado', paymentMethod: 'Pix',
};
const render = (changes = {}, demo = false, image = logo) => window.BarKitchenTicket.draw({ ...ticket, ...changes }, 58 * 8, demo, image);
const text = page => page.labels.map(label => label.value).join(' ');

function checkLayout(page, withLogo = true) {
  assert.equal(page.width, 464);
  assert.ok(page.height > 0 && page.height <= 1440 && page.height % 8 === 0);
  assert.equal(page.images.length, withLogo ? 1 : 0);
  if (withLogo) {
    const mark = page.images[0];
    assert.equal(mark.monochrome, true, 'inclui as partes verdes da logo na impressão térmica');
    assert.ok(mark.x >= 0 && mark.y >= 0 && mark.width > 0 && mark.height > 0);
    assert.ok(Math.abs(mark.x + mark.width / 2 - page.width / 2) <= 1, 'logo centralizada');
    assert.ok(page.labels.every(row => row.y > mark.y + mark.height), 'logo acima dos textos');
  }
  const title = page.labels.find(row => row.value.startsWith('COZINHA'));
  const number = page.labels.find(row => row.value === '#' + ticket.number);
  assert.equal(title.align, 'left');
  assert.equal(number.align, 'right');
  assert.ok(title.x < number.x && Math.abs(title.x + number.x - page.width) <= 1, 'cabeçalho simétrico');
  for (const row of page.labels) {
    assert.ok(row.x >= 34 && row.x <= page.width - 34);
    assert.ok(row.y > row.size / 2 && row.y + row.size / 2 < page.height);
    if (row === title || row === number) continue;
    assert.equal(row.align, 'center', row.value);
    assert.ok(Math.abs(row.x - page.width / 2) <= 1, row.value);
  }
}

test('via de cozinha destaca a fila, o destino e o prato, sem preços ou contato', () => {
  const pages = render();
  assert.equal(pages.length, 1);
  const [page] = pages;
  checkLayout(page);
  const output = text(page);
  for (const label of ['COZINHA', '#14', ticket.requested, 'Comanda #2331', ticket.location, ticket.name,
    'Entrega · ' + ticket.delivery, '2x ' + ticket.product, ticket.notes]) assert.ok(output.includes(label), label);
  assert.doesNotMatch(output, /R\$|53[.,]16|106[.,]32|telefone privado|Pix|DEMONSTRAÇÃO|PRONTO|2ª VIA|ALTERADO/i);
  const sizeOf = prefix => page.labels.find(row => row.value.startsWith(prefix)).size;
  assert.ok(sizeOf('#14') >= 64);
  assert.ok(sizeOf(ticket.requested + ' • Comanda #' + ticket.command) >= 25);
  assert.ok(sizeOf(ticket.location) >= 40 && sizeOf(ticket.name) >= 36);
  assert.ok(sizeOf('Entrega') >= 32 && sizeOf('Obs.') >= 35);
  assert.ok(sizeOf('2x ') >= 46);
});

test('equilibra as duas linhas da observação sem perder palavras', () => {
  const [page] = render({ notes: 'Ao ponto, batata sem sal' });
  assert.deepEqual(page.labels.slice(-2).map(row => row.value), ['Obs. Ao ponto,', 'batata sem sal']);
});

test('sem a logo o pedido permanece centralizado e dispensa o espaço da imagem', () => {
  const [plain] = render({}, false, null);
  const [branded] = render();
  checkLayout(plain, false);
  assert.equal(text(plain), text(branded));
  assert.ok(plain.height < branded.height);
});

test('comanda avulsa e mesa sem nome dispensam linhas vazias e repetidas', () => {
  const [page] = render({ location: '', command: '', delivery: '', notes: '', ready: true }, true);
  checkLayout(page);
  assert.ok(page.labels.some(row => row.value === ticket.requested));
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
    checkLayout(page);
    assert.ok(text(page).includes('COZINHA ' + (index + 1) + '/' + pages.length));
    assert.match(text(page), /#14.*DEMONSTRAÇÃO • JÁ PRONTO.*2ª VIA • ALTERADO/);
    const status = page.labels.find(row => row.value.includes('DEMONSTRAÇÃO'));
    const notice = page.labels.find(row => row.value.includes('2ª VIA'));
    assert.ok(notice.size >= 30 && notice.y - notice.size / 2 > status.y + status.size / 2);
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
