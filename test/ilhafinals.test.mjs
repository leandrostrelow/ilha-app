import assert from 'node:assert/strict';
import test from 'node:test';
import { EDITIONS, TEAMS, games, needsTieBreak, nextTeam, options, summary, validateLive, validateResult, winner } from '../ilhafinals/model.js';

const { masc, fem } = EDITIONS;

function finished(score = [6, 3], blue = [0, 1], red = [2, 3]) {
  return { blue, red, blueReady: true, redReady: true, score, finished: true };
}

const pending = { blue: null, red: null, blueReady: false, redReady: false, score: [0, 0], finished: false };

test('Ilha Finals mantém os índices dos atletas de cada equipe', () => {
  assert.deepEqual(EDITIONS.masc.title, { blue: 'Laranja', red: 'Verde' });
  assert.equal(masc.path, '/finalsmasc');
  assert.equal(TEAMS.blue[masc.captains.blue], 'Patrick');
  assert.equal(TEAMS.red[masc.captains.red], 'Higor Luppi');
  assert.deepEqual(TEAMS.blue, ['Bernar', 'Patrick', 'Manuel', 'Zal', 'Thiago', 'Romim', 'Arthur Machado']);
  assert.deepEqual(TEAMS.red, ['Gabriel Cabelo', 'Maraveiga', 'Renato', 'Mota', 'Geid', 'Higor Luppi', 'Arthur Pedra']);
});

test('O primeiro confronto às cegas só informa quem ainda deve escalar', () => {
  for (const config of [masc, fem]) {
    const opening = config.twoSets ? { ...pending, score: [[0, 0], [0, 0], [0, 0]] } : pending;
    assert.equal(nextTeam([], config), 'both');
    assert.equal(nextTeam([opening], config), 'both');
    for (const team of ['blue', 'red']) {
      const hidden = { ...opening, [team + 'Ready']: true };
      assert.equal(nextTeam([hidden], config), team === 'blue' ? 'red' : 'blue');
      assert.deepEqual(summary([hidden], config), summary([], config));
      assert.deepEqual(options([hidden], team, config), options([], team, config));
    }
    assert.equal(nextTeam([{ ...opening, blueReady: true, redReady: true }], config), null);
  }
});

test('A vitória anterior determina a ordem de escalação, mesmo com desvantagem no geral', () => {
  const matches = [finished([6, 0]), finished([5, 6], [4, 5], [0, 1])];
  assert.equal(nextTeam(matches.slice(0, 1), fem), 'blue');
  assert.ok(summary(matches, fem).blue.points > summary(matches, fem).red.points);
  assert.equal(nextTeam(matches, fem), 'red');
  assert.equal(nextTeam([...matches, pending], fem), 'red');
  assert.equal(nextTeam([...matches, { ...pending, redReady: true, red: [4, 5] }], fem), 'blue');
  assert.equal(nextTeam([...matches, { ...finished(), finished: false }], fem), null);
});

test('Só partidas encerradas contam games, bônus de vitória e participações', () => {
  const matches = [finished(), { ...finished([2, 5], [2, 3], [0, 1]), finished: false }];
  assert.deepEqual(summary(matches, fem), {
    blue: { games: 6, wins: 1, points: 9, counts: [1, 1, 0, 0, 0, 0] },
    red: { games: 3, wins: 0, points: 3, counts: [0, 0, 1, 1, 0, 0] },
    completed: 1, champion: null
  });
  matches[1] = finished([2, 6], [2, 3], [0, 1]);
  assert.equal(summary(matches, fem).red.points, 12);
  assert.equal(summary(matches, fem).blue.points, 11);
  assert.equal(summary(matches, fem).champion, null);
});

