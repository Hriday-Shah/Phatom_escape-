import { HAUNT_LOOP_S, phantomPose, windowGlow } from '../home/hauntBackdrop';

export function runHauntBackdropTest(): void {
  const errors: string[] = [];
  const eq = (c: unknown, m: string) => { if (!c) errors.push(m); };

  eq(windowGlow(0, 0) >= 0 && windowGlow(0, 0) <= 1, 'glow starts in 0–1');
  for (let t = 0; t < 8; t += 0.2) {
    for (let id = 0; id < 5; id++) {
      const g = windowGlow(t, id);
      if (g < 0 || g > 1) errors.push(`glow out of range t=${t} id=${id} g=${g}`);
    }
  }
  const a = windowGlow(1.2, 0), b = windowGlow(1.2, 1);
  eq(Math.abs(a - b) > 0.01, 'windows flicker on independent phases');

  const p0 = phantomPose(0);
  const pMid = phantomPose(HAUNT_LOOP_S * 0.35);
  const pBack = phantomPose(HAUNT_LOOP_S * 0.7);
  const pLoop = phantomPose(HAUNT_LOOP_S);
  eq(p0.layer === 'front' && p0.facing === 1, 'phantom enters from the left, in front');
  eq(pMid.layer === 'front' && pMid.x > p0.x, 'phantom crosses the lawn in front of the house');
  eq(pBack.layer === 'back' && pBack.facing === -1, 'phantom passes behind the house on the return');
  eq(pLoop.x === p0.x && pLoop.y === p0.y && pLoop.layer === p0.layer, 'the stalk loops');

  // The silhouette stays in a generous band around the house, never a NaN.
  for (let t = 0; t < HAUNT_LOOP_S; t += HAUNT_LOOP_S / 32) {
    const p = phantomPose(t);
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) errors.push(`non-finite pose at ${t}`);
    if (p.y < 90 || p.y > 130) errors.push(`phantom y ${p.y} off the lawn at ${t}`);
    if (p.x < -20 || p.x > 230) errors.push(`phantom x ${p.x} far off-scene at ${t}`);
  }

  if (errors.length) { errors.forEach((e) => console.log('✗ ' + e)); throw new Error('Haunt backdrop test failed'); }
  console.log('✓ window flicker phases and a looping Phantom path around the house');
  console.log('✅ HAUNT BACKDROP TEST PASSED');
}
