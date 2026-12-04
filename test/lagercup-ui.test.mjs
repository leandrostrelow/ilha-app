import test from 'node:test';
import assert from 'node:assert/strict';
import { escapeHtml, safeImageUrl, safeColor, scoreWinner, validateLineup, validateRoundLineup, roundState, roundPairs, roundUsedPlayers, availableLineupPlayers, playerWithdrawn, roundCategories, courtLineupState, matchLineupState, canPreserveLineupDraft, eventDates, matchNames, courtMatch, publicSnapshot, playerProgress, toLocalInput, fromLocalInput } from '../lagercup/model.js';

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
  const privateState = { ...snapshot, revision: 4, audit: [{ actor: 'private-user-id', reason: 'Motivo privado' }], draw_history: [{ actor: 'private-user-id', reason: 'Motivo privado', candidates: ['private-candidate'] }], windows: [{ number: 1, revealed: false, lineups: { ressaca: [['secret-player', null]] } }] };
  const publicState = publicSnapshot(privateState);
  assert.equal('lineups' in publicState.windows[0], false);
  assert.equal('audit' in publicState, false);
  assert.equal('draw_history' in publicState, false);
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


test('Lager Cup advances only the court with a confirmed result, including ahead-of-peer rounds', () => {
  for (const win of [1, 2]) {
    const state = captainFixture(win);
    state.lineup_mode = 'shared_sealed';
    const offset = (win - 1) * 6;
    const metadata = state.windows[win - 1].rounds;
    assert.equal(roundState(state, 1, win).canEdit, true);
    assert.deepEqual(roundState(state, 2, win).eligibleCourts, [false, false]);
    state.matches[offset].status = 'live';
    state.matches[offset].score = { ressaca: 8, cachaca: 0 };
    assert.deepEqual(roundState(state, 2, win).eligibleCourts, [false, false], 'Saving a final-looking score does not confirm a result');
    state.matches[offset + 1].status = 'live';
    state.matches[offset].status = 'finished';
    metadata[1].eligible_courts = [true, false];
    assert.deepEqual(roundState(state, 2, win).eligibleCourts, [true, false]);
    assert.equal(courtLineupState(state, 'ressaca', win, 2, 1).canEdit, true);
    assert.equal(courtLineupState(state, 'cachaca', win, 2, 2).canEdit, false, 'Other court remains sealed');
    state.matches[offset + 2].status = 'finished';
    metadata[2].eligible_courts = [true, false];
    assert.deepEqual(roundState(state, 3, win).eligibleCourts, [true, false], 'Court 1 can reach round 3 while court 2 is still in round 1');
    state.matches[offset].status = 'live';
    assert.deepEqual(roundState(state, 3, win).eligibleCourts, [false, false], 'Reopened prior result blocks its court');
    assert.equal(roundState(state, 4, win).canEdit, false);
  }
});

