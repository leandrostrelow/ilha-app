import assert from 'node:assert/strict';
import test from 'node:test';
import { TEAMS, nextTeam, options, summary, validateResult } from '../ilhafinals/model.js';

function finished(score = [6, 3], blue = [0, 1], red = [2, 3]) {
  return { blue, red, blueReady: true, redReady: true, score, finished: true };
}

const pending = { blue: null, red: null, blueReady: false, redReady: false, score: [0, 0], finished: false };

test('Ilha Finals mantém os índices dos atletas de cada equipe', () => {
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
  const matches = [finished([6, 0]), finished([5, 6])];
  assert.equal(nextTeam(matches.slice(0, 1)), 'blue');
  assert.ok(summary(matches).blue.points > summary(matches).red.points);
  assert.equal(nextTeam(matches), 'red');
  assert.equal(nextTeam([...matches, pending]), 'red');
  assert.equal(nextTeam([...matches, { ...pending, redReady: true, red: [4, 5] }]), 'blue');
  assert.equal(nextTeam([...matches, { ...finished(), finished: false }]), null);
});

test('Só partidas encerradas contam games, bônus de vitória e participações', () => {
  const matches = [finished(), { ...finished([2, 5]), finished: false }];
  assert.deepEqual(summary(matches), {
    blue: { games: 6, wins: 1, points: 9, counts: [1, 1, 0, 0, 0, 0] },
    red: { games: 3, wins: 0, points: 3, counts: [0, 0, 1, 1, 0, 0] },
    completed: 1, champion: null
  });
  matches[1] = finished([2, 6]);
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

test('Pode repetir a mesma dupla três vezes seguidas, mas nunca uma quarta', () => {
  const matches = [];
  for (let i = 0; i < 3; i++) {
    assert.equal(options(matches, 'blue')[0].disabled, false);
    assert.equal(options(matches, 'red')[3].disabled, false);
    matches.push(finished());
  }
  assert.equal(options(matches, 'blue')[0].disabled, true);
  assert.equal(options(matches, 'red')[3].disabled, true);
  assert.equal(options(matches, 'red')[0].disabled, false);
});

test('O título é decidido após nove jogos por pontos e depois por vitórias', () => {
  const pairs = [[0, 1], [2, 3], [4, 5]];
  const matches = Array.from({ length: 9 }, (_, i) =>
    finished(i < 5 ? [6, 5] : [4, 6], pairs[i % 3], pairs[(i + 1) % 3]));
  assert.equal(summary(matches.slice(0, 8)).champion, null);
  assert.equal(summary(matches).blue.points, summary(matches).red.points);
  assert.equal(summary(matches).champion, 'blue');
  matches[8].score = [3, 6];
  assert.equal(summary(matches).champion, 'red');
  assert.equal(nextTeam(matches), null);
  assert.ok(options(matches, 'red').every(p => p.disabled && !p.required));
});

test('Toda sequência de escalações válidas permite concluir com três jogos por atleta', () => {
  // Históricos com as mesmas contagens têm as mesmas opções de escalação.
  let states = new Map([['000000', []]]);
  for (let game = 1; game <= 9; game++) {
    const next = new Map();
    for (const matches of states.values()) {
      const players = options(matches, 'blue');
      const required = players.filter(player => player.required);
      const available = players.filter(player => !player.disabled);
      assert.ok(required.length <= 2);
      if (required.length === 2) assert.deepEqual(available, required);
      let choices = 0;
      for (const a of available) {
        for (const b of available) {
          if (a.id >= b.id) continue;
          const pair = [a.id, b.id];
          if (required.some(player => !pair.includes(player.id))) continue;
          const history = [...matches, finished([6, 1], pair, pair)];
          const counts = summary(history).blue.counts;
          assert.ok(counts.every(n => n <= 3 && n + (9 - game) >= 3));
          next.set(counts.join(''), history);
          choices++;
        }
      }
      assert.ok(choices > 0);
    }
    states = next;
  }
  assert.deepEqual([...states.keys()], ['333333']);
});
