import { TEAM_IDS, PHASES, STATUS, escapeHtml as esc, safeImageUrl, safeColor, teamById, matchNames, orderedMatches, courtMatch, publicSnapshot, playerProgress, lineupCategories, validateLineup, roundState, roundPairs, availableLineupPlayers, playerWithdrawn, roundCategories, courtLineupState, matchLineupState, validateRoundLineup, canPreserveLineupDraft, scoreWinner, eventDates, matchTime, toLocalInput, fromLocalInput } from './model.js';
import { createScreenAwake } from './screen-awake.js';

const config = Object.freeze({ supabaseUrl: 'https://lkqtgptebkgfwguykxhv.supabase.co', publishableKey: 'sb_publishable_zcX8te5g99p0bA12xy_E-A_MTyNpJNx', slug: 'lagercup-2026', ...(window.LAGERCUP_CONFIG || {}) });
const SESSION_KEY = 'ilha-admin-supabase-session';
const REFRESH_LOCK = 'ilha-admin-session-refresh-v1';
const query = new URLSearchParams(window.location.search);
const tvMode = query.get('tv') === '1';
const $ = (id) => document.getElementById(id);
const state = { snapshot: null, admin: false, session: null, modeEpoch: 0, editor: null, pollPromise: null, refreshPromise: null, pending: false, returnToEditor: null, lastContact: null, offline: false };
let toastTimer, tvTimer;
const icons = { edit: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="m15 5 4 4M4 20l4-1 12-12a2.8 2.8 0 0 0-4-4L4 15z"/></svg>' };

function sessionChangedError() {
  return Object.assign(new Error('A sessão mudou. Entre novamente para continuar.'), { status: 401, code: 'SESSION_CHANGED' });
}

function storedSession() {
  try { const value = JSON.parse(localStorage.getItem(SESSION_KEY) || 'null'); return value?.access_token && !value.demo ? value : null; } catch { return null; }
}

function keepSession(session) {
  const next = { ...session, expires_at: session.expires_at || Math.floor(Date.now() / 1000) + Number(session.expires_in || 3600) };
  state.session = next;
  try { localStorage.setItem(SESSION_KEY, JSON.stringify(next)); } catch { /* Session remains usable in this tab. */ }
  return next;
}

async function request(path, body, token = '') {
  const headers = { apikey: config.publishableKey, 'Content-Type': 'application/json', Accept: 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  let response;
  try { response = await fetch(`${config.supabaseUrl.replace(/\/$/, '')}${path}`, { method: 'POST', headers, body: JSON.stringify(body), signal: AbortSignal.timeout(20000), cache: 'no-store' }); }
  catch { throw new Error('Sem conexão com o placar. Confira a internet e tente novamente.'); }
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const error = new Error(data?.message || data?.msg || data?.error_description || 'Não foi possível concluir a solicitação.');
    error.status = response.status;
    error.code = data?.code || data?.error_code || '';
    throw error;
  }
  return data;
}

async function refreshSession(force = false) {
  if (state.refreshPromise) return state.refreshPromise;
  const task = async () => {
    const epoch = state.modeEpoch;
    const shared = storedSession();
    if (shared && shared.user?.id === state.session?.user?.id && shared.access_token !== state.session?.access_token) state.session = shared;
    if (!force && Number(state.session?.expires_at || 0) > Date.now() / 1000 + 60) return state.session;
    if (!state.session?.refresh_token) throw Object.assign(new Error('Sua sessão expirou. Entre novamente.'), { status: 401 });
    const reference = state.session;
    try {
      const refreshed = await request('/auth/v1/token?grant_type=refresh_token', { refresh_token: reference.refresh_token });
      if (epoch !== state.modeEpoch || reference.user?.id !== state.session?.user?.id) throw sessionChangedError();
      return keepSession(refreshed);
    }
    catch (error) {
      if (epoch !== state.modeEpoch || error.code === 'SESSION_CHANGED') throw sessionChangedError();
      const updated = storedSession();
      if (updated && updated.user?.id === reference.user?.id && updated.access_token !== reference.access_token) return keepSession(updated);
      throw error;
    }
  };
  state.refreshPromise = (navigator.locks?.request ? navigator.locks.request(REFRESH_LOCK, { mode: 'exclusive' }, task) : task()).finally(() => { state.refreshPromise = null; });
  return state.refreshPromise;
}

async function rpc(name, args = {}, authenticated = false, retried = false) {
  const epoch = state.modeEpoch;
  if (authenticated) {
    await refreshSession();
    if (epoch !== state.modeEpoch) throw sessionChangedError();
  }
  try { return await request(`/rest/v1/rpc/${name}`, { p_slug: config.slug, ...args }, authenticated ? state.session?.access_token : ''); }
  catch (error) {
    if (authenticated && epoch !== state.modeEpoch) throw sessionChangedError();
    // A rejected JWT cannot have executed the action. Never retry a timed-out mutation.
    if (authenticated && error.status === 401 && !retried && state.session?.refresh_token) {
      await refreshSession(true);
      if (epoch !== state.modeEpoch) throw sessionChangedError();
      return rpc(name, args, authenticated, true);
    }
    throw error;
  }
}

function humanError(error) {
  if (error.code === '40001') return 'Outra pessoa atualizou o torneio. Carregue a versão atual antes de salvar. Suas alterações continuam aqui.';
  if (error.status === 401) return 'Sua sessão expirou. Feche a edição e entre novamente em Organizar.';
  if (error.status === 403 || error.code === '42501') return 'Este acesso não tem permissão para organizar o torneio.';
  if (error.code === 'PGRST202' || error.status === 404) return 'O placar oficial ainda está sendo preparado. Tente novamente em instantes.';
  if (/invalid login credentials/i.test(error.message || '')) return 'E-mail ou senha incorretos.';
  return error.message || 'Não foi possível concluir. Tente novamente.';
}

function setConnection(error = null) {
  state.offline = Boolean(error);
  $('connectionLine').classList.toggle('connected', !error && Boolean(state.lastContact));
  $('connectionLine').classList.toggle('offline', Boolean(error));
  $('retryButton').hidden = !error;
  if (error) $('connectionText').textContent = state.snapshot ? 'Reconectando · mantendo o último placar confirmado' : humanError(error);
  else if (state.lastContact) $('connectionText').textContent = `Placar conectado · atualizado às ${state.lastContact.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}`;
}

function acceptSnapshot(snapshot, force = false) {
  if (!snapshot?.event || !Array.isArray(snapshot.matches) || !Array.isArray(snapshot.players)) throw new Error('O placar retornou dados incompletos. Tente novamente.');
  state.lastContact = new Date();
  setConnection();
  if (state.snapshot && Number(snapshot.revision) < Number(state.snapshot.revision)) return;
  if (!state.admin) snapshot = publicSnapshot(snapshot);
  const changed = force || !state.snapshot || Number(snapshot.revision) !== Number(state.snapshot.revision);
  const previous = state.snapshot;
  state.snapshot = snapshot;
  if (state.editor && !['login', 'unlock'].includes(state.editor.type) && Number(snapshot.revision) !== Number(state.editor.revision)) {
    state.editor.conflict = true;
    $('editorConflict').hidden = false;
    updateSubmitState();
  }
  if (changed) render(previous);
}

async function poll() {
  if (state.pollPromise) return state.pollPromise;
  const epoch = state.modeEpoch;
  const admin = state.admin;
  state.pollPromise = (async () => {
    try {
      const snapshot = await rpc(admin ? 'lagercup_admin_state' : 'lagercup_public_state', {}, admin);
      if (epoch === state.modeEpoch) acceptSnapshot(snapshot);
    } catch (error) {
      if (epoch !== state.modeEpoch) return;
      if (admin && (error.status === 401 || error.status === 403 || error.code === '42501')) {
        await leaveOrganization();
        notify('Acesso de organização encerrado. Entre novamente para editar.');
        return;
      }
      setConnection(error);
      if (!state.snapshot) $('scoreboard').innerHTML = `<div class="loading-state"><h1>Lager Cup 2026</h1><p>${esc(humanError(error))}</p><button type="button" class="quiet-button" data-action="retry">Atualizar placar</button></div>`;
    }
  })().finally(() => { state.pollPromise = null; });
  return state.pollPromise;
}

function notify(message) {
  clearTimeout(toastTimer);
  $('toast').textContent = message;
  $('toast').hidden = false;
  toastTimer = window.setTimeout(() => { $('toast').hidden = true; }, 5000);
}

function adminButton(action, label, attributes = '', style = 'text-button') {
  return state.admin && !tvMode ? `<button type="button" class="${style}" data-action="${action}" ${attributes}>${label}</button>` : '';
}

function lineupButton(action, label, attributes = '', style = 'quiet-button') {
  return !tvMode ? `<button type="button" class="${style}" data-action="${action}" ${attributes}>${label}</button>` : '';
}

function teamLogo(teamId) {
  const team = teamById(state.snapshot, teamId);
  return safeImageUrl(team.crest, `/lagercup/assets/${teamId}-logo.png`);
}

function render(previous = null) {
  const snapshot = state.snapshot;
  const { event } = snapshot;
  document.title = `${event.name} ${event.edition} · Ilha Tênis`;
  $('pageTitle').textContent = `${event.name} ${event.edition} · Placar do torneio`;
  $('editionBadge').textContent = event.edition;
  $('footerEdition').textContent = event.edition;
  $('eventDates').textContent = eventDates(event);
  $('eventVenue').textContent = event.location;
  document.documentElement.style.setProperty('--ressaca', safeColor(teamById(snapshot, 'ressaca').color, '#c00058'));
  document.documentElement.style.setProperty('--cachaca', safeColor(teamById(snapshot, 'cachaca').color, '#263fc5'));
  document.querySelectorAll('.admin-only').forEach((node) => { node.hidden = !state.admin || tvMode; });
  $('organizerStrip').hidden = !state.admin || tvMode;
  $('organizeButton').textContent = state.admin ? 'Organização ativa' : 'Organizar';
  $('organizerIdentity').textContent = 'Organização · Escalação das duas equipes';
  renderScore(previous);
  $('courtGrid').innerHTML = [1, 2].map((court) => renderCourt(court)).join('');
  renderTicker();
  if (tvMode) { renderTvRosters(); renderTvHistory(); }
  if (!tvMode) { renderGames(); renderRosters(); renderRules(); }
}

function renderScore(previous) {
  const snapshot = state.snapshot;
  const summary = snapshot.summary;
  const completed = Number(summary.completed || 0);
  const score = summary.totals;
  const champion = summary.champion ? teamById(snapshot, summary.champion) : null;
  const teamBlock = (id, right) => {
    const team = teamById(snapshot, id);
    return `<div class="score-team${right ? ' right' : ''}"><img src="${esc(teamLogo(id))}" alt="" width="112" height="105"><div class="team-label"><h2>${esc(team.name)}</h2><small>${snapshot.players.filter((player) => player.team_id === id).length} atletas</small></div></div>`;
  };
  $('scoreboard').innerHTML = `<div class="score-top"><span class="phase-pill ${['window1', 'window2', 'decider'].includes(summary.phase) ? 'live' : ''}">${esc(PHASES[summary.phase] || 'Lager Cup')}</span><span>Placar geral</span></div><div class="score-content">${teamBlock('ressaca', false)}<div class="score-numbers" aria-label="${esc(teamById(snapshot, 'ressaca').name)} ${score.ressaca} pontos, ${esc(teamById(snapshot, 'cachaca').name)} ${score.cachaca} pontos"><strong class="score-number ${previous && previous.summary.totals.ressaca !== score.ressaca ? 'changed' : ''}">${score.ressaca}</strong><span class="score-divider">${tvMode ? '×' : ':'}</span><strong class="score-number ${previous && previous.summary.totals.cachaca !== score.cachaca ? 'changed' : ''}">${score.cachaca}</strong></div>${teamBlock('cachaca', true)}</div><div class="score-footer"><span>${summary.phase === 'decider' ? '<strong>Empate em 12–12.</strong> Decisão no super tie-break.' : summary.phase === 'finished' ? '<strong>Disputa concluída</strong>' : '<strong>13 pontos</strong> para conquistar o troféu'}</span><div class="score-progress" aria-label="${completed} de 12 jogos concluídos">${Array.from({ length: 12 }, (_, index) => `<i class="${index < completed ? 'done' : ''}"></i>`).join('')}<span><strong>${completed}/12</strong> jogos</span></div></div>${champion ? `<div class="champion-banner"><span aria-hidden="true">★</span>${esc(champion.name)} é campeã!${completed < 12 ? ' · A disputa continua até o 12º jogo' : ''}</div>` : ''}`;
}

function renderCourt(court) {
  const snapshot = state.snapshot;
  const match = courtMatch(snapshot, court);
  const live = match?.status === 'live';
  const decider = match?.window === 3;
  const heading = `<div class="court-heading"><h3>Quadra ${court}</h3><div class="court-meta">${match ? `<span>${decider ? 'Decisivo' : `Jogo ${String(match.number).padStart(2, '0')}`}</span><span>${esc(match.category)}</span>` : ''}${live ? '<span class="live-dot">Ao vivo</span>' : ''}</div></div>`;
  if (!match) return `<article class="court-card" data-court="${court}">${heading}<div class="court-empty"><strong>Quadra livre</strong><span>Nenhum jogo na sequência.</span></div><div class="court-bottom"><span>Acompanhe os resultados abaixo</span></div></article>`;
  const pair = (id) => `<div class="court-players ${id === 'cachaca' ? 'right' : ''}"><span class="team-marker">${esc(teamById(snapshot, id).name)}</span>${renderMatchTeam(match, id, true)}</div>`;
  const revealed = matchNames(snapshot, match, 'ressaca').length > 0;
  const label = live ? 'Em andamento' : STATUS[match.status] || 'A seguir';
  return `<article class="court-card ${live ? 'live' : ''}" data-court="${court}">${heading}<div class="court-pairings">${pair('ressaca')}<div class="court-score-wrap"><div class="court-score"><strong class="game-value">${revealed ? Number(match.score.ressaca) : '—'}</strong><span>${tvMode ? '×' : ':'}</span><strong class="game-value">${revealed ? Number(match.score.cachaca) : '—'}</strong></div><small>${decider ? 'pontos · super TB' : 'games'}</small>${match.tiebreak ? `<div class="tiebreak-inline">TB ${Number(match.tiebreak.ressaca)}${tvMode ? ' × ' : '–'}${Number(match.tiebreak.cachaca)}</div>` : ''}</div>${pair('cachaca')}</div><div class="court-bottom"><span><strong>${esc(label)}</strong> · ${decider ? 'Vale o troféu' : `${match.points} ${match.points === 1 ? 'ponto' : 'pontos'} por vitória`}</span>${!tvMode ? lineupButton('match', 'Editar jogo ↗', `data-match="${match.id}"`, 'text-button') : `<span>${esc(matchTime(match, snapshot.event.timezone))}</span>`}</div></article>`;
}

function renderTicker() {
  const snapshot = state.snapshot;
  const all = orderedMatches(snapshot);
  const next = all.filter((match) => match.status === 'scheduled').slice(0, 2);
  const results = snapshot.decider?.enabled ? [...all, snapshot.decider] : all;
  const finished = results.filter((match) => match.status === 'finished').sort((a, b) => (Date.parse(b.finished_at || '') || 0) - (Date.parse(a.finished_at || '') || 0) || b.number - a.number)[0];
  const nextText = next.length ? next.map((match) => `J${match.number} · Q${match.court} · ${matchNames(snapshot, match, 'ressaca').join(' / ')} × ${matchNames(snapshot, match, 'cachaca').join(' / ')}`).join('  |  ') : 'Confrontos aguardando escalação';
  const recentText = finished ? `${finished.window === 3 ? 'Desempate' : `J${finished.number}`} · ${teamById(snapshot, finished.winner).name} venceu por ${finished.score[finished.winner]}${tvMode ? ' × ' : '–'}${finished.score[finished.winner === 'ressaca' ? 'cachaca' : 'ressaca']}${finished.window === 3 ? ' · Campeã' : ` · +${finished.points} ${finished.points === 1 ? 'ponto' : 'pontos'}`}` : 'O placar geral considera apenas os jogos encerrados';
  $('tvTicker').innerHTML = `<div class="ticker-item"><strong>A seguir</strong><span>${esc(nextText)}</span></div><div class="ticker-item"><strong>Último resultado</strong><span>${esc(recentText)}</span></div>`;
}

function renderGames() {
  const snapshot = state.snapshot;
  $('gamesContent').classList.remove('empty-state');
  $('gamesContent').innerHTML = [1, 2].map((number) => renderWindow(number)).join('') + (snapshot.decider?.enabled ? renderWindow(3) : '');
}

function renderWindow(number) {
  if (number !== 3) return renderRoundWindow(number);
  const snapshot = state.snapshot;
  const windowState = snapshot.windows.find((item) => item.number === 3);
  const revealed = Boolean(windowState?.revealed);
  const ready = TEAM_IDS.every((id) => windowState?.submitted?.[id] === true);
  const canEdit = !revealed && snapshot.summary.decider_required;
  const actions = canEdit ? `${TEAM_IDS.map((team) => lineupButton('lineup', `${windowState?.submitted?.[team] ? '✓ Enviada' : 'Escalar'} ${esc(teamById(snapshot, team).name)}`, `data-window="3" data-team="${team}" ${windowState?.submitted?.[team] ? 'disabled' : ''}`, `quiet-button team-lineup-button ${team}`)).join('')}${lineupButton('reveal', 'Revelar confronto', `data-window="3" ${ready ? '' : 'disabled title="Aguarde o envio das duas equipes"'}`, 'primary-button')}` : '';
  return `<div class="window-block"><div class="window-heading"><div class="window-title"><span class="window-number">★</span><div><h3>Desempate · Super tie-break</h3><p>A+B · 10 pontos, com 2 de diferença</p></div></div><div class="window-actions">${actions || `<span class="window-status">${revealed ? 'Confronto revelado' : 'Escalações em segredo'}</span>`}</div></div>${!revealed ? `<div class="submission-status">${TEAM_IDS.map((id) => `<span class="${windowState?.submitted?.[id] ? 'sent' : ''}">${esc(teamById(snapshot, id).name)} · ${windowState?.submitted?.[id] ? 'Enviada e fechada' : 'Aguardando envio'}</span>`).join('')}</div>` : ''}${renderMatchRow(snapshot.decider)}</div>`;
}

function renderMatchTeam(match, team, featured = false) {
  const snapshot = state.snapshot;
  const lineup = matchLineupState(snapshot, match), entry = lineup.teams[team];
  const names = entry.names.length ? entry.names.map((name) => featured ? `<span class="player-name">${esc(name)}</span>` : esc(name)).join(featured ? '' : ' <span aria-hidden="true">/</span> ') : '';
  if (names) return names;
  if (tvMode) return '<span class="awaiting-pair">Aguardando<br>escalação</span>';
  const label = entry.sent ? 'Escalação enviada' : `Escalar ${esc(teamById(snapshot, team).name)}`;
  const hint = entry.sent ? (lineup.blind ? 'Fechada até a revelação' : 'Dupla enviada') : !lineup.eligible ? 'Aguardando resultado anterior' : entry.waiting ? `Aguarde ${teamById(snapshot, lineup.first).name} escalar` : lineup.blind ? '1ª rodada às cegas' : 'Definir dupla desta quadra';
  return `<div class="match-lineup-slot">${lineupButton('match', label, `data-match="${match.id}" data-team="${team}" ${entry.canEdit ? '' : 'disabled'}`, `quiet-button team-lineup-button ${team}`)}<small>${esc(hint)}</small></div>`;
}

function renderMatchRow(match) {
  const snapshot = state.snapshot;
  const revealed = matchLineupState(snapshot, match).revealed;
  return `<article class="match-row" data-game="${match.id}"><div class="match-info"><span class="match-num">${match.window === 3 ? '★' : String(match.number).padStart(2, '0')}</span><div><strong>${esc(match.category)} · Q${match.court}</strong><small>${esc(matchTime(match, snapshot.event.timezone))}</small></div></div><div class="match-side left">${renderMatchTeam(match, 'ressaca')}</div><div class="match-result"><div class="result-score"><span class="${match.winner === 'ressaca' ? 'winner-score' : ''}">${revealed ? Number(match.score.ressaca) : '—'}</span> : <span class="${match.winner === 'cachaca' ? 'winner-score' : ''}">${revealed ? Number(match.score.cachaca) : '—'}</span></div><small>${match.tiebreak ? `TB ${Number(match.tiebreak.ressaca)}–${Number(match.tiebreak.cachaca)}` : match.window === 3 ? 'SUPER TB' : match.status === 'finished' ? `+${match.points} ${match.points === 1 ? 'ponto' : 'pontos'}` : 'GAMES'}</small></div><div class="match-side right">${renderMatchTeam(match, 'cachaca')}</div><div class="match-tail"><span class="status-label ${match.status}">${esc(STATUS[match.status] || '')}</span>${lineupButton('match', `${icons.edit} Editar jogo`, `data-match="${match.id}"`, 'text-button')}</div></article>`;
}

function renderTvRosters() {
  const snapshot = state.snapshot;
  TEAM_IDS.forEach((id) => {
    const team = teamById(snapshot, id);
    const target = id === 'ressaca' ? $('tvRessaca') : $('tvCachaca');
    target.classList.toggle('ressaca', id === 'ressaca');
    target.classList.toggle('cachaca', id === 'cachaca');
    target.setAttribute('aria-label', `Elenco ${team.name}`);
    target.innerHTML = `<div class="tv-roster-heading"><span>12 ATLETAS</span><h2>${esc(team.name)}</h2></div><div class="tv-roster-categories">${['A', 'B'].map((category) => `<div class="tv-roster-category"><h3>Categoria ${category}</h3><ul>${snapshot.players.filter((player) => player.team_id === id && player.category === category).map((player) => {
      const progress = playerProgress(snapshot, player.id);
      return `<li class="${progress.status}"><span class="tv-roster-name">${esc(player.name)}</span><span class="tv-roster-status" title="${esc(progress.label)}" aria-label="${esc(progress.label)}">${progress.status === 'live' ? 'Em quadra' : progress.status === 'withdrawn' ? 'Retirado' : progress.completed > 2 ? `${progress.completed} jogos` : `${progress.completed}/2`}</span></li>`;
    }).join('')}</ul></div>`).join('')}</div>`;
  });
}

function renderTvHistory() {
  const snapshot = state.snapshot;
  const matches = snapshot.decider?.enabled ? [...orderedMatches(snapshot), snapshot.decider] : orderedMatches(snapshot);
  const finished = matches.filter((match) => match.status === 'finished').sort((a, b) => (Date.parse(b.finished_at || '') || 0) - (Date.parse(a.finished_at || '') || 0) || b.number - a.number);
  const row = (match) => {
    const decider = match.window === 3;
    const names = (team) => `<div class="tv-history-pair ${team}">${matchNames(snapshot, match, team).map((name) => `<span>${esc(name)}</span>`).join('')}</div>`;
    const detail = match.tiebreak ? `TB ${Number(match.tiebreak.ressaca)} × ${Number(match.tiebreak.cachaca)}` : decider ? 'Troféu' : `+${Number(match.points)} ${match.points === 1 ? 'ponto' : 'pontos'}`;
    return `<article class="tv-history-row" data-match="${match.id}"><div class="tv-history-meta"><strong>${decider ? 'Final' : `J${String(match.number).padStart(2, '0')}`}</strong><span>${decider ? 'Super TB' : esc(match.category)}</span></div><div class="tv-history-result">${names('ressaca')}<div class="tv-history-score-wrap"><div class="tv-history-score" aria-label="${esc(teamById(snapshot, 'ressaca').name)} ${Number(match.score.ressaca)}, ${esc(teamById(snapshot, 'cachaca').name)} ${Number(match.score.cachaca)}. Vitória de ${esc(teamById(snapshot, match.winner).name)}"><strong class="${match.winner === 'ressaca' ? 'won' : ''}">${Number(match.score.ressaca)}</strong><span aria-hidden="true">×</span><strong class="${match.winner === 'cachaca' ? 'won' : ''}">${Number(match.score.cachaca)}</strong></div><small>${detail}</small></div>${names('cachaca')}</div></article>`;
  };
  const rows = Math.max(3, ...[1, 2].map((court) => finished.filter((match) => match.court === court).length));
  $('tvHistory').style.setProperty('--history-rows', rows);
  $('tvHistory').classList.toggle('spacious', rows <= 4);
  $('tvHistory').innerHTML = `<div class="tv-history-heading"><h2>Histórico de placares</h2><span>${finished.length} ${finished.length === 1 ? 'jogo encerrado' : 'jogos encerrados'}</span></div><div class="tv-history-grid">${[1, 2].map((court) => {
    const results = finished.filter((match) => match.court === court);
    return `<section class="tv-history-court" data-court="${court}" aria-label="Resultados da quadra ${court}"><div class="tv-history-labels"><h3>Quadra ${court}</h3><span>${esc(teamById(snapshot, 'ressaca').name)}</span><span aria-hidden="true">×</span><span>${esc(teamById(snapshot, 'cachaca').name)}</span></div><div class="tv-history-list">${results.length ? results.map(row).join('') : '<p class="tv-history-empty">Nenhum jogo encerrado nesta quadra.</p>'}</div></section>`;
  }).join('')}</div>`;
}

function renderRosters() {
  const snapshot = state.snapshot;
  $('rosterGrid').innerHTML = TEAM_IDS.map((id) => {
    const team = teamById(snapshot, id);
    return `<article class="roster-card ${id}"><div class="roster-header"><img src="${esc(teamLogo(id))}" alt="" width="73" height="72"><div><h3>${esc(team.name)}</h3><p>6 atletas A · 6 atletas B</p></div>${adminButton('team', `${icons.edit} Editar`, `data-team="${id}"`)}</div><div class="roster-categories">${['A', 'B'].map((category) => `<div><h4 class="category-title">CATEGORIA ${category}</h4><ul class="roster-list">${snapshot.players.filter((player) => player.team_id === id && player.category === category).map((player) => {
      const progress = playerProgress(snapshot, player.id);
      return `<li class="roster-player"><div><strong>${esc(player.name)}</strong><small class="${progress.status}">${esc(progress.label)}</small></div>${adminButton('player', icons.edit, `data-player="${esc(player.id)}" aria-label="Editar ${esc(player.name)}"`, 'icon-button')}</li>`;
    }).join('')}</ul></div>`).join('')}</div></article>`;
  }).join('');
}

function renderRoundWindow(number) {
  const snapshot = state.snapshot;
  return `<div class="window-block"><div class="window-heading"><div class="window-title"><span class="window-number">0${number}</span><div><h3>${number}ª janela · ${number === 1 ? 'A+A e B+B' : 'A+B'}</h3><p>3 rodadas de 2 jogos · ${number === 1 ? '1 ponto' : '3 pontos'} por vitória</p></div></div><span class="window-status">1ª rodada às cegas · Demais: vencedor escala primeiro</span></div>${[1, 2, 3].map((round) => {
    const progress = roundState(snapshot, round, number);
    const attributes = `data-window="${number}" data-round="${round}"`;
    const status = progress.complete ? 'Rodada encerrada' : round > 1 ? 'Cada quadra segue após confirmar seu resultado anterior' : progress.revealed ? 'Confrontos revelados' : progress.eligible ? 'Escolhas às cegas' : number === 2 ? 'Após os 6 jogos da 1ª janela' : 'Aguardando abertura';
    const reveal = round === 1 && progress.canEdit ? lineupButton('reveal', 'Revelar confrontos', `${attributes} ${progress.canReveal ? '' : 'disabled title="Aguarde as duas equipes enviarem as duplas das duas quadras"'}`, 'primary-button') : '';
    return `<div class="round-block"><div class="round-heading"><h4>Rodada ${round}<span>${status}</span></h4><div class="window-actions">${reveal}</div></div>${progress.matches.map((match) => renderMatchRow(match)).join('')}</div>`;
  }).join('')}</div>`;
}

function renderRules() {
  const { event } = state.snapshot;
  const section = (number, title, body, className = '') => `<article class="rule-card ${className}"><div class="rule-heading"><span>${number}</span><h3>${title}</h3></div><div class="rule-body">${body}</div></article>`;
  $('rulesTitle').textContent = `Regras · ${event.name} ${event.edition}`;
  $('rulesDate').textContent = `${eventDates(event)} · ${event.location}`;
  $('rulesContent').innerHTML = [
    section('01', 'Equipes', `<p><strong>${esc(teamById(state.snapshot, 'cachaca').name)} e ${esc(teamById(state.snapshot, 'ressaca').name)}</strong>, sorteadas pelo ChatGPT, têm 12 jogadores cada: <strong>6 da categoria A e 6 da categoria B.</strong></p><p>Cada jogador será escalado <strong>uma vez por janela</strong>, totalizando duas partidas regulares, salvo substituição excepcional por sorteio.</p>`),
    section('02', 'Janela 1 · Mesma categoria', '<p><strong>Três rodadas de dois jogos:</strong> A+A na quadra 1 e B+B na quadra 2, totalizando 3 duplas de cada categoria por equipe.</p><ol class="round-steps"><li>Somente os <strong>dois primeiros jogos</strong> (1ª rodada) são às cegas. Cada capitão envia uma dupla A+A e uma B+B, sem ver a escolha adversária. O botão <strong>Revelar confrontos</strong> só fica disponível após o envio completo das duas equipes.</li><li>Nas rodadas 2 e 3, a <strong>equipe vencedora do jogo anterior em cada quadra anuncia primeiro</strong> a próxima dupla. A adversária vê essa escolha e monta sua resposta.</li><li>Assim que o resultado de uma quadra for <strong>confirmado pela organização</strong>, a próxima escolha dessa quadra é liberada, sem esperar a outra. Cada atleta joga uma vez por janela: na última rodada, entram os atletas restantes de cada categoria.</li></ol><p>Depois do envio, a dupla fica definida e não pode ser trocada por estratégia. A primeira rodada é revelada em conjunto; nas demais, o confronto aparece automaticamente após a adversária responder à dupla vencedora e já pode ser iniciado.</p><p class="rule-highlight">6 jogos · 1 ponto por vitória</p>', 'rule-wide'),
    section('03', 'Janela 2 · Duplas A+B', '<p><strong>Três rodadas de dois jogos</strong>, utilizando as duas quadras, após a conclusão dos seis jogos da 1ª janela.</p><ol class="round-steps"><li>Somente os <strong>dois primeiros jogos</strong> (1ª rodada) são às cegas. Cada capitão envia duas duplas A+B, uma por quadra, sem ver a escolha adversária. <strong>Revelar confrontos</strong> só é liberado após as duas equipes enviarem suas escolhas.</li><li>Nas rodadas seguintes, a <strong>equipe vencedora do jogo anterior em cada quadra anuncia primeiro</strong> sua próxima dupla para aquela quadra. A adversária conhece a escolha e, então, monta sua dupla.</li><li>Com o <strong>resultado anterior confirmado na própria quadra</strong>, as próximas escolhas já podem começar, sem esperar a outra quadra. Se cada equipe vencer em uma quadra, cada uma anuncia primeiro onde venceu. Após os dois envios daquela quadra, o confronto aparece automaticamente e pode ser iniciado, sem outro botão de revelação.</li></ol><p>A dupla anunciada fica definida e <strong>não pode ser alterada por estratégia.</strong> Só podem ser utilizados jogadores que ainda não tenham participado dessa janela, salvo a substituição excepcional por sorteio prevista abaixo.</p><p class="rule-highlight">6 jogos · 3 pontos por vitória</p>', 'rule-wide'),
    section('04', 'Formato das partidas', `<ul><li><strong>Super Set de 8 games.</strong></li><li>${event.no_ad ? '<strong>Sem vantagem:</strong> em 40 iguais, disputa-se um ponto decisivo. A dupla recebedora escolhe o lado, sem trocar os recebedores de posição.' : 'Com vantagem em 40 iguais.'}</li><li>Em <strong>7 a 7</strong>, tie-break até <strong>${Number(event.tiebreak_target) || 7} pontos</strong>, com diferença mínima de dois. O resultado final será 8–7.</li><li>As duplas permanecem fixas, salvo substituição por lesão ou desistência, autorizada e sorteada pela organização.</li></ul>`),
    section('05', 'Pontuação e título', '<p>São <strong>24 pontos em disputa.</strong> Vence a equipe com maior pontuação ao final dos 12 jogos.</p><p><strong>13 pontos ou mais garantem o título</strong>, mas todos os jogos previstos serão realizados.</p><p>A diferença de games não altera o valor da vitória.</p>'),
    section('06', 'Empate em 12 a 12', '<p>Cada capitão escolhe <strong>uma dupla A+B, às cegas</strong>, podendo repetir uma parceria anterior.</p><p>A decisão será em <strong>super tie-break até 10 pontos</strong>, com diferença mínima de dois. A equipe vencedora será campeã.</p>', 'rule-wide'),
    section('07', 'Organização dos jogos', '<ul><li><strong>Aquecimento:</strong> até 5 minutos por partida.</li><li><strong>Descanso:</strong> mínimo de 20 minutos entre partidas do mesmo jogador.</li><li><strong>Tolerância:</strong> 15 minutos após a chamada oficial, com quadra disponível e descanso cumprido.</li><li><strong>W.O. ou abandono:</strong> a equipe adversária recebe os pontos previstos para o confronto.</li><li><strong>Lesão ou desistência:</strong> a organização poderá substituir um atleta antes ou <strong>durante a partida</strong>, preservando o placar. O substituto será sorteado entre atletas disponíveis <strong>da mesma equipe e da mesma categoria</strong>, excluindo quem está em quadra, já foi retirado ou está reservado em outro confronto.</li><li><strong>Sorteio de substituto:</strong> poderá repetir um atleta que já jogou nessa janela, exclusivamente para concluir o torneio. <strong>Não haverá livre escolha do capitão.</strong> A saída, o motivo e o atleta sorteado ficarão registrados; o sorteado assume a vaga e o placar existente. O atleta retirado deixa de estar disponível para novas escalações.</li><li><strong>Vaga sem atleta disponível:</strong> se uma retirada ou substituição deixar a equipe sem atletas suficientes da categoria, a organização poderá preencher a vaga por sorteio ao enviar a escalação, com justificativa. A exceção só é liberada quando o sistema confirmar a falta de atletas; não permite escolher manualmente alguém que já jogou.</li><li><strong>Resultados:</strong> devem ser conferidos pelas duas duplas e informados à organização.</li><li><strong>Interrupções:</strong> a partida será retomada com o placar e a ordem de saque preservados.</li></ul>', 'rule-wide'),
  ].join('');
  $('ruleDetail').textContent = 'Dúvidas e situações não previstas serão resolvidas pela organização.';
}

async function enterOrganization() {
  if (tvMode || state.admin) return;
  $('organizeButton').disabled = true;
  const epoch = state.modeEpoch;
  try {
    state.session = storedSession();
    if (!state.session) { openEditor('login'); return; }
    openEditor('unlock');
  } catch (error) {
    if (epoch !== state.modeEpoch) return;
    if (error.status === 401) { state.session = null; openEditor('login'); }
    else notify(humanError(error));
  } finally { $('organizeButton').disabled = false; }
}

async function leaveOrganization() {
  state.returnToEditor = null;
  state.modeEpoch += 1;
  const epoch = state.modeEpoch;
  state.admin = false;
  closeEditor(true);
  // Discard private lineups immediately; the next read is anonymous.
  if (state.snapshot) {
    state.snapshot = publicSnapshot(state.snapshot);
    render();
  }
  try {
    const snapshot = await rpc('lagercup_public_state');
    if (epoch === state.modeEpoch) acceptSnapshot(snapshot, true);
  } catch (error) { if (epoch === state.modeEpoch) setConnection(error); }
}

async function switchCaptainAccount() {
  if (state.pending) return;
  if (state.editor?.dirty && !window.confirm('Trocar de conta e descartar a escalação ainda não enviada?')) return;
  const token = state.session?.access_token;
  state.returnToEditor = null;
  state.modeEpoch += 1;
  state.admin = false;
  state.session = null;
  try { localStorage.removeItem(SESSION_KEY); } catch { /* In-memory state is still cleared. */ }
  closeEditor(true);
  if (state.snapshot) {
    state.snapshot = publicSnapshot(state.snapshot);
    render();
  }
  openEditor('login');
  if (token) request('/auth/v1/logout?scope=local', {}, token).catch(() => {});
}

function field(name, label, value = '', type = 'text', extra = '', wide = false) {
  return `<label class="field${wide ? ' wide' : ''}"><span>${label}</span><input name="${name}" type="${type}" value="${esc(value)}" ${extra}></label>`;
}

function reasonField(required = true, label = 'Motivo da correção') {
  return `<label class="field wide"><span>${label}</span><textarea name="reason" rows="2" maxlength="500" ${required ? 'required minlength="5"' : ''} placeholder="Descreva o motivo para manter o histórico"></textarea></label>`;
}

function footer(buttons = '<button class="primary-button" type="submit">Salvar alterações</button>') {
  return `<button class="quiet-button" type="button" data-editor-action="cancel">Cancelar</button>${buttons}`;
}

function openEditor(type, params = {}) {
  if (!['login', 'unlock'].includes(type) && (!state.admin || !state.snapshot || tvMode)) return;
  if (type === 'match') {
    const match = Number(params.match) === 13 ? state.snapshot.decider : state.snapshot.matches.find((item) => item.id === Number(params.match));
    if (!match) return;
    const lineup = matchLineupState(state.snapshot, match);
    params = { ...params, window: lineup.window, round: lineup.round, court: lineup.round > 1 ? lineup.court : null };
    if (!lineup.teams[params.team]?.canEdit) params.team = null;
  }
  state.editor = { type, params, revision: state.snapshot?.revision, snapshot: state.snapshot ? structuredClone(state.snapshot) : null, dirty: false, conflict: false };
  $('editorError').hidden = true;
  $('editorConflict').hidden = true;
  $('reloadEditor').textContent = (type === 'lineup' || type === 'match' && params.team) ? 'Atualizar mantendo escolhas' : 'Carregar a versão atual';
  $('editorEyebrow').textContent = type === 'login' ? 'ACESSO DA EQUIPE' : 'ORGANIZAÇÃO';
  const templates = { unlock: unlockEditor, login: loginEditor, event: eventEditor, team: teamEditor, player: playerEditor, lineup: lineupEditor, match: matchEditor, substitute: substituteEditor, reveal: revealEditor };
  const result = templates[type]?.(state.editor);
  if (!result) return;
  $('editorTitle').textContent = result.title;
  $('editorBody').innerHTML = result.body;
  $('editorFooter').innerHTML = result.footer ?? footer();
  if (!$('editorDialog').open) $('editorDialog').showModal();
  if (type === 'lineup' || type === 'match' && params.team) updateLineupOptions();
  if (type === 'match') updateScoreFeedback();
}

function unlockEditor() {
  return { title: 'Senha da organização', body: `<div class="form-grid">${field('organizer_pin', 'Senha do torneio', '', 'password', 'required maxlength="64" autocomplete="off" autofocus', true)}</div>`, footer: footer('<button class="primary-button" type="submit">Liberar organização</button>') };
}

function loginEditor() {
  return { title: 'Entrar para organizar', body: `<p class="editor-help">Use o mesmo acesso de administrador do Ilha Play.</p><div class="form-grid">${field('email', 'E-mail', '', 'email', 'required autocomplete="username"', true)}${field('password', 'Senha', '', 'password', 'required autocomplete="current-password"', true)}</div><p class="editor-help" style="margin-top:16px"><a href="/adm" target="_blank" rel="noopener">Esqueceu a senha? Abra o ADM do Ilha ↗</a></p>`, footer: footer('<button class="primary-button" type="submit">Entrar</button>') };
}

function eventEditor(editor) {
  const event = editor.snapshot.event;
  const started = Boolean(event.started_at) || editor.snapshot.matches.some((match) => ['live', 'finished'].includes(match.status));
  return { title: 'Detalhes do torneio', body: `<div class="form-grid">${field('name', 'Nome do evento', event.name, 'text', 'required maxlength="80"')}${field('edition', 'Edição', event.edition, 'number', 'required min="2026" max="2100"')}${field('start_date', 'Primeiro dia', event.start_date, 'date', 'required')}${field('end_date', 'Último dia', event.end_date, 'date', 'required')}${field('location', 'Local', event.location, 'text', 'required maxlength="120"', true)}${field('timezone', 'Fuso horário', event.timezone, 'text', 'required maxlength="80" spellcheck="false" autocomplete="off"', true)}<label class="checkbox-field"><input name="no_ad" type="checkbox" ${event.no_ad ? 'checked' : ''} ${started ? 'disabled' : ''}> No-Ad (ponto decisivo)</label>${field('tiebreak_target', 'Pontos do tie-break', event.tiebreak_target || 7, 'number', `required min="5" max="21" ${started ? 'disabled' : ''}`)}</div>${started ? '<p class="editor-help">As regras ficam travadas após o primeiro jogo começar.</p>' : ''}` };
}

function teamEditor(editor) {
  const team = teamById(editor.snapshot, editor.params.team);
  return { title: `Equipe ${team.name}`, body: `<div class="form-grid">${field('name', 'Nome da equipe', team.name, 'text', 'required maxlength="40"')}${field('color', 'Cor da equipe', safeColor(team.color, '#c00058'), 'color', 'required')}${field('crest', 'Link do escudo', team.crest || `/lagercup/assets/${team.id}-logo.png`, 'text', 'required maxlength="500"', true)}</div><p class="editor-help" style="margin-top:15px">Use uma imagem HTTPS ou um arquivo deste site. A posição da equipe no placar é mantida.</p>` };
}

function playerEditor(editor) {
  const player = editor.snapshot.players.find((item) => item.id === editor.params.player);
  const played = playerWithdrawn(editor.snapshot, player) || [...editor.snapshot.matches, editor.snapshot.decider].filter(Boolean).some((match) => (match.started_at || ['live', 'finished'].includes(match.status)) && [...(match.players?.[player.team_id] || []), ...(match.participated_players?.[player.team_id] || [])].includes(player.id));
  return { title: `Atleta · ${teamById(editor.snapshot, player.team_id).name}`, body: `<p class="editor-help">Categoria ${player.category}. Resultados encerrados mantêm os nomes registrados no momento da partida.</p><div class="form-grid">${field('name', 'Nome do atleta', player.name, 'text', 'required maxlength="80"', true)}<label class="checkbox-field field wide"><input name="replace" type="checkbox" ${played ? 'disabled' : ''}> Substituir por outro atleta</label>${reasonField(true)}</div>${played ? '<p class="editor-help" style="margin-top:12px">Este atleta já participou ou foi retirado do torneio. Aqui, só é possível corrigir a grafia com justificativa. Substituições são feitas pelo sorteio em Editar jogo.</p>' : ''}` };
}

function lineupEditor(editor) {
  const { snapshot, params } = editor;
  const number = Number(params.window), round = Number(params.round), court = Number(params.court) || null;
  const team = params.team;
  if (snapshot.lineup_mode !== 'shared_sealed' || !TEAM_IDS.includes(team)) return { title: 'Escalação indisponível', body: '<div class="notice">Atualize a página para carregar o fluxo de escalação das equipes.</div>', footer: footer('') };
  const roundMode = [1, 2].includes(number);
  const windowState = snapshot.windows.find((item) => item.number === number);
  const progress = roundMode ? roundState(snapshot, round, number) : null;
  const rows = roundMode && round > 1 ? [court - 1] : roundMode ? [0, 1] : [0];
  const editable = roundMode ? rows.every((index) => courtLineupState(snapshot, team, number, round, index + 1).canEdit) : number === 3 && snapshot.summary.decider_required && !windowState?.revealed && !windowState?.submitted?.[team];
  if (!editable) return { title: 'Escalação indisponível', body: '<div class="notice">Esta escolha já foi enviada ou ainda aguarda a etapa anterior. Confira o andamento da rodada antes de continuar.</div>', footer: footer('') };
  const pairs = (roundMode ? [0, 1] : [0]).map(() => [null, null]);
  const categories = roundMode ? roundCategories(number) : lineupCategories(3);
  const heading = roundMode ? `${number}ª janela · Rodada ${round}${court ? ` · Q${court}` : ''}` : 'Desempate';
  const first = court ? progress.firstTeams[court - 1] : null;
  const announced = first && first !== team ? roundPairs(snapshot, first, round, number)[court - 1] : [];
  const announcement = announced.filter(Boolean).map((id) => snapshot.players.find((player) => player.id === id)?.name || 'Atleta');
  const description = !roundMode || round === 1 ? 'Escolha as duplas desta equipe e envie. Depois do envio, ninguém consegue reabrir ou consultar a escolha antes da revelação conjunta. A outra equipe pode ser escalada nesta mesma sessão.' : first === team ? 'Esta equipe venceu o jogo anterior nesta quadra. Enviar anuncia sua dupla para a adversária e trava a escolha.' : 'A adversária já anunciou sua dupla. Ao enviar a resposta, o confronto fica completo e aparece automaticamente.';
  return { title: `${heading} · ${teamById(snapshot, team).name}`, body: `<div class="notice">${description}</div>${announcement.length === 2 ? `<div class="notice announcement"><strong>${esc(teamById(snapshot, first).name)} anunciou</strong><br>${announcement.map(esc).join(' + ')}</div>` : ''}<div class="lineup-grid">${rows.map((index) => `<div class="lineup-row"><span>${roundMode ? `Q${index + 1}` : 'Dupla'}<br>${categories[index].join('+')}</span>${categories[index].map((category, side) => `<label class="field"><span class="sr-only">${roundMode ? 'Quadra' : 'Dupla'} ${index + 1}, atleta ${side + 1}, categoria ${category}</span><select name="pair-${index}-${side}" data-pair-index="${index}" data-pair-side="${side}" data-category="${category}"><option value="">Selecionar ${category}</option>${availableLineupPlayers(snapshot, team, category, number, round).map((player) => `<option value="${esc(player.id)}" ${pairs[index]?.[side] === player.id ? 'selected' : ''}>${esc(player.name)}</option>`).join('')}</select></label>`).join('')}</div>`).join('')}</div><div class="lineup-summary" id="lineupSummary"></div><div id="lineupDrawReason" class="editor-subform" hidden><div class="notice">A equipe ficou sem atletas disponíveis para estas vagas. O sistema sorteará o substituto da mesma categoria ao confirmar o envio, sem escolha manual.</div>${field('draw_reason', 'Motivo do sorteio', '', 'text', 'minlength="5" maxlength="500"', true)}</div>`, footer: footer('<button class="primary-button" type="submit" data-command="submit-lineup">Enviar e fechar escalação</button>') };
}

function revealEditor(editor) {
  const number = Number(editor.params.window), round = Number(editor.params.round), court = Number(editor.params.court);
  const roundMode = [1, 2].includes(number), perCourt = roundMode && round > 1;
  const windowState = editor.snapshot.windows.find((item) => item.number === number);
  const progress = roundMode ? roundState(editor.snapshot, round, number) : null;
  const ready = roundMode ? perCourt ? [1, 2].includes(court) && progress.canRevealCourts[court - 1] : progress.canReveal : number === 3 && !windowState?.revealed && TEAM_IDS.every((team) => windowState?.submitted?.[team] === true);
  if (!ready) return { title: 'Confrontos ainda protegidos', body: '<div class="notice">As duas equipes precisam enviar suas escolhas antes da revelação.</div>', footer: footer('') };
  return { title: roundMode ? `Revelar ${perCourt ? `quadra ${court} · ` : ''}rodada ${round} · ${number}ª janela` : 'Revelar o desempate', body: `<div class="notice warning">As duas equipes já enviaram suas escolhas. Ao confirmar, ${perCourt ? `o confronto da quadra ${court} será publicado e poderá começar, sem esperar a outra quadra` : 'os confrontos completos serão publicados ao mesmo tempo para todos'}. As duplas enviadas não podem ser alteradas por estratégia.</div><div class="submission-status">${TEAM_IDS.map((id) => `<span class="sent">${esc(teamById(editor.snapshot, id).name)} · Enviada</span>`).join('')}</div>`, footer: footer('<button class="primary-button" type="submit">Confirmar revelação</button>') };
}

function matchEditor(editor) {
  const snapshot = editor.snapshot;
  const match = Number(editor.params.match) === 13 ? snapshot.decider : snapshot.matches.find((item) => item.id === Number(editor.params.match));
  if (!match) return null;
  const finished = match.status === 'finished';
  const live = match.status === 'live';
  const lineup = matchLineupState(snapshot, match);
  const revealed = lineup.revealed;
  const selectedTeam = editor.params.team && lineup.teams[editor.params.team]?.canEdit ? editor.params.team : null;
  const selection = selectedTeam ? lineupEditor(editor) : null;
  const decider = match.window === 3;
  const roundReady = match.window === 3 || roundState(snapshot, Math.ceil((match.number - (match.window - 1) * 6) / 2), match.window).eligibleCourts[match.court - 1];
  const teamFields = (tiebreak = false) => TEAM_IDS.map((id) => `<label class="field"><span>${esc(teamById(snapshot, id).name)}</span><div class="score-stepper"><button type="button" class="icon-button" data-editor-action="step" data-input="${tiebreak ? 'tb_' : ''}${id}" data-step="-1" aria-label="Diminuir ${tiebreak ? 'tie-break' : 'placar'} de ${esc(teamById(snapshot, id).name)}">−</button><input type="number" name="${tiebreak ? 'tb_' : ''}${id}" min="0" max="${tiebreak || decider ? 99 : 8}" step="1" value="${Number(tiebreak ? match.tiebreak?.[id] || 0 : match.score[id])}" required aria-label="${tiebreak ? 'Tie-break' : 'Placar'} de ${esc(teamById(snapshot, id).name)}"><button type="button" class="icon-button" data-editor-action="step" data-input="${tiebreak ? 'tb_' : ''}${id}" data-step="1" aria-label="Aumentar ${tiebreak ? 'tie-break' : 'placar'} de ${esc(teamById(snapshot, id).name)}">+</button></div></label>`).join('');
  const schedule = `<div class="editor-subform"><h3 class="editor-section-title" style="margin-top:0">Quadra e horário</h3><div class="form-grid"><label class="field"><span>Quadra</span><select name="court" ${match.window !== 3 ? 'disabled' : ''}><option value="1" ${match.court === 1 ? 'selected' : ''}>Quadra 1</option><option value="2" ${match.court === 2 ? 'selected' : ''}>Quadra 2</option></select></label>${field('scheduled_at', snapshot.event.timezone === 'America/Sao_Paulo' ? 'Horário de Brasília' : `Horário · ${esc(snapshot.event.timezone)}`, toLocalInput(match.scheduled_at, snapshot.event.timezone), 'datetime-local')}</div><div class="match-actions"><button type="submit" class="quiet-button" data-command="schedule">${match.window !== 3 ? 'Salvar horário' : 'Salvar horário e quadra'}</button></div></div>`;
  let controls = '';
  if (!revealed) controls = `<div class="notice">${lineup.blind ? 'O placar será liberado após revelar as duas partidas iniciais.' : 'O placar será liberado assim que as duas equipes enviarem a dupla deste jogo.'}</div>`;
  else if (!live && !finished && !roundReady) controls = '<div class="notice">Confirme o resultado anterior desta quadra para continuar. A 2ª janela exige os seis jogos da 1ª encerrados.</div>';
  else if (!live && !finished) controls = '<div class="notice">Tudo pronto para entrar em quadra. Inicie o jogo para lançar os games.</div>';
  else controls = `<h3 class="editor-section-title" style="margin-top:0">${decider ? 'Pontos do super tie-break' : 'Games'}</h3><div class="score-inputs">${teamFields()}</div>${!decider ? `<div class="editor-subform"><label class="checkbox-field"><input name="has_tiebreak" type="checkbox" ${match.tiebreak ? 'checked' : ''}> Houve tie-break (7–7)</label><div id="tiebreakFields" class="score-inputs" ${match.tiebreak ? '' : 'hidden'}>${teamFields(true)}</div></div>` : ''}<p class="score-status" id="scoreStatus"></p>${finished ? `<div class="notice warning" style="margin-top:15px">Corrigir um resultado recalcula os pontos, o campeão e a necessidade de desempate.</div>${reasonField(true)}` : ''}`;
  const substitutions = (match.substitutions || []).map((entry) => `<li>${esc(entry.out_name || snapshot.players.find((player) => player.id === entry.out_player_id)?.name || 'Atleta')} → <strong>${esc(entry.in_name || snapshot.players.find((player) => player.id === entry.in_player_id)?.name || 'Substituto')}</strong> · sorteio</li>`).join('');
  const replacement = !finished && revealed && !decider ? `<div class="editor-subform"><button type="button" class="quiet-button" data-editor-action="substitute">Trocar atleta / sortear novo</button><p class="editor-help replacement-help">Lesão ou desistência: sorteio da mesma equipe e categoria, mantendo o placar.</p></div>` : '';
  const history = substitutions ? `<div class="substitution-history"><h3>Substituições registradas</h3><ul>${substitutions}</ul></div>` : '';
  const buttons = finished ? '<button type="submit" class="danger-button" data-command="reopen" formnovalidate>Reabrir jogo</button><button type="submit" class="primary-button" data-command="finish">Confirmar correção</button>' : live ? '<button type="submit" class="quiet-button" data-command="score">Salvar placar</button><button type="submit" class="primary-button" data-command="finish">Confirmar resultado</button>' : revealed && roundReady ? '<button type="submit" class="primary-button" data-command="start">Iniciar jogo</button>' : '';
  const teamActions = !revealed ? `<div class="match-team-actions">${TEAM_IDS.map((team) => {
    const entry = lineup.teams[team];
    const detail = entry.sent ? 'Enviada e fechada' : !lineup.eligible ? 'Aguardando etapa anterior' : entry.waiting ? `Aguarde ${teamById(snapshot, lineup.first).name}` : lineup.blind ? 'Enviar as duas duplas' : 'Escolher dupla';
    return `<button type="button" class="quiet-button team-lineup-button ${team} ${selectedTeam === team ? 'selected' : ''}" data-editor-action="match-team" data-team="${team}" ${entry.canEdit ? '' : 'disabled data-inactive="1"'}><strong>${esc(teamById(snapshot, team).name)}</strong><small>${esc(detail)}</small></button>`;
  }).join('')}</div>` : '';
  const lineupPanel = !revealed ? `<section class="match-lineup-panel"><h3 class="editor-section-title">Escalação${lineup.blind ? ' · às cegas' : ''}</h3>${teamActions}${selection ? `<div class="match-selection">${selection.body}</div>` : `<p class="editor-help">${lineup.canReveal ? (lineup.blind ? 'As duas equipes enviaram. Revele os confrontos para continuar.' : 'As duas equipes enviaram. Publique o confronto pendente para continuar.') : !lineup.eligible ? 'A próxima escalação será liberada após a confirmação do resultado anterior.' : lineup.blind ? 'Cada equipe envia suas duas duplas nesta tela. As escolhas permanecem ocultas até a revelação conjunta.' : 'A vencedora da partida anterior nesta quadra escala primeiro. A adversária responde aqui.'}</p>`}</section>` : '';
  const revealButton = !revealed && lineup.canReveal ? `<button type="submit" class="primary-button" data-command="reveal-match">${lineup.blind ? 'Revelar confrontos' : 'Publicar confronto pendente'}</button>` : '';
  const context = `<p class="match-editor-context">${decider ? 'Desempate' : `${match.window}ª janela · Rodada ${lineup.round}`} · Quadra ${match.court} · ${esc(match.category)}</p>`;
  return { title: decider ? 'Editar desempate' : `Editar jogo ${String(match.number).padStart(2, '0')}`, body: `${context}<div class="match-editor-teams">${TEAM_IDS.map((id) => `<div><strong>${esc(teamById(snapshot, id).name)}</strong><small>${lineup.teams[id].names.map(esc).join(' + ') || (lineup.teams[id].sent ? 'Escalação enviada · fechada' : 'Aguardando escalação')}</small></div>`).join('')}</div>${lineupPanel}<section class="match-score-panel"><h3 class="editor-section-title">Placar</h3>${controls}</section>${!finished && !live && !selection ? schedule : ''}${replacement}${history}`, footer: selection ? selection.footer : footer(buttons || revealButton) };

}

function substituteEditor(editor) {
  const { snapshot, params } = editor;
  const match = snapshot.matches.find((item) => item.id === Number(params.match));
  if (!match || ![1, 2].includes(match.window) || !['scheduled', 'live'].includes(match.status)) return { title: 'Substituição indisponível', body: '<div class="notice">O sorteio está disponível em jogos revelados que ainda não terminaram.</div>', footer: footer('') };
  const players = TEAM_IDS.flatMap((team) => (match.players?.[team] || []).map((id) => snapshot.players.find((player) => player.id === id)).filter(Boolean));
  return { title: `Sortear substituto · Jogo ${String(match.number).padStart(2, '0')}`, body: `<div class="notice warning">O sorteio confirma a troca imediatamente, preservando o placar. O substituto terá a mesma equipe e categoria; quem está em quadra, retirado ou reservado em outro jogo não participa. Pode ser sorteado alguém que já jogou nesta janela.</div><div class="form-grid"><label class="field wide"><span>Atleta que precisa sair</span><select name="player_id" required><option value="">Selecionar atleta</option>${players.map((player) => `<option value="${esc(player.id)}">${esc(player.name)} · ${esc(teamById(snapshot, player.team_id).name)} · ${esc(player.category)}</option>`).join('')}</select></label><label class="field wide"><span>Motivo</span><select name="reason_type" required><option value="Lesão">Lesão</option><option value="Desistência">Desistência / precisou sair</option></select></label>${field('reason', 'Observação (opcional)', '', 'text', 'maxlength="450"', true)}</div><p class="editor-help replacement-help">A organização registra o motivo e o resultado do sorteio. Não é possível escolher o substituto manualmente ou sortear de novo por estratégia.</p>`, footer: footer('<button class="primary-button" type="submit">Sortear e aplicar substituição</button>') };
}

function editorPairs() {
  const editor = state.editor;
  const roundMode = [1, 2].includes(Number(editor.params.window));
  const pairs = (roundMode ? [0, 1] : [0]).map(() => [null, null]);
  $('editorForm').querySelectorAll('[data-pair-index]').forEach((select) => { pairs[Number(select.dataset.pairIndex)][Number(select.dataset.pairSide)] = select.value || null; });
  return pairs;
}

function updateLineupOptions() {
  const fields = [...$('editorForm').querySelectorAll('[data-pair-index]')];
  if (!fields.length) return;
  const editor = state.editor;
  const pairs = editorPairs();
  fields.forEach((select) => {
    const selected = select.value;
    const available = availableLineupPlayers(editor.snapshot, editor.params.team, select.dataset.category, editor.params.window, editor.params.round, pairs, selected);
    const shortage = Number(editor.snapshot.windows?.find((item) => item.number === Number(editor.params.window))?.lineup_shortage?.[editor.params.team]?.[select.dataset.category] || 0);
    const categories = roundCategories(editor.params.window);
    const otherDraws = pairs.reduce((count, pair, row) => count + pair.filter((id, side) => id === '__draw__' && categories[row]?.[side] === select.dataset.category && !(row === Number(select.dataset.pairIndex) && side === Number(select.dataset.pairSide))).length, 0);
    const drawOption = [1, 2].includes(Number(editor.params.window)) && shortage > otherDraws ? `<option value="__draw__" ${selected === '__draw__' ? 'selected' : ''}>Sortear substituto · ${select.dataset.category}</option>` : '';
    select.innerHTML = `<option value="">Selecionar ${select.dataset.category}</option>${drawOption}${available.map((player) => `<option value="${esc(player.id)}" ${selected === player.id ? 'selected' : ''}>${esc(player.name)}</option>`).join('')}`;
  });
  const hasDraw = fields.some((field) => field.value === '__draw__');
  $('lineupDrawReason').hidden = !hasDraw;
  $('editorForm').elements.namedItem('draw_reason').required = hasDraw;
  $('editorForm').elements.namedItem('draw_reason').disabled = !hasDraw;
  const count = fields.filter((field) => field.value).length;
  $('lineupSummary').textContent = `${count}/${fields.length} atletas escolhidos${count === fields.length ? ' · Pronto para enviar' : ' · Complete a escalação'}`;
  const submit = $('editorFooter').querySelector('[data-command="submit-lineup"]');
  if (submit) submit.dataset.incomplete = count === fields.length ? '' : '1';
  updateSubmitState();
}

function scoreData() {
  const form = $('editorForm');
  const value = (name) => Number(form.elements.namedItem(name)?.value || 0);
  return { score: { ressaca: value('ressaca'), cachaca: value('cachaca') }, tiebreak: form.elements.namedItem('has_tiebreak')?.checked ? { ressaca: value('tb_ressaca'), cachaca: value('tb_cachaca') } : null };
}

function updateScoreFeedback() {
  const editor = state.editor;
  if (!editor || editor.type !== 'match' || !$('scoreStatus')) return;
  const { score, tiebreak } = scoreData();
  const decider = Number(editor.params.match) === 13;
  const winner = scoreWinner(score, tiebreak, decider, editor.snapshot.event.tiebreak_target);
  $('scoreStatus').textContent = winner ? `Resultado válido: vitória de ${teamById(editor.snapshot, winner).name}. Confirme em ${editor.snapshot.matches.find((item) => item.id === Number(editor.params.match))?.status === 'finished' ? 'Confirmar correção' : 'Confirmar resultado'} para atualizar o placar geral.` : decider ? 'Super tie-break de 10 pontos, com diferença de 2.' : 'Super set de 8 games. Em 7–7, registre também o tie-break.';
  const finish = $('editorFooter').querySelector('[data-command="finish"]');
  if (finish) { finish.dataset.invalidScore = winner ? '' : '1'; finish.disabled = !winner || state.pending || editor.conflict; }
}

function updateSubmitState() {
  $('editorForm').querySelectorAll('button[type="submit"]').forEach((button) => { button.disabled = state.pending || Boolean(state.editor?.conflict) || button.dataset.invalidScore === '1' || button.dataset.incomplete === '1'; });
  $('closeEditor').disabled = state.pending;
  $('reloadEditor').disabled = state.pending;
  $('editorForm').querySelectorAll('[data-editor-action]').forEach((button) => { button.disabled = state.pending || button.dataset.inactive === '1' || button.dataset.editorAction === 'match-team' && Boolean(state.editor?.conflict); });
}

function closeEditor(force = false) {
  if (!force && state.pending) return false;
  if (!force && state.editor?.dirty && !window.confirm((state.editor.type === 'lineup' || state.editor.type === 'match' && state.editor.params.team) ? 'Descartar as escolhas que ainda não foram enviadas?' : 'Descartar as alterações que ainda não foram salvas?')) return false;
  if (!force && ['login', 'unlock'].includes(state.editor?.type)) state.returnToEditor = null;
  $('editorDialog').close();
  $('editorForm').reset();
  $('editorBody').replaceChildren();
  state.editor = null;
  return true;
}

async function mutate(action, payload, message) {
  const editor = state.editor;
  if (!editor || editor.conflict || state.pending) return;
  const epoch = state.modeEpoch;
  state.pending = true;
  $('editorError').hidden = true;
  updateSubmitState();
  try {
    const snapshot = await rpc('lagercup_admin_action', { p_action: action, p_payload: payload, p_expected_revision: editor.revision }, true);
    if (epoch !== state.modeEpoch || !state.admin || state.editor !== editor) return;
    closeEditor(true);
    acceptSnapshot(snapshot, true);
    notify(message || 'Alterações salvas.');
    if (action === 'draw_substitute') openEditor('match', { match: payload.match_id });
    else if (editor.type === 'match' && (['submit_shared_round_lineup', 'submit_shared_lineup', 'reveal_round', 'reveal_court', 'reveal_window', 'start_match', 'save_score'].includes(action))) openEditor('match', { match: editor.params.match });
  } catch (error) {
    if (epoch !== state.modeEpoch || !state.admin || state.editor !== editor) return;
    if (error.code === '40001') { editor.conflict = true; $('editorConflict').hidden = false; }
    $('editorError').textContent = humanError(error);
    $('editorError').hidden = false;
    // The next read will reconcile uncertain writes; retries always need a fresh revision.
    if (!error.status || error.code === '40001') poll();
  } finally { state.pending = false; updateSubmitState(); }
}

async function submitEditor(event) {
  event.preventDefault();
  const editor = state.editor;
  if (!editor || state.pending || editor.conflict) return;
  const data = new FormData($('editorForm'));
  const text = (name) => String(data.get(name) || '').trim();
  const number = (name) => Number(text(name));
  const command = event.submitter?.dataset.command || '';
  $('editorError').hidden = true;
  try {
    if (editor.type === 'login') {
      const epoch = state.modeEpoch;
      state.pending = true;
      updateSubmitState();
      try {
        const session = await request('/auth/v1/token?grant_type=password', { email: text('email'), password: String(data.get('password') || '') });
        if (epoch !== state.modeEpoch || state.editor !== editor) return;
        keepSession(session);
        openEditor('unlock');
      } finally { state.pending = false; updateSubmitState(); }
      return;
    }
    if (editor.type === 'unlock') {
      const epoch = state.modeEpoch;
      state.pending = true;
      updateSubmitState();
      try {
        const allowed = await rpc('lagercup_verify_organizer_pin', { p_pin: String(data.get('organizer_pin') || '') }, true);
        if (epoch !== state.modeEpoch || state.editor !== editor) return;
        if (!allowed) throw new Error('Senha do torneio incorreta.');
        const snapshot = await rpc('lagercup_admin_state', {}, true);
        if (epoch !== state.modeEpoch || state.editor !== editor) return;
        state.modeEpoch += 1;
        state.admin = true;
        const requested = state.returnToEditor;
        state.returnToEditor = null;
        closeEditor(true);
        acceptSnapshot(snapshot, true);
        notify('Modo organização ativado.');
        if (requested) openEditor(requested.type, requested.params);
      } finally { state.pending = false; updateSubmitState(); }
      return;
    }
    if (editor.type === 'event') {
      if (text('end_date') < text('start_date')) throw new Error('O último dia deve ser igual ou posterior ao primeiro.');
      const started = Boolean(editor.snapshot.event.started_at) || editor.snapshot.matches.some((match) => ['live', 'finished'].includes(match.status));
      await mutate('save_event', { name: text('name'), edition: number('edition'), start_date: text('start_date'), end_date: text('end_date'), location: text('location'), timezone: text('timezone'), no_ad: started ? editor.snapshot.event.no_ad : data.has('no_ad'), tiebreak_at: 7, tiebreak_target: started ? editor.snapshot.event.tiebreak_target : number('tiebreak_target') }, 'Detalhes do torneio atualizados.');
    } else if (editor.type === 'team') {
      if (!safeImageUrl(text('crest'))) throw new Error('Use uma imagem HTTPS ou um caminho iniciado por /.');
      await mutate('save_team', { team_id: editor.params.team, name: text('name'), color: text('color'), crest: text('crest') }, 'Equipe atualizada.');
    } else if (editor.type === 'player') {
      await mutate('save_player', { player_id: editor.params.player, name: text('name'), replace: data.has('replace'), reason: text('reason') }, 'Atleta atualizado.');
    } else if (editor.type === 'lineup' || editor.type === 'match' && command === 'submit-lineup') {
      const pairs = editorPairs();
      const win = Number(editor.params.window), round = Number(editor.params.round), court = Number(editor.params.court) || null;
      const roundMode = [1, 2].includes(win);
      if (editor.snapshot.lineup_mode !== 'shared_sealed' || !TEAM_IDS.includes(editor.params.team)) throw new Error('Atualize a página antes de escalar.');
      const error = roundMode ? validateRoundLineup(editor.snapshot, editor.params.team, round, pairs, true, win, court) : validateLineup(editor.snapshot, editor.params.team, win, pairs, true);
      if (error) throw new Error(error);
      const drawing = pairs.flat().includes('__draw__');
      if (drawing && text('draw_reason').length < 5) throw new Error('Informe o motivo do sorteio de substituto.');
      if (!window.confirm(`Enviar e fechar a escalação de ${teamById(editor.snapshot, editor.params.team).name}? ${roundMode && round > 1 ? 'A dupla ficará pública; após a resposta adversária, o confronto estará pronto.' : 'As escolhas ficarão ocultas até a revelação conjunta.'}`)) return;
      if (roundMode) await mutate('submit_shared_round_lineup', { window: win, round, team_id: editor.params.team, pairs, ...(court ? { court } : {}), ...(drawing ? { draw_reason: text('draw_reason') } : {}) }, 'Escalação enviada e fechada. Acompanhe os próximos envios na rodada.');
      else await mutate('submit_shared_lineup', { window: win, team_id: editor.params.team, pairs }, 'Dupla enviada e fechada até a revelação.');
    } else if (editor.type === 'reveal') {
      const win = Number(editor.params.window), round = Number(editor.params.round), court = Number(editor.params.court);
      if ([1, 2].includes(win) && round > 1) await mutate('reveal_court', { window: win, round, court }, `Confronto da quadra ${court} revelado. Pronto para iniciar.`);
      else if ([1, 2].includes(win)) await mutate('reveal_round', { window: win, round }, 'Os confrontos da rodada foram revelados juntos.');
      else await mutate('reveal_window', { window: win }, 'As duas escalações foram reveladas juntas.');
    } else if (editor.type === 'substitute') {
      const match = editor.snapshot.matches.find((item) => item.id === Number(editor.params.match));
      const player = editor.snapshot.players.find((item) => item.id === text('player_id'));
      if (!match || !player || !TEAM_IDS.some((team) => (match.players?.[team] || []).includes(player.id))) throw new Error('Selecione um atleta que está neste jogo.');
      if (!['Lesão', 'Desistência'].includes(text('reason_type'))) throw new Error('Informe o motivo da substituição.');
      if (!window.confirm(`Sortear e aplicar um substituto para ${player.name}? O placar será mantido e a troca ficará registrada.`)) return;
      await mutate('draw_substitute', { match_id: match.id, player_id: player.id, reason: `${text('reason_type')}${text('reason') ? `: ${text('reason')}` : ''}` }, 'Substituto sorteado. Placar mantido e troca registrada.');
    } else if (editor.type === 'match') {
      const matchId = Number(editor.params.match);
      const match = matchId === 13 ? editor.snapshot.decider : editor.snapshot.matches.find((item) => item.id === matchId);
      if (command === 'reveal-match') {
        const lineup = matchLineupState(editor.snapshot, match);
        if (!lineup.canReveal) throw new Error('Aguarde o envio das duas equipes.');
        if (lineup.window === 3) await mutate('reveal_window', { window: 3 }, 'Desempate revelado.');
        else if (lineup.blind) await mutate('reveal_round', { window: lineup.window, round: 1 }, 'Primeiros confrontos revelados juntos.');
        else await mutate('reveal_court', { window: lineup.window, round: lineup.round, court: lineup.court }, 'Confronto pendente publicado.');
      }
      else if (command === 'schedule') await mutate('schedule_match', { match_id: matchId, court: match?.window !== 3 ? match.court : number('court'), scheduled_at: fromLocalInput(text('scheduled_at'), editor.snapshot.event.timezone) }, 'Quadra e horário atualizados.');
      else if (command === 'start') await mutate('start_match', { match_id: matchId }, 'Jogo iniciado.');
      else if (command === 'reopen') {
        if (text('reason').length < 5) throw new Error('Informe o motivo para reabrir este resultado.');
        if (!window.confirm('Reabrir este jogo e retirar seus pontos do placar geral? A alteração ficará no histórico.')) return;
        await mutate('reopen_match', { match_id: matchId, reason: text('reason') }, 'Jogo reaberto. Placar geral recalculado.');
      } else {
        const payload = { match_id: matchId, ...scoreData(), reason: text('reason') };
        if (command === 'finish') {
          const winner = scoreWinner(payload.score, payload.tiebreak, matchId === 13, editor.snapshot.event.tiebreak_target);
          if (!winner) throw new Error('O placar ainda não é um resultado final válido.');
          if (!window.confirm(`Confirmar vitória de ${teamById(editor.snapshot, winner).name} por ${payload.score.ressaca}–${payload.score.cachaca}${payload.tiebreak ? ` (TB ${payload.tiebreak.ressaca}–${payload.tiebreak.cachaca})` : ''}?`)) return;
        }
        await mutate(command === 'finish' ? 'finish_match' : 'save_score', payload, command === 'finish' ? 'Resultado confirmado. Placar geral atualizado.' : 'Placar do jogo salvo.');
      }
    }
  } catch (error) { if (state.editor === editor) { $('editorError').textContent = humanError(error); $('editorError').hidden = false; } }
}

document.addEventListener('click', (event) => {
  const action = event.target.closest('[data-action]');
  if (!action || action.disabled) return;
  if (action.dataset.action === 'retry') { poll(); return; }
  const params = { team: action.dataset.team, player: action.dataset.player, window: Number(action.dataset.window), round: Number(action.dataset.round), court: Number(action.dataset.court), match: Number(action.dataset.match) };
  if (['lineup', 'reveal', 'match'].includes(action.dataset.action) && !state.admin && !tvMode) {
    state.returnToEditor = { type: action.dataset.action, params };
    enterOrganization();
    return;
  }
  openEditor(action.dataset.action, params);
});
$('editorForm').addEventListener('submit', submitEditor);
$('editorForm').addEventListener('input', () => { if (state.editor) state.editor.dirty = true; if (state.editor?.type === 'match') updateScoreFeedback(); });
$('editorForm').addEventListener('change', (event) => {
  if (state.editor) state.editor.dirty = true;
  if (state.editor?.type === 'lineup' || state.editor?.type === 'match' && state.editor.params.team) updateLineupOptions();
  if (event.target.name === 'has_tiebreak') { $('tiebreakFields').hidden = !event.target.checked; updateScoreFeedback(); }
});
$('editorForm').addEventListener('click', (event) => {
  const button = event.target.closest('[data-editor-action]');
  if (!button || state.pending) return;
  const action = button.dataset.editorAction;
  if (action === 'cancel') closeEditor();
  else if (action === 'match-team') {
    if (!state.editor || state.editor.conflict) return;
    if (state.editor.dirty && !window.confirm('Descartar as escolhas ainda não enviadas para trocar de equipe?')) return;
    openEditor('match', { match: state.editor.params.match, team: button.dataset.team });
  }
  else if (action === 'substitute') {
    if (state.editor?.dirty) { notify('Salve o placar ou as alterações deste jogo antes de sortear o substituto.'); return; }
    openEditor('substitute', { match: state.editor.params.match });
  }
  else if (action === 'step') {
    const input = $('editorForm').elements.namedItem(button.dataset.input);
    const next = Math.max(Number(input.min || 0), Math.min(Number(input.max || 99), Number(input.value || 0) + Number(button.dataset.step)));
    input.value = String(next);
    state.editor.dirty = true;
    updateScoreFeedback();
  }
});
$('closeEditor').addEventListener('click', () => closeEditor());
$('editorDialog').addEventListener('cancel', (event) => { event.preventDefault(); closeEditor(); });
$('reloadEditor').addEventListener('click', async () => {
  if (!state.editor || state.pending) return;
  const editor = state.editor, epoch = state.modeEpoch;
  const { type, params } = editor;
  const preserve = ['lineup', 'match'].includes(type) && Boolean($('editorForm').querySelector('[data-pair-index]'));
  let pairs = preserve ? editorPairs() : null;
  let drawReason = preserve ? $('editorForm').elements.namedItem('draw_reason')?.value || '' : '';
  if (!preserve && editor.dirty && !window.confirm('Carregar a versão atual e descartar as alterações deste formulário?')) return;
  $('reloadEditor').disabled = true;
  try {
    const snapshot = await rpc('lagercup_admin_state', {}, true);
    if (epoch !== state.modeEpoch || !state.admin || state.editor !== editor) return;
    if (preserve) { pairs = editorPairs(); drawReason = $('editorForm').elements.namedItem('draw_reason')?.value || ''; }
    const keep = preserve && canPreserveLineupDraft(editor.snapshot, snapshot, params, pairs);
    if (preserve && !keep && !window.confirm('A escalação ou a disponibilidade dos atletas mudou. Não é seguro manter estas escolhas. Carregar a versão atual e descartar o rascunho desta tela?')) return;
    acceptSnapshot(snapshot, true);
    openEditor(type, params);
    if (keep) {
      $('editorForm').querySelectorAll('[data-pair-index]').forEach((field) => { field.value = pairs[Number(field.dataset.pairIndex)]?.[Number(field.dataset.pairSide)] || ''; });
      state.editor.dirty = editor.dirty;
      updateLineupOptions();
      const reason = $('editorForm').elements.namedItem('draw_reason');
      if (reason) reason.value = drawReason;
      notify('Tela atualizada. Suas escolhas foram mantidas; confira e envie quando estiver pronto.');
    }
  } catch (error) { if (state.editor === editor && epoch === state.modeEpoch) { $('editorError').textContent = humanError(error); $('editorError').hidden = false; } }
  finally { if (epoch === state.modeEpoch) updateSubmitState(); }
});
$('organizeButton').addEventListener('click', enterOrganization);
$('leaveOrganizer').addEventListener('click', () => { if (!state.pending) leaveOrganization(); });
$('switchCaptain').addEventListener('click', switchCaptainAccount);
$('retryButton').addEventListener('click', poll);
window.addEventListener('online', poll);
window.addEventListener('storage', (event) => {
  if (event.key !== SESSION_KEY && event.key !== null) return;
  const next = storedSession();
  if (!next || next.user?.id !== state.session?.user?.id) {
    state.returnToEditor = null;
    state.modeEpoch += 1;
    if (state.admin) leaveOrganization();
    else if (['login', 'unlock'].includes(state.editor?.type)) closeEditor(true);
  }
  state.session = next;
});
document.addEventListener('visibilitychange', () => { if (!document.hidden) poll(); });
document.querySelectorAll('.section-nav a').forEach((link) => link.addEventListener('click', () => { document.querySelectorAll('.section-nav a').forEach((item) => item.classList.toggle('selected', item === link)); }));

function showTvControls() {
  clearTimeout(tvTimer);
  $('tvControls').classList.remove('inactive');
  tvTimer = window.setTimeout(() => $('tvControls').classList.add('inactive'), 3500);
}

if (tvMode) {
  document.body.classList.add('tv-mode');
  $('tvControls').hidden = false;
  $('tvAwakeStatus').hidden = false;
  const awake = createScreenAwake({ onChange: ({ status }) => {
    const labels = { off: 'Descanso permitido', unsupported: 'Tela ativa indisponível nesta TV', requesting: 'Ativando tela…', active: 'Tela ativa', paused: 'Tela ativa pausada', blocked: 'Tela ativa não autorizada' };
    $('tvAwakeStatus').textContent = labels[status];
    $('tvAwakeStatus').dataset.state = status;
    $('screenAwakeButton').textContent = status === 'active' ? 'Permitir descanso' : status === 'unsupported' ? 'Ajuda: tela ligada' : 'Manter tela ligada';
    $('screenAwakeButton').disabled = status === 'requesting';
  } });
  $('screenAwakeButton').addEventListener('click', async () => {
    if (awake.status === 'unsupported') {
      notify('Este navegador não permite manter a tela ligada pelo site. Desative o descanso ou a economia de energia nas configurações da TV.');
      return;
    }
    if (awake.status === 'active') await awake.setEnabled(false);
    else {
      await awake.setEnabled(true);
      if (awake.status === 'blocked') notify('O navegador não autorizou manter a tela ligada. Confira as permissões e a economia de energia da TV.');
    }
  });
  void awake.setEnabled(true);
  ['pointermove', 'pointerdown', 'keydown'].forEach((name) => window.addEventListener(name, showTvControls, { passive: true }));
  $('fullscreenButton').addEventListener('click', async () => {
    try { if (document.fullscreenElement) await document.exitFullscreen(); else await document.documentElement.requestFullscreen(); } catch { notify('Use a opção de tela cheia do navegador neste dispositivo.'); }
  });
  document.addEventListener('fullscreenchange', () => { $('fullscreenButton').textContent = document.fullscreenElement ? 'Sair da tela cheia' : 'Tela cheia'; });
  showTvControls();
}

async function runPollLoop() {
  if (!document.hidden) await poll();
  window.setTimeout(runPollLoop, 5000);
}
runPollLoop();
if (!tvMode && (query.get('editar') === '1' || query.get('admin') === '1' || /\/admin\/?$/.test(window.location.pathname))) enterOrganization();
