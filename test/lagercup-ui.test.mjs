import test from 'node:test';
import assert from 'node:assert/strict';
import { escapeHtml, safeImageUrl, safeColor, scoreWinner, validateLineup, validateRoundLineup, roundState, roundPairs, roundUsedPlayers, eventDates, matchNames, courtMatch, publicSnapshot, playerProgress, toLocalInput, fromLocalInput } from '../lagercup/model.js';

const players = ['ressaca', 'cachaca'].flatMap((team_id) => ['A', 'B'].flatMap((category) => Array.from({ length: 6 }, (_, n) => ({ id: `${team_id}-${category}-${n + 1}`, name: `Atleta ${team_id} ${category}${n + 1}`, team_id, category }))));
const snapshot = { players, matches: [], decider: { enabled: false } };

test('Lager Cup validates game-winning scores and matching tie-break winner', () => {
  assert.equal(scoreWinner({ ressaca: 8, cachaca: 6 }), 'ressaca');
  assert.equal(scoreWinner({ ressaca: 6, cachaca: 8 }), 'cachaca');
  assert.equal(scoreWinner({ ressaca: 8, cachaca: 7 }), null);
  assert.equal(scoreWinner({ ressaca: 8, cachaca: 7 }, { ressaca: 7, cachaca: 5 }), 'ressaca');
  assert.equal(scoreWinner({ ressaca: 8, cachaca: 7 }, { ressaca: 6, cachaca: 8 }), null);
  assert.equal(scoreWinner({ ressaca: 8, cachaca: 7 }, { ressaca: 8, cachaca: 5 }), null);
  assert.equal(scoreWinner({ ressaca: 8, cachaca: 7 }, { ressaca: 10, cachaca: 8 }), 'ressaca');
  assert.equal(scoreWinner({ ressaca: 8, cachaca: 7 }, { ressaca: 5, cachaca: 3 }, false, 5), 'ressaca');
  assert.equal(scoreWinner({ ressaca: 8, cachaca: 7 }, { ressaca: 7, cachaca: 5 }, false, 10), null);
  assert.equal(scoreWinner({ ressaca: 7, cachaca: 6 }), null);
  assert.equal(scoreWinner({ ressaca: 9, cachaca: 7 }), null);
  assert.equal(scoreWinner({ ressaca: -1, cachaca: 8 }), null);
});

test('Lager Cup decider counts super tie-break points without regular game points', () => {
  assert.equal(scoreWinner({ ressaca: 10, cachaca: 8 }, null, true), 'ressaca');
  assert.equal(scoreWinner({ ressaca: 0, cachaca: 10 }, null, true), 'cachaca');
  assert.equal(scoreWinner({ ressaca: 10, cachaca: 9 }, null, true), null);
  assert.equal(scoreWinner({ ressaca: 11, cachaca: 9 }, null, true), 'ressaca');
  assert.equal(scoreWinner({ ressaca: 10, cachaca: 13 }, null, true), null);
  assert.equal(scoreWinner({ ressaca: 19, cachaca: 21 }, null, true), 'cachaca');
});

test('Lager Cup lineup drafts allow blanks but prevent duplicates and wrong teams/categories', () => {
  const pairs = Array.from({ length: 6 }, () => [null, null]);
  assert.equal(validateLineup(snapshot, 'ressaca', 1, pairs), '');
  assert.match(validateLineup(snapshot, 'ressaca', 1, pairs, true), /Complete/);
  pairs[0] = ['ressaca-A-1', 'ressaca-A-2'];
  pairs[1] = ['ressaca-A-1', null];
  assert.match(validateLineup(snapshot, 'ressaca', 1, pairs), /uma vez/);
  pairs[1] = ['cachaca-A-1', null];
  assert.match(validateLineup(snapshot, 'ressaca', 1, pairs), /equipe/);
  pairs[1] = ['ressaca-B-1', null];
  assert.match(validateLineup(snapshot, 'ressaca', 1, pairs), /categoria/);
  const mixed = Array.from({ length: 6 }, (_, index) => [`ressaca-A-${index + 1}`, `ressaca-B-${index + 1}`]);
  assert.equal(validateLineup(snapshot, 'ressaca', 2, mixed, true), '');
  assert.equal(validateLineup(snapshot, 'ressaca', 3, [['ressaca-A-1', 'ressaca-B-1']], true), '');
});

