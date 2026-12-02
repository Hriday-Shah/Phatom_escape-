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
  assert.equal(END_AVATAR_COUNT, 5);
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

  // Five avatars, staggered, all finished by the end of the shot.
  for (let i = 0; i < END_AVATAR_COUNT; i++) {
    const start = END_TIMING.avatarStart + i * END_TIMING.avatarStagger;
    assert.equal(avatarRunAt(0, i), 0);
    assert.equal(avatarRunAt(start, i), 0);
    assert.ok(avatarRunAt(start + END_TIMING.avatarDur / 2, i) > 0);
    assert.equal(avatarRunAt(start + END_TIMING.avatarDur, i), 1);
    assert.equal(avatarRunAt(1, i), 1, `avatar ${i} must be in the yard at u=1`);
    if (i > 0) {
      const prevStart = END_TIMING.avatarStart + (i - 1) * END_TIMING.avatarStagger;
      assert.ok(avatarRunAt(start, i - 1) > avatarRunAt(start, i), 'later avatars lag earlier ones');
      assert.ok(prevStart < start);
    }
  }
  const lastDone = END_TIMING.avatarStart + (END_AVATAR_COUNT - 1) * END_TIMING.avatarStagger + END_TIMING.avatarDur;
  assert.ok(lastDone <= 1 + 1e-9, `last avatar finishes at ${lastDone}, must be <= 1`);

  // Always five figures: roster colours first, leftover lobby colours as fillers.
  const empty = endAvatarRoster([]);
  assert.equal(empty.length, 5);
  assert.ok(empty.every((a) => a.filler));
  assert.deepEqual(empty.map((a) => a.colour), PLAYER_COLOURS.slice(0, 5).map((c) => c.id));
  assert.deepEqual(empty.map((a) => a.hex), PLAYER_COLOURS.slice(0, 5).map((c) => c.hex));

  const two = endAvatarRoster([
    { colour: 'orange', role: 'player' },
    { colour: 'pink', role: 'player' },
  ]);
  assert.equal(two.length, 5);
  assert.equal(two[0].colour, 'orange');
  assert.equal(two[0].filler, false);
  assert.equal(two[1].colour, 'pink');
  assert.equal(two[1].filler, false);
  assert.ok(two.slice(2).every((a) => a.filler));
  assert.equal(new Set(two.map((a) => a.colour)).size, 5);

  const withPhantom = endAvatarRoster([
    { colour: 'cyan', role: 'player' },
    { colour: 'silver', role: 'phantom' },
    { colour: 'violet', role: 'player' },
  ]);
  assert.equal(withPhantom.length, 5);
  assert.deepEqual(withPhantom.slice(0, 2).map((a) => a.colour), ['cyan', 'violet']);
  assert.ok(!withPhantom.slice(0, 2).some((a) => a.filler));
  assert.equal(withPhantom.filter((a) => a.filler).length, 3);
  assert.equal(new Set(withPhantom.map((a) => a.colour)).size, 5);

  const many = endAvatarRoster(
    ['cyan', 'orange', 'violet', 'yellow', 'blue', 'pink'].map((colour) => ({ colour, role: 'player' })),
  );
  assert.equal(many.length, 5);
  assert.deepEqual(many.map((a) => a.colour), ['cyan', 'orange', 'violet', 'yellow', 'blue']);
  assert.ok(many.every((a) => !a.filler));

  // Reduced motion: no duration; a skip is the final frame (u=1 doors / avatars).
  assert.equal(endDurationMs(true), 0);
  assert.equal(endDurationMs(false), END_MS);
  assert.equal(doorOpenAt(1, 'phantom'), 0);
  assert.equal(doorOpenAt(1, 'escaped'), 1);
  for (let i = 0; i < 5; i++) assert.equal(avatarRunAt(1, i), 1);

  // Debug hook used by the offline Playwright end-card check.
  assert.equal(debugEndScreen('?debug=end=escaped'), 'escaped');
  assert.equal(debugEndScreen('?debug=end=phantom'), 'phantom');
  assert.equal(debugEndScreen('?debug=unlock'), null);
  assert.equal(debugEndScreen('?debug=end=win,unlock'), 'escaped');

  console.log('  endings: sequence, skip/final, 5 avatars, reduced motion ok');
}
