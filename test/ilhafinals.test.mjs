import assert from 'node:assert/strict';
import test from 'node:test';
import { EDITIONS, TEAMS, nextTeam, options, summary, validateLive, validateResult, winner } from '../ilhafinals/model.js';

const { masc, fem } = EDITIONS;

function finished(score = [6, 3], blue = [0, 1], red = [2, 3]) {
  return { blue, red, blueReady: true, redReady: true, score, finished: true };
}

const pending = { blue: null, red: null, blueReady: false, redReady: false, score: [0, 0], finished: false };

test('Ilha Finals mantém os índices dos atletas de cada equipe', () => {
  assert.deepEqual(EDITIONS.masc.title, { blue: 'Laranja', red: 'Verde' });
  assert.equal(masc.path, '/finalsmasc');
  assert.equal(masc.matchCount, 12);
  assert.equal(masc.playerLimit, 3);
  assert.equal(TEAMS.blue[masc.captains.blue], 'Patrick');
  assert.equal(TEAMS.red[masc.captains.red], 'Higor Luppi');
  assert.deepEqual(TEAMS.blue, ['Bernar', 'Patrick', 'Manuel', 'Zal', 'Thiago', 'Romim', 'Arthur Machado', 'Glen']);
  assert.deepEqual(TEAMS.red, ['Gabriel Cabelo', 'Maraveiga', 'Renato', 'Mota', 'Geid', 'Higor Luppi', 'Arthur Pedra', 'Leandro']);
});

