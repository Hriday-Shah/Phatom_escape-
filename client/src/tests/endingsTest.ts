import assert from 'node:assert/strict';
import { PLAYER_COLOURS } from '../lobby/lobby';
import {
  END_AVATAR_COUNT,
  END_MS,
  END_TIMING,
  avatarRunAt,
  doorOpenAt,
  endAvatarRoster,
  endDurationMs,
} from '../fx/endings';
import { debugEndScreen } from '../config/debugFlags';

export function runEndingsTest(): void {
  assert.equal(END_AVATAR_COUNT, 1);
  assert.equal(END_MS, 2500);
  assert.ok(END_MS >= 2000 && END_MS <= 3000, 'end shot stays in the 2–3s window');

  // Phantom: doors start open and finish shut by shutBy.
  assert.equal(doorOpenAt(0, 'phantom'), 1);
  assert.equal(doorOpenAt(END_TIMING.shutBy, 'phantom'), 0);
  assert.equal(doorOpenAt(1, 'phantom'), 0);
  const midShut = doorOpenAt(END_TIMING.shutBy / 2, 'phantom');
  assert.ok(midShut > 0 && midShut < 1, `mid shut was ${midShut}`);
  assert.ok(doorOpenAt(END_TIMING.shutBy * 0.25, 'phantom') > midShut);

  // Players win: doors start shut and finish open by openBy.
  assert.equal(doorOpenAt(0, 'escaped'), 0);
  assert.equal(doorOpenAt(END_TIMING.openAfter, 'escaped'), 0);
  assert.equal(doorOpenAt(END_TIMING.openBy, 'escaped'), 1);
  assert.equal(doorOpenAt(1, 'escaped'), 1);
  const midOpen = doorOpenAt((END_TIMING.openAfter + END_TIMING.openBy) / 2, 'escaped');
  assert.ok(midOpen > 0 && midOpen < 1, `mid open was ${midOpen}`);

  // One figure starts after the doors begin opening and is in the yard at u=1.
  const start = END_TIMING.avatarStart;
  assert.equal(avatarRunAt(0, 0), 0);
  assert.equal(avatarRunAt(start, 0), 0);
  assert.ok(avatarRunAt(start + END_TIMING.avatarDur / 2, 0) > 0);
  assert.equal(avatarRunAt(start + END_TIMING.avatarDur, 0), 1);
  assert.equal(avatarRunAt(1, 0), 1, 'the runner must be in the yard at u=1');
  const lastDone = END_TIMING.avatarStart + END_TIMING.avatarDur;
  assert.ok(lastDone <= 1 + 1e-9, `runner finishes at ${lastDone}, must be <= 1`);

  // One figure: local non-Phantom colour, else first real player, else a filler.
  const empty = endAvatarRoster([]);
  assert.equal(empty.length, 1);
  assert.equal(empty[0].filler, true);
  assert.equal(empty[0].colour, PLAYER_COLOURS[0].id);
  assert.equal(empty[0].hex, PLAYER_COLOURS[0].hex);

  const two = endAvatarRoster([
    { colour: 'orange', role: 'player' },
    { colour: 'pink', role: 'player' },
  ]);
  assert.equal(two.length, 1);
  assert.equal(two[0].colour, 'orange');
  assert.equal(two[0].filler, false);

  const selfPick = endAvatarRoster([
    { id: 'a', colour: 'orange', role: 'player' },
    { id: 'b', colour: 'pink', role: 'player' },
  ], 'b');
  assert.equal(selfPick.length, 1);
  assert.equal(selfPick[0].colour, 'pink');
  assert.equal(selfPick[0].filler, false);

  const selfPhantom = endAvatarRoster([
    { id: 'a', colour: 'orange', role: 'player' },
    { id: 'me', colour: 'silver', role: 'phantom' },
    { id: 'c', colour: 'violet', role: 'player' },
  ], 'me');
  assert.equal(selfPhantom.length, 1);
  assert.equal(selfPhantom[0].colour, 'orange');
  assert.equal(selfPhantom[0].filler, false);

  // approved: the players-win runner wears the ESCAPER's colour (view.winnerId), not the viewer's.
  const escaper = endAvatarRoster([
    { id: 'a', colour: 'orange', role: 'player' },
    { id: 'b', colour: 'pink', role: 'player' },
  ], 'a', 'b');
  assert.equal(escaper[0].colour, 'pink');
  const phantomViewer = endAvatarRoster([
    { id: 'me', colour: 'silver', role: 'phantom' },
    { id: 'c', colour: 'violet', role: 'player' },
    { id: 'd', colour: 'yellow', role: 'player' },
  ], 'me', 'd');
  assert.equal(phantomViewer[0].colour, 'yellow');
  assert.equal(endAvatarRoster([{ id: 'a', colour: 'orange', role: 'player' }], 'a', 'gone')[0].colour, 'orange', 'unknown escaper falls back');

  const onlyPhantom = endAvatarRoster([{ colour: 'silver', role: 'phantom' }]);
  assert.equal(onlyPhantom.length, 1);
  assert.equal(onlyPhantom[0].filler, true);
  assert.equal(onlyPhantom[0].colour, PLAYER_COLOURS[0].id);

  const many = endAvatarRoster(
    ['cyan', 'orange', 'violet', 'yellow', 'blue', 'pink'].map((colour) => ({ colour, role: 'player' })),
  );
  assert.equal(many.length, 1);
  assert.equal(many[0].colour, 'cyan');
  assert.equal(many[0].filler, false);

  // Reduced motion: no duration; a skip is the final frame (u=1 doors / avatar).
  assert.equal(endDurationMs(true), 0);
  assert.equal(endDurationMs(false), END_MS);
  assert.equal(doorOpenAt(1, 'phantom'), 0);
  assert.equal(doorOpenAt(1, 'escaped'), 1);
  assert.equal(avatarRunAt(1, 0), 1);

  // Debug hook used by the offline Playwright end-card check.
  assert.equal(debugEndScreen('?debug=end=escaped'), 'escaped');
  assert.equal(debugEndScreen('?debug=end=phantom'), 'phantom');
  assert.equal(debugEndScreen('?debug=unlock'), null);
  assert.equal(debugEndScreen('?debug=end=win,unlock'), 'escaped');

  console.log('  endings: sequence, skip/final, one runner, reduced motion ok');
}
