import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';

const html = readFileSync(new URL('../adm/index.html', import.meta.url), 'utf8');
const start = html.indexOf('    function canResetClientRegistration(');
const source = html.slice(start, html.indexOf('    async function copyClientBackupId(', start));
const clientId = '11111111-1111-4111-8111-111111111111';
const backupId = '22222222-2222-4222-8222-222222222222';

function fixture({ reason = 'Refazer cadastro a pedido do clube.', confirm = true, result = { backup_id: backupId } } = {}) {
  const calls = [];
  const client = { id: clientId, name: 'Aluna Sintética', status: 'ATIVO' };
  const button = { disabled: false, textContent: 'Reiniciar cadastro com backup' };
  const c = vm.createContext({
    Boolean, String, isUuid: value => /^[a-f0-9-]{36}$/i.test(String(value)),
    canManageClientResets: () => true, canUseClubPermission: () => true,
    activeFamilyLinkForClient: () => null, adminProfile: { id: '33333333-3333-4333-8333-333333333333' },
    requireClubPermission: () => {}, findClientByKey: () => client,
    opsState: { selectedClientId: clientId }, $: () => button,
    window: { prompt: () => reason, confirm: () => confirm },
    supabaseRest: async (path, options) => { calls.push({ path, options }); return result; },
    closeClientModal: () => calls.push('closed'), loadOpsData: async () => calls.push('reloaded'),
    renderClientsModule() {}, renderHomeDashboard() {}, toast: text => calls.push(text)
  });
  vm.runInContext(source, c);
  return { c, client, button, calls };
}

test('reset remains reachable from the information tab through the existing audited action', () => {
  assert.match(html, /<details[^>]+id="clientResetNotice"[^>]*hidden>/);
  assert.match(html, /<button[^>]+type="button"[^>]+id="clientDeleteBtn"[^>]*hidden>Reiniciar cadastro com backup<\/button>/);
  assert.match(html, /info\.appendChild\(\$\('clientResetNotice'\)\)/);
  assert.match(html, /\$\('clientDeleteBtn'\)\.addEventListener\('click', function \(\) \{\s*deleteClientFromAdmin\(\)\.catch\(reportActionError\)/);
  assert.match(html, /const canReset = canResetClientRegistration\(findClientByKey\(opsState.selectedClientId\)\)/);
});

test('reset is restricted to authorized admins and excludes self and dependent registrations', async () => {
  const f = fixture();
  assert.equal(f.c.canResetClientRegistration(f.client), true);
  for (const row of [null, { ...f.client, id: f.c.adminProfile.id }, { ...f.client, familyMemberId: 'dependent' }]) {
    assert.equal(f.c.canResetClientRegistration(row), false);
  }
  f.c.activeFamilyLinkForClient = () => ({ id: 'family-link' });
  await assert.rejects(f.c.deleteClientFromAdmin(), /não pode ser reiniciado/);
  f.c.activeFamilyLinkForClient = () => null;
  f.c.canUseClubPermission = () => false;
  await assert.rejects(f.c.deleteClientFromAdmin(), /não pode ser reiniciado/);
  f.c.canUseClubPermission = () => true;
  f.c.canManageClientResets = () => false;
  await assert.rejects(f.c.deleteClientFromAdmin(), /Somente um administrador/);
  assert.equal(f.calls.length, 0);
});

test('cancelled or invalid reason never sends a reset', async () => {
  for (const options of [{ reason: null }, { confirm: false }]) {
    const f = fixture(options);
    await f.c.deleteClientFromAdmin();
    assert.equal(f.calls.length, 0);
  }
  const f = fixture({ reason: '   ' });
  await assert.rejects(f.c.deleteClientFromAdmin(), /Informe um motivo/);
  assert.equal(f.calls.length, 0);
});

test('reset sends only the selected registration and reason, then reloads after backup confirmation', async () => {
  const f = fixture();
  await f.c.deleteClientFromAdmin();
  assert.equal(f.calls[0].path, 'rpc/reset_app_client_account_with_backup');
  assert.equal(f.calls[0].options.method, 'POST');
  assert.deepEqual(JSON.parse(JSON.stringify(f.calls[0].options.body)), {
    p_client_id: clientId, p_reason: 'Refazer cadastro a pedido do clube.'
  });
  assert.deepEqual(f.calls.slice(1, 3), ['closed', 'reloaded']);
  assert.equal(f.button.disabled, false);
});

test('missing backup confirmation or server failure keeps the form open and releases the button', async () => {
  for (const fail of [false, true]) {
    const f = fixture({ result: {} });
    if (fail) f.c.supabaseRest = async () => { throw Error('Falha de conexão'); };
    await assert.rejects(f.c.deleteClientFromAdmin());
    assert.equal(f.calls.includes('closed'), false);
    assert.equal(f.calls.includes('reloaded'), false);
    assert.equal(f.button.disabled, false);
    assert.equal(f.button.textContent, 'Reiniciar cadastro com backup');
  }
});
