export const TEAM_IDS = Object.freeze(['ressaca', 'cachaca']);
export const PHASES = Object.freeze({ waiting: 'Aguardando início', window1: '1ª janela', interval: 'Intervalo', window2: '2ª janela', decider: 'Super tie-break decisivo', finished: 'Encerrado' });
export const STATUS = Object.freeze({ awaiting_lineup: 'Aguardando escalação', scheduled: 'A seguir', live: 'Em quadra', finished: 'Encerrado' });

export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
}

export function safeImageUrl(value, fallback = '') {
  const url = String(value || '').trim();
  if (/^\/(?!\/)[^\s]*$/.test(url) || /^https:\/\/[^\s]+$/i.test(url)) return url;
  return fallback;
}

export function safeColor(value, fallback) {
  return /^#[\da-f]{6}$/i.test(String(value || '')) ? value : fallback;
}

export function teamById(snapshot, id) {
  return (snapshot?.teams || []).find((team) => team.id === id) || { id, name: id === 'ressaca' ? 'Ressaca' : 'Cachaça' };
}

export function matchNames(snapshot, match, teamId) {
  if (match?.names_snapshot?.[teamId]?.length) return match.names_snapshot[teamId];
  return (match?.players?.[teamId] || []).map((id) => snapshot.players.find((player) => player.id === id)?.name || 'Atleta');
}

export function orderedMatches(snapshot) {
  return [...(snapshot?.matches || [])].sort((left, right) => left.sequence - right.sequence || left.court - right.court || left.number - right.number);
}

export function courtMatch(snapshot, court) {
  const matches = orderedMatches(snapshot);
  if (snapshot.decider?.enabled) matches.push(snapshot.decider);
  return matches.find((match) => match.court === court && match.status === 'live') || matches.find((match) => match.court === court && match.status !== 'finished') || (snapshot.decider?.enabled && snapshot.decider.court === court && snapshot.decider.status === 'finished' ? snapshot.decider : null);
}

export function publicSnapshot(snapshot) {
  const projected = { ...snapshot, windows: (snapshot.windows || []).map(({ lineups, announced_pairs, ...windowState }) => {
    const source = lineups || announced_pairs;
    const announcements = Object.fromEntries(TEAM_IDS.map((team) => [team, Array.from({ length: 6 }, () => [null, null])]));
    let hasAnnouncement = false;
    for (const round of windowState.rounds || []) {
      if (![2, 3].includes(round.number) || ![1, 2].includes(windowState.number)) continue;
      for (const court of [0, 1]) {
        const team = round.first_teams?.[court], index = (round.number - 1) * 2 + court;
        const pair = source?.[team]?.[index];
        if (!TEAM_IDS.includes(team) || round.submitted?.[team]?.[court] !== true || round.revealed_courts?.[court] === true || !Array.isArray(pair) || pair.length !== 2 || pair.some((id) => !id)) continue;
        announcements[team][index] = [...pair];
        hasAnnouncement = true;
      }
    }
    return hasAnnouncement ? { ...windowState, announced_pairs: announcements } : windowState;
  }) };
  delete projected.audit;
  delete projected.draw_history;
  delete projected.captain_team_id;
  return projected;
}

export function playerProgress(snapshot, id) {
  const matches = (snapshot?.matches || []).filter((match) => TEAM_IDS.some((team) => [...(match.players?.[team] || []), ...(match.participated_players?.[team] || [])].includes(id)));
  const completed = matches.filter((match) => match.status === 'finished').length;
  if (playerWithdrawn(snapshot, snapshot.players?.find((player) => player.id === id))) return { label: 'Retirado do torneio', status: 'withdrawn', completed };
  const deciderLive = snapshot.decider?.enabled && snapshot.decider.status === 'live' && TEAM_IDS.some((team) => (snapshot.decider.players?.[team] || []).includes(id));
  if (deciderLive) return { label: 'No desempate · 2/2', status: 'live', completed };
  if (matches.some((match) => match.status === 'live' && TEAM_IDS.some((team) => (match.players?.[team] || []).includes(id)))) return { label: 'Em quadra', status: 'live', completed };
  if (completed >= 2) return { label: `${completed} jogos`, status: 'finished', completed };
  if (completed) return { label: `${completed}/2 jogos`, status: 'played', completed };
  if (matches.some((match) => match.status === 'scheduled')) return { label: 'Escalado', status: 'scheduled', completed };
  return { label: 'Aguardando', status: 'waiting', completed };
}

