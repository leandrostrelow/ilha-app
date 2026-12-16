const SUPABASE_URL = 'https://lkqtgptebkgfwguykxhv.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_zcX8te5g99p0bA12xy_E-A_MTyNpJNx';
const RPC = '/rest/v1/rpc/';
const ACTION = RPC + 'ilhafinals_action';
let organizer = null;

function failure(message, status = 0, code = '') {
  return Object.assign(new Error(message), { status, code });
}

function expired() {
  return failure('Sua sessão expirou. Entre novamente em Organizar.', 401);
}

function requestError(path, status, data) {
  const code = data?.code || data?.error_code || '';
  if (code === '40001') return failure('O placar mudou. Confira os dados atualizados antes de salvar novamente.', status, code);
  if (status === 429) return failure('Muitas tentativas seguidas. Aguarde um pouco e tente novamente.', status, code);
  if (status === 401 || status === 403 || code === '42501') return expired();
  if (status === 404 || code === 'PGRST202') return failure('O placar ainda está sendo preparado. Tente novamente em instantes.', status, code);
  if (path === ACTION && code === '22023' && typeof data.message === 'string') return failure(data.message, status, code);
  return failure('Não foi possível concluir. Confira os dados e tente novamente.', status, code);
}

async function post(path, payload) {
  const headers = { apikey: SUPABASE_ANON_KEY, 'Content-Type': 'application/json', Accept: 'application/json' };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20000);
  let response, data;
  try {
    response = await fetch(SUPABASE_URL + path, {
      method: 'POST', headers, body: JSON.stringify(payload), signal: controller.signal, cache: 'no-store'
    });
    data = await response.json();
  } catch {
    if (response && !response.ok) throw requestError(path, response.status);
    throw failure(path === ACTION
      ? 'Não foi possível confirmar o envio. Confira o placar antes de tentar novamente.'
      : 'Sem conexão com o placar. Confira sua internet e tente novamente.');
  } finally {
    clearTimeout(timer);
  }
  if (!response.ok) throw requestError(path, response.status, data);
  return data;
}

// O acesso do torneio fica apenas na memória desta aba e não usa a conta do clube.
export async function readBoard() {
  return post(RPC + 'ilhafinals_public_state', {});
}

export function leave() {
  organizer = null;
}

export async function unlock(pin) {
  if (typeof pin !== 'string' || !/^[0-9]{4}$/.test(pin)) throw failure('Digite os quatro números da senha.');
  const context = {};
  organizer = context;
  try {
    const result = await post(RPC + 'ilhafinals_unlock', { p_pin: pin });
    if (organizer !== context) throw expired();
    if (result?.error === 'locked') throw failure('Muitas tentativas. Aguarde um minuto e tente novamente.');
    if (result?.error === 'unavailable') throw failure('A senha do torneio ainda não foi configurada.');
    if (result?.error || !result?.token) throw failure('Senha do torneio incorreta. Tente novamente.');
    context.token = result.token;
  } finally {
    if (organizer === context && !context.token) leave();
  }
}

export async function saveAction(action, payload, revision) {
  const context = organizer;
  if (!context?.token) throw expired();
  // Uma resposta perdida pode representar uma alteração já salva. Nunca reenviar automaticamente.
  try {
    const board = await post(ACTION, {
      p_action: action, p_payload: payload, p_expected_revision: revision, p_token: context.token
    });
    if (organizer !== context) throw expired();
    return board;
  } catch (error) {
    if (organizer === context && [401, 403].includes(error.status)) leave();
    throw error;
  }
}
