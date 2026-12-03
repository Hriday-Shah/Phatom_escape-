import { ATTIC, FOYER, atticPace, bulbSwing, clockMotion, countdownGlyphs, foyerAvatarSpots, pendulumFrame, portraitFrame, sconceLitFrame, COUNTDOWN_RECT_FACE, COUNTDOWN_RECT_HMS } from '../fx/waitingArt';
import { END_LANTERNS, endLanternFrame } from '../fx/endings';

export function testWaitingArt(): void {
  console.log('Waiting art');
  const a = clockMotion(0.1, 30_000);
  const b = clockMotion(0.4, 30_000);
  if (a.pend === b.pend) throw new Error('pendulum should move');
  if (clockMotion(0, 0).min === clockMotion(0, 30_000).min) throw new Error('hands follow remaining');
  if (clockMotion(0.4, null, true).pend !== 0) throw new Error('hush should stop the pendulum');
  if (clockMotion(0.4, null, false).pend === 0) throw new Error('pendulum should swing when not hushed');
  if (pendulumFrame(-1) !== 0 || pendulumFrame(0) !== 2 || pendulumFrame(1) !== 4) throw new Error('pendulum frames -14..+14');
  // portrait eyes follow the nearest avatar by thirds
  if (portraitFrame(40, 480) !== 1 || portraitFrame(240, 480) !== 0 || portraitFrame(450, 480) !== 2) throw new Error('portrait thirds');
  for (let t = 0; t < 3000; t += 31) { const f = sconceLitFrame(t, 1); if (f < 0 || f > 2) throw new Error('lit flicker a/b/c only'); }
  if (sconceLitFrame(500, 0) === sconceLitFrame(500, 1) && sconceLitFrame(900, 0) === sconceLitFrame(900, 1) && sconceLitFrame(1300, 0) === sconceLitFrame(1300, 1)) throw new Error('sconces desynced');

  // closer-camera foyer (rework 2): two sconces, 8 staggered 2x avatar slots inside the phone crop
  if (FOYER.wide.sconces.length !== 2 || FOYER.tall.sconces.length !== 2) throw new Error('two sconces');
  for (const tall of [false, true]) {
    const F = tall ? FOYER.tall : FOYER.wide;
    const spots = foyerAvatarSpots(8, tall);
    if (spots.length !== 8) throw new Error('8 players fit');
    for (let i = 1; i < spots.length; i++) if (spots[i].y < spots[i - 1].y) throw new Error('drawn back row first');
    for (const s of spots) {
      // 64x64 sprite, origin (32,60); keep it inside the phone cover-crop safe area (24 art px)
      if (tall ? s.x - 32 < 24 || s.x + 32 > F.w - 24 : s.y > F.h - 24 || s.y - 60 < 24) throw new Error(`avatar out of the safe area ${JSON.stringify(s)}`);
    }
    if (foyerAvatarSpots(1, tall).length !== 1) throw new Error('one player');
  }
  if (foyerAvatarSpots(12, false).length !== 8) throw new Error('capped at 8 slots');

  // attic: 2x Phantom paces between the manifest marks and claws on the 3rd lap
  for (const tall of [false, true]) {
    const [lo, hi] = (tall ? ATTIC.tall : ATTIC.wide).pace;
    let sawClaw = false, sawLeft = false, sawRight = false, sawIdle = false;
    for (let t = 0; t < 40_000; t += 50) {
      const p = atticPace(t, tall);
      if (p.x < lo - 1e-6 || p.x > hi + 1e-6) throw new Error('pace bounds');
      if (p.frame < 0 || p.frame > 5) throw new Error('frame 0-5');
      if (p.row === 'claw_drag') { sawClaw = true; if (Math.abs(p.x - hi) > 1e-6) throw new Error('claws at the wall end'); }
      if (p.row === 'walk_left') sawLeft = true;
      if (p.row === 'walk_right') sawRight = true;
      if (p.row === 'idle_front') sawIdle = true;
    }
    if (!sawClaw || !sawLeft || !sawRight || !sawIdle) throw new Error('walk, idle and claw all play');
    if (atticPace(0, tall).row !== 'walk_right') throw new Error('starts walking');
  }
  const s0 = bulbSwing(0), s1 = bulbSwing(1200);
  if (s0.light <= s1.light || s1.light < 0.19) throw new Error('light coverage 0.6 + 0.4 cos(phase)');
  // designer fixes: flush attic scratch (96 px at 2x), clock digits, ending lantern dip
  if (ATTIC.wide.scratch[0] !== 384 || ATTIC.wide.scratch[1] !== 70 || ATTIC.wide.scratch[0] + 96 !== ATTIC.wide.w) throw new Error('wide scratch flush at (384,70)');
  if (ATTIC.tall.scratch[0] !== 174 || ATTIC.tall.scratch[1] !== 100 || ATTIC.tall.scratch[0] + 96 !== ATTIC.tall.w) throw new Error('tall scratch flush at (174,100)');
  if (countdownGlyphs(null) !== null || countdownGlyphs(Infinity) !== null) throw new Error('no countdown, no digits');
  const ss = countdownGlyphs(42_300)!;
  if (ss.rect !== COUNTDOWN_RECT_FACE || ss.frames.join() !== '4,3') throw new Error('SS in the face (ceil seconds)');
  if (countdownGlyphs(0)!.frames.join() !== '0,0') throw new Error('00 at the end');
  const hms = countdownGlyphs(125_000)!;
  if (hms.rect !== COUNTDOWN_RECT_HMS || hms.frames.join() !== '2,10,0,5') throw new Error('M:SS across the case');
  if (countdownGlyphs(3_600_000)!.frames.join() !== '9,10,5,9') throw new Error('M:SS capped at 9:59');
  if (COUNTDOWN_RECT_FACE.x + 12 > 40 || COUNTDOWN_RECT_HMS.x + 24 > 40) throw new Error('digits inside the case');
  if (END_LANTERNS.map((c) => c.join()).join(' ') !== '22,126 218,126') throw new Error('end lantern glow centres');
  for (let i = 0; i < 2; i++) {
    if (endLanternFrame(760, 0, i, 'phantom') !== 1 || endLanternFrame(959, 333, i, 'phantom') !== 1) throw new Error('phantom-win lantern dip f1 for 200 ms');
  }
  let notDip = false;
  for (let t = 0; t < 3000; t += 140) if (endLanternFrame(1200, t, 0, 'phantom') !== 1 || endLanternFrame(800, t, 0, 'escaped') !== 1) notDip = true;
  if (!notDip) throw new Error('lanterns flicker outside the dip');
  console.log('  ✓ foyer clock, portrait thirds, 2 sconces, 8 staggered 2x avatars, attic 2x pacing + claw, flush scratch, clock digits, end lantern dip');
}
