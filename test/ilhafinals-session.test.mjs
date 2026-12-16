import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSession } from '../ilhafinals/session.js';

const { readBoard, unlock, saveAction, leave } = createSession('masc');

const action = '/rest/v1/rpc/ilhafinals_action';
const sample = () => String(Math.floor(Math.random() * 10000)).padStart(4, '0');

function fixture(t) {
  leave();
  t.after(leave);
  const requests = [];
  const replies = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(options.headers.Authorization, undefined);
    assert.equal(options.method, 'POST');
    assert.equal(new URL(url).search, '');
    requests.push({ path: new URL(url).pathname, body: JSON.parse(options.body) });
    return replies.shift()();
  });
  return {
    requests,
    respond: (value, status = 200) => replies.push(() => Response.json(value, { status })),
    enqueue: handler => replies.push(handler)
  };
}

test('somente a senha do torneio libera edição, sem conta do Ilha ou segredo nas leituras', async t => {
  const { requests, respond } = fixture(t);
  const pin = sample();
  await assert.rejects(saveAction('start', {}, 3), { status: 401 });
  respond({ token: 'autorizacao-sintetica' });
  await unlock(pin);
  assert.deepEqual(requests[0], { path: '/rest/v1/rpc/ilhafinals_unlock', body: { p_pin: pin } });
  respond({ revision: 4 });
  assert.deepEqual(await saveAction('lineup', { team: 'blue', players: [0, 1] }, 3), { revision: 4 });
  assert.deepEqual(requests[1], { path: action, body: {
    p_token: 'autorizacao-sintetica', p_action: 'lineup', p_payload: { team: 'blue', players: [0, 1] }, p_expected_revision: 3
  } });
  respond({ revision: 4 });
  assert.deepEqual(await readBoard(), { revision: 4 });
  assert.deepEqual(requests[2], { path: '/rest/v1/rpc/ilhafinals_public_state', body: {} });
  leave();
  await assert.rejects(saveAction('start', {}, 4), { status: 401 });
  assert.equal(requests.length, 3);
});

test('senha incorreta, bloqueio temporário e configuração ausente mantêm a edição fechada', async t => {
  const { requests, respond } = fixture(t);
  for (const value of [null, '', '1', 'abcd', '12345']) await assert.rejects(unlock(value), /quatro/);
  assert.equal(requests.length, 0);
  for (const [error, message] of [['invalid', /incorreta/], ['locked', /minuto/], ['unavailable', /configurada/]]) {
    respond({ error });
    await assert.rejects(unlock(sample()), message);
    await assert.rejects(saveAction('start', {}, 0), { status: 401 });
  }
});

test('sair durante a autorização evita ativar a sessão com uma resposta atrasada', async t => {
  const { enqueue } = fixture(t);
  enqueue(() => {
    leave();
    return Response.json({ token: 'antigo' });
  });
  await assert.rejects(unlock(sample()), { status: 401 });
  await assert.rejects(saveAction('start', {}, 0), { status: 401 });
});

test('conflito de revisão e timeout não repetem uma ação e a sessão expirada bloqueia a próxima', async t => {
  const { requests, respond, enqueue } = fixture(t);
  respond({ token: 'ficticio' });
  await unlock(sample());
  const save = () => saveAction('score', { score: [6, 3] }, 1);
  respond({ code: '40001', message: 'conflict' }, 409);
  await assert.rejects(save(), { code: '40001', message: /placar mudou/ });
  respond({ code: '22023', message: 'Selecione uma dupla válida.' }, 400);
  await assert.rejects(save(), { code: '22023', message: /dupla válida/ });
  enqueue(() => { throw new DOMException('timeout', 'TimeoutError'); });
  await assert.rejects(save(), /Confira o placar/);
  respond({ code: '42501' }, 403);
  await assert.rejects(save(), { status: 401 });
  await assert.rejects(save(), { status: 401 });
  assert.equal(requests.filter(r => r.path === action).length, 4);
  assert.equal(requests.length, 5);
});

test('as edições usam sessões, ações e leituras independentes', async t => {
  const { requests, respond } = fixture(t);
  const fem = createSession('fem');
  assert.throws(() => createSession('outra'), /desconhecido/);
  const pin = sample();
  respond({token:'masc-test'});
  await unlock(pin);
  await assert.rejects(fem.saveAction('start', {}, 1), { status: 401 });
  respond({token:'fem-test'});
  await fem.unlock(pin);
  respond({ revision: 0 });
  await fem.readBoard();
  respond({ revision: 1 });
  await fem.saveAction('lineup', {team:'red',players:[1,5]}, 0);
  fem.leave();
  respond({ revision: 3 });
  await saveAction('score', {score:[1,1]}, 2);
  assert.deepEqual(requests.map(r => r.path.split('/').at(-1)), [
    'ilhafinals_unlock', 'ilhafinalsfem_unlock', 'ilhafinalsfem_public_state',
    'ilhafinalsfem_action', 'ilhafinals_action'
  ]);
  assert.deepEqual(requests[2].body, {});
  assert.equal(requests[3].body.p_token, 'fem-test');
  assert.equal(requests[4].body.p_token, 'masc-test');
});