test('Lager Cup preserves historical display names and gives live court priority', () => {
  const queued = { id: 1, number: 1, court: 1, sequence: 1, status: 'scheduled', players: { ressaca: ['ressaca-A-1', 'ressaca-A-2'], cachaca: [] } };
  const live = { ...queued, id: 3, number: 3, sequence: 2, status: 'live', names_snapshot: { ressaca: ['Nome histórico', 'Outro nome'], cachaca: [] } };
  const state = { ...snapshot, matches: [queued, live] };
  assert.deepEqual(matchNames(state, live, 'ressaca'), ['Nome histórico', 'Outro nome']);
  assert.equal(courtMatch(state, 1).id, 3);
  assert.equal(playerProgress(state, 'ressaca-A-1').label, 'Em quadra');
  state.matches = [queued, live].map((match) => ({ ...match, status: 'finished' }));
  state.decider = { ...live, enabled: true };
  assert.equal(playerProgress(state, 'ressaca-A-1').label, 'No desempate · 2/2');
  assert.equal(playerProgress(state, 'ressaca-A-1').completed, 2);
  state.decider = { ...live, id: 13, enabled: true, status: 'finished' };
  assert.equal(courtMatch(state, 1).id, 13, 'O resultado decisivo deve continuar em destaque na TV');
});

test('Lager Cup public memory discards private lineup drafts on leaving organization', () => {
  const privateState = { ...snapshot, revision: 4, audit: [{ actor: 'private-user-id', reason: 'Motivo privado' }], windows: [{ number: 1, revealed: false, lineups: { ressaca: [['secret-player', null]] } }] };
  const publicState = publicSnapshot(privateState);
  assert.equal('lineups' in publicState.windows[0], false);
  assert.equal('audit' in publicState, false);
  assert.deepEqual(publicState.windows[0], { number: 1, revealed: false });
  assert.equal(publicState.revision, 4);
  assert.ok(privateState.windows[0].lineups, 'Sanear a resposta pública não deve mutar um rascunho privado aberto');
});

test('Lager Cup wall-clock editing stays in São Paulo regardless of device timezone', () => {
  const iso = '2026-12-04T21:30:00.000Z';
  assert.equal(toLocalInput(iso), '2026-12-04T18:30');
  assert.equal(fromLocalInput('2026-12-04T18:30'), iso);
  assert.equal(fromLocalInput(''), null);
});

test('Lager Cup escapes names and rejects executable/image URLs or malformed colors', () => {
  assert.equal(escapeHtml('<img onerror="alert(1)">'), '&lt;img onerror=&quot;alert(1)&quot;&gt;');
  assert.equal(safeImageUrl('javascript:alert(1)', '/fallback.png'), '/fallback.png');
  assert.equal(safeImageUrl('//evil.example/track.png', '/fallback.png'), '/fallback.png');
  assert.equal(safeImageUrl('data:image/svg+xml,evil', '/fallback.png'), '/fallback.png');
  assert.equal(safeImageUrl('/lagercup/assets/logo.png'), '/lagercup/assets/logo.png');
  assert.equal(safeImageUrl('https://example.com/logo.png'), 'https://example.com/logo.png');
  assert.equal(safeColor('red; background:url(evil)', '#c00058'), '#c00058');
});


