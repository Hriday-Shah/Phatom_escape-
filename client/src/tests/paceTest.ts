/** Sneak slows, sprint speeds up, and the two timers never run together. */
import { PLAYER_SPEED } from '../config/physicsConfig';
import {
  SNEAK_SPEED_SCALE, SPRINT_SPEED_SCALE, decidePace, freshPace, paceButtonFace, paceSpeed, paceViewAt,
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
  t(paceSpeed('sneak') === PLAYER_SPEED * SNEAK_SPEED_SCALE, 'sneak is half a walk');
  t(paceSpeed('sprint') === PLAYER_SPEED * SPRINT_SPEED_SCALE, 'sprint is 1.6× a walk');
  t(SNEAK_SPEED_SCALE === 0.5 && SPRINT_SPEED_SCALE === 1.6, 'approved scales');

  const started = decidePace(freshPace(), 'sneak', 1_000, tuning, player);
  t(started.ok && started.clock.mode === 'sneak' && started.clock.until === 11_000, 'sneak lasts the host duration');
  t(started.clock.sneakReadyAt === 11_000 + 30_000, 'sneak cooldown is armed when it starts');

  const stacked = decidePace(started.clock, 'sprint', 2_000, tuning, player);
  t(!stacked.ok && stacked.error === 'busy' && stacked.clock.mode === 'sneak', 'sprint cannot stack on sneak');
  const again = decidePace(started.clock, 'sneak', 2_000, tuning, player);
  t(!again.ok && again.error === 'busy', 'sneak cannot restart while it is on');

  const expired = paceViewAt(started.clock, 11_000);
  t(expired.mode === 'walk' && expired.sneakReadyAt === 41_000, 'sneak ends on its timer');
  t(paceButtonFace(started.clock, 'sneak', 5_000) === 'on', 'button shows sneak while it runs');
  t(paceButtonFace(expired, 'sneak', 12_000) === 'wait', 'button waits out the cooldown');
  t(paceButtonFace(expired, 'sprint', 12_000) === 'ready', 'sprint is free while sneak cools down');

  const during = decidePace(expired, 'sneak', 12_000, tuning, player);
  t(!during.ok && during.error === 'cooldown', 'sneak rejected during cooldown');
  const sprint = decidePace(expired, 'sprint', 12_000, tuning, player);
  t(sprint.ok && sprint.clock.mode === 'sprint', 'sprint starts after sneak has ended');
  const back = decidePace(sprint.clock, 'sneak', 13_000, tuning, player);
  t(!back.ok && back.error === 'busy', 'sneak cannot stack on sprint');

  const ready = decidePace(expired, 'sneak', 41_000, tuning, player);
  t(ready.ok, 'sneak allowed once the cooldown ends');

  const phantom = decidePace(freshPace(), 'sneak', 0, tuning, { role: 'phantom', canMove: true });
  t(!phantom.ok && phantom.error === 'phantom', 'the Phantom cannot sneak');
  const phantomSprint = decidePace(freshPace(), 'sprint', 0, tuning, { role: 'phantom', canMove: true });
  t(!phantomSprint.ok && phantomSprint.error === 'phantom', 'the Phantom cannot sprint');
  const held = decidePace(freshPace(), 'sprint', 0, tuning, { role: 'player', canMove: false });
  t(!held.ok && held.error === 'not-allowed', 'a player who cannot walk cannot sprint');

  const custom: PaceTuning = { sneakSeconds: 5, sneakCooldownSeconds: 10, sprintSeconds: 5, sprintCooldownSeconds: 10 };
  const short = decidePace(freshPace(), 'sprint', 0, custom, player);
  t(short.ok && short.clock.until === 5_000 && short.clock.sprintReadyAt === 15_000, 'host sprint timers are the ones used');

  console.log('✓ sneak 0.5×, sprint 1.6×, duration then cooldown, no stacking, Phantom rejected');
  console.log('✅ PACE TEST PASSED');
}