export function lineupCategories(windowNumber) {
  if (Number(windowNumber) === 3) return [['A', 'B']];
  return Number(windowNumber) === 1 ? [['A', 'A'], ['A', 'A'], ['A', 'A'], ['B', 'B'], ['B', 'B'], ['B', 'B']] : Array.from({ length: 6 }, () => ['A', 'B']);
}

export function validateLineup(snapshot, teamId, windowNumber, pairs, complete = false) {
  const categories = lineupCategories(windowNumber);
  if (!Array.isArray(pairs) || pairs.length !== categories.length) return 'Confira a quantidade de duplas.';
  const used = new Set();
  for (let row = 0; row < pairs.length; row += 1) {
    for (let side = 0; side < 2; side += 1) {
      const id = pairs[row]?.[side];
      if (!id) { if (complete) return 'Complete todas as duplas antes de revelar.'; continue; }
      const player = snapshot.players.find((candidate) => candidate.id === id);
      if (!player || player.team_id !== teamId || player.category !== categories[row][side]) return 'Selecione um atleta da equipe e categoria indicadas.';
      if (playerWithdrawn(snapshot, player)) return 'Este atleta foi retirado do torneio e não pode ser escalado.';
      if (used.has(id)) return 'Cada atleta só pode aparecer uma vez nesta janela.';
      used.add(id);
    }
  }
  return '';
}

export function roundCategories(windowNumber) {
  return Number(windowNumber) === 1 ? [['A', 'A'], ['B', 'B']] : [['A', 'B'], ['A', 'B']];
}

export function roundState(snapshot, round, windowNumber = 2) {
  const number = Number(round), win = Number(windowNumber);
  const valid = [1, 2].includes(win) && Number.isInteger(number) && number >= 1 && number <= 3;
  const offset = (win - 1) * 6;
  const matches = valid ? orderedMatches(snapshot).filter((match) => match.window === win && Math.ceil((match.number - offset) / 2) === number) : [];
  const windowState = snapshot.windows?.find((item) => item.number === win);
  const server = windowState?.rounds?.find((item) => item.number === number);
  const submitted = server?.submitted || { ressaca: [false, false], cachaca: [false, false] };
  const firstTeams = server?.first_teams || [null, null];
  const firstWindow = (snapshot.matches || []).filter((match) => match.window === 1);
  const windowReady = valid && (win === 1 || firstWindow.length === 6 && firstWindow.every((match) => match.status === 'finished'));
  const eligibleCourts = [1, 2].map((court) => {
    const previous = (snapshot.matches || []).filter((match) => match.window === win && match.court === court && Math.ceil((match.number - offset) / 2) < number);
    return windowReady && previous.length === number - 1 && previous.every((match) => match.status === 'finished') && server?.eligible_courts?.[court - 1] === true;
  });
  const revealedCourts = [0, 1].map((index) => server?.revealed_courts?.[index] === true);
  const eligible = eligibleCourts.every(Boolean), revealed = revealedCourts.every(Boolean);
  const canRevealCourts = [0, 1].map((index) => eligibleCourts[index] && !revealedCourts[index] && server?.can_reveal_courts?.[index] === true && TEAM_IDS.every((team) => submitted[team]?.[index] === true));
  const canReveal = eligible && !revealed && canRevealCourts.every(Boolean) && server?.can_reveal === true;
  return { matches, revealed, eligible, eligibleCourts, revealedCourts, canRevealCourts, canEdit: eligible && !revealed, canReveal, submitted, firstTeams, blind: number === 1, complete: matches.length === 2 && matches.every((match) => match.status === 'finished') };
}

