/* Fichas, contas e pedidos da cozinha do Ilha Bar. Um único desenho para a Knup via USB e o diálogo do sistema. */
(() => {
  'use strict';

  // KP-IM600 a 8 pontos/mm. A bobina do caixa fica 3,5 mm à esquerda do centro nominal.
  const dotsPerMm = 8, width = 58 * dotsPerMm, height = 59 * dotsPerMm;
  const knupLeft = (104 * dotsPerMm - width) / 2 - 28;
  const defaultFeedMm = 18, kitchenFeedMm = 30;
  const printer = { vendorId: 1046, productId: 20497 };
  let selected, discovery, watchingUSB = false;

  function supportsUSB() {
    const policy = document.permissionsPolicy || document.featurePolicy;
    return Boolean(window.isSecureContext && policy?.allowsFeature?.('usb') !== false && navigator.usb?.requestDevice);
  }

  function isKnup(device) {
    return device?.vendorId === printer.vendorId && device.productId === printer.productId;
  }

  function watchUSB() {
    if (watchingUSB) return;
    navigator.usb.addEventListener?.('disconnect', ({ device }) => {
      if (isKnup(device)) discovery = null;
      if (selected === device) selected = null;
    });
    navigator.usb.addEventListener?.('connect', ({ device }) => {
      // Uma segunda Knup torna ambígua a seleção automática anterior.
      if (isKnup(device)) discovery = selected = null;
    });
    watchingUSB = true;
  }

  // Consultar só as permissões existentes ao abrir o diálogo, sem abrir o USB.
  async function prepareUSB() {
    if (!supportsUSB() || selected || !navigator.usb.getDevices) return;
    watchUSB();
    const scan = {};
    discovery = scan;
    try {
      const matching = (await navigator.usb.getDevices()).filter(isKnup);
      // Uma conexão, desconexão ou novo diálogo invalida a consulta anterior.
      if (matching.length === 1) scan.device = matching[0];
    } catch {
      // Se a consulta falhar, o operador ainda pode escolher no clique.
    }
  }

  function unitCount(batch) {
    if (!batch?.number || !batch.date || !batch.time || !Array.isArray(batch.items) || !batch.items.length) {
      throw new Error('Faltam dados da venda para imprimir as fichas.');
    }
    let total = 0;
    for (const item of batch.items) {
      if (!item?.name?.trim() || !Number.isSafeInteger(item.quantity) || item.quantity < 1 || !Number.isSafeInteger(total + item.quantity)) {
        throw new Error('Confira os produtos e as quantidades inteiras da venda.');
      }
      total += item.quantity;
    }
    return total;
  }

  const categories = new Map([
    ['BEBIDAS', 'BEBIDA'], ['CERVEJAS', 'CERVEJA'], ['REFRIGERANTES', 'REFRIGERANTE'],
    ['ÁGUAS', 'ÁGUA'], ['PORÇÕES', 'PORÇÃO'], ['LANCHES', 'LANCHE'], ['DOCES', 'DOCE'],
    ['COMIDA', 'COMIDA'], ['REFEIÇÃO', 'REFEIÇÃO'], ['BEACH', 'BEACH TENNIS']
  ]);

  function splitPresentation(value) {
    let name = (value || '').trim().toLocaleUpperCase('pt-BR').replace(/\s+/g, ' ');
    const size = name.match(/(?:^|[ (])(\d+(?:[,.]\d+)?)\s*(ML|L|KG|G)\)?$/);
    if (size) name = name.slice(0, size.index).trim();
    const pack = name.match(/(?:^|[ (])(LONG[ -]?NECK|GARRAFA|LATA|PET|DOSE|COPO|PACOTE|PORÇÃO|TAÇA)\)?$/);
    if (pack) name = name.slice(0, pack.index).trim();
    return {
      name: name.replace(/\s+[-–·]$/, ''),
      pack: pack?.[1].replace(/^LONG[ -]?NECK$/, 'LONG NECK'),
      size: size && size[1] + ' ' + size[2]
    };
  }

  function ticketLabels(item) {
    const sold = splitPresentation(item.name);
    // Usar só a embalagem ou medida reconhecida, nunca imprimir a descrição livre.
    const info = splitPresentation(item.description?.replace(/\bgelad[ao]\b/gi, ' ').replace(/[,.](?!\d)/g, ' '));
    const compatible = (!sold.pack || !info.pack || sold.pack === info.pack)
      && (!sold.size || !info.size || sold.size === info.size);
    const size = sold.size || (compatible && info.size);
    let pack = sold.pack || (compatible && (!sold.size || sold.size === info.size) && info.pack);
    // Só usar o padrão das cervejas do Ilha se o pedido não indicar outro formato.
    if (!pack && (!size || size === '330 ML') && /^(CORONA|HEINEKEN|MICHELOB ULTRA|STELLA GOLD)$/.test(sold.name)) {
      pack = 'LONG NECK';
    }
    let detail = [pack, size].filter(Boolean).join(' ');
    if (!detail) detail = categories.get(item.category?.toLocaleUpperCase('pt-BR'));
    const name = sold.name || item.name.trim().toLocaleUpperCase('pt-BR');
    return { name, unit: detail && !name.includes(detail) ? '1 UNIDADE · ' + detail : '1 UNIDADE' };
  }

  async function loadLogo() {
    const logo = new Image();
    logo.src = '/assets/branding/ilha-bar-logo-dark.png';
    try { await logo.decode(); }
    catch { throw new Error('Não foi possível carregar a logo do Ilha Bar. Confira a conexão.'); }
    return logo;
  }

  async function renderer(batch) {
    const logo = await loadLogo();
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('O navegador não conseguiu gerar as fichas.');
    ctx.imageSmoothingQuality = 'high';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    function text(value, y, size, x = 232, limit = 358) {
      ctx.font = '900 ' + size + 'px "Arial Black", Arial, sans-serif';
      ctx.fillText(value, x, y, limit);
    }

    function product(name) {
      // Ajustar nomes maiores em até três linhas mantendo a descrição das variações.
      const words = name.trim().toLocaleUpperCase('pt-BR').split(/\s+/);
      let lines, size;
      for (size of [59, 49, 41, 34, 29, 24]) {
        ctx.font = '900 ' + size + 'px "Arial Black", Arial, sans-serif';
        lines = [''];
        for (const word of words) {
          const i = lines.length - 1;
          const next = lines[i] ? lines[i] + ' ' + word : word;
          if (lines[i] && ctx.measureText(next).width > 358) lines.push(word);
          else lines[i] = next;
        }
        if (lines.length * (size + 3) <= 86 && lines.every(line => ctx.measureText(line).width <= 358)) break;
      }
      if (lines.length > 3) lines = [lines[0], lines[1], lines.slice(2).join(' ')];
      lines.forEach((line, i) => text(line, 175 + (i - (lines.length - 1) / 2) * (size + 3), size));
    }

    return function draw({ name, unit }) {
      // Apenas a máscara da marca vai para o papel. O verde também sai em preto.
      ctx.clearRect(0, 0, width, height);
      ctx.drawImage(logo, 56, 39, 210, 72);
      ctx.globalCompositeOperation = 'source-in';
      ctx.fillStyle = 'black';
      ctx.fillRect(0, 0, width, height);
      ctx.globalCompositeOperation = 'destination-over';
      ctx.fillStyle = 'white';
      ctx.fillRect(0, 0, width, height);
      ctx.globalCompositeOperation = 'source-over';
      ctx.fillStyle = 'black';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.roundRect(36, 24, 392, 334, 15);
      ctx.stroke();
      ctx.fillRect(281, 42, 2, 67);
      text(batch.time, 62, 33, 354, 128);
      text(batch.date, 98, 20, 354, 128);
      ctx.fillRect(36, 124, 392, 3);
      product(name);
      text(unit, 236, 22);
      for (let x = 46; x < 416; x += 16) ctx.fillRect(x, 263, 8, 2);
      text('PEDIDO #' + batch.number, 286, 25, batch.copy ? 177 : 232, batch.copy ? 230 : 358);
      if (batch.copy) {
        ctx.fillRect(302, 271, 100, 30);
        ctx.fillStyle = 'white';
        text('2ª VIA', 287, 21, 352, 90);
        ctx.fillStyle = 'black';
      }
      if (batch.demo) {
        ctx.fillRect(46, 306, 372, 42);
        ctx.fillStyle = 'white';
        text('TESTE • SEM VALOR DE TROCA', 328, 22);
        ctx.fillStyle = 'black';
      } else {
        ctx.font = '700 17px Arial, sans-serif';
        ctx.fillText('Válida somente na data impressa.', width / 2, 317, 358);
        ctx.fillText('O Ilha Bar não se responsabiliza por perdas.', width / 2, 338, 358);
      }
      // Espaço livre e marca de destaque manual. A impressora do caixa não corta.
      ctx.lineWidth = 2;
      for (const y of [403, 417]) {
        ctx.beginPath();
        ctx.arc(38, y, 5, 0, 2 * Math.PI);
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.moveTo(42, 405); ctx.lineTo(65, 419);
      ctx.moveTo(42, 415); ctx.lineTo(65, 401);
      ctx.stroke();
      for (let x = 76; x < 426; x += 20) ctx.fillRect(x, 409, 10, 2);
      return canvas;
    };
  }

  function* tickets(batch, draw) {
    for (const item of batch.items) {
      const labels = ticketLabels(item);
      for (let i = 0; i < item.quantity; i++) yield draw(labels);
    }
  }

  function ticketJob(batch) {
    const total = unitCount(batch);
    return async () => ({ total, pages: tickets(batch, await renderer(batch)), feedMm: defaultFeedMm });
  }

  async function send(device, endpoint, { pages, total, variableHeight, feedMm }) {
    const encode = new TextEncoder();
    const footer = encode.encode('\r\nPRINT 1,1\r\n');
    const feed = encode.encode('FEED ' + feedMm * dotsPerMm + '\r\n');
    // As fichas têm tamanho fixo e seguem em lotes. Contas e pedidos têm altura variável.
    const capacity = variableHeight ? 1 : Math.min(128, total);
    let buffer, offset = 0, count = 0, started = false, header;
    try {
      for (const canvas of pages) {
        const dots = canvas.height;
        if (!buffer || variableHeight) {
          header = encode.encode('SIZE 104 mm,' + (dots / dotsPerMm) + ' mm\r\nGAP 0 mm,0 mm\r\nDIRECTION 1\r\nREFERENCE 0,0\r\nCLS\r\nBITMAP ' + knupLeft + ',0,' + (width / 8) + ',' + dots + ',0,');
          buffer = new Uint8Array((header.length + (width / 8) * dots + footer.length) * capacity + feed.length);
        }
        const pixels = canvas.getContext('2d').getImageData(0, 0, width, dots).data;
        buffer.set(header, offset);
        offset += header.length;
        // TSPL recebe oito pixels por byte, bit mais significativo primeiro. 1 = branco.
        for (let i = 0; i < pixels.length;) {
          let byte = 0;
          for (let bit = 7; bit >= 0; bit--, i += 4) {
            if (pixels[i] > 154) byte |= 1 << bit;
          }
          buffer[offset++] = byte;
        }
        buffer.set(footer, offset);
        offset += footer.length;
        // Somente após o último PRINT do pedido, mesmo quando há várias transferências.
        if (++count === total) {
          buffer.set(feed, offset);
          offset += feed.length;
        }
        if (count === total || count % capacity === 0) {
          started = true;
          const result = await device.transferOut(endpoint, buffer.subarray(0, offset));
          if (result.status !== 'ok' || result.bytesWritten !== offset) throw new Error('Envio incompleto.');
          offset = 0;
        }
      }
    } catch (error) {
      if (!started) throw error;
      const failure = new Error(variableHeight ? 'Envio interrompido. Confira se o papel saiu antes de imprimir novamente.'
        : 'Envio interrompido. Confira quais fichas saíram antes de reimprimir.');
      failure.mayHavePrinted = true;
      throw failure;
    }
  }

  function usbUnavailable(message) {
    return Object.assign(new Error(message), { usbUnavailable: true });
  }

  async function printOnKnup(createJob, verifySale) {
    if (!supportsUSB()) throw new Error('Use o Chrome no computador ou a opção de impressão do sistema.');
    watchUSB();
    if (!selected) {
      if (!discovery && navigator.usb.getDevices) await prepareUSB();
      selected = discovery?.device;
      discovery = null;
    }
    if (!selected) {
      // Sem escolha inequívoca, preserve o clique antes de carregar a logo ou validar.
      try { selected = await navigator.usb.requestDevice({ filters: [printer] }); }
      catch (error) {
        if (error.name === 'NotFoundError') throw new DOMException('Seleção de impressora cancelada.', 'AbortError');
        throw usbUnavailable('Confira a permissão USB da Knup ou use “Outra impressora” com o driver do sistema.');
      }
    }
    const device = selected;
    let claimed, checkingSale = false;
    try {
      if (!isKnup(device)) {
        throw new Error('Selecione a impressora Knup LABEL-9X20.');
      }
      const job = await createJob();
      await device.open();
      if (!device.configuration) await device.selectConfiguration(1);
      const iface = device.configuration.interfaces.find(entry => entry.alternate.interfaceClass === 7);
      const endpoint = iface?.alternate.endpoints.find(e => e.direction === 'out' && e.type === 'bulk');
      if (!endpoint) throw usbUnavailable('A impressora não tem a saída USB esperada para a Knup. Tente “Outra impressora”.');
      await device.claimInterface(iface.interfaceNumber);
      claimed = iface.interfaceNumber;
      if (verifySale) {
        checkingSale = true;
        await verifySale();
        checkingSale = false;
      }
      await send(device, endpoint.endpointNumber, job);
    } catch (error) {
      selected = null;
      if (checkingSale || error.mayHavePrinted || error.name === 'Error') throw error;
      throw usbUnavailable('Knup indisponível. Confira o cabo USB ou use “Outra impressora” com o driver do sistema.');
    } finally {
      try {
        if (claimed !== undefined) await device.releaseInterface(claimed);
      } catch { selected = null; }
      try { if (device.opened) await device.close(); }
      catch { selected = null; }
    }
  }

  async function printInBrowser(createJob, verifySale) {
    const { pages, title, variableHeight, feedMm } = await createJob();
    const frame = document.createElement('iframe');
    frame.title = title || 'Fichas do Ilha Bar';
    frame.style.cssText = 'position:fixed;left:-10000px;top:0;width:58mm;height:59mm;border:0';
    document.body.appendChild(frame);
    let checkingSale = false;
    try {
      const doc = frame.contentDocument;
      const style = doc.createElement('style');
      style.textContent = variableHeight
        ? 'body{margin:0}img{display:block;width:58mm;break-inside:avoid}img+img{break-before:page}'
        : '@page{size:58mm 59mm;margin:0}@page ultima{size:58mm ' + (59 + feedMm) + 'mm;margin:0}' +
        'body{margin:0}img{display:block;width:58mm;height:59mm;break-inside:avoid}img+img{break-before:page}img:last-child{page:ultima}';
      doc.head.appendChild(style);
      let index = 0;
      for (const canvas of pages) {
        const img = doc.createElement('img');
        if (variableHeight) {
          const mm = canvas.height / dotsPerMm;
          const page = 'conta' + index;
          const tail = ++index === pages.length ? feedMm : 0;
          style.textContent += '@page ' + page + '{size:58mm ' + (mm + tail) + 'mm;margin:0}';
          img.style.cssText = 'page:' + page + ';height:' + mm + 'mm';
        }
        img.src = canvas.toDataURL('image/png');
        doc.body.appendChild(img);
        await img.decode();
      }
      if (verifySale) {
        checkingSale = true;
        await verifySale();
        checkingSale = false;
      }
      const cleanup = () => frame.remove();
      frame.contentWindow.addEventListener('afterprint', cleanup, { once: true });
      frame.contentWindow.print();
      setTimeout(cleanup, 120000);
    } catch (error) {
      frame.remove();
      if (checkingSale) throw error;
      throw new Error('Não foi possível abrir a impressão do sistema.');
    }
  }

  async function printUSB(batch, verifySale) {
    return printOnKnup(ticketJob(batch), verifySale);
  }

  async function printBrowser(batch, verifySale) {
    return printInBrowser(ticketJob(batch), verifySale);
  }

  function printSlip(title, draw, verify, useUSB, feedMm = defaultFeedMm) {
    const print = useUSB ? printOnKnup : printInBrowser;
    return print(async () => {
      const pages = await draw();
      return { pages, total: pages.length, title, variableHeight: true, feedMm };
    }, verify);
  }

  function printBill(bill, demo, verify, useUSB) {
    return printSlip('Conta do Ilha Bar', async () => window.BarBill.draw(bill, await loadLogo(), width, demo), verify, useUSB);
  }

  function printKitchen(ticket, demo, verify, useUSB) {
    return printSlip('Pedido da cozinha #' + ticket.number, async () => {
      // A cozinha ainda precisa receber o pedido se a imagem estiver indisponível.
      const logo = await loadLogo().catch(() => null);
      return window.BarKitchenTicket.draw(ticket, width, demo, logo);
    }, verify, useUSB, kitchenFeedMm);
  }

  window.BarFichasPrint = { supportsUSB, prepareUSB, printUSB, printBrowser, printBill, printKitchen };
})();
