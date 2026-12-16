const SUPABASE_URL = 'https://lkqtgptebkgfwguykxhv.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_zcX8te5g99p0bA12xy_E-A_MTyNpJNx';
const SESSION_KEY = 'ilha-admin-supabase-session';
const REFRESH_LOCK = 'ilha-admin-session-refresh-v1';
const AUTH = '/auth/v1/token?grant_type=';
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
  if (path.startsWith(AUTH) && [400, 401, 403].includes(status)) {
    return path === AUTH + 'password' ? failure('E-mail ou senha incorretos.', 401, code) : expired();
  }
  if (status === 401) return expired();
  if (status === 403 || code === '42501') return failure('Apenas administradores do Ilha podem organizar o torneio.', 403, code);
  if (status === 404 || code === 'PGRST202') return failure('O placar ainda está sendo preparado. Tente novamente em instantes.', status, code);
  if (path === ACTION && code === '22023' && typeof data.message === 'string') return failure(data.message, status, code);
  return failure('Não foi possível concluir. Confira os dados e tente novamente.', status, code);
}

async function post(path, payload, token) {
  const headers = { apikey: SUPABASE_ANON_KEY, 'Content-Type': 'application/json', Accept: 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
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

function stored() {
  try {
    const session = JSON.parse(localStorage.getItem(SESSION_KEY));
    return session?.user?.id && session.access_token && !session.demo ? session : null;
  } catch { return null; }
}

function normalize(data) {
  if (!data?.access_token) throw expired();
  return { ...data, expires_at: data.expires_at || Math.floor(Date.now() / 1000) + Number(data.expires_in || 3600) };
}

function check(context) {
  if (!context || context !== organizer) throw expired();
  if (context.shared) {
    const current = stored();
    if (current?.user.id !== context.session.user.id) throw expired();
    context.session = current;
  }
}

// Uma única renovação por vez. Sessões do ADM respeitam a trava usada nas outras abas.
async function renew(context) {
  check(context);
  const session = context.session;
  if (session.expires_at > Date.now() / 1000 + 60) return;
  if (!session.refresh_token) throw expired();
  const data = await post(AUTH + 'refresh_token', { refresh_token: session.refresh_token });
  if (context.shared) {
    // O ADM pode ter trocado de conta durante a requisição. Nunca recrie uma sessão encerrada.
    const current = stored();
    if (current?.user.id !== session.user.id) throw expired();
    if (current.refresh_token !== session.refresh_token) return;
    const refreshed = normalize(data);
    if (refreshed.user?.id !== current.user.id) throw expired();
    try { localStorage.setItem(SESSION_KEY, JSON.stringify({ ...current, ...refreshed })); }
    catch { throw expired(); }
  } else {
    context.session = normalize(data);
  }
}

async function tokenFor(context) {
  check(context);
  if (!(context.session.expires_at > Date.now() / 1000 + 60)) {
    const locks = globalThis.navigator?.locks;
    if (!context.renewal) {
      const pending = context.shared && locks?.request
        ? locks.request(REFRESH_LOCK, { mode: 'exclusive' }, () => renew(context))
        : renew(context);
      context.renewal = pending.finally(() => { context.renewal = null; });
    }
    try { await context.renewal; }
    catch (error) {
      if (error.status !== undefined) throw error;
      throw failure('Não foi possível renovar o acesso. Entre novamente em Organizar.', 401);
    }
    check(context);
  }
  return context.session.access_token;
}

export async function readBoard() {
  return post(RPC + 'ilhafinals_public_state', {});
}

export function leave() {
  organizer = null;
}

export async function organize(email, password) {
  const shared = email === undefined && password === undefined;
  const context = { shared, session: shared ? stored() : null, authorized: false };
  organizer = context;
  try {
    if (!shared) {
      if (!email?.trim() || !password) throw failure('Informe seu e-mail e sua senha.', 400);
      context.session = normalize(await post(AUTH + 'password', { email: email.trim(), password }));
    } else if (!context.session) return false;

    const role = await post(RPC + 'current_user_role', {}, await tokenFor(context));
    check(context);
    if (role !== 'admin') throw requestError('', 403);
    context.authorized = true;
    return true;
  } catch (error) {
    if (shared && (error.status === 401 || error.status === 403)) return false;
    throw error;
  } finally {
    if (organizer === context && !context.authorized) leave();
  }
}

export async function saveAction(action, payload, revision) {
  const context = organizer;
  if (!context?.authorized) throw expired();
  const token = await tokenFor(context);
  check(context);
  // Uma resposta perdida pode representar uma alteração já salva. Nunca reenviar automaticamente.
  const board = await post(ACTION, { p_action: action, p_payload: payload, p_expected_revision: revision }, token);
  check(context);
  return board;
}