export function roundPairs(snapshot, teamId, round, windowNumber = 2) {
  const windowState = snapshot.windows?.find((item) => item.number === Number(windowNumber));
  const pairs = (windowState?.lineups || windowState?.announced_pairs)?.[teamId] || [];
  const start = (Number(round) - 1) * 2;
  return [pairs[start] || [null, null], pairs[start + 1] || [null, null]];
}

export function playerWithdrawn(snapshot, player) {
  return Boolean(player?.unavailable || player?.unavailable_at || player?.withdrawn || player?.withdrawn_at || (snapshot.withdrawn_players || []).some((value) => (typeof value === 'string' ? value : value.player_id) === player?.id));
}

export function roundUsedPlayers(snapshot, teamId, round, windowNumber = 2) {
  const win = Number(windowNumber), offset = (win - 1) * 6;
  const assignedMatches = (snapshot.matches || []).filter((match) => match.window === win && (Math.ceil((match.number - offset) / 2) < Number(round) || ['scheduled', 'live', 'finished'].includes(match.status) || match.participated_players?.[teamId]?.length));
  return new Set(assignedMatches.flatMap((match) => [...(match.players?.[teamId] || []), ...(match.participated_players?.[teamId] || [])]).filter(Boolean));
}

function reservedLineupPlayers(snapshot, teamId, windowNumber) {
  const announced = snapshot.windows?.find((item) => item.number === Number(windowNumber))?.lineups?.[teamId] || [];
  const reserved = [...(snapshot.matches || []), snapshot.decider].filter((match) => ['scheduled', 'live'].includes(match?.status)).flatMap((match) => match.players?.[teamId] || []);
  return new Set([...announced.flat(), ...reserved].filter(Boolean));
}

export function availableLineupPlayers(snapshot, teamId, category, windowNumber, round, pairs = [], selected = null) {
  const used = Number(windowNumber) === 3 ? new Set() : roundUsedPlayers(snapshot, teamId, round, windowNumber);
  const active = [...(snapshot.matches || []), snapshot.decider].filter((match) => match?.status === 'live').flatMap((match) => TEAM_IDS.flatMap((team) => match.players?.[team] || []));
  const chosen = new Set(pairs.flat().filter((id) => id && id !== selected));
  const reserved = reservedLineupPlayers(snapshot, teamId, windowNumber);
  return snapshot.players.filter((player) => player.team_id === teamId && player.category === category && !playerWithdrawn(snapshot, player) && !used.has(player.id) && !active.includes(player.id) && !reserved.has(player.id) && !chosen.has(player.id));
}

export function courtLineupState(snapshot, teamId, windowNumber, round, court) {
  const progress = roundState(snapshot, round, windowNumber);
  const index = Number(court) - 1;
  const own = TEAM_IDS.includes(teamId) && (snapshot.lineup_mode === 'shared_sealed' || snapshot.captain_team_id === teamId);
  const submitted = progress.submitted[teamId]?.[index] === true;
  const firstTeam = progress.firstTeams[index];
  const waiting = Number(round) > 1 && ( !TEAM_IDS.includes(firstTeam) || firstTeam !== teamId && progress.submitted[firstTeam]?.[index] !== true );
  return { submitted, firstTeam, waiting, canEdit: own && [0, 1].includes(index) && progress.eligibleCourts[index] && !progress.revealedCourts[index] && !submitted && !waiting };
}

