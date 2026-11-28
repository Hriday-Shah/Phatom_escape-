/** Footstep size, hearing range, and who is silent. */
import { PHANTOM_DARK_VISION_RADIUS } from '../config/lightConfig';
import {
  SPRINT_HEAR_SCALE, SPRINT_RIPPLE_RADIUS, WALK_HEAR_SCALE, WALK_RIPPLE_RADIUS, WALK_RANGE, SPRINT_RANGE,
  footstepDrawRadius, footstepDrawStroke, footstepKind, footstepRange, footstepRipple,
  hearsFootstep, jitterFootstep, FOOTSTEP_JITTER_PX,
} from '../logic/footsteps';

const t = (ok: boolean, msg: string) => { if (!ok) throw new Error(msg); };

export function runFootstepTest(): void {
  console.log('\n=== FOOTSTEP TEST ===');
  t(footstepKind('walk', true) === 'walk', 'a walk plants a walk pulse');
  t(footstepKind('sprint', true) === 'sprint', 'a sprint plants a sprint pulse');
  t(footstepKind('sneak', true) === null, 'sneak is silent');
  t(footstepKind('walk', false) === null && footstepKind('sprint', false) === null, 'standing still is silent');

  t(WALK_HEAR_SCALE === 1.2 && SPRINT_HEAR_SCALE === 2.5, 'hearing scales');
  t(WALK_RANGE === PHANTOM_DARK_VISION_RADIUS * 1.2, 'walk is heard at 1.2× the 96px dark vision');
  t(SPRINT_RANGE === PHANTOM_DARK_VISION_RADIUS * 2.5, 'sprint is heard at 2.5× the 96px dark vision');
  t(footstepRange('sprint') > footstepRange('walk'), 'sprint is heard farther than a walk');
  const walk = footstepRange('walk');
  const sprint = footstepRange('sprint');
  t(hearsFootstep(walk - 1, 0, 'walk') && !hearsFootstep(walk + 1, 0, 'walk'), 'walk range is a hard edge');
  t(!hearsFootstep(walk + 1, 0, 'walk') && hearsFootstep(walk + 1, 0, 'sprint'), 'sprint reaches past a walk');
  t(!hearsFootstep(sprint + 1, 0, 'sprint'), 'sprint stops at its own range');

  const drawn = footstepRipple('sprint');
  const faint = footstepRipple('walk');
  t(drawn.radius === WALK_RIPPLE_RADIUS * 2 && drawn.radius === SPRINT_RIPPLE_RADIUS, 'sprint ripple is twice a walk');
  t(drawn.alpha > faint.alpha && drawn.ms > faint.ms, 'sprint is brighter and lasts a little longer');
  t(drawn.minScreen === faint.minScreen * 2 && drawn.stroke > faint.stroke, 'sprint stays larger on screen');
  t(footstepDrawRadius('walk', 1) === WALK_RIPPLE_RADIUS, 'a close camera uses the authored walk size');
  t(footstepDrawRadius('sprint', 1) === SPRINT_RIPPLE_RADIUS, 'a close camera uses the authored sprint size');
  t(footstepDrawRadius('walk', 0.25) > WALK_RIPPLE_RADIUS, 'the zoomed-out search view keeps a walk ring readable');
  t(footstepDrawRadius('sprint', 0.25) === footstepDrawRadius('walk', 0.25) * 2, 'a pulled-back sprint stays twice a walk');
  t(footstepDrawStroke('walk', 0.5) === faint.stroke / 0.5, 'the stroke thickens when the camera zooms out');

  const nudged = jitterFootstep(100, 200, () => 0);
  t(Math.abs(nudged.x - 100) <= FOOTSTEP_JITTER_PX && Math.abs(nudged.y - 200) <= FOOTSTEP_JITTER_PX, 'jitter stays inside 6 px');
  const still = jitterFootstep(10, 10, () => 0.5);
  t(still.x === 10 && still.y === 10, 'a centred roll does not move the pulse');
}
