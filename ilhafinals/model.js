export const TEAMS = Object.freeze({
  blue: Object.freeze(['Bernar', 'Patrick', 'Manuel', 'Zal', 'Thiago', 'Romim']),
  red: Object.freeze(['Gabriel Cabelo', 'Maraveiga', 'Leandro', 'Mota', 'Geid', 'Higor Luppi'])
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

export function options(matches, team) {
  const stats = summary(matches);
  const remaining = MATCH_COUNT - stats.completed;
  const counts = stats[team].counts;
  // Quem precisa de todas as partidas restantes já deve jogar a próxima.
  const required = counts.map(count => remaining > 0 && PLAYER_LIMIT - count === remaining);
  const bothRequired = required.filter(Boolean).length === 2;
  return TEAMS[team].map((name, id) => ({
    id, name, count: counts[id], required: required[id],
    disabled: remaining === 0 || counts[id] >= PLAYER_LIMIT || (bothRequired && !required[id])
  }));
}