export function matchLineupState(snapshot, match) {
  const win = Number(match?.window), court = Number(match?.court);
  const round = win === 3 ? 1 : Math.ceil((Number(match?.number) - (win - 1) * 6) / 2);
  const progress = win === 3 ? null : roundState(snapshot, round, win);
  const windowState = snapshot.windows?.find((item) => item.number === win);
  const revealed = win === 3 ? Boolean(windowState?.revealed) : progress.revealedCourts[court - 1] === true;
  const eligible = win === 3 ? Boolean(snapshot.summary?.decider_required) : progress.eligibleCourts[court - 1] === true;
  const first = progress?.firstTeams[court - 1];
  const teams = Object.fromEntries(TEAM_IDS.map((team) => {
    const sent = win === 3 ? windowState?.submitted?.[team] === true : progress.submitted[team]?.[court - 1] === true;
    const waiting = round > 1 && (!TEAM_IDS.includes(first) || first !== team && !progress.submitted[first]?.[court - 1]);
    const visible = matchNames(snapshot, match, team);
    const announced = !revealed && round > 1 && first === team && sent ? roundPairs(snapshot, team, round, win)[court - 1].filter(Boolean).map((id) => snapshot.players.find((player) => player.id === id)?.name || 'Atleta') : [];
    return [team, { sent, waiting, canEdit: eligible && !revealed && !sent && !waiting, names: visible.length ? visible : announced }];
  }));
  const canReveal = win === 3 ? !revealed && eligible && TEAM_IDS.every((team) => teams[team].sent) : round === 1 ? progress.canReveal : progress.canRevealCourts[court - 1];
  return { window: win, round, court, blind: round === 1, eligible, revealed, first, teams, canReveal };
}

export function validateRoundLineup(snapshot, teamId, round, pairs, complete = false, windowNumber = 2, court = null) {
  if (![1, 2].includes(Number(windowNumber)) || ![1, 2, 3].includes(Number(round)) || !Array.isArray(pairs) || pairs.length !== 2) return 'Cada rodada precisa de duas duplas.';
  if (court !== null && ![1, 2].includes(Number(court))) return 'Quadra inválida.';
  const categories = roundCategories(windowNumber);
  const used = roundUsedPlayers(snapshot, teamId, round, windowNumber);
  const reserved = reservedLineupPlayers(snapshot, teamId, windowNumber);
  const draws = { A: 0, B: 0 };
  const shortage = snapshot.windows?.find((item) => item.number === Number(windowNumber))?.lineup_shortage?.[teamId] || {};
  for (let row = 0; row < pairs.length; row += 1) {
    if (court !== null && row !== Number(court) - 1) continue;
    const pair = pairs[row];
    if (!Array.isArray(pair) || pair.length !== 2) return 'Cada dupla precisa de dois atletas.';
    for (let side = 0; side < 2; side += 1) {
      const id = pair[side];
      if (!id) { if (complete && (court === null || row === Number(court) - 1)) return 'Complete a escalação antes de enviar.'; continue; }
      if (id === '__draw__') {
        const category = categories[row][side];
        draws[category] += 1;
        if (draws[category] > Number(shortage[category] || 0)) return 'O sorteio só pode preencher as vagas sem atletas disponíveis desta categoria.';
        continue;
      }
      const player = snapshot.players.find((candidate) => candidate.id === id);
      if (!player || player.team_id !== teamId || player.category !== categories[row][side]) return 'Selecione um atleta da equipe e categoria indicadas.';
      if (playerWithdrawn(snapshot, player)) return 'Este atleta foi retirado do torneio e não pode ser escalado.';
      if (used.has(id)) return 'Cada atleta só pode aparecer uma vez nesta janela.';
      if (reserved.has(id)) return 'Este atleta já está escalado ou em quadra. Selecione outro atleta disponível.';
      used.add(id);
    }
  }
  return '';
}

