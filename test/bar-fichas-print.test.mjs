import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';

const script = new vm.Script(await readFile(new URL('../adm/bar-fichas-print.js', import.meta.url), 'utf8'));
const batch = {
  number: '1234', date: '19/12/2026', time: '18:31', copy: false,
  items: [{ name: 'Heineken', quantity: 3 }, { name: 'Água mineral', quantity: 2 }],
};

function setup(billHeights, logoAvailable = true) {
  const calls = [], texts = [], positions = [], writes = [], pages = [];
  const pixels = new Uint8Array(464 * 472 * 4).fill(255);
  pixels[0] = 0;
  const ctx = {
    clearRect() {}, drawImage(img) { assert.equal(img.src, '/assets/branding/ilha-bar-logo-dark.png'); },
    fillRect() {}, beginPath() {}, roundRect() {}, stroke() {}, fill() {}, moveTo() {}, lineTo() {}, arc() {},
    fillText(value, x, y) { texts.push(value); positions.push({ value, x, y }); },
    measureText(value) { return { width: value.length * parseFloat(this.font.split(' ')[1]) * 0.6 }; },
    getImageData(x, y, w, h) { return { data: pixels.subarray(0, w * h * 4) }; },
  };
  const device = {
    vendorId: 1046, productId: 20497, opened: false,
    open() { calls.push('open'); this.opened = true; },
    selectConfiguration(value) {
      assert.equal(value, 1);
      this.configuration = { interfaces: [
        { interfaceNumber: 1, alternate: { interfaceClass: 3, endpoints: [] } },
        { interfaceNumber: 0, alternate: { interfaceClass: 7, endpoints: [
          { direction: 'in', type: 'bulk', endpointNumber: 1 },
          { direction: 'out', type: 'bulk', endpointNumber: 2 },
        ] } },
      ] };
    },
    claimInterface(id) { assert.equal(id, 0); calls.push('claim'); },
    transferOut(ep, data) {
      assert.equal(ep, 2);
      calls.push('send');
      writes.push(Buffer.from(data));
      return { status: 'ok', bytesWritten: data.byteLength };
    },
    releaseInterface(id) { assert.equal(id, 0); calls.push('release'); },
    close() { calls.push('close'); this.opened = false; },
  };
  const usb = {
    requestDevice({ filters }) {
      calls.push('select');
      assert.deepEqual(JSON.parse(JSON.stringify(filters)), [{ vendorId: 1046, productId: 20497 }]);
      return device;
    },
    addEventListener(event, listener) { this[event] = listener; },
  };
  const frame = {
    style: {}, remove() { calls.push('remove'); },
    contentDocument: {
      createElement() { return { style: {}, decode: async () => {} }; },
      head: { appendChild(style) {
        if (billHeights) { frame.pageStyle = style; return; }
        assert.match(style.textContent, /size:58mm 59mm/);
        assert.match(style.textContent, /@page ultima\{size:58mm 77mm;/);
        assert.match(style.textContent, /img:last-child\{page:ultima\}/);
      } },
      body: { appendChild(img) { pages.push(img.src); } },
    },
    contentWindow: {
      addEventListener(name, cb) { this[name] = cb; },
      print() { calls.push('dialog'); this.afterprint(); },
    },
  };
  const document = {
    createElement(tag) {
      if (tag === 'iframe') return frame;
      assert.equal(tag, 'canvas');
      return { getContext: () => ctx, toDataURL: () => 'data:image/png;base64,AA==' };
    },
    body: { appendChild() {} },
  };
  const window = { isSecureContext: true };
  if (billHeights) window.BarBill = {
    draw: () => billHeights.map(height => Object.assign(document.createElement('canvas'), { width: 464, height }))
  };
  if (billHeights) window.BarKitchenTicket = { draw: (ticket, width, demo, logo) => {
    if (logoAvailable) assert.equal(logo.src, '/assets/branding/ilha-bar-logo-dark.png');
    else assert.equal(logo, null);
    assert.equal(width, 464);
    assert.equal(ticket.number, 14);
    return window.BarBill.draw();
  } };
  class Image {
    decode() { if (!logoAvailable) throw new Error('Sem imagem'); }
  }
  script.runInNewContext({ document, window, navigator: { usb }, TextEncoder, DOMException, Image, setTimeout() {} });
  return { api: window.BarFichasPrint, device, usb, document, calls, texts, positions, writes, pages, frame };
}

test('USB da Knup envia cinco fichas em lote único com código, horário e corte manual', async () => {
  const { api, calls, texts, positions, writes } = setup();
  const printing = api.printUSB(batch, async () => calls.push('verify'));
  assert.deepEqual(calls, ['select'], 'o seletor abre no clique, antes de aguardar a validação');
  await printing;
  assert.deepEqual(calls, ['select', 'open', 'claim', 'verify', 'send', 'release', 'close']);
  assert.equal(writes.length, 1);
  const raw = writes[0].toString('latin1');
  assert.equal((raw.match(/PRINT 1,1\r\n/g) || []).length, 5);
  assert.equal((raw.match(/BITMAP 156,0,58,472,0,\x7f\xff/g) || []).length, 5);
  assert.match(raw, /^SIZE 104 mm,59 mm\r\nGAP 0 mm,0 mm/);
  assert.doesNotMatch(raw, /CUT|HEINEKEN|1234/);
  assert.equal(texts.filter(t => t === 'HEINEKEN').length, 3);
  assert.equal(texts.filter(t => t === 'ÁGUA MINERAL').length, 2);
  for (const label of ['18:31', '19/12/2026', 'PEDIDO #1234']) assert.equal(texts.filter(t => t === label).length, 5);
  assert.ok(!texts.some(t => /^\d+\/\d+$/.test(t)));
  for (const label of ['PEDIDO #1234', 'Válida somente na data impressa.', 'O Ilha Bar não se responsabiliza por perdas.']) {
    const lines = positions.filter(p => p.value === label);
    assert.equal(lines.length, 5);
    assert.ok(lines.every(p => p.x === 232 && p.y > 263 && p.y < 350));
  }
  assert.equal(texts.filter(t => t === '1 UNIDADE · LONG NECK').length, 3);
  assert.equal(texts.filter(t => t === '1 UNIDADE').length, 2);
  assert.ok(!texts.includes('2ª VIA'));
});

test('somente dispositivo e classe corretos recebem fichas, respeitando política USB', async () => {
  const { api, device, document, calls } = setup();
  document.featurePolicy = { allowsFeature: feature => feature !== 'usb' };
  assert.equal(api.supportsUSB(), false);
  await assert.rejects(api.printUSB(batch), /Chrome/);
  assert.deepEqual(calls, []);
  delete document.featurePolicy;
  device.productId = 1;
  await assert.rejects(api.printUSB(batch), /LABEL-9X20/);
  device.productId = 20497;
  device.configuration = { interfaces: [{ alternate: { interfaceClass: 8 } }] };
  await assert.rejects(api.printUSB(batch), /saída USB/);
  assert.deepEqual(calls, ['select', 'select', 'open', 'close']);
});

test('nenhum método imprime se a venda mudou antes da confirmação', async () => {
  for (const method of ['printUSB', 'printBrowser']) {
    const { api, calls } = setup();
    const stale = new Error('Venda cancelada');
    await assert.rejects(api[method](batch, async () => { throw stale; }), error => error === stale && !error.mayHavePrinted);
    assert.ok(!calls.includes('send') && !calls.includes('dialog'));
    assert.equal(calls.at(-1), method === 'printUSB' ? 'close' : 'remove');
  }
});

test('falha parcial USB avisa sobre possíveis cópias, não tenta novamente nem abre impressão alternativa', async () => {
  const { api, device, calls } = setup();
  device.transferOut = () => { calls.push('send'); return { status: 'ok', bytesWritten: 54 }; };
  await assert.rejects(api.printUSB(batch), error => error.mayHavePrinted === true);
  assert.deepEqual(calls, ['select', 'open', 'claim', 'send', 'release', 'close']);
});

test('cancelar o seletor e receber quantidades inválidas não envia dados', async () => {
  const { api, usb, calls } = setup();
  for (const quantity of [0, -2, 1.5, NaN]) {
    await assert.rejects(api.printUSB({ ...batch, items: [{ name: 'A', quantity }] }), /inteiras/);
  }
  usb.requestDevice = () => { throw new DOMException('cancel', 'NotFoundError'); };
  await assert.rejects(api.printUSB(batch), { name: 'AbortError' });
  assert.deepEqual(calls, []);
});

test('sem consulta de permissões, desconectar a Knup exige nova seleção', async () => {
  const { api, calls, usb, device } = setup();
  await api.printUSB(batch);
  await api.printUSB(batch);
  assert.equal(calls.filter(c => c === 'select').length, 1);
  usb.disconnect({ device });
  await api.printUSB(batch);
  assert.equal(calls.filter(c => c === 'select').length, 2);
});

test('diálogo separado desenha cópia com nomes extensos em páginas individuais sem usar USB', async () => {
  const { api, calls, texts, pages } = setup();
  const name = 'Filé de frango à milanesa com arroz branco e fritas';
  await api.printBrowser({ ...batch, copy: true, items: [{ name, quantity: 2 }] }, () => calls.push('verify'));
  assert.deepEqual(calls, ['verify', 'dialog', 'remove']);
  assert.equal(pages.length, 2);
  assert.equal(texts.filter(t => t === 'Válida somente na data impressa.').length, 2);
  assert.equal(texts.filter(t => t === '2ª VIA').length, 2);
  assert.ok(texts.join(' ').includes(name.toLocaleUpperCase('pt-BR')));
});

test('demonstração fica identificada em toda unidade, mesmo em segunda via', async () => {
  for (const method of ['printUSB', 'printBrowser']) {
    const { api, texts } = setup();
    await api[method]({ ...batch, copy: true, demo: true });
    assert.equal(texts.filter(t => t === 'TESTE • SEM VALOR DE TROCA').length, 5);
    assert.equal(texts.filter(t => t === '1 UNIDADE · LONG NECK').length, 3);
    assert.ok(!texts.includes('Válida somente na data impressa.'));
    assert.equal(texts.filter(t => t === '2ª VIA').length, 5);
  }
});

test('avança 18 mm apenas após a última ficha, inclusive no limite de transferência USB', async () => {
  for (const [quantity, chunks] of [[1, [1]], [128, [128]], [129, [128, 1]]]) {
    const { api, writes, texts } = setup();
    await api.printUSB({ ...batch, items: [{name: 'Água', quantity}] });
    assert.deepEqual(writes.map(data => data.toString('latin1').split('PRINT 1,1').length - 1), chunks);
    const raw = Buffer.concat(writes).toString('latin1');
    assert.equal(raw.split('FEED ').length - 1, 1);
    assert.ok(raw.endsWith('PRINT 1,1\r\nFEED 144\r\n'));
    assert.equal(texts.filter(t => t === 'PEDIDO #1234').length, quantity);
    assert.ok(!texts.some(t => /^\d+\/\d+$/.test(t)));
  }
});

test('cada ficha separa o nome da apresentação, prioriza a venda e não imprime notas livres', async () => {
  const cases = [
    ['Corona', 'Long neck gelada', 'Cervejas', 'CORONA', 'LONG NECK'],
    ['Corona', '330 ml', 'Cervejas', 'CORONA', 'LONG NECK 330 ML'],
    ['Heineken 600 ml', 'Long neck gelada', 'Cervejas', 'HEINEKEN', '600 ML'],
    ['Água mineral', 'Garrafa 500 ml, gelada', 'Águas', 'ÁGUA MINERAL', 'GARRAFA 500 ML'],
    ['Petisco', '0,500kg', 'Porções', 'PETISCO', '0,500 KG'],
    ['Michelob Ultra', '', 'Cervejas', 'MICHELOB ULTRA', 'LONG NECK'],
    ['Heineken 600 ml', 'Long neck gelada 330ml', 'Cervejas', 'HEINEKEN', '600 ML'],
    ['Corona Lata 350 ml', 'Long neck gelada', 'Cervejas', 'CORONA', 'LATA 350 ML'],
    ['Coca-Cola Zero lata 350 ml', 'Lata gelada 350 ml', 'Refrigerantes', 'COCA-COLA ZERO', 'LATA 350 ML'],
    ['Água com gás 500 ml', 'Garrafa gelada 500 ml', 'Águas', 'ÁGUA COM GÁS', 'GARRAFA 500 ML'],
    ['Suco Laranja', '300Ml', 'Bebidas', 'SUCO LARANJA', '300 ML'],
    ['Gin (Dose)', '', 'Bebidas', 'GIN', 'DOSE'],
    ['WE MIX', '', 'Bebidas', 'WE MIX', 'BEBIDA'],
    ['Coxinha', 'Receita especial do chef', 'Lanches', 'COXINHA', 'LANCHE'],
    ['Limonada', 'Receita da casa', '', 'LIMONADA', ''],
  ];
  for (const method of ['printUSB', 'printBrowser']) {
    const { api, positions, texts } = setup();
    await api[method]({ ...batch, copy: true, items: cases.map(([name, description, category]) =>
      ({ name, description, category, quantity: 1 })) });
    assert.deepEqual(positions.filter(p => p.y === 175).map(p => p.value), cases.map(c => c[3]));
    assert.deepEqual(positions.filter(p => p.y === 236 && p.x === 232).map(p => p.value),
      cases.map(c => c[4] ? '1 UNIDADE · ' + c[4] : '1 UNIDADE'));
    assert.ok(!texts.join(' ').toUpperCase().includes('RECEITA'));
    assert.equal(texts.filter(t => t === '2ª VIA').length, cases.length);
  }
});

test('a Knup autorizada é reconhecida após recarregar sem abrir USB até o clique', async () => {
  const { api, calls, device, usb } = setup();
  usb.getDevices = async () => [{ vendorId: 1, productId: 20497 }, device, { vendorId: 1046, productId: 2 }];
  await api.prepareUSB();
  assert.deepEqual(calls, []);
  await api.printUSB(batch, () => calls.push('verify'));
  assert.deepEqual(calls, ['open', 'claim', 'verify', 'send', 'release', 'close']);
  await api.printUSB(batch);
  assert.equal(calls.filter(c => c === 'send').length, 2);
  assert.ok(!calls.includes('select'));
  const reload = setup();
  reload.usb.getDevices = async () => [reload.device];
  await reload.api.printUSB(batch);
  assert.deepEqual(reload.calls, ['open', 'claim', 'send', 'release', 'close']);
});

test('sem Knup única disponível, o seletor USB abre dentro do clique e apenas uma vez', async () => {
  for (const scenario of ['nenhuma', 'outra', 'duas', 'erro']) {
    const { api, calls, device, usb } = setup();
    usb.getDevices = async () => {
      if (scenario === 'erro') throw new Error('Consulta indisponível');
      if (scenario === 'outra') return [{ ...device, productId: 3 }];
      if (scenario === 'duas') return [device, { ...device }];
      return [];
    };
    await api.prepareUSB();
    assert.deepEqual(calls, []);
    const printing = api.printUSB(batch);
    assert.deepEqual(calls, ['select']);
    await printing;
    await api.prepareUSB();
    await api.printUSB(batch);
    assert.equal(calls.filter(c => c === 'select').length, 1);
  }
});

test('mudanças na conexão invalidam a escolha anterior e só o clique imprime', async () => {
  const { api, calls, device, usb } = setup();
  const second = { ...device };
  let devices = [device];
  usb.getDevices = async () => devices;
  await api.prepareUSB();
  devices = [device, second];
  usb.connect({ device: second });
  assert.deepEqual(calls, []);
  await api.printUSB(batch);
  assert.equal(calls[0], 'select');
  usb.disconnect({ device });
  devices = [device];
  usb.connect({ device });
  assert.equal(calls.filter(c => c === 'send').length, 1);
  await api.printUSB(batch);
  assert.equal(calls.filter(c => c === 'send').length, 2);
  assert.equal(calls.filter(c => c === 'select').length, 1);
});

test('consulta lenta não substitui a escolha manual e não atrasa o seletor do clique', async () => {
  const { api, calls, device, usb } = setup();
  let finish;
  usb.getDevices = () => new Promise(resolve => { finish = resolve; });
  const waiting = api.prepareUSB();
  const printing = api.printUSB(batch);
  assert.deepEqual(calls, ['select']);
  finish([{ ...device, open() { throw new Error('Resultado atrasado'); } }]);
  await waiting;
  await printing;
  await api.printUSB(batch);
  assert.equal(calls.filter(c => c === 'send').length, 2);
});

test('acesso USB negado não consulta dispositivos e falha de driver não reenvia pelo sistema', async () => {
  const { api, document, calls, device, usb } = setup();
  usb.getDevices = async () => { calls.push('lookup'); return [device]; };
  document.permissionsPolicy = { allowsFeature: () => false };
  await api.prepareUSB();
  await assert.rejects(api.printUSB(batch), /Chrome/);
  assert.deepEqual(calls, []);
  delete document.permissionsPolicy;
  device.open = () => { throw new DOMException('Access denied', 'SecurityError'); };
  await api.prepareUSB();
  await assert.rejects(api.printUSB(batch), /Outra impressora/);
  assert.deepEqual(calls, ['lookup']);
});

test('conta e fichas compartilham a Knup, com altura real por trecho e avanço só no fim', async () => {
  const { api, calls, writes } = setup([424, 288]);
  await api.printUSB({ ...batch, items: [{ name: 'Café', quantity: 1 }] });
  await api.printBill({}, false, () => calls.push('verify'), true);
  assert.equal(calls.filter(c => c === 'select').length, 1);
  assert.deepEqual(calls.slice(-7), ['open', 'claim', 'verify', 'send', 'send', 'release', 'close']);
  assert.equal(writes.length, 3);
  assert.match(writes[1].toString('latin1'), /^SIZE 104 mm,53 mm[\s\S]*BITMAP 156,0,58,424,0,[\s\S]*PRINT 1,1\r\n$/);
  assert.match(writes[2].toString('latin1'), /^SIZE 104 mm,36 mm[\s\S]*BITMAP 156,0,58,288,0,[\s\S]*PRINT 1,1\r\nFEED 144\r\n$/);
});

test('a impressão do sistema respeita os 58 mm e a conta alterada não sai em nenhuma via', async () => {
  const { api, calls, frame, writes } = setup([424]);
  await api.printBill({}, false, () => calls.push('verify'), false);
  assert.deepEqual(calls, ['verify', 'dialog', 'remove']);
  assert.match(frame.pageStyle.textContent, /size:58mm 71mm/);
  for (const useUSB of [true, false]) {
    await assert.rejects(api.printBill({}, false, () => { throw new Error('Conta alterada'); }, useUSB), /Conta alterada/);
  }
  assert.equal(writes.length, 0);
  assert.equal(calls.filter(c => c === 'dialog').length, 1);
});

test('pedido da cozinha imprime uma via de altura variável por cartão e só após conferir a fila', async () => {
  const { api, calls, frame, writes } = setup([336]);
  const ticket = { number: 14, quantity: '2' };
  await api.printKitchen(ticket, false, () => calls.push('verify'), true);
  assert.deepEqual(calls, ['select', 'open', 'claim', 'verify', 'send', 'release', 'close']);
  assert.equal(writes.length, 1);
  assert.match(writes[0].toString('latin1'), /^SIZE 104 mm,42 mm[\s\S]*PRINT 1,1\r\nFEED 240\r\n$/);
  await api.printKitchen(ticket, false, () => calls.push('verify'), false);
  assert.equal(frame.title, 'Pedido da cozinha #14');
  assert.match(frame.pageStyle.textContent, /size:58mm 72mm/);
  for (const usb of [true, false]) {
    await assert.rejects(api.printKitchen(ticket, false, () => { throw new Error('Pedido alterado'); }, usb), /Pedido alterado/);
  }
  assert.equal(writes.length, 1);
  assert.equal(calls.filter(c => c === 'dialog').length, 1);
});

test('falha na logo mantém o pedido de cozinha disponível sem duplicar a impressão', async () => {
  const { api, calls, writes } = setup([336], false);
  await api.printKitchen({ number: 14 }, false, () => calls.push('verify'), true);
  assert.equal(writes.length, 1);
  assert.deepEqual(calls, ['select', 'open', 'claim', 'verify', 'send', 'release', 'close']);
});

test('avança 30 mm só no último trecho da cozinha e preserva os 18 mm da conta seguinte', async () => {
  const { api, frame, writes } = setup([424, 288]);
  for (const [print, dots, lastMm] of [[api.printKitchen, 240, 66], [api.printBill, 144, 54]]) {
    const start = writes.length;
    await print({ number: 14 }, false, undefined, true);
    assert.equal(writes.length, start + 2);
    assert.doesNotMatch(writes[start].toString('latin1'), /FEED /);
    const last = writes[start + 1].toString('latin1');
    assert.equal(last.split('FEED ').length - 1, 1);
    assert.ok(last.endsWith('PRINT 1,1\r\nFEED ' + dots + '\r\n'));
    await print({ number: 14 }, false, undefined, false);
    const sizes = [...frame.pageStyle.textContent.matchAll(/size:58mm (\d+)mm/g)].map(match => Number(match[1]));
    assert.deepEqual(sizes, [53, lastMm]);
  }
});
