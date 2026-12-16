import assert from 'node:assert/strict';
import test from 'node:test';
import { EDITIONS, TEAMS, nextTeam, options, summary, validateResult } from '../ilhafinals/model.js';

function finished(score = [6, 3], blue = [0, 1], red = [2, 3]) {
  return { blue, red, blueReady: true, redReady: true, score, finished: true };
}

const pending = { blue: null, red: null, blueReady: false, redReady: false, score: [0, 0], finished: false };

test('Ilha Finals mantém os índices dos atletas de cada equipe', () => {
  assert.deepEqual(EDITIONS.masc.title, { blue: 'Laranja', red: 'Verde' });
  assert.deepEqual(TEAMS.blue, ['Bernar', 'Patrick', 'Manuel', 'Zal', 'Thiago', 'Romim']);
  assert.deepEqual(TEAMS.red, ['Gabriel Cabelo', 'Maraveiga', 'Leandro', 'Mota', 'Geid', 'Higor Luppi']);
});

test('O primeiro confronto às cegas só informa quem ainda deve escalar', () => {
  assert.equal(nextTeam([]), 'both');
  assert.equal(nextTeam([pending]), 'both');
  for (const team of ['blue', 'red']) {
    const hidden = { ...pending, [team + 'Ready']: true };
    assert.equal(nextTeam([hidden]), team === 'blue' ? 'red' : 'blue');
    assert.deepEqual(summary([hidden]), summary([]));
    assert.deepEqual(options([hidden], team), options([], team));
  }
  assert.equal(nextTeam([{ ...pending, blueReady: true, redReady: true }]), null);
});

test('A vitória anterior determina a ordem de escalação, mesmo com desvantagem no geral', () => {
  const matches = [finished([6, 0]), finished([5, 6], [4, 5], [0, 1])];
  assert.equal(nextTeam(matches.slice(0, 1)), 'blue');
  assert.ok(summary(matches).blue.points > summary(matches).red.points);
  assert.equal(nextTeam(matches), 'red');
  assert.equal(nextTeam([...matches, pending]), 'red');
  assert.equal(nextTeam([...matches, { ...pending, redReady: true, red: [4, 5] }]), 'blue');
  assert.equal(nextTeam([...matches, { ...finished(), finished: false }]), null);
});

test('Só partidas encerradas contam games, bônus de vitória e participações', () => {
  const matches = [finished(), { ...finished([2, 5], [2, 3], [0, 1]), finished: false }];
  assert.deepEqual(summary(matches), {
    blue: { games: 6, wins: 1, points: 9, counts: [1, 1, 0, 0, 0, 0] },
    red: { games: 3, wins: 0, points: 3, counts: [0, 0, 1, 1, 0, 0] },
    completed: 1, champion: null
  });
  matches[1] = finished([2, 6], [2, 3], [0, 1]);
  assert.equal(summary(matches).red.points, 12);
  assert.equal(summary(matches).blue.points, 11);
  assert.equal(summary(matches).champion, null);
});

test('Encerramento exige seis games de uma equipe e até cinco da outra', () => {
  for (let blue = 0; blue <= 6; blue++) {
    for (let red = 0; red <= 6; red++) {
      assert.equal(validateResult([blue, red]) === '', blue !== red && Math.max(blue, red) === 6);
    }
  }
  for (const score of [null, [], [6], [6, 0, 0], [-1, 6], [1.5, 6], [6, '2'], [7, 5], [NaN, 3]]) {
    assert.ok(validateResult(score));
  }
});

const pairs = [[0, 1], [0, 2], [0, 3], [1, 2], [1, 4], [2, 5], [3, 4], [3, 5], [4, 5]];

test('Bernar e Patrick só formam dupla uma vez, mesmo invertendo os nomes', () => {
  const history = [finished()];
  const orange = options(history, 'blue');
  assert.deepEqual(orange[0].partners.sort(), [2, 3, 4, 5]);
  assert.ok(!orange[1].partners.includes(0));
  assert.ok(orange[2].partners.includes(3));
  const lime = options(history, 'red');
  assert.ok(lime[0].partners.includes(1));
  assert.ok(!lime[3].partners.includes(2));
  // Mesmo com outros jogos entre as duas escolhas, o bloqueio continua valendo.
  history.push(finished([2, 6], [5, 4], [1, 0]));
  assert.ok(!options(history, 'blue')[1].partners.includes(0));
  assert.ok(!options(history, 'red')[2].partners.includes(3));
});

