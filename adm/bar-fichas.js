// A venda continua sendo de balcão. O marcador acompanha as revisões no servidor.
(() => {
  'use strict';

  const marker = '[Fichas]';
  function isSale(order) {
    return order?.source === 'BALCAO' && /^\[Fichas\](?:\s|$)/.test(order.notes || '');
  }
  function note(order) {
    const value = String(order.notes || '').trim();
    return isSale(order) ? value.slice(marker.length).trim() : value;
  }
  function encodeNote(value, fichas) {
    const text = String(value || '').trim();
    if (!fichas && isSale({ source: 'BALCAO', notes: text })) {
      throw new Error('Para vender fichas, use o botão Vender fichas.');
    }
    const result = fichas ? (marker + ' ' + text).trim() : text;
    if (result.length > 500) throw new Error('Encurte a observação da venda.');
    return result;
  }
  function paid(order) {
    return isSale(order) && order.status === 'FECHADA' && order.paymentStatus === 'PAGO' && !order.counterCancelledAt;
  }

  function timestamp(date) {
    const timeZone = 'America/Sao_Paulo';
    return {
      date: date.toLocaleDateString('pt-BR', { timeZone }),
      time: date.toLocaleTimeString('pt-BR', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    };
  }

  function testReceipt(items) {
    if (!items.length || items.some(item => !item.name?.trim() || !Number.isSafeInteger(item.quantity) || item.quantity < 1)) {
      throw new Error('Confira os produtos do teste.');
    }
    return { number: 'TESTE', ...timestamp(new Date()), items, test: true };
  }

  // Fichas válidas vêm apenas da venda paga, nunca do carrinho ou do catálogo.
  function receipt(order, rows) {
    if (!paid(order) || !order.id || !order.closedAt || !Number.isFinite(Date.parse(order.closedAt))) {
      throw new Error('Só é possível imprimir fichas de uma venda paga e ativa.');
    }
    const units = rows.filter(item => item.orderId === order.id && item.status !== 'CANCELADO' && !item.billingOnly)
      .sort((a, b) => String(a.id).localeCompare(String(b.id)));
    const total = units.reduce((sum, item) => sum + Math.round(item.unitPrice * 100) * item.quantity, 0);
    if (!units.length || units.some(item => !item.productName?.trim() || !Number.isSafeInteger(item.quantity) || item.quantity <= 0)
      || total !== Math.round(order.total * 100)) {
      throw new Error('Os itens não conferem com a venda. Atualize o histórico antes de imprimir.');
    }
    return {
      id: order.id, number: String(order.commandNumber || order.id.slice(-6)),
      ...timestamp(new Date(order.closedAt)),
      method: order.paymentMethod, total, revision: order.counterLastEditedAt || '',
      items: units.map(item => ({ name: item.productName, quantity: item.quantity, id: item.id, productId: item.productId }))
    };
  }

  function card(count, total) {
    return '<article class="bar-command-unified-card bar-counter-command-card bar-fichas-card has-money-value">' +
      '<button class="bar-command-unified-main" type="button" data-bar-counter-open="fichas" aria-label="Vender fichas de evento">' +
        '<span class="bar-command-unified-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M3 5h18v5a2 2 0 0 0 0 4v5H3v-5a2 2 0 0 0 0-4Z"/><path d="M14 5v3m0 3v2m0 3v3"/></svg></span>' +
        '<span class="bar-command-unified-copy"><span class="bar-command-unified-heading"><strong>Fichas de evento</strong></span>' +
        '<small>' + count + (count === 1 ? ' venda hoje' : ' vendas hoje') + '</small></span></button>' +
      '<div class="bar-command-unified-footer"><div class="bar-counter-command-actions">' +
        '<button class="bar-counter-command-action" type="button" data-bar-counter-open="fichas">Vender fichas</button>' +
        '<button class="bar-counter-command-action is-history" type="button" data-bar-counter-history-open="fichas" aria-label="Histórico de fichas">Histórico</button></div>' +
        '<div class="bar-command-unified-side"><b class="bar-command-unified-value">' + total + '</b><small>em fichas hoje</small></div></div></article>';
  }

  function show(receiptData, { copy, demo, payment, amount, verify, next, onTestSent, productById }) {
    const dialog = document.getElementById('barFichasDialog');
    if (dialog.open) return;
    const test = receiptData.test === true;
    dialog.classList.toggle('is-test', test);
    const get = name => dialog.querySelector('[data-fichas="' + name + '"]');
    const primary = get('print');
    const alternative = get('system');
    const status = get('status');
    const usb = window.BarFichasPrint.supportsUSB();
    const count = receiptData.items.reduce((n, item) => n + item.quantity, 0);
    const batch = {
      number: receiptData.number, date: receiptData.date, time: receiptData.time,
      items: receiptData.items.map(item => {
        // O cadastro só complementa a impressão se corresponder ao item vendido.
        const product = item.productId && productById?.(item.productId);
        const matches = product?.name === item.name;
        return {
          name: item.name, quantity: item.quantity,
          description: matches ? product.notes : '', category: matches ? product.category : ''
        };
      }),
      copy: !test && copy, demo: test || demo
    };
    let busy = false;
    get('heading').textContent = test ? 'Teste de impressão' : copy ? 'Segunda via' : 'Pagamento registrado';
    get('meta').textContent = test ? 'Fichas sem valor de troca. O teste não registra venda, baixa estoque nem envia pedidos à cozinha.'
      : 'Pedido #' + batch.number + ' · ' + batch.date + ' às ' + batch.time;
    get('amount').textContent = test ? '' : amount;
    get('payment').textContent = test ? '' : payment;
    get('items').replaceChildren(...batch.items.map(item => {
      const li = document.createElement('li');
      const qty = document.createElement('b');
      qty.textContent = item.quantity + '×';
      li.append(qty, item.name);
      return li;
    }));
    get('count').textContent = count + (count === 1 ? ' ficha' : ' fichas');
    get('next').textContent = test ? 'Voltar' : copy ? 'Voltar ao histórico' : 'Nova venda';
    get('next').onclick = () => {
      if (busy) return;
      dialog.close();
      if (!test && !copy) next();
    };
    get('close').onclick = () => { if (!busy) dialog.close(); };
    dialog.oncancel = event => { if (busy) event.preventDefault(); };
    alternative.hidden = !usb;
    primary.textContent = test ? 'Imprimir teste' : copy ? 'Imprimir 2ª via' : 'Imprimir fichas';
    get('device').textContent = usb ? 'Knup USB · LABEL-9X20' : 'Impressora do sistema · 58 × 59 mm';
    status.textContent = copy ? 'Confira as fichas anteriores antes de emitir outra via.' :
      (usb ? 'Na primeira impressão, selecione a Knup.' : 'Para imprimir direto na Knup, abra o ADM Bar no Chrome do computador.');
    status.classList.remove('is-error');

    async function print(useUSB) {
      if (busy || !dialog.open) return;
      if (batch.copy && !window.confirm('Imprimir segunda via das fichas do pedido #' + batch.number + '? A venda não será cobrada novamente.')) return;
      busy = true;
      let testSent = false;
      dialog.querySelectorAll('button').forEach(button => { button.disabled = true; });
      status.classList.remove('is-error');
      status.textContent = 'Preparando as fichas…';
      try {
        const send = useUSB ? window.BarFichasPrint.printUSB : window.BarFichasPrint.printBrowser;
        await send(batch, async () => {
          const fresh = await verify();
          if (!dialog.open || JSON.stringify(fresh) !== JSON.stringify(receiptData)) {
            throw new Error('Venda alterada. Confira o histórico antes de imprimir.');
          }
        });
        if (test) {
          onTestSent();
          testSent = true;
          primary.textContent = 'Repetir teste';
          get('next').textContent = 'Concluir';
          status.textContent = 'Confira a impressão. O carrinho foi limpo sem registrar venda.';
        } else {
          batch.copy = true;
          status.textContent = useUSB ? 'Fichas enviadas à Knup. Confira a saída.' : 'Confira a impressão antes de emitir outra via.';
        }
      } catch (error) {
        if (error.mayHavePrinted && !test) batch.copy = true;
        status.classList.toggle('is-error', error.name !== 'AbortError');
        const cancelled = error.name === 'AbortError';
        status.textContent = (cancelled ? 'Impressão cancelada.' : error.message || 'Falha na impressão.') +
          (test ? ' Nenhuma venda registrada.' : cancelled ? ' O pagamento continua registrado.' : ' Não repita a venda.');
      } finally {
        busy = false;
        dialog.querySelectorAll('button').forEach(button => { button.disabled = false; });
        if (batch.copy) primary.textContent = 'Imprimir 2ª via';
        if (testSent || batch.copy) get('next').focus();
      }
    }
    primary.onclick = () => print(usb);
    alternative.onclick = () => print(false);
    dialog.showModal();
    primary.focus();
  }

  window.BarFichas = { isSale, paid, receipt, testReceipt, note, encodeNote, maxNote: 500 - marker.length - 1, card, show };
})();
