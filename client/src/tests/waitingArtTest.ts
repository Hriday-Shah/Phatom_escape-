import { atticPhantomX, clockMotion, portraitGaze, sconceGlow } from '../fx/waitingArt';

export function testWaitingArt(): void {
  console.log('Waiting art');
  const a = clockMotion(0, 30_000);
  const b = clockMotion(0.4, 30_000);
  if (a.pend === b.pend) throw new Error('pendulum should move');
  if (clockMotion(0, 0).min === clockMotion(0, 30_000).min) throw new Error('hands follow remaining');
  if (clockMotion(0.4, null, true).pend !== 0) throw new Error('hush should stop the pendulum');
  if (clockMotion(0.4, null, false).pend === 0) throw new Error('pendulum should swing when not hushed');
  const g = portraitGaze(184, 32, 200, 40);
  if (g.dx <= 0 || g.dy <= 0) throw new Error('eyes should look toward the pointer');
  const g2 = portraitGaze(184, 32, 100, 20);
  if (g2.dx >= 0) throw new Error('eyes look left');
  const bright = sconceGlow(0.2, 0, 0);
  const dim = sconceGlow(0.2, 0, 1);
  if (dim >= bright) throw new Error('sconces should dim');
  const p0 = atticPhantomX(0);
  const p1 = atticPhantomX(2);
  if (p0.x === p1.x) throw new Error('Phantom should pace');
  console.log('  ✓ foyer clock, gaze, dimming sconces, attic pace');
}
