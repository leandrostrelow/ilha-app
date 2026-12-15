import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const app = readFileSync(new URL('../index.html', import.meta.url), 'utf8');

function source(name) {
  const start = app.indexOf('    function ' + name + '(');
  assert.ok(start >= 0, name);
  return app.slice(start, app.indexOf('\n    }', start) + 6);
}

function setup(overrides = {}, family = false) {
  const grid = { innerHTML: '' };
  const client = Object.freeze({
    full_name: 'Ana D’Ávila & João <Teste> "Silva"',
    plan_name: '2x por semana', plan_amount: 350, due_day: 5,
    ...overrides
  });
  const context = vm.createContext({
    client,
    $: () => grid,
    currentClientPlanName: () => client.plan_name,
    hasCurrentFamilyAccount: () => family,
    currentFamilyAccountHtml: () => '<article>Conta familiar</article>',
    isExemptClientPlan: () => false,
    hasPlanCancellationRequest: () => Boolean(client.plan_cancel_at),
    isPlanCancellationEffective: () => false,
    formatShortDate: date => date,
    money: amount => 'R$ ' + amount,
    renderPlanCatalog: () => '<section id="catalog">Planos disponíveis</section>'
  });
  vm.runInContext(['escapeHtml', 'whatsappPlanRequestUrl', 'renderPlanContactActions', 'renderPlans'].map(source).join('\n'), context);
  return { context, grid, client };
}

test('as duas solicitações abrem o WhatsApp do clube com texto e identidade preservados', () => {
  const { context, client } = setup();
  for (const [action, request] of [
    ['cancel', 'o cancelamento da mensalidade do meu plano'],
    ['change', 'a mudança do meu plano atual']
  ]) {
    const url = new URL(context.whatsappPlanRequestUrl(action));
    assert.equal(url.origin, 'https://wa.me');
    assert.equal(url.pathname, '/' + '55' + '(27) 99531-2150'.replace(/\D/g, ''));
    assert.deepEqual([...url.searchParams.keys()], ['text']);
    assert.equal(url.searchParams.get('text'), 'Olá, sou ' + client.full_name + '. Gostaria de solicitar ' + request + ' no clube Ilha Tênis. Plano atual: 2x por semana.');
  }
  assert.equal(client.plan_amount, 350);
  assert.equal(client.plan_cancel_at, undefined);
});

test('links são acessíveis nos estados de plano e mantêm o histórico de cancelamento', () => {
  for (const overrides of [
    {},
    { plan_cancel_at: '2027-01-05' },
    { plan_name: '', plan_amount: 0, due_day: null },
    { plan_name: '', plan_amount: 0, due_day: null, declared_plan_name: 'Plano informado' }
  ]) {
    const { context, grid } = setup(overrides);
    context.renderPlans();
    const links = [...grid.innerHTML.matchAll(/<a\b[^>]*href="([^"]+)"[^>]*>([^<]+)<\/a>/g)];
    assert.equal(links.length, 2);
    assert.deepEqual(links.map(match => match[2]), ['Solicitar cancelamento', 'Solicitar mudança de plano']);
    for (const link of links) {
      assert.equal(new URL(link[1]).hostname, 'wa.me');
      assert.match(link[0], /target="_blank" rel="noopener noreferrer"/);
    }
    assert.doesNotMatch(grid.innerHTML, /<Teste>|data-cancel-plan|onclick=/);
    assert.ok(grid.innerHTML.indexOf('plan-contact-actions') < grid.innerHTML.indexOf('id="catalog"'));
    if (overrides.plan_cancel_at) {
      assert.match(grid.innerHTML, /Cancelamento agendado/);
      assert.match(grid.innerHTML, /2027-01-05/);
    }
  }
});

test('responsável financeiro solicita atendimento sobre a família sem atribuir plano próprio', () => {
  const { context, grid } = setup({ client_type: 'responsavel' }, true);
  context.renderPlans();
  assert.match(grid.innerHTML, /Conta familiar/);
  assert.match(grid.innerHTML, /Solicitar cancelamento/);
  for (const action of ['cancel', 'change']) {
    const text = new URL(context.whatsappPlanRequestUrl(action)).searchParams.get('text');
    assert.match(text, /de um membro da minha conta familiar/);
    assert.doesNotMatch(text, /Plano atual:/);
  }
});
