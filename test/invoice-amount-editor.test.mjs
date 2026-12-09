import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const source=readFileSync(new URL('../adm/monthly-reconciliation.js',import.meta.url),'utf8');
const invoice={id:'synthetic-invoice',clientId:'synthetic-client',amount:350,invoiceMonth:'2026-12-01',dueDate:'2026-12-15',status:'AGUARDANDO',providerStatus:'PENDING'};
function fixture(options={}) {
  const calls=[],events={},dialogEvents={};
  const field=()=>({value:'',checked:false,disabled:false,focus(){},addEventListener(name,fn){this[name]=fn;}});
  const amount=field(),reason=field(),confirmed=field(),save=field(),cancel=field(),status={textContent:''};
  const form={elements:{amount,reason,confirmed},reportValidity:()=>true,
    addEventListener:(name,fn)=>{events[name]=fn;},querySelector:()=>save,
    querySelectorAll:selector=>selector==='button'?[save,cancel]:[amount,reason,confirmed,save,cancel]};
  let attached=false;
  const dialog={setAttribute(){},querySelector:s=>s==='form'?form:s==='[role="status"]'?status:cancel,
    addEventListener:(name,fn)=>{dialogEvents[name]=fn;},showModal(){calls.push('open');},close(){calls.push('close');},remove(){attached=false;}};
  const context={window:{},document:{querySelector:()=>attached?dialog:null,createElement:()=>dialog,body:{append(){attached=true;}}}};
  vm.runInNewContext(source,context);
  const config={canWrite:true,clientName:'Aluno fictício',suggestedAmount:250,money:v=>'R$ '+v,summary:i=>i.invoiceMonth+' · '+i.dueDate,
    send:async body=>{calls.push(JSON.parse(JSON.stringify(body)));if(options.send)return options.send(body);return {state:'COMPLETED'};},
    changed:async()=>{calls.push('refresh');if(options.refreshFailure)throw Error('offline');},notify:message=>calls.push(['notice',message])};
  const open=(i=invoice,c=config)=>context.window.IlhaMonthlyReconciliation.openAmount(c,i);
  const submit=()=>events.submit({preventDefault(){}});
  const fill=()=>{reason.value='Mudança de plano já salva no cadastro.';confirmed.checked=true;};
  return {calls,events,dialogEvents,form,amount,reason,confirmed,save,cancel,status,config,open,submit,fill,isOpen:()=>attached};
}
test('editor não grava ao abrir ou cancelar e sugere o valor salvo',()=>{
  const f=fixture();f.open();assert.equal(f.amount.value,'250.00');f.cancel.click();
  assert.deepEqual(f.calls,['open','close']);assert.equal(f.isOpen(),false);
});
test('fatura escolhida mantém valor original, competência e vencimento sem registrar recebimento',async()=>{
  const f=fixture();const target={...invoice};f.open(target);f.fill();target.amount=999;target.dueDate='2027-01-01';await f.submit();
  assert.deepEqual(f.calls[1],{action:'adjust_amount',invoiceId:invoice.id,expectedAmount:350,newAmount:250,invoiceMonth:'2026-12-01',oldDueDate:'2026-12-15',reason:'Mudança de plano já salva no cadastro.'});
  assert.equal(f.isOpen(),false);assert.ok(f.calls.includes('refresh'));
});
test('recusa dados inválidos, falta de confirmação ou permissão antes de chamar servidor',async()=>{
  for(const key of ['amount','reason','confirmed']) {
    const f=fixture();f.open();f.fill();if(key==='confirmed')f.confirmed.checked=false;else f[key].value='';
    await f.submit();assert.equal(f.calls.length,1);assert.equal(f.isOpen(),true);assert.ok(f.status.textContent);
  }
  const f=fixture();assert.throws(()=>f.open(invoice,{...f.config,canWrite:false}));
  for(const patch of [{status:'PAGA'},{providerStatus:'CONFIRMED'},{paidAt:'2026-12-09'},{receivedOn:'2026-12-09'},{supersededAt:'2026-12-09'}]) assert.throws(()=>f.open({...invoice,...patch}));
  assert.deepEqual(f.calls,[]);
});
test('retentativa preserva exatamente o pedido se a resposta não confirmar conclusão',async()=>{
  let attempts=0;const f=fixture({send:async()=>++attempts===1?{state:'PARTIAL'}:{state:'COMPLETED'}});
  f.open();f.fill();await f.submit();
  assert.equal(f.isOpen(),true);assert.equal(f.amount.disabled,true);assert.equal(f.reason.disabled,true);assert.equal(f.save.disabled,false);
  assert.equal(f.calls.includes('refresh'),false);
  f.amount.value='999';f.reason.value='outro motivo';await f.submit();
  assert.deepEqual(f.calls[1],f.calls[2]);assert.equal(f.isOpen(),false);
});
test('envio em curso impede duplicação e fechamento; edição exige nova confirmação',async()=>{
  let release;const f=fixture({send:()=>new Promise(resolve=>{release=resolve;})});f.open();f.fill();
  f.events.input({target:f.amount});assert.equal(f.confirmed.checked,false);
  f.confirmed.checked=true;f.events.input({target:f.confirmed});assert.equal(f.confirmed.checked,true);
  const first=f.submit();await f.submit();f.cancel.click();f.dialogEvents.cancel({preventDefault(){}});
  assert.equal(f.calls.length,2);assert.equal(f.isOpen(),true);
  release({state:'COMPLETED'});await first;assert.equal(f.isOpen(),false);
});
test('falha de atualização visual após sucesso não reapresenta gravação nem afirma falha financeira',async()=>{
  const f=fixture({refreshFailure:true});f.open();f.fill();await f.submit();
  assert.equal(f.isOpen(),false);assert.match(f.calls.at(-1)[1],/valor foi salvo/);
  assert.equal(f.calls.filter(c=>c?.action==='adjust_amount').length,1);
});
test('Tab e Escape do editor não chegam aos controles da ficha por baixo',()=>{
  const f=fixture();f.open();const keys=[];
  for(const key of ['Tab','Escape','a'])f.dialogEvents.keydown({key,stopPropagation(){keys.push(key);}});
  assert.deepEqual(keys,['Tab','Escape']);
});