export function canPreserveLineupDraft(previous, fresh, params, pairs) {
  const team = params.team, win = Number(params.window), round = Number(params.round), court = Number(params.court) || null;
  if (!TEAM_IDS.includes(team)) return false;
  const shared = previous.lineup_mode === 'shared_sealed' && fresh.lineup_mode === 'shared_sealed';
  if (!shared && (previous.captain_team_id !== team || fresh.captain_team_id !== team)) return false;
  const roundMode = [1, 2].includes(win);
  const rows = roundMode && round > 1 ? [court - 1] : roundMode ? [0, 1] : [0];
  const beforeWindow = previous.windows?.find((item) => item.number === win);
  const afterWindow = fresh.windows?.find((item) => item.number === win);
  const before = roundMode ? roundPairs(previous, team, round, win) : beforeWindow?.lineups?.[team] || [[null, null]];
  const after = roundMode ? roundPairs(fresh, team, round, win) : afterWindow?.lineups?.[team] || [[null, null]];
  const editable = roundMode ? rows.every((row) => courtLineupState(fresh, team, win, round, row + 1).canEdit) : win === 3 && fresh.summary?.decider_required && !afterWindow?.revealed && !afterWindow?.submitted?.[team];
  if (!editable || rows.some((row) => JSON.stringify(before[row]) !== JSON.stringify(after[row]))) return false;
  const merged = after.map(() => [null, null]);
  for (const row of rows) merged[row] = pairs[row];
  return !(roundMode ? validateRoundLineup(fresh, team, round, merged, false, win, court) : validateLineup(fresh, team, win, merged));
}

export function scoreWinner(score, tiebreak = null, decider = false, tiebreakTarget = 7) {
  const left = Number(score?.ressaca), right = Number(score?.cachaca);
  if (![left, right].every((value) => Number.isInteger(value) && value >= 0)) return null;
  if (decider) return Math.max(left, right) >= 10 && Math.abs(left - right) === 2 ? (left > right ? 'ressaca' : 'cachaca') : (Math.max(left, right) === 10 && Math.min(left, right) <= 8 ? (left > right ? 'ressaca' : 'cachaca') : null);
  if (Math.max(left, right) !== 8 || Math.min(left, right) > 7) return null;
  const winner = left > right ? 'ressaca' : 'cachaca';
  if (Math.min(left, right) < 7) return tiebreak ? null : winner;
  const a = Number(tiebreak?.ressaca), b = Number(tiebreak?.cachaca);
  if (!tiebreak || ![a, b].every((value) => Number.isInteger(value) && value >= 0)) return null;
  const target = Number(tiebreakTarget) || 7;
  const legal = Math.max(a, b) === target && Math.min(a, b) <= target - 2 || Math.max(a, b) > target && Math.abs(a - b) === 2;
  return legal && (a > b ? 'ressaca' : 'cachaca') === winner ? winner : null;
}

export function eventDates(event) {
  const format = (date) => new Intl.DateTimeFormat('pt-BR', { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(`${date}T12:00:00Z`));
  try { return event.start_date === event.end_date ? format(event.start_date) : `${format(event.start_date)} — ${format(event.end_date)}`; } catch { return 'Datas a definir'; }
}

export function matchTime(match, timezone = 'America/Sao_Paulo') {
  if (!match?.scheduled_at) return 'Horário a definir';
  try { return new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: timezone }).format(new Date(match.scheduled_at)); } catch { return 'Horário a definir'; }
}

export function toLocalInput(iso, timezone = 'America/Sao_Paulo') {
  if (!iso) return '';
  try {
    const parts = new Intl.DateTimeFormat('sv-SE', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(iso));
    const part = (type) => parts.find((item) => item.type === type)?.value;
    return `${part('year')}-${part('month')}-${part('day')}T${part('hour')}:${part('minute')}`;
  } catch { return ''; }
}

export function fromLocalInput(value, timezone = 'America/Sao_Paulo') {
  if (!value) return null;
  // Resolve the chosen wall clock in the event timezone, regardless of the operator's device.
  const desired = Date.parse(`${value}:00Z`);
  if (!Number.isFinite(desired)) throw new Error('Informe uma data e um horário válidos.');
  let resolved = desired;
  for (let pass = 0; pass < 3; pass += 1) {
    const represented = Date.parse(`${toLocalInput(new Date(resolved).toISOString(), timezone)}:00Z`);
    resolved += desired - represented;
  }
  return new Date(resolved).toISOString();
}
