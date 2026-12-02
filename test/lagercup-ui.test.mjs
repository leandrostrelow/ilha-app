import test from 'node:test';
import assert from 'node:assert/strict';
import { escapeHtml, safeImageUrl, safeColor, scoreWinner, validateLineup, matchNames, courtMatch, publicSnapshot, playerProgress, toLocalInput, fromLocalInput } from '../lagercup/model.js';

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