test('Encerramento exige seis games de uma equipe e até cinco da outra', () => {
  for (let blue = 0; blue <= 6; blue++) {
    for (let red = 0; red <= 6; red++) {
      assert.equal(validateLive([blue, red], fem) === '', Math.max(blue, red) < 6);
      assert.equal(validateResult([blue, red], fem) === '', blue !== red && Math.max(blue, red) === 6);
    }
  }
  for (const score of [null, [], [6], [6, 0, 0], [-1, 6], [1.5, 6], [6, '2'], [7, 5], [NaN, 3]]) {
    assert.ok(validateResult(score, fem));
    assert.ok(validateLive(score, fem));
  }
});

const pairs = [[0, 1], [0, 2], [0, 3], [1, 2], [1, 4], [2, 5], [3, 4], [3, 5], [4, 5]];

test('Vanessa e Isabela só formam dupla uma vez, mesmo invertendo os nomes', () => {
  const history = [finished()];
  const pink = options(history, 'blue', fem);
  assert.deepEqual(pink[0].partners.sort(), [2, 3, 4, 5]);
  assert.ok(!pink[1].partners.includes(0));
  assert.ok(pink[2].partners.includes(3));
  const lilac = options(history, 'red', fem);
  assert.ok(lilac[0].partners.includes(1));
  assert.ok(!lilac[3].partners.includes(2));
  // Mesmo com outros jogos entre as duas escolhas, o bloqueio continua valendo.
  history.push(finished([2, 6], [5, 4], [1, 0]));
  assert.ok(!options(history, 'blue', fem)[1].partners.includes(0));
  assert.ok(!options(history, 'red', fem)[2].partners.includes(3));
});

test('Um atleta pode jogar três vezes seguidas com parceiros diferentes', () => {
  const matches = [];
  for (const pair of pairs.slice(0, 3)) {
    for (const team of ['blue', 'red']) {
      assert.ok(options(matches, team, fem)[0].partners.includes(pair[1]));
    }
    matches.push(finished([6, 3], pair, pair));
  }
  for (const team of ['blue', 'red']) {
    assert.equal(options(matches, team, fem)[0].disabled, true);
    assert.deepEqual(options(matches, team, fem)[0].partners, []);
  }
});

test('Reserva combinações que forçariam repetir uma dupla nos últimos jogos', () => {
  const history = pairs.slice(0, 4).map(pair => finished([6, 5], pair, pair));
  // Isabela e Lorenza nunca jogaram juntas, mas essa escolha forçaria
  // Arthur e Fernanda a jogar juntos ao menos duas vezes nos quatro jogos restantes.
  assert.deepEqual(options(history, 'blue', fem)[1].partners.sort(), [4, 5]);
  assert.deepEqual(options(history, 'blue', fem)[3].partners.sort(), [4, 5]);
});

test('O título é decidido após nove jogos por pontos e depois por vitórias', () => {
  const matches = pairs.map((pair, i) =>
    finished(i < 5 ? [6, 5] : [4, 6], pair, pairs[(i + 1) % 9]));
  assert.equal(summary(matches.slice(0, 8), fem).champion, null);
  assert.equal(summary(matches, fem).blue.points, summary(matches, fem).red.points);
  assert.equal(summary(matches, fem).champion, 'blue');
  matches[8].score = [3, 6];
  assert.equal(summary(matches, fem).champion, 'red');
  assert.equal(nextTeam(matches, fem), null);
  assert.ok(options(matches, 'red', fem).every(p => p.disabled && !p.required));
});

