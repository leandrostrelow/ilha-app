import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
function source(name) {
  const start = html.search(new RegExp('    (?:async )?function ' + name + '\\('));
  assert.ok(start >= 0, name);
  return html.slice(start, html.indexOf('\n    }', start) + 6);
}
function deferred() { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; }
function fixture(status = 'PENDENTE') {
  const nodes = new Map();
  const node = id => {
    if (!nodes.has(id)) nodes.set(id, { textContent: '', innerHTML: '', disabled: false, setAttribute() {} });
    return nodes.get(id);
  };
  const classes = new Set(['client-unlocked', 'client-pending-access']);
  const timers = new Map(); let timerId = 0;
  const calls = { ensure: 0, data: 0, unlock: 0, login: 0, toast: [] };
  const c = vm.createContext({ Promise, String, Number, Boolean, Object,
    session: { user: { id: 'synthetic-A' } }, client: { id: 'synthetic-A', full_name: 'Aluno Sintético', status },
    clientSessionEpoch: 1, clientPreviewMode: false, pendingAccessRefreshTimer: 0, pendingAccessRefreshPromise: null,
    sessionRestoreRetryTimer: 0, sessionRestoreAttempt: 0,
    $: node, document: { body: { classList: { contains: k => classes.has(k), add: k => classes.add(k), remove: k => classes.delete(k) } } },
    setTimeout: (fn, delay) => { const id = ++timerId; timers.set(id, { fn, delay }); return id; }, clearTimeout: id => timers.delete(id),
    stopClientRealtime() {}, renderClientPushState: async () => {}, currentUser: () => c.session?.user || {},
    escapeHtml: s => String(s), toast: text => calls.toast.push(text), needsRegistration: () => false,
    openRegistrationCompletion() { classes.delete('client-pending-access'); },
    ensureClient: async () => { calls.ensure++; }, ensureClientPushSubscription: async () => {},
    loadClientData: async () => { calls.data++; }, initClientCourtRealtime() {}, showClientDataWarning() {},
    unlock() { calls.unlock++; classes.delete('client-pending-access'); },
    clearSession() { c.clientSessionEpoch++; c.session = null; c.client = null; c.pendingAccessRefreshPromise = null; classes.delete('client-pending-access'); },
    showAuthTab(tab) { assert.equal(tab, 'login'); calls.login++; }, lock: message => { calls.lock = message; }
  });
  for (const name of ['clientSessionScope', 'clientScopeIsCurrent', 'assertClientScope', 'sessionErrorText', 'isDefinitiveSessionError', 'schedulePendingAccessRefresh', 'renderPendingAccessStatus', 'resumePendingAccessCheck', 'unlockPendingAccess', 'finishAuthenticatedAccess', 'checkPendingApproval']) vm.runInContext(source(name), c);
  c.renderPendingAccessStatus();
  return { c, node, calls, timers, classes };
}

test('an approved account leaves the pending screen after an authoritative refresh', async () => {
  const f = fixture();
  f.c.ensureClient = async () => { f.calls.ensure++; f.c.client.status = 'ATIVO'; };
  assert.equal(await f.c.checkPendingApproval(true), true);
  assert.equal(f.classes.has('client-pending-access'), false);
  assert.equal(f.calls.data, 1);
  assert.equal(f.calls.unlock, 1);
  assert.equal(f.timers.size, 0);
  assert.deepEqual(f.calls.toast, []);
});

test('automatic network failure is visible and reconnect can recover an already approved account', async () => {
  const f = fixture();
  f.c.ensureClient = async () => { throw Error('Sem conexão com o servidor.'); };
  assert.equal(await f.c.checkPendingApproval(false), false);
  assert.match(f.node('pendingAccessTitle').textContent, /Não foi possível verificar/);
  assert.match(f.node('pendingAccessDescription').textContent, /Sem conexão/);
  assert.doesNotMatch(f.node('pendingAccessDescription').textContent, /aguardando.*liberação/);
  assert.equal(f.calls.data, 0);
  assert.equal(f.calls.login, 0);
  assert.equal([...f.timers.values()][0].delay, 30000);
  f.c.ensureClient = async () => { f.c.client.status = 'ATIVO'; };
  f.c.resumePendingAccessCheck();
  assert.equal(await f.c.pendingAccessRefreshPromise, true);
  assert.equal(f.classes.has('client-pending-access'), false);
  assert.equal(f.timers.size, 0);
});

test('revoked authentication returns to login instead of reporting a pending approval', async () => {
  const f = fixture();
  f.c.ensureClient = async () => { throw Object.assign(Error('Refresh token not found'), { code: 'refresh_token_not_found' }); };
  assert.equal(await f.c.checkPendingApproval(false), false);
  assert.equal(f.calls.login, 1);
  assert.match(f.calls.lock, /sessão expirou/);
  assert.equal(f.c.session, null);
  assert.equal(f.timers.size, 0);
  assert.equal(f.calls.data, 0);
});

test('manual, timer and resume checks share one request', async () => {
  const f = fixture(); const pending = deferred();
  f.c.ensureClient = async () => { f.calls.ensure++; await pending.promise; f.c.client.status = 'ATIVO'; };
  const first = f.c.checkPendingApproval(true);
  f.c.resumePendingAccessCheck();
  const second = f.c.checkPendingApproval(false);
  await Promise.resolve();
  assert.equal(f.calls.ensure, 1);
  assert.equal(f.node('pendingAccessRefreshBtn').disabled, true);
  pending.resolve();
  assert.deepEqual(await Promise.all([first, second]), [true, true]);
  assert.equal(f.calls.unlock, 1);
  assert.equal(f.node('pendingAccessRefreshBtn').disabled, false);
});

test('pending, blocked and suspended accounts never load protected data', async () => {
  for (const status of ['PENDENTE', 'BLOQUEADO', 'SUSPENSO']) {
    const f = fixture(status);
    assert.equal(await f.c.checkPendingApproval(true), false);
    assert.equal(f.classes.has('client-pending-access'), true);
    assert.equal(f.calls.data, 0);
    assert.equal(f.calls.unlock, 0);
    if (status === 'PENDENTE') assert.match(f.node('pendingAccessDescription').textContent, /aguardando.*liberação/);
    else assert.match(f.node('pendingAccessDescription').textContent, /não está ativo/);
  }
});

test('a late authentication error cannot sign out a different account', async () => {
  const f = fixture(); const pending = deferred();
  f.c.ensureClient = async () => { await pending.promise; throw Object.assign(Error('Expired'), { status: 401 }); };
  const operation = f.c.checkPendingApproval(false);
  await Promise.resolve();
  f.c.clientSessionEpoch++;
  f.c.session = { user: { id: 'synthetic-B' } };
  pending.resolve();
  assert.equal(await operation, false);
  assert.equal(f.c.session.user.id, 'synthetic-B');
  assert.equal(f.calls.login, 0);
  assert.equal(f.timers.size, 0);
});

test('an error while loading approved data is not presented as missing club approval', async () => {
  const f = fixture();
  f.c.ensureClient = async () => { f.c.client.status = 'ATIVO'; };
  f.c.loadClientData = async () => { throw Error('Falha temporária ao carregar seus dados.'); };
  assert.equal(await f.c.checkPendingApproval(false), false);
  assert.match(f.node('pendingAccessDescription').textContent, /Falha temporária/);
  assert.equal(f.calls.unlock, 0);
  assert.equal(f.classes.has('client-pending-access'), true);
});