test('O primeiro confronto às cegas só informa quem ainda deve escalar', () => {
  for (const config of [masc, fem]) {
    assert.equal(nextTeam([], config), 'both');
    assert.equal(nextTeam([pending], config), 'both');
    for (const team of ['blue', 'red']) {
      const hidden = { ...pending, [team + 'Ready']: true };
      assert.equal(nextTeam([hidden], config), team === 'blue' ? 'red' : 'blue');
      assert.deepEqual(summary([hidden], config), summary([], config));
      assert.deepEqual(options([hidden], team, config), options([], team, config));
    }
    assert.equal(nextTeam([{ ...pending, blueReady: true, redReady: true }], config), null);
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
  const score = [6, 1];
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

const mensPairs = [
  [0,1], [0,2], [0,3], [1,2], [1,3], [2,4],
  [3,5], [4,6], [4,7], [5,6], [5,7], [6,7]
];

test('No masculino o tie-break em 5 × 5 fecha o jogo em 6 × 5 e vale um game', () => {
  assert.equal(validateLive([5, 5], masc), '');
  assert.match(validateResult([5, 5], masc), /tie-break/);
  for (const score of [[6, 5], [5, 6], [6, 0], [0, 6]]) {
    assert.equal(validateResult(score, masc), '');
    assert.ok(validateLive(score, masc));
  }
  for (const score of [[6, 6], [7, 5], [8, 6], [[6, 3], [5, 6], [7, 5]]]) {
    assert.ok(validateResult(score, masc));
    assert.ok(validateLive(score, masc));
  }
  const history = [finished([6, 0]), finished([5, 6], [0, 7], [1, 7])];
  assert.equal(winner(history[1].score), 'red');
  const stats = summary(history, masc);
  assert.equal(stats.blue.points, 14);
  assert.equal(stats.red.points, 9);
  assert.equal(nextTeam(history, masc), 'red');
  assert.equal(nextTeam([...history, { ...pending, redReady: true, red: [0, 6] }], masc), 'blue');
});

test('Glen e Leandro podem jogar três vezes seguidas, com parceiros diferentes', () => {
  const matches = [];
  for (let partner = 0; partner < 3; partner++) {
    for (const team of ['blue', 'red']) {
      const roster = options(matches, team, masc);
      assert.deepEqual(roster[7].partners, [0, 1, 2, 3, 4, 5, 6].slice(partner));
      assert.equal(roster[7].count, partner);
      if (partner > 0) assert.ok(!roster[partner - 1].partners.includes(7));
    }
    const pair = [7, partner];
    matches.push(finished([6, 2], pair, pair));
  }
  for (const team of ['blue', 'red']) {
    assert.equal(options(matches, team, masc)[7].disabled, true);
    assert.equal(summary(matches, masc)[team].counts[7], 3);
  }
});

test('Reserva as últimas parcerias do masculino, mesmo quando a contagem isolada permitiria outra dupla', () => {
  const history = mensPairs.map(pair => finished([6, 3], pair, pair));
  for (const team of ['blue', 'red']) {
    // Formar [4, 5] deixaria só uma vaga para cada um deles, mas tanto 6 quanto
    // 7 ainda precisam de três parceiros distintos entre os quatro atletas.
    const roster = options(history.slice(0, 7), team, masc);
    assert.deepEqual(roster[4].partners, [6, 7]);
    assert.deepEqual(roster[5].partners, [6, 7]);
    const final = options(history.slice(0, 11), team, masc);
    assert.deepEqual(final.filter(p => p.required).map(p => p.id), [6, 7]);
    assert.ok(options(history, team, masc).every(p => p.disabled && !p.required));
    assert.ok(summary(history, masc)[team].counts.every(n => n === 3));
  }
});

test('As 19.355 tabelas distintas de 12 duplas continuam disponíveis no masculino', () => {
  // Uma ordem canônica por tabela para não percorrer também as 12! permutações.
  const history = [];
  function count() {
    if (history.length === masc.matchCount) return 1;
    const players = options(history, 'blue', masc);
    const a = players.find(p => p.count < masc.playerLimit);
    assert.ok(!a.disabled);
    const previous = history.at(-1)?.blue;
    let total = 0;
    for (const b of a.partners) {
      assert.ok(players[b].partners.includes(a.id));
      if (a.id === previous?.[0] && b <= previous[1]) continue;
      const pair = [a.id, b];
      history.push(finished([6, 1], pair, pair));
      total += count();
      history.pop();
    }
    return total;
  }
  assert.equal(count(), 19355);
});

test('O masculino só decide a campeã no 12º confronto, por pontos e depois por vitórias', () => {
  const matches = mensPairs.map((pair, i) => finished(i < 7 ? [6, 5] : [i < 10 ? 3 : 4, 6], pair, pair));
  assert.equal(summary(matches.slice(0, 11), masc).champion, null);
  const stats = summary(matches, masc);
  assert.equal(stats.blue.points, stats.red.points);
  assert.equal(stats.blue.wins, 7);
  assert.equal(stats.champion, 'blue');
  assert.equal(nextTeam(matches, masc), null);
  matches[11].score = [3, 6];
  assert.equal(summary(matches, masc).champion, 'red');
});

test('O bônus único do BEER SCORE altera só o total da equipe indicada no masculino', () => {
  const matches = mensPairs.map((pair, i) => finished(i < 6 ? [6, 4] : [4, 6], pair, pair));
  const tied = summary(matches, masc);
  assert.equal(tied.completed, 12);
  assert.equal(tied.champion, null);
  assert.equal(tied.blue.points, 78);
  assert.equal(tied.red.points, 78);
  for (const team of ['blue', 'red']) {
    const bonus = { team };
    const expected = { ...tied, champion: team, [team]: { ...tied[team], points: 81 } };
    assert.deepEqual(summary(matches, masc, bonus), expected);
    assert.deepEqual(summary(matches, masc, bonus), expected);
    assert.equal(summary(matches.slice(0, 11), masc, bonus).champion, null);
    const female = [finished()];
    assert.deepEqual(summary(female, fem, bonus), summary(female, fem));
  }
  assert.deepEqual(summary(matches, masc, { team: 'other' }), tied);
  assert.deepEqual(summary(matches, masc, null), tied);
});