test('Um atleta pode jogar três vezes seguidas com parceiros diferentes', () => {
  const matches = [];
  for (const pair of pairs.slice(0, 3)) {
    for (const team of ['blue', 'red']) {
      assert.ok(options(matches, team)[0].partners.includes(pair[1]));
    }
    matches.push(finished([6, 3], pair, pair));
  }
  for (const team of ['blue', 'red']) {
    assert.equal(options(matches, team)[0].disabled, true);
    assert.deepEqual(options(matches, team)[0].partners, []);
  }
});

test('Reserva combinações que forçariam repetir uma dupla nos últimos jogos', () => {
  const history = pairs.slice(0, 4).map(pair => finished([6, 5], pair, pair));
  // Patrick e Zal nunca jogaram juntos, mas essa escolha forçaria
  // Thiago e Romim a jogar juntos ao menos duas vezes nos quatro jogos restantes.
  assert.deepEqual(options(history, 'blue')[1].partners.sort(), [4, 5]);
  assert.deepEqual(options(history, 'blue')[3].partners.sort(), [4, 5]);
});

test('O título é decidido após nove jogos por pontos e depois por vitórias', () => {
  const matches = pairs.map((pair, i) =>
    finished(i < 5 ? [6, 5] : [4, 6], pair, pairs[(i + 1) % 9]));
  assert.equal(summary(matches.slice(0, 8)).champion, null);
  assert.equal(summary(matches).blue.points, summary(matches).red.points);
  assert.equal(summary(matches).champion, 'blue');
  matches[8].score = [3, 6];
  assert.equal(summary(matches).champion, 'red');
  assert.equal(nextTeam(matches), null);
  assert.ok(options(matches, 'red').every(p => p.disabled && !p.required));
});

test('Todas as escalações disponíveis permitem nove jogos com três parceiros por atleta', () => {
  // A ordem dos jogos não interfere nas parcerias restantes.
  let states = new Map([['', []]]);
  for (let game = 1; game <= 9; game++) {
    const next = new Map();
    for (const matches of states.values()) {
      const players = options(matches, 'blue');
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
          const history = [...matches, finished([6, 1], pair, pair)];
          const used = new Set(history.map(m => m.blue.join('')));
          assert.equal(used.size, game);
          assert.ok(summary(history).blue.counts.every(n => n <= 3 && n + (9 - game) >= 3));
          next.set([...used].sort().join(','), history);
          choices++;
        }
      }
      assert.ok(choices > 0);
    }
    states = next;
  }
  // As 70 combinações completas de nove duplas distintas continuam acessíveis.
  assert.equal(states.size, 70);
});

test('Rosa e Lilás mantêm os índices corretos na escalação e bloqueiam apenas as parcerias já usadas', () => {
  const {teams, title, path} = EDITIONS.fem;
  assert.equal(path, '/finalsfem');
  assert.deepEqual(title, {blue:'Rosa', red:'Lilás'});
  assert.deepEqual(teams.blue, ['Vanessa', 'Isabela', 'Lorena', 'Lorenza', 'Arthur', 'Fernanda']);
  assert.deepEqual(teams.red, ['Aline', 'Alana', 'Manu', 'Lays', 'Jaci', 'Betina']);
  const matches = [finished([6, 4], [4, 5], [0, 1])];
  for (const side of ['blue','red']) {
    const players = options(matches,side,teams);
    assert.deepEqual(players.map(p => p.name), teams[side]);
    const [a,b] = matches[0][side];
    assert.equal(players[a].count, 1);
    assert.ok(!players[a].partners.includes(b));
    assert.ok(!players[b].partners.includes(a));
    assert.ok(players[a].partners.includes(2));
  }
});