function completeSchedules(config) {
  const { matchCount, playerLimit } = config;
  const score = config.twoSets ? [[6, 1], [6, 4], [0, 0]] : [6, 1];
  // A ordem dos jogos não interfere nas parcerias restantes.
  let states = new Map([['', []]]);
  for (let game = 1; game <= matchCount; game++) {
    const next = new Map();
    for (const matches of states.values()) {
      const players = options(matches, 'blue', config);
      const required = players.filter(p => p.required);
      let choices = 0;
      for (const a of players) {
        assert.equal(a.disabled, a.partners.length === 0);
        for (const b of a.partners) {
          assert.ok(players[b].partners.includes(a.id));
          if (b < a.id) continue;
          const pair = [a.id, b];
          assert.notEqual(a.id, b);
          assert.ok(required.every(player => pair.includes(player.id)));
          const history = [...matches, finished(score, pair, pair)];
          const used = new Set(history.map(m => m.blue.join('')));
          assert.equal(used.size, game);
          assert.ok(summary(history, config).blue.counts.every(n => n <= playerLimit && n + (matchCount - game) >= playerLimit));
          next.set([...used].sort().join(','), history);
          choices++;
        }
      }
      assert.ok(choices > 0);
    }
    states = next;
  }
  return states.size;
}

test('Todas as escalações disponíveis permitem nove jogos com três parceiros por atleta no feminino', () => {
  assert.equal(completeSchedules(fem), 70);
});

test('Todas as escalações disponíveis permitem sete jogos com dois parceiros por atleta no masculino', () => {
  // 360 ciclos de sete jogadores mais 105 combinações de um ciclo de três com um de quatro.
  assert.equal(completeSchedules(masc), 465);
});

test('Rosa e Lilás mantêm os índices corretos na escalação e bloqueiam apenas as parcerias já usadas', () => {
  const {teams, title, path} = EDITIONS.fem;
  assert.equal(path, '/finalsfem');
  assert.deepEqual(title, {blue:'Rosa', red:'Lilás'});
  assert.deepEqual(teams.blue, ['Vanessa', 'Isabela', 'Lorena', 'Lorenza', 'Arthur', 'Fernanda']);
  assert.deepEqual(teams.red, ['Aline', 'Alana', 'Manu', 'Lays', 'Jaci', 'Betina']);
  const matches = [finished([6, 4], [4, 5], [0, 1])];
  for (const side of ['blue','red']) {
    const players = options(matches,side,fem);
    assert.deepEqual(players.map(p => p.name), teams[side]);
    const [a,b] = matches[0][side];
    assert.equal(players[a].count, 1);
    assert.ok(!players[a].partners.includes(b));
    assert.ok(!players[b].partners.includes(a));
    assert.ok(players[a].partners.includes(2));
  }
});

test('Os dois sets valem games e a vitória rende um único bônus, inclusive no tie-break', () => {
  const score = [[6, 3], [4, 6], [7, 5]];
  const matches = [finished(score, [0, 6], [5, 6])];
  assert.equal(needsTieBreak(score), true);
  assert.deepEqual(games(score), [10, 9]);
  assert.equal(winner(score), 'blue');
  assert.deepEqual(summary(matches, masc), {
    blue: { games: 10, wins: 1, points: 13, counts: [1, 0, 0, 0, 0, 0, 1] },
    red: { games: 9, wins: 0, points: 9, counts: [0, 0, 0, 0, 0, 1, 1] },
    completed: 1, champion: null
  });
  const next = finished([[5, 6], [0, 6], [0, 0]]);
  assert.equal(needsTieBreak(next.score), false);
  assert.equal(winner(next.score), 'red');
  assert.deepEqual(summary([...matches, { ...next, finished: false }], masc), summary(matches, masc));
  assert.equal(summary([...matches, next], masc).red.points, 24);
});

test('Mesmo vencendo menos games, quem ganhou o tie-break escala primeiro', () => {
  const matches = [finished([[6, 0], [5, 6], [8, 10]])];
  assert.ok(summary(matches, masc).blue.points > summary(matches, masc).red.points);
  assert.equal(nextTeam(matches, masc), 'red');
  const lineup = { ...pending, score: [[0, 0], [0, 0], [0, 0]], redReady: true, red: [0, 6] };
  assert.equal(nextTeam([...matches, lineup], masc), 'blue');
  matches[0].score = [[6, 0], [5, 6], [10, 8]];
  assert.equal(nextTeam(matches, masc), 'blue');
});