const admin=readFileSync(new URL('../adm/index.html',import.meta.url),'utf8');
const fn=name=>admin.match(new RegExp('    (?:async )?function '+name+'\\([^]*?\\n    \\}'))[0];
test('atalho recarrega fatura e composição salvas e atualiza ficha familiar sem navegar',async()=>{
  const calls=[],payer={id:invoice.clientId,name:'Responsável fictício'},dependent={id:'synthetic-dependent'};
  const ctx=vm.createContext({requireClubPermission:p=>calls.push(p),canUseClubPermission:()=>true,isAdminDemoMode:()=>false,
    loadOpsData:async()=>calls.push('read'),opsData:{paymentInvoices:[invoice]},invoiceIsProviderManaged:()=>true,
    findClientByKey:id=>id===payer.id?payer:dependent,billingAccountComposition:()=>({total:250}),money:v=>v,
    invoiceMonthLabel:v=>v,financeDateLabel:v=>v,sendMonthlyReceiptBatch:()=>{},toast:()=>{},
    opsState:{selectedClientId:dependent.id,monthlyBillingLoaded:true},$:()=>({classList:{contains:cls=>cls==='show'}}),
    familyContextForClient:()=>({responsibleId:payer.id}),familyClientById:()=>payer,
    renderClientInvoices:c=>calls.push(['render',c.id]),operationalDashboard:{refresh:async()=>calls.push('dashboard')},
    window:{IlhaMonthlyReconciliation:{openAmount:(config,target)=>{ctx.editor=config;assert.equal(target,invoice);}}}});
  vm.runInContext(fn('openInvoiceAmountEditor'),ctx);await ctx.openInvoiceAmountEditor(invoice.id);
  assert.equal(ctx.editor.suggestedAmount,250);assert.equal(ctx.editor.clientName,payer.name);assert.deepEqual(calls,['finance.write','read']);
  await ctx.editor.changed();assert.deepEqual(calls.slice(2),['read',['render',payer.id],'dashboard']);assert.equal(ctx.opsState.selectedClientId,dependent.id);
});
