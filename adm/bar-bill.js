/* Conta para conferência em bobina de 58 mm, sem dados de contato ou notas internas. */
(() => {
  'use strict';

  const amount = cents => (cents / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const clean = value => String(value || '').replace(/\s+/g, ' ').trim();
  function cents(value) {
    const n = Math.round(value * 100);
    if (!Number.isSafeInteger(n) || n < 0) throw new Error('Confira os valores da conta.');
    return n;
  }

  // Só os dados que afetam a conta são comparados antes de enviar o papel.
  // A ordem de chegada das linhas pode mudar em uma atualização do caixa.
  function snapshot(order, items, customer, received, service, discount) {
    if (!order?.id || order.source === 'BALCAO' || order.paymentStatus === 'CANCELADO' || !['ABERTA', 'EM_PREPARO', 'PRONTA', 'FECHADA'].includes(order.status)) {
      throw new Error('Esta comanda não está disponível para impressão.');
    }
    const groups = new Map();
    for (const item of items) {
      if (item.orderId !== order.id || item.status === 'CANCELADO') continue;
      const name = clean(item.productName);
      const unit = cents(item.unitPrice);
      if (!name || !Number.isFinite(item.quantity) || item.quantity <= 0 || Math.round(item.quantity * 1000) / 1000 !== item.quantity) throw new Error('Confira os itens da comanda.');
      const share = Boolean(item.splitGroupId || item.billingOnly);
      const key = JSON.stringify([name, unit, share]);
      if (!groups.has(key)) groups.set(key, { name, unit, share, quantity: 0 });
      const line = groups.get(key);
      line.quantity = Math.round((line.quantity + item.quantity) * 1000) / 1000;
    }
    if (!groups.size) throw new Error('Não há itens ativos para imprimir.');
    const lines = Array.from(groups.values());
    const subtotal = Math.round(lines.reduce((sum, line) => sum + line.unit * Math.round(line.quantity * 1000), 0) / 1000);
    service = cents(service);
    discount = cents(discount);
    const total = subtotal + service - discount;
    if (!Number.isSafeInteger(total) || total < 0) throw new Error('Confira o desconto e o adicional da conta.');
    const paid = order.paymentStatus === 'PAGO';
    received = cents(received);
    if ((order.paymentStatus === 'PARCIAL' && !received) || received > total || (paid && received !== total)) {
      throw new Error('Confira o valor recebido e atualize a comanda.');
    }
    const number = String(order.commandNumber || order.id.slice(-6));
    const table = clean(order.tableName || (order.tableId && customer.location));
    const location = table || (order.publicAccessId ? clean(customer.location) : '');
    const name = clean(customer.names[0] || (!location && order.customerName));
    return {
      id: order.id, number, name, location, tableId: order.tableId, cardId: order.publicAccessId,
      status: order.status, paymentStatus: order.paymentStatus, paid, lines, subtotal, service, discount, total, received,
      savedService: cents(order.serviceCharge || 0), savedDiscount: cents(order.discount || 0)
    };
  }

  function sameBill(a, b) {
    const comparable = bill => JSON.stringify({ ...bill, lines: bill.lines.map(line => JSON.stringify(line)).sort() });
    return comparable(a) === comparable(b);
  }

  function draw(bill, logo, width, demo, date = new Date()) {
    const timeZone = 'America/Sao_Paulo';
    const when = date.toLocaleDateString('pt-BR', { timeZone }) + '  ' +
      date.toLocaleTimeString('pt-BR', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    const left = 34, right = width - left, span = right - left;
    const font = (size, weight = 700) => weight + ' ' + size + 'px Arial, sans-serif';
    const measure = document.createElement('canvas').getContext('2d');
    if (!measure) throw new Error('O navegador não conseguiu montar a conta.');
    const wrap = (label, size, limit, tolerance = 1.10) => {
      measure.font = font(size);
      // Pequeno ajuste horizontal evita quebrar a unidade da embalagem.
      if (measure.measureText(label).width <= limit * tolerance) return [label];
      const result = [];
      let line = '';
      for (const word of label.replace(/(\d) (ml|kg|l|g)\b/gi, '$1\u00a0$2').split(' ')) {
        const next = line ? line + ' ' + word : word;
        if (line && measure.measureText(next).width > limit) {
          result.push(line);
          line = word;
        } else line = next;
      }
      result.push(line);
      return result;
    };

    // Manter cada produto com seu valor. Contas extensas continuam em outro
    // segmento da bobina, sem avanço adicional no meio da conta.
    const title = bill.name || bill.location || 'Comanda #' + bill.number;
    const nameSize = 30, productSize = 24, productWidth = span - 138;
    const titleTop = 138, nameStep = 34, locationStep = 27, columnsStep = 37;
    const productStep = 28, summaryStep = 30;
    const names = wrap(title, nameSize, span);
    const location = bill.name && bill.location && bill.name !== bill.location ? bill.location : '';
    const header = titleTop + nameStep * names.length + (location ? locationStep : 0) + columnsStep;
    const adjusted = bill.discount > 0 || bill.service > 0;
    const summary = [];
    if (adjusted) summary.push(['Subtotal', bill.subtotal]);
    if (bill.service) summary.push(['Adicional', bill.service]);
    if (bill.discount) summary.push(['Desconto', -bill.discount]);
    const partial = !bill.paid && bill.received > 0;
    if (partial) summary.push(['Total da conta', bill.total], ['Já recebido', bill.received]);
    const footer = summary.length * summaryStep + 122;
    const segments = [{ rows: [], height: header }];
    for (const line of bill.lines) {
      const label = line.name + (line.share ? ' (cota)' : '');
      const parts = wrap(label, productSize, productWidth, 1.20);
      const h = parts.length * productStep + 7;
      if (header + h + footer > 1440) throw new Error('Nome muito longo para a bobina. Confira a comanda.');
      let segment = segments.at(-1);
      if (segment.rows.length && segment.height + h + footer > 1440) {
        segment = { rows: [], height: header };
        segments.push(segment);
      }
      segment.rows.push({ parts, h, quantity: line.quantity.toLocaleString('pt-BR'), value: amount(line.quantity * line.unit) });
      segment.height += h;
    }
    return segments.map((segment, index) => {
      const last = index === segments.length - 1;
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = Math.ceil((segment.height + (last ? footer : 33)) / 8) * 8;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(logo, (width - 244) / 2, 12, 244, 84);
      ctx.globalCompositeOperation = 'source-in';
      ctx.fillStyle = 'black';
      ctx.fillRect(0, 0, width, canvas.height);
      ctx.globalCompositeOperation = 'destination-over';
      ctx.fillStyle = 'white';
      ctx.fillRect(0, 0, width, canvas.height);
      ctx.globalCompositeOperation = 'source-over';
      ctx.fillStyle = 'black';
      ctx.textBaseline = 'middle';
      function text(value, x, y, size, align, limit, weight) {
        ctx.font = font(size, weight);
        ctx.textAlign = align;
        ctx.fillText(value, x, y, limit);
      }
      const rule = y => ctx.fillRect(left, y, span, 2);
      const page = segments.length > 1 ? '  ' + (index + 1) + '/' + segments.length : '';
      text('CONTA #' + bill.number + page, left, 115, 22, 'left', span - 199);
      text(when, right, 115, 21, 'right', 190);
      rule(132);
      let y = titleTop;
      for (const name of names) {
        text(name, width / 2, y + 16, nameSize, 'center', span);
        y += nameStep;
      }
      if (location) {
        text(location, width / 2, y + 12, 23, 'center', span);
        y += locationStep;
      }
      text('QTD', left, y + 16, 18, 'left', 42);
      text('PRODUTO', left + 49, y + 16, 18, 'left', 150);
      text('VALOR (R$)', right, y + 16, 18, 'right', 110);
      rule(y + 30);
      y += columnsStep;
      for (const row of segment.rows) {
        text(row.quantity + 'x', left, y + 14, 24, 'left', 42);
        row.parts.forEach((part, i) => text(part, left + 49, y + 14 + i * productStep, productSize, 'left', productWidth));
        text(row.value, right, y + 14, 26, 'right', 84);
        y += row.h;
      }
      rule(y + 2);
      if (!last) {
        text('Continua', right, y + 19, 18, 'right', 140);
        return canvas;
      }
      for (const [key, value] of summary) {
        text(key, left, y + 19, 23, 'left', 210);
        text(amount(value), right, y + 19, 23, 'right', 176);
        y += summaryStep;
      }
      const label = bill.paid ? 'TOTAL PAGO' : partial ? 'A PAGAR' : 'TOTAL';
      text(label, width / 2, y + 24, 23, 'center', span);
      text('R$ ' + amount(partial ? bill.total - bill.received : bill.total), width / 2, y + 63, 50, 'center', span);
      text(demo ? 'DEMONSTRAÇÃO • SEM VALOR' : 'Conferência • Sem valor fiscal', width / 2, y + 104, 18, 'center', span);
      return canvas;
    });
  }

  window.BarBill = { snapshot, sameBill, draw };
})();
