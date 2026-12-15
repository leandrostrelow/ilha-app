import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

const projectRoot = path.resolve(import.meta.dirname, '..');
const [adminSource, counterMigrationSource, managementMigrationSource] = await Promise.all([
  readFile(path.join(projectRoot, 'adm', 'index.html'), 'utf8'),
  readFile(path.join(projectRoot, 'supabase', 'migrations', '20260909145301_bar_counter_quick_sales.sql'), 'utf8'),
  readFile(path.join(projectRoot, 'supabase', 'migrations', '20260909170640_manage_counter_sale_history.sql'), 'utf8'),
]);
const migrationSource = `${counterMigrationSource}\n${managementMigrationSource}`;

function functionSource(source, name) {
  const start = source.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `função ausente: ${name}`);
  const next = source.indexOf('\n    function ', start + 1);
  return source.slice(start, next >= 0 ? next : undefined);
}

test('ADM Bar oferece o balcão como comanda destacada e checkout por categorias', () => {
  assert.doesNotMatch(adminSource, /id="barCounterPanel"/);
  assert.doesNotMatch(adminSource, /barCounterNewSaleBtn|id="barCounterCategory"/);
  assert.match(adminSource, /function barCounterCommandCard\(/);
  assert.match(adminSource, /bar-counter-command-card has-money-value/);
  assert.match(adminSource, /data-bar-counter-open/);
  assert.match(adminSource, /id="barCounterHistoryBtn"[^>]*data-bar-counter-history-open/);
  assert.match(adminSource, /\$\('barSalesShortcuts'\).innerHTML = barCounterCommandCard\(\) \+ barDayUseCommandCard\(\);/);
  assert.match(adminSource, /\$\('barLooseCommandBoard'\).innerHTML = looseCards;/);
  assert.match(adminSource, /id="barSalesShortcuts"[^>]*><\/div>\s*<div class="bar-command-unified-grid" id="barLooseCommandBoard"/);
  assert.match(adminSource, /id="barCounterSaleModal"/);
  assert.match(adminSource, /id="barCounterCategoryTabs"[^>]*role="group"/);
  assert.match(adminSource, /data-bar-counter-category=[^\n]*aria-pressed|aria-pressed=[^\n]*data-bar-counter-category=/);
  assert.match(adminSource, /bar-order-product-grid bar-counter-product-grid/);
  assert.match(adminSource, /data-bar-counter-category=/);
  assert.match(adminSource, /data-bar-counter-product-image/);
  assert.match(adminSource, /data-bar-counter-payment="PIX"[^>]*>Pix recebido/);
  assert.match(adminSource, /data-bar-counter-payment="DINHEIRO"/);
  assert.match(adminSource, /data-bar-counter-payment="CARTAO_DEBITO"/);
  assert.match(adminSource, /data-bar-counter-payment="CARTAO_CREDITO"/);
  assert.match(adminSource, /height: calc\(100dvh - 16px\)/);
  assert.match(adminSource, /env\(safe-area-inset-bottom\)/);
});

test('venda rápida usa uma única RPC e mantém chave idempotente durante falhas', () => {
  const complete = functionSource(adminSource, 'completeBarCounterSaleAction');
  assert.match(complete, /beginBarAction\(actionKey\)/);
  assert.match(complete, /ensureBarCounterRequest\(\)/);
  assert.equal((complete.match(/rpc\/bar_complete_counter_sale/g) || []).length, 1);
  assert.match(complete, /p_request_id: requestId/);
  assert.match(complete, /await loadBarData\(true\)/);
  assert.ok(
    complete.indexOf('resetBarCounterRequest();') > complete.indexOf("await loadBarData(true)"),
    'a chave só deve ser descartada depois da confirmação e recarga',
  );
  assert.doesNotMatch(complete, /bar_add_order_items|bar_pay_order|bar_finalize_paid_order/);
  assert.match(functionSource(adminSource, 'ensureBarCounterRequest'), /sessionStorage\.getItem\(BAR_COUNTER_REQUEST_KEY\)/);
  assert.match(functionSource(adminSource, 'renderBarCounterSaleModal'), /barCounterNotes'\)\.disabled = opsState\.barCounterSaving/);
});

test('balcão oferece todos os produtos, envia alimentos à cozinha e reinicia às 06h', () => {
  const render = functionSource(adminSource, 'renderBarCounterSaleModal');
  const complete = functionSource(adminSource, 'completeBarCounterSaleAction');
  const priority = functionSource(adminSource, 'barProductCategoryPriority');
  assert.match(render, /data-bar-counter-category="__all__"/);
  assert.doesNotMatch(render, /!barProductRequiresProduction\(product\)/);
  assert.doesNotMatch(complete, /Use a comanda normal para itens que precisam de preparo/);
  assert.match(complete, /barProductRequiresProduction\(entry\.product\) \? 'SOLICITADO' : 'ENTREGUE'/);
  assert.match(priority, /refeic[\s\S]*return\s+\d+/);
  assert.match(priority, /lanche[\s\S]*return\s+\d+/);
  assert.match(functionSource(adminSource, 'barCounterTodayOrders'), /barOperationalDateString\(\)/);
  assert.match(functionSource(adminSource, 'barCounterCommandCard'), /barCounterTodayOrders\(\)/);
  assert.match(migrationSource, /product_category_key like '%lanche%'/);
  assert.match(migrationSource, /product_name_key like '%mini pizza%'/);
  assert.match(migrationSource, /requires_production[^\n]*then 'SOLICITADO' else 'ENTREGUE'/);
});

test('migration cria ledger atômico, autorizado e imutável para o balcão', () => {
  assert.match(migrationSource, /add column if not exists counter_request_id uuid/);
  assert.match(migrationSource, /bar_orders_counter_request_id_uidx/);
  assert.match(migrationSource, /source in \('EQUIPE', 'QR_MESA', 'QR_CARTAO', 'BALCAO'\)/);
  assert.match(migrationSource, /create or replace function public\.bar_complete_counter_sale/);
  assert.match(migrationSource, /security definer\s+set search_path = ''/);
  assert.match(migrationSource, /has_bar_permission\('bar\.orders'\)/);
  assert.match(migrationSource, /pg_advisory_xact_lock/);
  assert.match(migrationSource, /for update;/);
  assert.match(migrationSource, /insert into public\.bar_orders/);
  assert.match(migrationSource, /insert into public\.bar_order_items/);
  assert.match(migrationSource, /update public\.bar_products/);
  assert.match(migrationSource, /insert into public\.bar_inventory_movements/);
  assert.match(migrationSource, /insert into public\.bar_financial_entries/);
  assert.match(migrationSource, /'BALCAO',[\s\S]*case when[^\n]*then 'SOLICITADO' else 'ENTREGUE' end/);
  assert.match(migrationSource, /'RECEBIDO', payment_method_value/);
  assert.match(migrationSource, /revoke all on function public\.bar_complete_counter_sale[\s\S]*from public, anon/);
  assert.match(migrationSource, /grant execute on function public\.bar_complete_counter_sale[\s\S]*to authenticated/);
  assert.match(migrationSource, /guard_bar_counter_order_integrity/);
  assert.match(migrationSource, /guard_bar_counter_detail_integrity/);
  assert.match(migrationSource, /array\[old_related_order_id, new_related_order_id\]/);
});

test('a chave idempotente não pode ser reutilizada com outro carrinho', () => {
  assert.match(migrationSource, /counter_payload_hash text/);
  assert.match(migrationSource, /request_fingerprint := pg_catalog\.md5/);
  assert.match(migrationSource, /counter_payload_hash is distinct from request_fingerprint/);
  assert.match(migrationSource, /Esta tentativa já foi usada por outra venda/);
});
