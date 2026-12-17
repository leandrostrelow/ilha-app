export const TEAMS = Object.freeze({
  blue: Object.freeze(['Bernar', 'Patrick', 'Manuel', 'Zal', 'Thiago', 'Romim', 'Arthur Machado', 'Glen']),
  red: Object.freeze(['Gabriel Cabelo', 'Maraveiga', 'Renato', 'Mota', 'Geid', 'Higor Luppi', 'Arthur Pedra', 'Leandro'])
});

// Os índices de cada lado são os mesmos usados nas escalações e no histórico.
export const EDITIONS = Object.freeze({
  masc: {
    teams: TEAMS,
    title: { blue: 'Laranja', red: 'Verde' },
    captains: { blue: 1, red: 5 },
    matchCount: 12, playerLimit: 3, bonusPoints: 3,
    path: '/finalsmasc'
  },
  fem: {
    teams: Object.freeze({
      blue: Object.freeze(['Vanessa', 'Isabela', 'Lorena', 'Lorenza', 'Arthur', 'Fernanda']),
      red: Object.freeze(['Aline', 'Alana', 'Manu', 'Lays', 'Jaci', 'Betina'])
    }),
    title: { blue: 'Rosa', red: 'Lilás' },
    matchCount: 9, playerLimit: 3, bonusPoints: 0,
    path: '/finalsfem'
  }
});

function validateScore(score, config, final) {
  if (!Array.isArray(score) || score.length !== 2 || !Number.isInteger(score[0]) ||
      !Number.isInteger(score[1]) || Math.min(...score) < 0 || Math.max(...score) > 6) {
    return 'Informe os games de cada equipe com números inteiros de 0 a 6.';
  }
  if (!final) return Math.max(...score) === 6 ? 'Para registrar o sexto game, encerre o jogo.' : '';
  if (score[0] === 5 && score[1] === 5 && config === EDITIONS.masc) {
    return 'Dispute o tie-break de 7 pontos, com dois de diferença, e registre 6 × 5 para a dupla vencedora.';
  }
  if (score[0] === score[1]) return 'Desempate o placar antes de encerrar o jogo.';
  return Math.max(...score) === 6 ? '' : 'Para encerrar, uma equipe precisa chegar a 6 games.';
}

// No masculino, o tie-break em 5 × 5 vale o sexto game. Os pontos da
// disputa não entram na soma de games do torneio.
export function validateResult(score, config) {
  return validateScore(score, config, true);
}

export function validateLive(score, config) {
  return validateScore(score, config, false);
}

export function winner([blue, red]) {
  if (blue === red) return null;
  return blue > red ? 'blue' : 'red';
}

function teamStats(players) {
  return { games: 0, wins: 0, points: 0, counts: Array(players.length).fill(0) };
}

export function summary(matches, config, bonus = null) {
  const result = {
    blue: teamStats(config.teams.blue), red: teamStats(config.teams.red),
    completed: 0, champion: null
  };
  for (const match of matches) {
    if (!match.finished) continue;
    result.completed++;
    const winningTeam = winner(match.score);
    for (const team of ['blue', 'red']) {
      const stats = result[team];
      stats.games += match.score[team === 'blue' ? 0 : 1];
      if (winningTeam === team) stats.wins++;
      for (const id of match[team]) stats.counts[id]++;
    }
  }
  // O bônus pertence ao torneio. Corrigir o destinatário substitui a
  // atribuição anterior sem acrescentar games, vitórias ou participações.
  for (const team of ['blue', 'red']) {
    const stats = result[team];
    stats.points = stats.games + 3 * stats.wins + (bonus?.team === team ? config.bonusPoints : 0);
  }
  if (result.completed === config.matchCount) {
    const { blue, red } = result;
    result.champion = winner([blue.points, red.points]) || winner([blue.wins, red.wins]);
  }
  return result;
}

export function nextTeam(matches, config) {
  const last = matches[matches.length - 1];
  const current = last?.finished ? null : last;
  const completed = matches.length - (current ? 1 : 0);
  if (completed >= config.matchCount || (current?.blueReady && current?.redReady)) return null;
  // Na abertura o servidor informa o envio da dupla sem revelar seus nomes.
  if (current?.blueReady) return 'red';
  if (current?.redReady) return 'blue';
  return completed ? winner(matches[completed - 1].score) : 'both';
}

// Valida uma candidata por vez. Basta encontrar uma conclusão possível,
// sem enumerar todas as tabelas de 12 jogos ou permutar sua ordem.
function viablePairs(played, counts, { matchCount, playerLimit }) {
  if (played.length >= matchCount) return [];
  const left = counts.map(count => playerLimit - count);
  const used = counts.map(() => new Set());
  for (const [a, b] of played) used[Math.min(a, b)].add(Math.max(a, b));

  // Preenche os parceiros de cada atleta em ordem crescente. Ao avançar
  // para o próximo, todos os índices menores já completaram seus jogos.
  function canComplete(a, start = a + 1) {
    if (a === left.length) return true;
    if (!left[a]) return canComplete(a + 1);
    for (let b = start; b < left.length; b++) {
      if (!left[b] || used[a].has(b)) continue;
      left[a]--;
      left[b]--;
      const possible = canComplete(a, b + 1);
      left[b]++;
      left[a]++;
      if (possible) return true;
    }
    return false;
  }

  const viable = [];
  for (let a = 0; a < left.length; a++) {
    if (!left[a]) continue;
    for (let b = a + 1; b < left.length; b++) {
      if (!left[b] || used[a].has(b)) continue;
      used[a].add(b);
      left[a]--;
      left[b]--;
      if (canComplete(0)) viable.push([a, b]);
      left[b]++;
      left[a]++;
      used[a].delete(b);
    }
  }
  return viable;
}

export function options(matches, team, config) {
  const played = matches.filter(m => m.finished).map(m => m[team]);
  const counts = config.teams[team].map((_, id) => played.filter(pair => pair.includes(id)).length);
  const pairs = viablePairs(played, counts, config);
  return config.teams[team].map((name, id) => {
    const withPlayer = pairs.filter(pair => pair.includes(id));
    const partners = withPlayer.map(pair => pair.find(player => player !== id));
    return {
      id, name, count: counts[id], partners,
      required: withPlayer.length > 0 && withPlayer.length === pairs.length,
      disabled: withPlayer.length === 0
    };
  });
}