test('Parciais seguem a ordem dos sets e só aceitam um tie-break se cada equipe venceu um set', () => {
  const zero = [0, 0];
  for (const score of [
    [zero, zero, zero], [[4, 3], zero, zero], [[5, 5], zero, zero], [[6, 5], zero, zero],
    [[6, 2], [5, 5], zero], [[6, 5], [5, 6], zero], [[2, 6], [6, 4], [7, 6]],
    [[5, 6], [6, 1], [15, 15]]
  ]) {
    assert.equal(validateLive(score, masc), '');
    assert.ok(validateResult(score, masc));
    assert.equal(winner(score), null);
  }
  for (const score of [
    null, [], [6, 1], [[6, 0], [6, 1]], [[6, 1], [6, 0], zero, zero],
    [[4, 4], [1, 0], zero], [[6, 6], zero, zero], [[6, 0], [6, 6], zero],
    [[6, 0], [0, 7], zero], [[6, 1], [6, 1], [7, 3]], [[5, 6], zero, [1, 0]],
    [[4, 6], [6, 0], [8, 5]], [[6, 2], [4, 6], [10, 7]], [[0, 6], [6, 4], [998, 1000]]
  ]) {
    assert.ok(validateResult(score, masc));
    assert.ok(validateLive(score, masc));
  }
  for (const bad of [null, [6], [1, 2, 3], [-1, 6], [1.5, 6], [6, '2'], [NaN, 3]]) {
    for (const i of [0, 1, 2]) {
      const score = [[6, 3], [4, 6], [7, 3]];
      score[i] = bad;
      assert.ok(validateResult(score, masc));
      assert.ok(validateLive(score, masc));
    }
  }
});

test('O desempate termina em 7 com dois de vantagem ou ao abrir dois após 6 iguais', () => {
  for (let blue = 0; blue <= 12; blue++) {
    for (let red = 0; red <= 12; red++) {
      const score = [[6, 0], [0, 6], [blue, red]];
      const max = Math.max(blue, red);
      const gap = Math.abs(blue - red);
      const final = (max === 7 && gap >= 2) || (max > 7 && gap === 2);
      assert.equal(validateResult(score, masc) === '', final);
      assert.equal(validateLive(score, masc) === '', max < 7 || gap < 2);
      assert.equal(winner(score), final ? (blue > red ? 'blue' : 'red') : null);
    }
  }
});

test('O título masculino espera o sétimo jogo e usa o total de vitórias se os pontos empatarem', () => {
  const matches = Array.from({ length: 7 }, (_, i) => {
    const pair = [i, (i + 1) % 7];
    const score = i < 4 ? [[6, 5], [6, 5], [0, 0]] : [[5, 6], [3, 6], [0, 0]];
    return finished(score, pair, pair);
  });
  assert.equal(summary(matches.slice(0, 6), masc).champion, null);
  assert.equal(summary(matches, masc).champion, 'red');
  matches[6].score = [[5, 6], [4, 6], [0, 0]];
  const stats = summary(matches, masc);
  assert.equal(stats.blue.points, stats.red.points);
  assert.equal(stats.champion, 'blue');
  assert.equal(nextTeam(matches, masc), null);
  assert.ok(options(matches, 'blue', masc).every(p => p.disabled && !p.required));
});

test('Duas partidas seguidas são permitidas com outro parceiro e a terceira fica bloqueada', () => {
  const score = [[6, 3], [6, 4], [0, 0]];
  for (const team of ['blue', 'red']) {
    const history = [finished(score, [0, 6], [0, 6])];
    const players = options(history, team, masc);
    assert.equal(players[6].name, masc.teams[team][6]);
    assert.deepEqual(players[6].partners.sort(), [1, 2, 3, 4, 5]);
    assert.ok(!players[0].partners.includes(6));
    history.push(finished(score, [1, 6], [1, 6]));
    assert.equal(options(history, team, masc)[6].disabled, true);
  }
});
