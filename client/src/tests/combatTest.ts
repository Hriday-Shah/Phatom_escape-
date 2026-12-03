/** Stage 5/6 shared rules: Catch reach, throw / shot rays, hit test, Shoot gating, throw ripple. */
import assert from 'node:assert/strict';
import {
  CATCH_RANGE, CATCH_SERVER_RANGE, CATCH_POINT_BLANK, STUN_RANGE, THROW_HEAR_RANGE, canShoot, castRay, catchButtonLit, catchRejectedMessage, catchTarget, endLine, firstHit, reloadSecondsLeft, unitAim,
} from '../logic/combat';
import { PHANTOM_DARK_VISION_RADIUS } from '../config/lightConfig';
import { SPRINT_RANGE, footstepRange, footstepRipple, hearsFootstep } from '../logic/footsteps';
import { isFootstepNoise } from '../net/protocol';
import { artKeyFor } from '../logic/items';
import { shellHud } from '../logic/phantomControls';
import { hasCatchLineOfSight, hasLineOfSight, losBlockers } from '../logic/worldCollision';

export function runCombatTest(): void {
  console.log('Combat (Stage 5/6)');
  assert.ok(CATCH_RANGE < PHANTOM_DARK_VISION_RADIUS, 'Catch is shorter than her sight');
  const open = () => true;
  const ph = { id: 'ph', x: 0, y: 0, f: 0 };
  assert.equal(catchTarget(ph, [{ id: 'a', x: CATCH_RANGE - 1, y: 0, f: 0 }], open), 'a');
  assert.equal(catchTarget(ph, [{ id: 'a', x: CATCH_RANGE + 1, y: 0, f: 0 }], open), null, 'just outside');
  assert.equal(catchTarget(ph, [{ id: 'a', x: 10, y: 0, f: 1 }], open), null, 'other floor');
  assert.equal(catchTarget(ph, [{ id: 'a', x: CATCH_POINT_BLANK + 8, y: 0, f: 0 }], () => false), null, 'through a wall');
  assert.equal(catchTarget(ph, [{ id: 'a', x: 40, y: 0, f: 0 }, { id: 'b', x: 20, y: 0, f: 0 }], open), 'b', 'nearest');
  assert.ok(CATCH_SERVER_RANGE > CATCH_RANGE && CATCH_SERVER_RANGE < PHANTOM_DARK_VISION_RADIUS, 'server Catch is forgiving but shorter than sight');
  assert.equal(catchTarget(ph, [{ id: 'a', x: CATCH_RANGE + 10, y: 0, f: 0 }], open, CATCH_SERVER_RANGE), 'a', 'lag tolerance still reaches');
  assert.equal(catchTarget(ph, [{ id: 'a', x: CATCH_SERVER_RANGE + 1, y: 0, f: 0 }], open, CATCH_SERVER_RANGE), null, 'still capped');
  assert.equal(catchTarget(ph, [{ id: 'a', x: CATCH_POINT_BLANK - 1, y: 0, f: 0 }], () => false, CATCH_SERVER_RANGE), 'a', 'point-blank ignores a clipped wall corner');

  const wall = [{ x: 100, y: -50, width: 10, height: 100 }];
  const ray = castRay({ x: 0, y: 0 }, { x: 1, y: 0 }, 300, wall, 3);
  assert.ok(ray.x < 100 - 3 + 0.01 && ray.x > 80, `stops before the wall (${ray.x})`);
  assert.equal(castRay({ x: 0, y: 0 }, { x: 0, y: 1 }, 120, wall).y, 120, 'free ray runs full range');

  assert.deepEqual(firstHit({ x: 0, y: 0 }, { x: 200, y: 0 }, [{ id: 'p', x: 150, y: 10, f: 0 }, { id: 'q', x: 60, y: -5, f: 0 }]), { id: 'q', x: 60, y: 0 });
  assert.equal(firstHit({ x: 0, y: 0 }, { x: 200, y: 0 }, [{ id: 'p', x: 100, y: 40, f: 0 }]), null, 'a miss');
  assert.equal(firstHit({ x: 0, y: 0 }, { x: 50, y: 0 }, [{ id: 'p', x: STUN_RANGE, y: 0, f: 0 }]), null, 'past the wall / range');

  assert.equal(unitAim(0, 0), null);
  assert.equal(unitAim(Number.NaN, 1), null);
  assert.deepEqual(unitAim(3, 4), { x: 0.6, y: 0.8 });

  const base = { role: 'player' as const, phase: 'chase', loaded: true, readyAt: 1000, now: 2000, out: false };
  assert.equal(canShoot(base), true);
  assert.equal(canShoot({ ...base, phase: 'search' }), true, 'search too');
  assert.equal(canShoot({ ...base, phase: 'hiding' }), false);
  assert.equal(canShoot({ ...base, loaded: false }), false);
  assert.equal(canShoot({ ...base, now: 999 }), false, 'reloading');
  assert.equal(canShoot({ ...base, role: 'phantom' }), false);
  assert.equal(canShoot({ ...base, out: true }), false);
  assert.equal(reloadSecondsLeft(5000, 2100), 3);

  assert.ok(footstepRange('throw') === THROW_HEAR_RANGE && THROW_HEAR_RANGE > SPRINT_RANGE, 'a throw is heard further than a sprint');
  assert.ok(footstepRipple('throw').radius > footstepRipple('sprint').radius, 'and draws bigger');
  assert.ok(hearsFootstep(THROW_HEAR_RANGE - 1, 0, 'throw') && !hearsFootstep(THROW_HEAR_RANGE + 1, 0, 'throw'));
  assert.ok(isFootstepNoise({ x: 1, y: 2, floor: 0, kind: 'throw' }));
  assert.equal(artKeyFor('stun_gun', undefined, true), 'item_stun_gun_loaded');
  assert.equal(artKeyFor('stun_gun'), 'item_stun_gun');
  assert.equal(endLine('phantom-wins', 'caught'), 'The Phantom caught everyone. The Phantom wins.');
  assert.equal(endLine('phantom-wins', 'time'), null);
  assert.equal(shellHud('phantom', 'chase', { catch: true }).enabled.sneak, true);

  const near = [{ id: 'a', x: CATCH_RANGE - 1, y: 0, f: 0 }];
  const wallLos = () => false;
  const litBase = { canAttempt: true, self: ph, others: near, los: open };
  assert.equal(catchButtonLit({ ...litBase, online: true, serverHint: true }), true, 'online + hint');
  assert.equal(catchButtonLit({ ...litBase, online: true, serverHint: false }), false, 'online ignores local range when the hint is off');
  assert.equal(catchButtonLit({ ...litBase, online: true, serverHint: true, canAttempt: false }), false, 'cannot attempt stays off');
  assert.equal(catchButtonLit({ ...litBase, online: false, serverHint: false }), true, 'offline local fallback');
  assert.equal(catchButtonLit({ ...litBase, online: false, serverHint: false, others: [], los: open }), false, 'offline with no others');
  assert.equal(catchButtonLit({ ...litBase, online: false, serverHint: false, others: [{ id: 'a', x: CATCH_POINT_BLANK + 8, y: 0, f: 0 }], los: wallLos }), false, 'offline wall-aware beyond point-blank');
  assert.equal(catchButtonLit({ ...litBase, online: false, serverHint: false, others: [{ id: 'a', x: CATCH_POINT_BLANK - 1, y: 0, f: 0 }], los: wallLos }), true, 'offline point-blank still ignores a clipped wall');

  const doorLos = (f: number, ax: number, ay: number, bx: number, by: number) => hasCatchLineOfSight(ax, ay, bx, by, false, f);
  const inStrip = { id: 'self', x: 350, y: 380, f: 0 };
  const inHall = { id: 'a', x: 350, y: 420, f: 0 };
  assert.equal(hasLineOfSight(inStrip.x, inStrip.y, inHall.x, inHall.y, losBlockers()), false, 'raw LOS is blocked by the door strip');
  assert.equal(hasCatchLineOfSight(inStrip.x, inStrip.y, inHall.x, inHall.y), true);
  assert.equal(catchTarget(inStrip, [inHall], doorLos, CATCH_SERVER_RANGE), 'a', 'offline catch from inside the strip');
  assert.equal(catchButtonLit({ canAttempt: true, online: false, serverHint: false, self: inStrip, others: [inHall], los: doorLos }), true);
  assert.equal(hasCatchLineOfSight(350, 410, 350, 350), false, 'offline: still blocked through the locked door from outside');
  assert.equal(catchTarget({ id: 'self', x: 350, y: 410, f: 0 }, [{ id: 'a', x: 350, y: 350, f: 0 }], doorLos, CATCH_SERVER_RANGE), null);

  assert.equal(catchRejectedMessage('stunned'), 'Stunned! You cannot move or Catch.');
  assert.equal(catchRejectedMessage('not-allowed'), "Can't Catch now.");
  assert.equal(catchRejectedMessage('too-far'), 'Catch missed — no one in reach.');
  assert.equal(catchRejectedMessage('no-target'), 'Catch missed — no one in reach.');

  console.log('  ✓ catch reach, rays, hits, shoot gating, throw ripple, gun art, catch-lit');
}
