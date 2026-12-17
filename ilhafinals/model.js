export const TEAMS = Object.freeze({
  blue: Object.freeze(['Bernar', 'Patrick', 'Manuel', 'Zal', 'Thiago', 'Romim', 'Arthur Machado']),
  red: Object.freeze(['Gabriel Cabelo', 'Maraveiga', 'Renato', 'Mota', 'Geid', 'Higor Luppi', 'Arthur Pedra'])
});

// Os índices de cada lado são os mesmos usados nas escalações e no histórico.
export const EDITIONS = Object.freeze({
  masc: {
    teams: TEAMS,
    title: { blue: 'Laranja', red: 'Verde' },
    captains: { blue: 1, red: 5 },
    matchCount: 7, playerLimit: 2, twoSets: true,
    path: '/finalsmasc'
  },
  fem: {
    teams: Object.freeze({
      blue: Object.freeze(['Vanessa', 'Isabela', 'Lorena', 'Lorenza', 'Arthur', 'Fernanda']),
      red: Object.freeze(['Aline', 'Alana', 'Manu', 'Lays', 'Jaci', 'Betina'])
    }),
    title: { blue: 'Rosa', red: 'Lilás' },
    matchCount: 9, playerLimit: 3, twoSets: false,
    path: '/finalsfem'
  }
});

function validPair(pair, limit) {
  return Array.isArray(pair) && pair.length === 2 &&
    Number.isInteger(pair[0]) && Number.isInteger(pair[1]) &&
    Math.min(...pair) >= 0 && Math.max(...pair) <= limit;
}

function setFinished(pair) {
  return validPair(pair, 6) && Math.max(...pair) === 6 && pair[0] !== pair[1];
}

function leader([blue, red]) {
  if (blue === red) return null;
  return blue > red ? 'blue' : 'red';
}

export function needsTieBreak(score) {
  return Array.isArray(score) && setFinished(score[0]) && setFinished(score[1]) &&
    leader(score[0]) !== leader(score[1]);
}

function validateScore(score, config, final) {
  if (config.twoSets && (!Array.isArray(score) || score.length !== 3)) {
    return 'Informe os dois sets e o tie-break, se necessário.';
  }
  const [first, second, tie] = config.twoSets ? score : [score];
  if (!validPair(first, 6) || (config.twoSets && !validPair(second, 6))) {
    return 'Informe os games de cada equipe com números inteiros de 0 a 6.';
  }
  if (!config.twoSets) {
    if (!final) return Math.max(...first) === 6 ? 'Para registrar o sexto game, encerre o jogo.' : '';
    if (first[0] === first[1]) return 'Desempate o placar antes de encerrar o jogo.';
    return setFinished(first) ? '' : 'Para encerrar, uma equipe precisa chegar a 6 games.';
  }

  if (Math.min(...first) === 6 || Math.min(...second) === 6) {
    return 'Em 5 × 5, o próximo game decide o set por 6 × 5.';
  }
  if (!setFinished(first) && Math.max(...second) > 0) {
    return 'Conclua o primeiro set antes de registrar o segundo.';
  }
  if (!validPair(tie, 999)) return 'Informe os pontos do tie-break com números inteiros de 0 a 999.';
  if (!needsTieBreak(score)) {
    if (Math.max(...tie) > 0) return 'Só há tie-break quando cada equipe vence um set.';
    if (final && !setFinished(second)) return 'Para encerrar, conclua os dois sets de 6 games.';
    if (!final && setFinished(second)) return 'Os dois sets já têm o mesmo vencedor. Encerre o jogo.';
    return '';
  }

  const high = Math.max(...tie);
  const gap = Math.abs(tie[0] - tie[1]);
  if (high > 7 && gap > 2) return 'Após 6 × 6, o tie-break termina assim que a diferença chega a dois pontos.';
  const decided = high >= 7 && gap >= 2;
  if (final && !decided) return 'O tie-break exige pelo menos 7 pontos e dois de diferença.';
  if (!final && decided) return 'O tie-break já tem vencedor. Encerre o jogo.';
  return '';
}

export function validateResult(score, config) {
  return validateScore(score, config, true);
}

export function validateLive(score, config) {
  return validateScore(score, config, false);
}

export function winner(score) {
  if (!Array.isArray(score[0])) return leader(score);
  if (validateResult(score, EDITIONS.masc)) return null;
  return leader(needsTieBreak(score) ? score[2] : score[0]);
}

// O tie-break decide a vitória, mas seus pontos não são games.
export function games(score) {
  if (!Array.isArray(score[0])) return score;
  const [first, second] = score;
  return [first[0] + second[0], first[1] + second[1]];
}

function teamStats(players) {
  return { games: 0, wins: 0, points: 0, counts: Array(players.length).fill(0) };
}

export function summary(matches, config) {
  const result = {
    blue: teamStats(config.teams.blue), red: teamStats(config.teams.red),
    completed: 0, champion: null
  };
  for (const match of matches) {
    if (!match.finished) continue;
    result.completed++;
    const winningTeam = winner(match.score);
    const total = games(match.score);
    for (const team of ['blue', 'red']) {
      const stats = result[team];
      stats.games += total[team === 'blue' ? 0 : 1];
      if (winningTeam === team) stats.wins++;
      stats.points = stats.games + 3 * stats.wins;
      for (const id of match[team]) stats.counts[id]++;
    }
  }
  if (result.completed === config.matchCount) {
    const { blue, red } = result;
    result.champion = leader([blue.points, red.points]) || leader([blue.wins, red.wins]);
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

// Testamos as combinações sem permutar a ordem dos jogos. Só liberamos
// duplas que cabem em pelo menos uma sequência completa de confrontos.
function viablePairs(played, counts, { matchCount, playerLimit }) {
  const candidates = [];
  for (let a = 0; a < counts.length; a++) {
    for (let b = a + 1; b < counts.length; b++) {
      if (counts[a] >= playerLimit || counts[b] >= playerLimit) continue;
      if (!played.some(pair => pair.includes(a) && pair.includes(b))) candidates.push([a, b]);
    }
  }
  const viable = new Set();
  const schedule = [];
  const left = counts.map(count => playerLimit - count);
  function complete(start, remaining) {
    if (remaining === 0) {
      for (const pair of schedule) viable.add(pair);
      return;
    }
    for (let i = start; i <= candidates.length - remaining; i++) {
      const [a, b] = candidates[i];
      if (!left[a] || !left[b]) continue;
      left[a]--;
      left[b]--;
      schedule.push(candidates[i]);
      complete(i + 1, remaining - 1);
      schedule.pop();
      left[a]++;
      left[b]++;
      if (viable.size === candidates.length) return;
    }
  }
  complete(0, matchCount - played.length);
  return [...viable];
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
