import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readBoard, organize, saveAction, leave } from '../ilhafinals/session.js';

const KEY = 'ilha-admin-supabase-session';
const email = 'organizador@example.invalid';
const password = 'simulada';
const role = '/rest/v1/rpc/current_user_role';
const action = '/rest/v1/rpc/ilhafinals_action';
const refresh = '/auth/v1/token?grant_type=refresh_token';
const login = '/auth/v1/token?grant_type=password';
const clock = 1820000000;

function session(name, expires_at = clock + 3600) {
  return { access_token: name, refresh_token: name + '-refresh', user: { id: 'organizador' }, expires_at };
}

function fixture(t, stored = null) {
  leave();
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const storage = new Map([[KEY, JSON.stringify(stored)]]);
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value)
  } });
  t.after(() => {
    leave();
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous);
    else delete globalThis.localStorage;
  });
  let now = clock;
  t.mock.method(Date, 'now', () => now * 1000);
  const requests = [];
  const replies = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const { pathname, search } = new URL(url);
    requests.push({ path: pathname + search, ...options, body: JSON.parse(options.body) });
    return replies.shift()();
  });
  return {
    requests, storage,
    advance: seconds => { now += seconds; },
    respond: (value, status = 200) => replies.push(() => Response.json(value, { status })),
    enqueue: handler => replies.push(handler)
  };
}

test('o público nunca envia a sessão salva e só Organizar habilita a edição', async t => {
  const { requests, respond, storage } = fixture(t, session('adm'));
  respond({ revision: 3 });
  assert.deepEqual(await readBoard(), { revision: 3 });
  assert.equal(requests[0].method, 'POST');
  assert.equal(requests[0].path, '/rest/v1/rpc/ilhafinals_public_state');
  assert.deepEqual(requests[0].body, {});
  assert.equal(requests[0].headers.Authorization, undefined);
  await assert.rejects(saveAction('start', {}, 3), { status: 401 });
  respond('admin');
  assert.equal(await organize(), true);
  assert.equal(requests[1].path, role);
  assert.equal(requests[1].headers.Authorization, 'Bearer adm');
  respond({ revision: 4 });
  assert.deepEqual(await saveAction('lineup', { team: 'blue', players: [0, 1] }, 3), { revision: 4 });
  assert.equal(requests[2].path, action);
  assert.deepEqual(requests[2].body, { p_action: 'lineup', p_payload: { team: 'blue', players: [0, 1] }, p_expected_revision: 3 });
  assert.equal(requests[2].headers.Authorization, 'Bearer adm');
  respond({ revision: 4 });
  await readBoard();
  assert.equal(requests[3].headers.Authorization, undefined);
  leave();
  assert.equal(storage.get(KEY), JSON.stringify(session('adm')));
  await assert.rejects(saveAction('start', {}, 4), { status: 401 });
  assert.equal(requests.length, 4);
});

test('sessão ausente ou de demonstração não habilita edição e a função vem do servidor', async t => {
  const { respond, storage, requests } = fixture(t);
  assert.equal(await organize(), false);
  storage.set(KEY, JSON.stringify({ ...session('demo'), demo: true }));
  assert.equal(await organize(), false);
  assert.equal(requests.length, 0);
  storage.set(KEY, JSON.stringify({ ...session('guest'), role: 'admin' }));
  respond(null);
  assert.equal(await organize(), false);
  respond(session('guest'));
  respond('aluno');
  await assert.rejects(organize(email, password), { status: 403, message: /administradores/ });
  respond({ error_code: 'invalid_credentials', msg: 'Invalid login credentials' }, 400);
  await assert.rejects(organize(email, password), { status: 401, message: /E-mail ou senha/ });
  await assert.rejects(saveAction('lineup', {}, 0), { status: 401 });
  assert.equal(requests.some(r => r.path === action), false);
});

test('login explícito renova por mais de duas horas em memória e preserva o ADM', async t => {
  const { requests, respond, advance, storage } = fixture(t, session('adm'));
  respond(session('torneio'));
  respond('admin');
  assert.equal(await organize(' ' + email + ' ', password), true);
  assert.equal(requests[0].path, login);
  assert.deepEqual(requests[0].body, { email, password });
  assert.equal(requests[1].headers.Authorization, 'Bearer torneio');
  for (let i = 1; i <= 3; i++) {
    advance(3580);
    respond({ ...session('novo-' + i), expires_at: undefined, expires_in: 3600 });
    respond({ revision: i });
    await saveAction('score', { score: [i, 0] }, i - 1);
    assert.equal(requests.at(-2).path, refresh);
    assert.equal(requests.at(-2).body.refresh_token, (i === 1 ? 'torneio' : 'novo-' + (i - 1)) + '-refresh');
    assert.equal(requests.at(-1).headers.Authorization, 'Bearer novo-' + i);
  }
  leave();
  assert.equal(storage.size, 1);
  assert.equal(storage.get(KEY), JSON.stringify(session('adm')));
});

test('sessão compartilhada renova o token, respeita outro login e não sobrescreve o ADM', async t => {
  const { requests, respond, storage } = fixture(t, session('vencida', clock));
  respond(session('nova'));
  respond('admin');
  assert.equal(await organize(), true);
  assert.equal(requests[0].path, refresh);
  assert.equal(requests[1].headers.Authorization, 'Bearer nova');
  assert.equal(JSON.parse(storage.get(KEY)).refresh_token, 'nova-refresh');
  storage.set(KEY, JSON.stringify(session('outra-aba')));
  respond({ revision: 1 });
  await saveAction('start', {}, 0);
  assert.equal(requests[2].headers.Authorization, 'Bearer outra-aba');
  storage.set(KEY, JSON.stringify({ ...session('outra-conta'), user: { id: 'outra' } }));
  await assert.rejects(saveAction('score', {}, 1), { status: 401 });
  assert.equal(requests.length, 3);
});

test('sair durante a autorização evita ativar a sessão com uma resposta atrasada', async t => {
  const { requests, enqueue } = fixture(t, session('adm'));
  enqueue(() => {
    leave();
    return Response.json('admin');
  });
  assert.equal(await organize(), false);
  await assert.rejects(saveAction('start', {}, 0), { status: 401 });
  assert.equal(requests.length, 1);
});

test('falhas, conflito de revisão e timeout não repetem uma ação', async t => {
  const { requests, respond, enqueue } = fixture(t, session('adm'));
  respond('admin');
  await organize();
  const save = () => saveAction('score', { score: [6, 3] }, 1);
  respond({ code: '40001', message: 'conflict' }, 409);
  await assert.rejects(save(), { code: '40001', message: /placar mudou/ });
  respond({ code: '22023', message: 'Selecione uma dupla válida.' }, 400);
  await assert.rejects(save(), { code: '22023', message: /dupla válida/ });
  enqueue(() => { throw new DOMException('timeout', 'TimeoutError'); });
  await assert.rejects(save(), /Confira o placar/);
  respond({ code: '42501' }, 403);
  await assert.rejects(save(), { status: 403 });
  assert.equal(requests.filter(r => r.path === action).length, 4);
  assert.equal(requests.length, 5);
});