test('Lager Cup unlocks each mixed round only after every previous game is finished', () => {
  const state = { ...snapshot, windows: [{ number: 2, revealed_rounds: [] }], matches: Array.from({ length: 12 }, (_, index) => ({ id: index + 1, number: index + 1, sequence: Math.floor(index / 2) + 1, court: index % 2 + 1, window: index < 6 ? 1 : 2, status: index < 6 ? 'finished' : 'awaiting_lineup', players: { ressaca: [], cachaca: [] } })) };
  assert.equal(roundState(state, 1).canEdit, true);
  assert.equal(roundState(state, 2).canEdit, false);
  state.windows[0].revealed_rounds = [1];
  assert.equal(roundState(state, 1).canEdit, false, 'Revelação fecha a edição estratégica');
  state.matches[6].status = 'finished';
  assert.equal(roundState(state, 2).canEdit, false, 'Um jogo encerrado não libera a rodada seguinte');
  state.matches[7].status = 'finished';
  assert.equal(roundState(state, 2).canEdit, true);
  state.matches[8].status = 'finished';
  state.matches[9].status = 'finished';
  assert.equal(roundState(state, 3).canEdit, true);
  state.matches[0].status = 'scheduled';
  assert.equal(roundState(state, 3).canEdit, false, 'Reabertura da janela 1 também bloqueia a progressão');
  state.matches[0].status = 'finished';
  state.matches[6].status = 'scheduled';
  assert.equal(roundState(state, 3).canEdit, false, 'Reabertura de rodada anterior bloqueia a progressão');
  assert.equal(roundState(state, 4).canEdit, false);
});

test('Lager Cup mixed rounds validate two pairs and exclude athletes already used in this window', () => {
  const state = { ...snapshot, windows: [{ number: 2, revealed: true, revealed_rounds: [1], lineups: { ressaca: [['ressaca-A-1', 'ressaca-B-1'], ['ressaca-A-2', 'ressaca-B-2'], [null, null], [null, null], [null, null], [null, null]] } }], matches: [{ id: 7, number: 7, window: 2, players: { ressaca: ['ressaca-A-1', 'ressaca-B-1'] } }, { id: 8, number: 8, window: 2, players: { ressaca: ['ressaca-A-2', 'ressaca-B-2'] } }] };
  assert.deepEqual(roundPairs(state, 'ressaca', 2), [[null, null], [null, null]]);
  assert.equal(roundUsedPlayers(state, 'ressaca', 2).size, 4);
  assert.equal(roundUsedPlayers(state, 'ressaca', 1).size, 0);
  const valid = [['ressaca-A-3', 'ressaca-B-3'], ['ressaca-A-4', 'ressaca-B-4']];
  assert.equal(validateRoundLineup(state, 'ressaca', 2, valid, true), '');
  assert.match(validateRoundLineup(state, 'ressaca', 2, [['ressaca-A-1', 'ressaca-B-3'], valid[1]], true), /uma vez/);
  assert.match(validateRoundLineup(state, 'ressaca', 2, [valid[0], valid[0]], true), /uma vez/);
  assert.match(validateRoundLineup(state, 'ressaca', 2, [['cachaca-A-3', 'ressaca-B-3'], valid[1]], true), /equipe/);
  assert.match(validateRoundLineup(state, 'ressaca', 2, [['ressaca-B-3', 'ressaca-A-3'], valid[1]], true), /categoria/);
  assert.equal(validateRoundLineup(state, 'ressaca', 2, [[null, null], [null, null]]), '');
  assert.match(validateRoundLineup(state, 'ressaca', 2, [[null, null], [null, null]], true), /Complete/);
  assert.match(validateRoundLineup(state, 'ressaca', 2, valid.concat(valid)), /duas duplas/);
});

test('Lager Cup partially revealed window does not retain future draft pairs on logout', () => {
  const privateState = { ...snapshot, audit: [{ reason: 'private' }], windows: [{ number: 2, revealed: true, revealed_rounds: [1], lineups: { ressaca: [['published-A', 'published-B'], ['published-C', 'published-D'], ['secret-future-A', 'secret-future-B']] } }] };
  const projected = publicSnapshot(privateState);
  assert.deepEqual(projected.windows[0], { number: 2, revealed: true, revealed_rounds: [1] });
  assert.doesNotMatch(JSON.stringify(projected), /secret-future|private/);
  assert.ok(privateState.windows[0].lineups);
});

test('Lager Cup displays one event day without repeating the date', () => {
  assert.equal(eventDates({ start_date: '2026-12-05', end_date: '2026-12-05' }), '5 de dezembro');
});