test('Lager Cup mixed window waits for all six first-window results, regardless of court lead', () => {
  const state = captainFixture(2, 3);
  state.matches[1].status = 'live';
  for (const round of [1, 2, 3]) assert.deepEqual(roundState(state, round, 2).eligibleCourts, [false, false]);
  state.matches[1].status = 'finished';
  assert.deepEqual(roundState(state, 3, 2).eligibleCourts, [true, true]);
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

function captainFixture(windowNumber = 1, round = 1) {
  return { ...snapshot, captain_team_id: 'ressaca', windows: [1, 2].map((number) => ({ number, lineups: { ressaca: Array.from({ length: 6 }, () => [null, null]), cachaca: Array.from({ length: 6 }, () => [null, null]) }, rounds: [1, 2, 3].map((n) => ({ number: n, blind: n === 1, eligible: true, revealed: false, can_reveal: false, eligible_courts: [true, true], revealed_courts: [false, false], can_reveal_courts: [false, false], submitted: { ressaca: [false, false], cachaca: [false, false] }, first_teams: n === 1 ? [null, null] : ['ressaca', 'cachaca'] })) })), matches: Array.from({ length: 12 }, (_, i) => ({ id: i + 1, number: i + 1, window: i < 6 ? 1 : 2, court: i % 2 + 1, sequence: Math.floor(i / 2) + 1, status: i < (windowNumber - 1) * 6 + (round - 1) * 2 ? 'finished' : 'awaiting_lineup', players: { ressaca: [], cachaca: [] } })) };
}

test('Lager Cup both windows require server readiness and complete submissions to reveal', () => {
  for (const windowNumber of [1, 2]) {
    const state = captainFixture(windowNumber);
    const round = state.windows[windowNumber - 1].rounds[0];
    assert.equal(roundState(state, 1, windowNumber).eligible, true);
    assert.equal(roundState(state, 1, windowNumber).canReveal, false);
    round.submitted.ressaca = [true, true];
    round.can_reveal = true;
    round.can_reveal_courts = [true, true];
    assert.equal(roundState(state, 1, windowNumber).canReveal, false, 'One submission cannot expose the other team');
    round.submitted.cachaca = [true, true];
    assert.equal(roundState(state, 1, windowNumber).canReveal, true);
    round.revealed = true;
    round.revealed_courts = [true, true];
    assert.equal(roundState(state, 1, windowNumber).canReveal, false);
    delete state.windows[windowNumber - 1].rounds;
    assert.equal(roundState(state, 1, windowNumber).canEdit, false, 'Old API contracts must fail closed');
  }
});

test('Lager Cup first window alternates AA and BB with only unused players', () => {
  const state = captainFixture(1, 2);
  state.matches[0].players.ressaca = ['ressaca-A-1', 'ressaca-A-2'];
  state.matches[1].players.ressaca = ['ressaca-B-1', 'ressaca-B-2'];
  assert.deepEqual(roundCategories(1), [['A', 'A'], ['B', 'B']]);
  const pairs = [['ressaca-A-3', 'ressaca-A-4'], ['ressaca-B-3', 'ressaca-B-4']];
  assert.equal(validateRoundLineup(state, 'ressaca', 2, pairs, true, 1), '');
  assert.equal(roundUsedPlayers(state, 'ressaca', 2, 1).size, 4);
  assert.match(validateRoundLineup(state, 'ressaca', 2, [['ressaca-A-1', 'ressaca-A-4'], pairs[1]], true, 1), /uma vez/);
  assert.match(validateRoundLineup(state, 'ressaca', 2, [['ressaca-A-3', 'ressaca-B-3'], pairs[1]], true, 1), /categoria/);
  assert.equal(validateRoundLineup(state, 'ressaca', 2, [pairs[0], [null, null]], true, 1, 1), '', 'An announcement needs only its own court');
  assert.match(validateRoundLineup(state, 'ressaca', 2, [pairs[0], [null, null]], true, 1, 2), /Complete/);
});

test('Lager Cup only own captain edits; per-court winner announces before the response', () => {
  for (const win of [1, 2]) {
    const state = captainFixture(win, 2);
    const round = state.windows[win - 1].rounds[1];
    assert.equal(courtLineupState(state, 'ressaca', win, 2, 1).canEdit, true);
    assert.equal(courtLineupState(state, 'ressaca', win, 2, 2).canEdit, false, 'Wait for the other court winner');
    assert.equal(courtLineupState(state, 'cachaca', win, 2, 2).canEdit, false, 'Cannot switch team with a caller parameter');
    round.submitted.cachaca[1] = true;
    assert.equal(courtLineupState(state, 'ressaca', win, 2, 2).canEdit, true);
    round.submitted.ressaca[0] = true;
    assert.equal(courtLineupState(state, 'ressaca', win, 2, 1).canEdit, false, 'Submitted announcement is immutable');
    state.captain_team_id = null;
    assert.equal(courtLineupState(state, 'ressaca', win, 2, 2).canEdit, false, 'Organizer has no captain choice');
  }
});

test('Lager Cup public projection clears captain identity and all draft copies on account switch', () => {
  const state = captainFixture();
  state.windows[0].lineups.ressaca[0] = ['private-draft-A', 'private-draft-B'];
  const clean = publicSnapshot(state);
  assert.equal(clean.captain_team_id, undefined);
  assert.doesNotMatch(JSON.stringify(clean), /private-draft/);
  assert.equal(state.captain_team_id, 'ressaca', 'Projection does not mutate original references');
});

test('Lager Cup refresh preserves valid own unsent choices when only the adversary submitted', () => {
  const previous = captainFixture();
  const fresh = structuredClone(previous);
  fresh.windows[0].rounds[0].submitted.cachaca = [true, true];
  const params = { window: 1, round: 1, team: 'ressaca' };
  const pairs = [['ressaca-A-1', 'ressaca-A-2'], ['ressaca-B-1', null]];
  assert.equal(canPreserveLineupDraft(previous, fresh, params, pairs), true);
  fresh.windows[0].lineups.ressaca[0] = ['ressaca-A-3', 'ressaca-A-4'];
  assert.equal(canPreserveLineupDraft(previous, fresh, params, pairs), false, 'A different device edited the same team');
  fresh.windows[0].lineups.ressaca[0] = [null, null];
  fresh.windows[0].rounds[0].submitted.ressaca = [true, true];
  assert.equal(canPreserveLineupDraft(previous, fresh, params, pairs), false, 'Submitted selections cannot be overwritten');
  fresh.windows[0].rounds[0].submitted.ressaca = [false, false];
  fresh.captain_team_id = 'cachaca';
  assert.equal(canPreserveLineupDraft(previous, fresh, params, pairs), false, 'A switched account must discard former private selections');
});

test('Lager Cup per-court refresh respects fresh other-court choices and player availability', () => {
  const previous = captainFixture(2, 2);
  previous.windows[1].rounds[1].submitted.cachaca[1] = true;
  const fresh = structuredClone(previous);
  const params = { window: 2, round: 2, court: 1, team: 'ressaca' };
  const pairs = [['ressaca-A-1', 'ressaca-B-1'], [null, null]];
  fresh.windows[1].lineups.ressaca[3] = ['ressaca-A-2', 'ressaca-B-2'];
  assert.equal(canPreserveLineupDraft(previous, fresh, params, pairs), true, 'Fresh selections in untouched court are retained');
  fresh.windows[1].lineups.ressaca[3] = ['ressaca-A-1', 'ressaca-B-1'];
  assert.equal(canPreserveLineupDraft(previous, fresh, params, pairs), false, 'Same athletes now committed elsewhere');
});


test('Lager Cup shared sealed session can submit either team without reopening sent choices', () => {
  const state = captainFixture();
  state.lineup_mode = 'shared_sealed';
  state.captain_team_id = null;
  assert.equal(courtLineupState(state, 'ressaca', 1, 1, 1).canEdit, true);
  assert.equal(courtLineupState(state, 'cachaca', 1, 1, 1).canEdit, true);
  state.windows[0].rounds[0].submitted.ressaca = [true, true];
  assert.equal(courtLineupState(state, 'ressaca', 1, 1, 1).canEdit, false);
  assert.equal(courtLineupState(state, 'cachaca', 1, 1, 1).canEdit, true);
  assert.equal(roundState(state, 1, 1).canReveal, false);
});

test('Lager Cup picker hides used, replaced, unavailable, currently playing and announced athletes', () => {
  const state = captainFixture(1, 2);
  state.players = structuredClone(players);
  state.matches[0].players.ressaca = ['ressaca-A-2', 'ressaca-A-3'];
  state.matches[0].participated_players = { ressaca: ['ressaca-A-1', 'ressaca-A-2', 'ressaca-A-3'], cachaca: [] };
  state.players.find((player) => player.id === 'ressaca-A-4').unavailable = true;
  assert.deepEqual(availableLineupPlayers(state, 'ressaca', 'A', 1, 2).map((p) => p.id), ['ressaca-A-5', 'ressaca-A-6']);
  state.windows[0].lineups.ressaca[2] = ['ressaca-A-5', null];
  assert.deepEqual(availableLineupPlayers(state, 'ressaca', 'A', 1, 2).map((p) => p.id), ['ressaca-A-6']);
  state.matches[1].status = 'live';
  state.matches[1].players.ressaca = ['ressaca-A-6'];
  assert.equal(availableLineupPlayers(state, 'ressaca', 'A', 1, 2).length, 0);
  assert.equal(playerWithdrawn(state, state.players.find((player) => player.id === 'ressaca-A-4')), true);
});

test('Lager Cup normal next-window choices may reuse prior-window athletes but not withdrawn athletes', () => {
  const state = captainFixture(2);
  state.players = structuredClone(players);
  state.matches[0].players.ressaca = ['ressaca-A-1', 'ressaca-A-2'];
  state.players.find((player) => player.id === 'ressaca-A-2').unavailable = true;
  const candidates = availableLineupPlayers(state, 'ressaca', 'A', 2, 1).map((p) => p.id);
  assert.ok(candidates.includes('ressaca-A-1'));
  assert.ok(!candidates.includes('ressaca-A-2'));
});

test('Lager Cup draw slot is offered only for server-confirmed category shortage', () => {
  const state = captainFixture();
  const drawPair = [['__draw__', 'ressaca-A-2'], ['ressaca-B-1', 'ressaca-B-2']];
  assert.match(validateRoundLineup(state, 'ressaca', 1, drawPair, true, 1), /sorteio/);
  state.windows[0].lineup_shortage = { ressaca: { A: 1, B: 0 }, cachaca: { A: 0, B: 0 } };
  assert.equal(validateRoundLineup(state, 'ressaca', 1, drawPair, true, 1), '');
  assert.match(validateRoundLineup(state, 'ressaca', 1, [['__draw__', '__draw__'], drawPair[1]], true, 1), /sorteio/);
  assert.match(validateRoundLineup(state, 'ressaca', 1, [drawPair[0], ['__draw__', 'ressaca-B-2']], true, 1), /sorteio/);
  assert.match(validateRoundLineup(state, 'cachaca', 1, [['__draw__', 'cachaca-A-2'], ['cachaca-B-1', 'cachaca-B-2']], true, 1), /sorteio/);
});

test('Lager Cup shared local selection survives unrelated revision but not submission', () => {
  const state = captainFixture();
  state.lineup_mode = 'shared_sealed';
  state.captain_team_id = null;
  const next = structuredClone(state);
  next.windows[0].rounds[0].submitted.cachaca = [true, true];
  const params = { window: 1, round: 1, team: 'ressaca' };
  const pairs = [['ressaca-A-1', 'ressaca-A-2'], ['ressaca-B-1', 'ressaca-B-2']];
  assert.equal(canPreserveLineupDraft(state, next, params, pairs), true);
  next.windows[0].rounds[0].submitted.ressaca = [true, true];
  assert.equal(canPreserveLineupDraft(state, next, params, pairs), false);
});

test('Lager Cup later reveals depend only on both submissions for the selected court', () => {
  for (const win of [1, 2]) {
    const state = captainFixture(win, 2);
    const progress = state.windows[win - 1].rounds[1];
    state.lineup_mode = 'shared_sealed';
    state.matches[(win - 1) * 6 + 1].status = 'live';
    progress.eligible = false;
    progress.eligible_courts = [true, false];
    progress.can_reveal_courts = [true, false];
    progress.submitted.ressaca[0] = true;
    assert.deepEqual(roundState(state, 2, win).canRevealCourts, [false, false]);
    progress.submitted.cachaca[0] = true;
    assert.deepEqual(roundState(state, 2, win).canRevealCourts, [true, false]);
    assert.equal(roundState(state, 2, win).canReveal, false, 'No joint reveal for a partially ready round');
    progress.revealed_courts = [true, false];
    assert.deepEqual(roundState(state, 2, win).revealedCourts, [true, false]);
    assert.equal(roundState(state, 2, win).revealed, false);
    assert.deepEqual(roundState(state, 2, win).canRevealCourts, [false, false]);
    assert.equal(courtLineupState(state, 'ressaca', win, 2, 1).canEdit, false);
    progress.eligible_courts = undefined;
    assert.deepEqual(roundState(state, 2, win).eligibleCourts, [false, false], 'Missing per-court contract fails closed');
  }
});

test('Lager Cup slower court cannot reuse athletes already used or reserved on the leading court', () => {
  const state = captainFixture(2, 2);
  state.players = structuredClone(players);
  state.matches[10].status = 'finished';
  state.matches[10].players.ressaca = ['ressaca-A-1', 'ressaca-B-1'];
  state.matches[10].participated_players = { ressaca: ['ressaca-A-1', 'ressaca-A-2', 'ressaca-B-1'] };
  state.windows[1].lineups.ressaca[4] = ['ressaca-A-3', 'ressaca-B-3'];
  state.matches[8].status = 'live';
  state.matches[8].players.ressaca = ['ressaca-A-4', 'ressaca-B-4'];
  state.matches[9].status = 'scheduled';
  state.matches[9].players.ressaca = ['ressaca-A-5', 'ressaca-B-5'];
  assert.deepEqual(availableLineupPlayers(state, 'ressaca', 'A', 2, 2).map((player) => player.id), ['ressaca-A-6']);
  for (const id of ['ressaca-A-1', 'ressaca-A-2', 'ressaca-A-3', 'ressaca-A-4', 'ressaca-A-5']) {
    assert.notEqual(validateRoundLineup(state, 'ressaca', 2, [[null, null], [id, 'ressaca-B-6']], true, 2, 2), '', `${id} is not an ordinary lineup candidate`);
  }
  assert.equal(validateRoundLineup(state, 'ressaca', 2, [[null, null], ['ressaca-A-6', 'ressaca-B-6']], true, 2, 2), '');
});

test('Lager Cup other-court progression preserves valid local choices but rejects new reservations', () => {
  const previous = captainFixture(2, 2);
  previous.lineup_mode = 'shared_sealed';
  previous.windows[1].rounds[1].submitted.cachaca[1] = true;
  const fresh = structuredClone(previous);
  const params = { window: 2, round: 2, court: 2, team: 'ressaca' };
  const pairs = [[null, null], ['ressaca-A-1', 'ressaca-B-1']];
  fresh.matches[8].status = 'finished';
  fresh.windows[1].lineups.ressaca[4] = ['ressaca-A-2', 'ressaca-B-2'];
  assert.equal(canPreserveLineupDraft(previous, fresh, params, pairs), true);
  fresh.windows[1].lineups.ressaca[4] = ['ressaca-A-1', 'ressaca-B-2'];
  assert.equal(canPreserveLineupDraft(previous, fresh, params, pairs), false);
});

test('Lager Cup match editor keeps both first-round selections sealed and reveals only after both teams', () => {
  const state = captainFixture();
  state.lineup_mode = 'shared_sealed';
  const match = state.matches[1];
  const metadata = state.windows[0].rounds[0];
  let lineup = matchLineupState(state, match);
  assert.equal(lineup.round, 1);
  assert.equal(lineup.court, 2);
  assert.equal(lineup.blind, true);
  assert.equal(lineup.teams.ressaca.canEdit, true);
  metadata.submitted.ressaca = [true, true];
  state.windows[0].lineups.ressaca[1] = ['ressaca-B-1', 'ressaca-B-2'];
  lineup = matchLineupState(state, match);
  assert.equal(lineup.teams.ressaca.canEdit, false);
  assert.deepEqual(lineup.teams.ressaca.names, [], 'Even an organization snapshot must not display sealed choices');
  assert.equal(lineup.teams.cachaca.canEdit, true);
  assert.equal(lineup.canReveal, false);
  metadata.submitted.cachaca = [true, true];
  metadata.can_reveal = true;
  metadata.can_reveal_courts = [true, true];
  assert.equal(matchLineupState(state, match).canReveal, true);
});

test('Lager Cup match controls move from winner announcement to opponent response to published game', () => {
  const state = captainFixture(2, 2);
  state.lineup_mode = 'shared_sealed';
  const match = state.matches[8], metadata = state.windows[1].rounds[1];
  state.matches[7].status = 'live';
  metadata.eligible_courts = [true, false];
  let lineup = matchLineupState(state, match);
  assert.equal(lineup.blind, false);
  assert.equal(lineup.teams.ressaca.canEdit, true);
  assert.equal(lineup.teams.cachaca.waiting, true);
  assert.equal(lineup.teams.cachaca.canEdit, false);
  metadata.submitted.ressaca[0] = true;
  state.windows[1].lineups.ressaca[2] = ['ressaca-A-3', 'ressaca-B-3'];
  lineup = matchLineupState(state, match);
  assert.equal(lineup.teams.cachaca.canEdit, true);
  assert.equal(lineup.teams.ressaca.names.length, 2);
  assert.equal(lineup.teams.ressaca.canEdit, false);
  metadata.submitted.cachaca[0] = true;
  metadata.revealed_courts[0] = true;
  match.status = 'scheduled';
  match.players = { ressaca: ['ressaca-A-3', 'ressaca-B-3'], cachaca: ['cachaca-A-3', 'cachaca-B-3'] };
  lineup = matchLineupState(state, match);
  assert.equal(lineup.revealed, true);
  assert.equal(lineup.eligible, true);
  assert.equal(lineup.canReveal, false, 'An automatically published match needs no reveal step');
  for (const team of ['ressaca', 'cachaca']) { assert.equal(lineup.teams[team].canEdit, false); assert.equal(lineup.teams[team].names.length, 2); }
  assert.equal(matchLineupState(state, state.matches[9]).eligible, false, 'Other court does not advance');
});

test('Lager Cup public projection keeps only the published winner announcement, never sealed choices', () => {
  const state = captainFixture(2, 2);
  const metadata = state.windows[1].rounds[1];
  metadata.submitted.ressaca[0] = true;
  metadata.submitted.cachaca[0] = true;
  state.windows[1].lineups.ressaca[2] = ['ressaca-A-3', 'ressaca-B-3'];
  state.windows[1].lineups.cachaca[2] = ['sealed-response-A', 'sealed-response-B'];
  state.windows[1].lineups.ressaca[0] = ['sealed-first-A', 'sealed-first-B'];
  state.windows[1].lineups.cachaca[4] = ['sealed-future-A', 'sealed-future-B'];
  state.windows.push({ number: 3, lineups: { ressaca: [['sealed-decider-A', 'sealed-decider-B']] } });
  const projected = publicSnapshot(state);
  assert.equal(projected.windows[1].lineups, undefined);
  assert.doesNotMatch(JSON.stringify(projected), /sealed-/);
  assert.deepEqual(roundPairs(projected, 'ressaca', 2, 2)[0], ['ressaca-A-3', 'ressaca-B-3']);
  assert.deepEqual(roundPairs(projected, 'cachaca', 2, 2)[0], [null, null]);
  assert.equal(matchLineupState(projected, projected.matches[8]).teams.ressaca.names.length, 2);
  assert.deepEqual(publicSnapshot(projected), projected, 'Repeated public reads preserve only the same safe announcement');
  metadata.revealed_courts[0] = true;
  assert.equal(publicSnapshot(state).windows[1].announced_pairs, undefined, 'Published matches use their historical match names instead');
});
