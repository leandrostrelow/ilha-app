/* Uma via de produção por item da fila, em bobina de 58 mm. */
(() => {
  'use strict';

  const clean = value => String(value ?? '').replace(/\s+/g, ' ').trim();
  const font = size => '700 ' + size + 'px Arial, sans-serif';

  function wrap(ctx, text, size, span) {
    ctx.font = font(size);
    const fits = value => ctx.measureText(value).width <= span;
    const lines = [];
    let line = '';
    for (const word of text.split(' ')) {
      const next = line ? line + ' ' + word : word;
      if (fits(next)) {
        line = next;
        continue;
      }
      if (line) lines.push(line);
      line = '';
      // Uma instrução sem espaços também precisa caber inteira no papel.
      for (const char of word) {
        if (line && !fits(line + char)) {
          lines.push(line);
          line = '';
        }
        line += char;
      }
    }
    if (line) lines.push(line);
    return lines;
  }

  function draw(ticket, width, demo) {
    const left = 34, right = width - left, span = right - left;
    const measure = document.createElement('canvas').getContext('2d');
    if (!measure) throw new Error('O navegador não conseguiu montar o pedido.');
    const status = [demo && 'DEMONSTRAÇÃO', ticket.ready && 'JÁ PRONTO'].filter(Boolean).join(' • ');
    const notice = [ticket.copy === true && '2ª VIA', ticket.amended === true && 'ALTERADO'].filter(Boolean).join(' • ');
    const noticeTop = status ? 158 : 118;
    const header = noticeTop + (notice ? 54 : 0) + 10;
    const pages = [{ rows: [], height: header }];
    function add(text, size, divider = false) {
      for (const value of wrap(measure, text, size, span)) {
        let page = pages.at(-1);
        const step = size + 8;
        if (page.height + (divider ? 16 : 0) + step + 16 > 1440) {
          page = { rows: [], height: header };
          pages.push(page);
          divider = false;
        }
        page.rows.push({ value, size, divider, y: page.height });
        page.height += step + (divider ? 16 : 0);
        divider = false;
      }
    }

    const location = clean(ticket.location), name = clean(ticket.name);
    const delivery = clean(ticket.delivery), notes = clean(ticket.notes);
    if (location) add(location, 44);
    if (name && name !== location) add(name, location ? 36 : 44);
    if (delivery && delivery !== location && delivery !== name) add('Entrega · ' + delivery, 34);
    add(clean(ticket.quantity) + 'x ' + clean(ticket.product), 48, Boolean(location || name || delivery));
    if (notes) add('Obs. ' + notes, 36, true);

    return pages.map((page, index) => {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = Math.ceil((page.height + 16) / 8) * 8;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.fillStyle = 'white';
      ctx.fillRect(0, 0, width, canvas.height);
      ctx.fillStyle = 'black';
      ctx.textBaseline = 'middle';
      function text(value, x, y, size, align, limit) {
        ctx.font = font(size);
        ctx.textAlign = align;
        ctx.fillText(value, x, y, limit);
      }
      const rule = y => ctx.fillRect(left, y, span, 2);
      const part = pages.length > 1 ? ' ' + (index + 1) + '/' + pages.length : '';
      text('COZINHA' + part, left, 46, 40, 'left', 202);
      text('#' + ticket.number, right, 45, 68, 'right', span - 210);
      text(ticket.requested, left, 96, 26, 'left', 202);
      if (ticket.command) text('Comanda #' + ticket.command, right, 96, 26, 'right', span - 210);
      if (status) text(status, width / 2, 135, 30, 'center', span);
      if (notice) {
        rule(noticeTop);
        text(notice, width / 2, noticeTop + 27, 40, 'center', span);
      }
      rule(header - 10);
      for (const row of page.rows) {
        if (row.divider) rule(row.y + 7);
        text(row.value, width / 2, row.y + (row.divider ? 16 : 0) + row.size / 2 + 4, row.size, 'center', span);
      }
      return canvas;
    });
  }

  window.BarKitchenTicket = { draw };
})();
