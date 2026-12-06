/** Sprint speeds up, has a duration then a cooldown, and sneak is gone. */
import { PHANTOM_CATCH_SPEED_MULT, PLAYER_SPEED } from '../config/physicsConfig';
import {
  SPRINT_SPEED_SCALE, decidePace, freshPace, moveSpeed, paceButtonFace, paceSpeed, paceViewAt,
  type PaceTuning,
} from '../logic/pace';

const tuning: PaceTuning = {
  sneakSeconds: 10, sneakCooldownSeconds: 30, sprintSeconds: 10, sprintCooldownSeconds: 30,
};
const player = { role: 'player' as const, canMove: true };
const t = (ok: boolean, msg: string) => { if (!ok) throw new Error(msg); };

export function runPaceTest(): void {
  console.log('\n=== PACE TEST ===');
  t(paceSpeed('walk') === PLAYER_SPEED, 'walk speed is unchanged');
  t(paceSpeed('sprint') === PLAYER_SPEED * SPRINT_SPEED_SCALE, 'sprint is 1.6× a walk');
  t(SPRINT_SPEED_SCALE === 1.6, 'approved sprint scale');
  t(PHANTOM_CATCH_SPEED_MULT === 0.85, 'catch-speed multiplier is 0.85');
  t(moveSpeed('phantom', 'hiding', 'walk', true) === PLAYER_SPEED, 'hiding Phantom keeps walk speed');
  t(moveSpeed('phantom', 'search', 'walk', true) === PLAYER_SPEED * PHANTOM_CATCH_SPEED_MULT, 'default slower Phantom in search is 85%');
  t(moveSpeed('phantom', 'chase', 'walk', true) === PLAYER_SPEED * 0.85, 'default slower Phantom in chase is 85%');
  t(moveSpeed('phantom', 'search', 'walk', false) === PLAYER_SPEED, 'Slower Phantom off restores original catch speed');
  t(moveSpeed('phantom', 'chase', 'walk', false) === PLAYER_SPEED, 'Slower Phantom off in chase is original speed');
  t(moveSpeed('phantom', 'ended', 'walk', true) === PLAYER_SPEED, 'ended phase is not slowed');
  t(moveSpeed('player', 'search', 'walk', true) === PLAYER_SPEED, 'survivor walk is unchanged');
  t(moveSpeed('player', 'chase', 'sprint', true) === PLAYER_SPEED * SPRINT_SPEED_SCALE, 'survivor sprint is unchanged');
  t(moveSpeed('player', 'search', 'walk', false) === PLAYER_SPEED, 'survivor walk with slower flag off is unchanged');

  const sneak = decidePace(freshPace(), 'sneak', 1_000, tuning, player);
  t(!sneak.ok && sneak.error === 'not-allowed' && sneak.clock.mode === 'walk', 'sneak is removed');

  const started = decidePace(freshPace(), 'sprint', 1_000, tuning, player);
  t(started.ok && started.clock.mode === 'sprint' && started.clock.until === 11_000, 'sprint lasts the host duration');
  t(started.clock.sprintReadyAt === 11_000 + 30_000, 'sprint cooldown is armed when it starts');

  const stacked = decidePace(started.clock, 'sprint', 2_000, tuning, player);
  t(!stacked.ok && stacked.error === 'busy' && stacked.clock.mode === 'sprint', 'sprint cannot restart while it is on');
  const sneakBusy = decidePace(started.clock, 'sneak', 2_000, tuning, player);
  t(!sneakBusy.ok && sneakBusy.error === 'not-allowed', 'sneak stays rejected while sprinting');

  const expired = paceViewAt(started.clock, 11_000);
  t(expired.mode === 'walk' && expired.sprintReadyAt === 41_000, 'sprint ends on its timer');
  t(paceButtonFace(started.clock, 'sprint', 5_000) === 'on', 'button shows sprint while it runs');
  t(paceButtonFace(expired, 'sprint', 12_000) === 'wait', 'button waits out the cooldown');

  const during = decidePace(expired, 'sprint', 12_000, tuning, player);
  t(!during.ok && during.error === 'cooldown', 'sprint rejected during cooldown');

  const phantom = decidePace(freshPace(), 'sprint', 0, tuning, { role: 'phantom', canMove: true });
  t(!phantom.ok && phantom.error === 'phantom', 'the Phantom cannot sprint');
  const held = decidePace(freshPace(), 'sprint', 0, tuning, { role: 'player', canMove: false });
  t(!held.ok && held.error === 'not-allowed', 'a player who cannot walk cannot sprint');

  const custom: PaceTuning = { sneakSeconds: 5, sneakCooldownSeconds: 10, sprintSeconds: 5, sprintCooldownSeconds: 10 };
  const short = decidePace(freshPace(), 'sprint', 0, custom, player);
  t(short.ok && short.clock.until === 5_000 && short.clock.sprintReadyAt === 15_000, 'host sprint timers are the ones used');

  const ready = decidePace(expired, 'sprint', 41_000, tuning, player);
  t(ready.ok && ready.clock.mode === 'sprint', 'sprint allowed once the cooldown ends');

  console.log('✓ sneak removed, sprint 1.6×, duration then cooldown, Phantom rejected, catch-phase speed');
  console.log('✅ PACE TEST PASSED');
}
