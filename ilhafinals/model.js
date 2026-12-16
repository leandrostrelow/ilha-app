export const TEAMS = Object.freeze({
  blue: Object.freeze(['Bernar', 'Patrick', 'Manuel', 'Zal', 'Thiago', 'Romim']),
  red: Object.freeze(['Gabriel Cabelo', 'Maraveiga', 'Leandro', 'Mota', 'Geid', 'Higor Luppi'])
});

// Os índices de cada lado são os mesmos usados nas escalações e no histórico.
export const EDITIONS = Object.freeze({
  masc: {
    teams: TEAMS,
    title: { blue: 'Laranja', red: 'Verde' },
    path: '/finalsmasc'
  },
  fem: {
    teams: Object.freeze({
      blue: Object.freeze(['Vanessa', 'Isabela', 'Lorena', 'Lorenza', 'Arthur', 'Fernanda']),
      red: Object.freeze(['Aline', 'Alana', 'Manu', 'Lays', 'Jaci', 'Betina'])
    }),
    title: { blue: 'Rosa', red: 'Lilás' },
    path: '/finalsfem'
  }
});

const MATCH_COUNT = 9;
const PLAYER_LIMIT = 3;

export function validateResult(score) {
  if (!Array.isArray(score) || score.length !== 2 || !Number.isInteger(score[0]) ||
      !Number.isInteger(score[1]) || Math.min(...score) < 0 || Math.max(...score) > 6) {
    return 'Informe os games de cada equipe com números inteiros de 0 a 6.';
  }
  if (score[0] === score[1]) return 'Desempate o placar antes de encerrar o jogo.';
  if (Math.max(...score) !== 6) return 'Para encerrar, uma equipe precisa chegar a 6 games.';
  return '';
}

export function winner([blue, red]) {
  if (blue === red) return null;
  return blue > red ? 'blue' : 'red';
}

function teamStats() {
  return { games: 0, wins: 0, points: 0, counts: Array(TEAMS.blue.length).fill(0) };
}

export function summary(matches) {
  const result = { blue: teamStats(), red: teamStats(), completed: 0, champion: null };
  for (const match of matches) {
    if (!match.finished) continue;
    result.completed++;
    const winningTeam = winner(match.score);
    for (const team of ['blue', 'red']) {
      const stats = result[team];
      stats.games += match.score[team === 'blue' ? 0 : 1];
      if (winningTeam === team) stats.wins++;
      stats.points = stats.games + 3 * stats.wins;
      for (const id of match[team]) stats.counts[id]++;
    }
  }
  if (result.completed === MATCH_COUNT) {
    const { blue, red } = result;
    result.champion = winner([blue.points, red.points]) || winner([blue.wins, red.wins]);
  }
  return result;
}

export function nextTeam(matches) {
  const last = matches[matches.length - 1];
  const current = last?.finished ? null : last;
  const completed = matches.length - (current ? 1 : 0);
  if (completed >= MATCH_COUNT || (current?.blueReady && current?.redReady)) return null;
  // Na abertura o servidor informa o envio da dupla sem revelar seus nomes.
  if (current?.blueReady) return 'red';
  if (current?.redReady) return 'blue';
  return completed ? winner(matches[completed - 1].score) : 'both';
}

// São 15 duplas possíveis por equipe. Testamos combinações, sem permutar a ordem
// dos jogos, para liberar só duplas que cabem em pelo menos um torneio completo.
function viablePairs(played, counts) {
  const candidates = [];
  for (let a = 0; a < counts.length; a++) {
    for (let b = a + 1; b < counts.length; b++) {
      if (counts[a] >= PLAYER_LIMIT || counts[b] >= PLAYER_LIMIT) continue;
      if (!played.some(pair => pair.includes(a) && pair.includes(b))) candidates.push([a, b]);
    }
  }
  const viable = new Set();
  const schedule = [];
  const left = counts.map(count => PLAYER_LIMIT - count);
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
  complete(0, MATCH_COUNT - played.length);
  return [...viable];
}

export function options(matches, team, teams = TEAMS) {
  const played = matches.filter(m => m.finished).map(m => m[team]);
  const counts = summary(matches)[team].counts;
  const pairs = viablePairs(played, counts);
  return teams[team].map((name, id) => {
    const withPlayer = pairs.filter(pair => pair.includes(id));
    const partners = withPlayer.map(pair => pair.find(player => player !== id));
    return {
      id, name, count: counts[id], partners,
      required: withPlayer.length > 0 && withPlayer.length === pairs.length,
      disabled: withPlayer.length === 0
    };
  });
}
