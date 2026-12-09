(function () {
  'use strict';
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const canAdjustAmount = invoice => Boolean(invoice) && !invoice.supersededAt && !invoice.paidAt && !invoice.receivedOn && Number(invoice.amount) > 0 &&
    ['ABERTA','AGUARDANDO','VENCIDA'].includes(invoice.status) && ['PENDING','OVERDUE'].includes(invoice.providerStatus);
  const canCloseFailed = invoice => !invoice.supersededAt && !invoice.paidAt && invoice.status === 'ABERTA' && invoice.providerStatus === 'FAILED';
  const canReceiveClosed = invoice => !invoice.supersededAt && !invoice.paidAt && Number(invoice.amount)>0 && invoice.status==='CANCELADA' && invoice.providerStatus==='CANCELLED';
  function payload(values, config) {
    if (!config.canWrite) throw new Error('Seu acesso não permite conciliar recebimentos.');
    if (!values.confirmed) throw new Error('Confirme a conferência dos registros antes de continuar.');
    const reason = String(values.reason || '').trim();
    if (reason.length < 10 || reason.length > 400) throw new Error('Informe um motivo entre 10 e 400 caracteres.');
    if (values.action === 'receive_closed') {
      const invoice = config.invoices.find(row=>row.id===values.invoiceId && canReceiveClosed(row));
      const date=String(values.receivedOn || '');
      if (!invoice || !/^\d{4}-\d{2}-\d{2}$/.test(date) || new Date(date+'T12:00:00Z').toISOString().slice(0,10)!==date || date<'2000-01-01' || date>config.today)
        throw new Error('Selecione a emissão encerrada e informe a data real do PIX CLUBE.');
      return {action:values.action,invoiceId:invoice.id,expectedAmount:Number(invoice.amount),
        invoiceMonth:invoice.invoiceMonth,oldDueDate:invoice.dueDate,receivedOn:date,reason};
    }
    if (values.action === 'close_failed_invoice') {
      const invoice = config.invoices.find(row => row.id === values.invoiceId && canCloseFailed(row));
      if (!invoice) throw new Error('Selecione uma emissão com falha e sem recebimento.');
      return {action:values.action, invoiceId:invoice.id, expectedAmount:Number(invoice.amount),
        invoiceMonth:invoice.invoiceMonth, oldDueDate:invoice.dueDate, reason};
    }
    if (values.action === 'adjust_amount') {
      const invoice = config.invoices.find(row => row.id === values.invoiceId && canAdjustAmount(row));
      const newAmount = Number(values.newAmount);
      if (!invoice) throw new Error('Selecione uma fatura Asaas em aberto, sem pagamento ou substituição.');
      if (!Number.isFinite(newAmount) || newAmount <= 0 || newAmount === Number(invoice.amount) ||
        Math.abs(newAmount*100-Math.round(newAmount*100)) > 0.00001) throw new Error('Informe um novo valor positivo, com até duas casas decimais.');
      return {action:values.action, invoiceId:invoice.id, expectedAmount:Number(invoice.amount), newAmount,
        invoiceMonth:invoice.invoiceMonth, oldDueDate:invoice.dueDate, reason};
    }
    if (values.action === 'audited_reissue' || values.action === 'reschedule_failed') {
      const invoice = config.invoices.find(row => row.id === values.invoiceId && !row.supersededAt &&
        ((values.action === 'reschedule_failed' && row.status === 'ABERTA' && row.providerStatus === 'FAILED') || (values.action === 'audited_reissue' && ((row.status === 'CANCELADA' && row.providerStatus === 'CANCELLED') || (row.status === 'AGUARDANDO' && row.providerStatus === 'REVIEW_REQUIRED')))));
      if (!invoice || !/^\d{4}-\d{2}-\d{2}$/.test(values.newDueDate || '')) throw new Error('Selecione a cobrança cancelada/em revisão e o vencimento correto.');
      return {action:values.action, invoiceId:invoice.id, expectedAmount:Number(invoice.amount), invoiceMonth:invoice.invoiceMonth,
        oldDueDate:invoice.dueDate, newDueDate:values.newDueDate, reason};
    }
    if (values.action === 'review_reversal') {
      const invoice = config.invoices.find(row => row.id === values.invoiceId && row.status === 'PAGA' && row.providerStatus === 'RECEIVED' && !row.supersededAt);
      if (!invoice) throw new Error('Selecione uma fatura paga pelo provedor para conferir a reversão.');
      return {action:values.action, invoiceId:invoice.id, expectedAmount:Number(invoice.amount), invoiceMonth:invoice.invoiceMonth, dueDate:invoice.dueDate, reason};
    }
    if (values.action !== 'historical_receipt') throw new Error('Operação inválida.');
    const month = String(values.month || '');
    const validDate = value => /^\d{4}-\d{2}-\d{2}$/.test(value || '') && new Date(value+'T12:00:00Z').toISOString().slice(0,10) === value;
    if (!/^\d{4}-\d{2}$/.test(month) || !validDate(month+'-01') || month >= config.today.slice(0,7) ||
      !validDate(values.dueDate) || values.dueDate.slice(0,7) !== month || !validDate(values.receivedOn) || values.receivedOn < month+'-01' || values.receivedOn > config.today) {
      throw new Error('Confira a competência passada, o vencimento e a data real do recebimento.');
    }
    const amount = Number(values.amount);
    if (!Number.isFinite(amount) || amount <= 0 || Math.abs(amount*100-Math.round(amount*100)) > 0.00001) throw new Error('Informe o valor real recebido, com até duas casas decimais.');
    return {action:values.action, clientId:config.clientId, invoiceMonth:month+'-01', amount, dueDate:values.dueDate, receivedOn:values.receivedOn, reason};
  }
  function mount(host, config) {
    host.hidden = !config.canWrite;
    if (!config.canWrite) { host.innerHTML=''; return; }
    const invoices = config.invoices.filter(row => !row.supersededAt && ['RECEIVED','CANCELLED','REVIEW_REQUIRED','FAILED'].includes(row.providerStatus));
    host.innerHTML='<details><summary>Conciliação administrativa</summary><p>Confira também o Asaas antes de registrar uma correção. O histórico será preservado.</p>'+
      '<label>Operação<select data-mc-action><option value="historical_receipt">Registrar Pix histórico recebido pelo clube</option><option value="review_reversal">Conferir baixa desfeita no Asaas</option><option value="audited_reissue">Reemitir cobrança com vencimento corrigido</option><option value="reschedule_failed">Reagendar substituta recusada pelo Asaas</option><option value="adjust_amount">Corrigir valor de fatura em aberto</option><option value="close_failed_invoice">Encerrar emissão com falha</option><option value="receive_closed">Registrar PIX CLUBE após encerrar emissão falhada</option></select></label>'+
      '<div data-mc-history><p>Use somente quando não existir fatura nem lançamento da competência. Não gera cobrança no Asaas.</p><div class="mr-fields">'+
      '<label>Competência<input type="month" data-mc-month></label><label>Valor recebido (R$)<input type="number" min="0.01" step="0.01" data-mc-amount></label>'+
      '<label>Vencimento original<input type="date" data-mc-due></label><label>Data real do Pix<input type="date" data-mc-received max="'+esc(config.today)+'"></label></div></div>'+
      '<div data-mc-reversal hidden><p data-mc-description>A conferência da baixa mantém a fatura em revisão. A reemissão confirma o cancelamento no Asaas e cria uma substituta única, sem registrar pagamento.</p><label>Fatura<select data-mc-invoice><option value="">Selecione</option>'+
      invoices.map(i=>'<option value="'+esc(i.id)+'">'+esc(i.invoiceMonth)+' · R$ '+Number(i.amount).toFixed(2)+' · vence '+esc(i.dueDate)+'</option>').join('')+'</select></label><label data-mc-new-due-wrap hidden>Novo vencimento<input type="date" data-mc-new-due></label><label data-mc-new-amount-wrap hidden>Novo valor total (R$)<input type="number" min="0.01" step="0.01" data-mc-new-amount></label></div>'+
      '<label data-mc-closed-date-wrap hidden>Data real do PIX CLUBE<input type="date" data-mc-closed-date min="2000-01-01" max="'+esc(config.today)+'"></label>'+
      '<label>Motivo da correção<textarea data-mc-reason minlength="10" maxlength="400"></textarea></label><label><input type="checkbox" data-mc-confirm> Conferi competência, valor, vencimento e recebimento no Ilha e no Asaas.</label>'+
      '<p role="status" data-mc-status></p><button type="button" class="primary-btn" data-mc-save>Executar conciliação</button></details>';
    const field = name => host.querySelector('[data-mc-'+name+']');
    const originalDescription=field('description').textContent;
    field('action').onchange=()=>{
      const action=field('action').value, adjusting=action==='adjust_amount';
      field('closed-date-wrap').hidden=action!=='receive_closed';field('closed-date').value='';
      field('history').hidden=action!=='historical_receipt';field('reversal').hidden=!field('history').hidden;
      field('new-due-wrap').hidden=!['audited_reissue','reschedule_failed'].includes(action);field('new-amount-wrap').hidden=!adjusting;
      field('description').textContent=action==='receive_closed'?'Registra o Pix já recebido pelo clube em uma fatura quitada, preservando a emissão falhada encerrada. Exige ausência confirmada de cobrança no Asaas. Somente faturas individuais.':action==='close_failed_invoice'?'Confirma que não existe cobrança no Asaas e encerra a emissão com falha, preservando o histórico e sem registrar pagamento.':adjusting?'Corrige somente o valor desta fatura no Ilha e no Asaas, conforme a composição atual do cadastro. Mantém vencimento e cobrança, sem registrar pagamento.':originalDescription;
      field('invoice').innerHTML='<option value="">Selecione</option>'+(action==='receive_closed'?config.invoices.filter(canReceiveClosed):action==='close_failed_invoice'?config.invoices.filter(canCloseFailed):adjusting?config.invoices.filter(canAdjustAmount):invoices).map(i=>'<option value="'+esc(i.id)+'">'+esc(i.invoiceMonth)+' · R$ '+Number(i.amount).toFixed(2)+' · vence '+esc(i.dueDate)+'</option>').join('');
      field('new-amount').value='';field('confirm').checked=false;field('status').textContent='';
    };
    host.querySelectorAll('input:not([type=checkbox]),select,textarea').forEach(el=>el.addEventListener('input',()=>{field('confirm').checked=false;}));
    let busy=false;
    field('save').onclick=async()=>{
      if(busy)return;
      try {
        const body=payload({action:field('action').value, invoiceId:field('invoice').value, month:field('month').value, amount:field('amount').value,
          newDueDate:field('new-due').value, newAmount:field('new-amount').value, dueDate:field('due').value, receivedOn:field('action').value==='receive_closed'?field('closed-date').value:field('received').value, reason:field('reason').value, confirmed:field('confirm').checked},config);
        busy=true;host.querySelectorAll('input,select,textarea,button').forEach(el=>el.disabled=true);
        field('status').textContent='Conferindo e registrando a conciliação…';
        const result=await config.send(body);
        if(result.state!==(['audited_reissue','reschedule_failed'].includes(body.action)?'REISSUED':body.action==='review_reversal'?'REVIEW_REQUIRED':'COMPLETED')) throw new Error('Resultado não confirmado. Atualize os registros antes de continuar.');
        field('status').textContent=body.action==='receive_closed'?'PIX CLUBE registrado. Mensalidade quitada, sem nova cobrança no Asaas.':body.action==='close_failed_invoice'?'Emissão encerrada. Histórico preservado, sem registrar pagamento.':body.action==='adjust_amount'?'Valor corrigido no Ilha e no Asaas. Vencimento e histórico preservados, sem registrar pagamento.':['audited_reissue','reschedule_failed'].includes(body.action)?'Substituta emitida com o vencimento conferido. Cobrança anterior preservada no histórico.':body.action==='review_reversal'?'Baixa desfeita registrada. Fatura e financeiro estão em revisão, sem pagamento.':'Pix histórico registrado com a data e o valor informados.';
        await config.changed();
      } catch(error) { field('status').textContent=error.message || 'Conciliação não concluída.'; }
      finally {busy=false;host.querySelectorAll('input,select,textarea,button').forEach(el=>el.disabled=false);field('confirm').checked=false;}
    };
  }
  function openAmount(config, target) {
    if (!config.canWrite || !canAdjustAmount(target)) throw new Error('Esta fatura não permite edição de valor. Confira a situação atual e sua permissão financeira.');
    if (document.querySelector('[data-invoice-amount-dialog]')) return;
    // Keep identity, original value and due date fixed throughout confirmation/retries.
    const invoice = {...target};
    const dialog = document.createElement('dialog');
    dialog.className = 'overdue-action-dialog';
    dialog.setAttribute('data-invoice-amount-dialog', '');
    dialog.setAttribute('aria-labelledby', 'invoiceAmountTitle');
    dialog.innerHTML = '<form><h2 id="invoiceAmountTitle">Editar valor da fatura</h2><p><strong>'+esc(config.clientName)+'</strong></p>'+
      '<p>'+esc(config.summary(invoice))+'</p><p>Valor atual: <strong>'+esc(config.money(invoice.amount))+'</strong></p>'+
      '<p>Altere primeiro o plano ou a mensalidade no cadastro e salve. O novo valor desta fatura deve corresponder ao total salvo, incluindo os dependentes.</p>'+
      '<p>O vencimento e a mesma cobrança serão mantidos no Ilha e no Asaas. Nenhum pagamento será registrado.</p>'+
      '<label>Novo valor total (R$)<input name="amount" type="number" min="0.01" step="0.01" required></label>'+
      '<label>Motivo da alteração<textarea name="reason" required minlength="10" maxlength="400"></textarea></label>'+
      '<label><input name="confirmed" type="checkbox" required> Confirmo a alteração somente desta fatura, sem registrar pagamento.</label>'+
      '<p role="status" aria-live="polite"></p><div class="overdue-action-buttons"><button type="button" class="ghost-btn" data-close>Cancelar</button><button type="submit" class="primary-btn">Salvar valor</button></div></form>';
    document.body.append(dialog);
    const form = dialog.querySelector('form'), status = dialog.querySelector('[role="status"]');
    const save = form.querySelector('[type="submit"]');
    const suggested = Number(config.suggestedAmount);
    form.elements.amount.value = Number.isFinite(suggested) && suggested > 0 ? suggested.toFixed(2) : Number(invoice.amount).toFixed(2);
    let busy = false, request = null;
    const close = () => { if (!busy) { dialog.close(); dialog.remove(); } };
    dialog.querySelector('[data-close]').addEventListener('click', close);
    dialog.addEventListener('cancel', event => { event.preventDefault(); close(); });
    dialog.addEventListener('keydown', event => { if (['Tab','Escape'].includes(event.key)) event.stopPropagation(); });
    form.addEventListener('input', event => { if (!request && event.target !== form.elements.confirmed) form.elements.confirmed.checked = false; });
    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (busy || !form.reportValidity()) return;
      try {
        request = request || payload({action:'adjust_amount', invoiceId:invoice.id, newAmount:form.elements.amount.value,
          reason:form.elements.reason.value, confirmed:form.elements.confirmed.checked}, {...config, invoices:[invoice]});
        busy = true;
        form.querySelectorAll('input,textarea,button').forEach(field => { field.disabled = true; });
        status.textContent = 'Conferindo e atualizando o valor no Ilha e no Asaas…';
        const result = await config.send(request);
        if (result.state !== 'COMPLETED') throw new Error('A correção ainda não foi confirmada.');
      } catch (error) {
        status.textContent = (error.message || 'Não foi possível confirmar a correção.') + (request ? ' Confira a situação antes de repetir. Tentar novamente mantém os mesmos dados e a mesma cobrança.' : '');
        save.textContent = request ? 'Tentar novamente' : 'Salvar valor';
        return;
      } finally {
        busy = false;
        form.querySelectorAll('button').forEach(button => { button.disabled = false; });
      }
      close();
      config.notify('Valor corrigido no Ilha e no Asaas. Vencimento e histórico preservados.');
      try { await config.changed(); } catch (_) { config.notify('O valor foi salvo. Recarregue a ficha para atualizar a exibição.'); }
    });
    dialog.showModal();
    form.elements.amount.focus();
  }
  window.IlhaMonthlyReconciliation={mount,payload,canAdjustAmount,openAmount};
})();
