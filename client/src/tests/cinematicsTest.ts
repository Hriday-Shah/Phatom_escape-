/**
 * Cinematic timing, skip policy, and phase-transition mapping. Pure — no canvas.
 */
import { isClockHushed, setClockHush } from '../audio/sfx';
import {
  CINE_KINDS, CINE_MS, SEARCH_START,
  cineDurationMs, cineEase, cineProgress,
  cinematicForHideClick, cinematicForPhantomSearchEntry, cinematicForTransition,
  sconceDimProgress, doorSwingFrame, doorCreakFrame, searchSconceFrame, CINE_CUES, reducedCues,
} from '../fx/cinematics';
import { END_JINGLE_FALLBACK_MS, END_TIMING, flushEndJingle, hasPendingEndJingle, queueEndJingle } from '../fx/endings';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { shouldPlayChaseStartCue } from '../logic/chaseCue';

export function testCinematics(): void {
  console.log('Cinematics');
  if (CINE_MS < 2000 || CINE_MS > 3000) throw new Error(`duration ${CINE_MS} not in 2–3s`);
  if (cineDurationMs(true) > 400) throw new Error('reduced-motion should snap');
  if (cineDurationMs(false, 'door-foyer') !== CINE_MS) throw new Error('full duration');
  if (cineProgress(0, CINE_MS) !== 0 || cineProgress(CINE_MS, CINE_MS) !== 1) throw new Error('progress ends');
  if (cineProgress(CINE_MS / 2, CINE_MS) !== 0.5) throw new Error('mid progress');
  if (cineEase(0) !== 0 || cineEase(1) !== 1) throw new Error('ease clamps');
  if (cineEase(0.5) !== 0.5) throw new Error('ease mid');
  const kinds = new Set(CINE_KINDS);
  if (!kinds.has('door-foyer') || !kinds.has('door-game') || !kinds.has('attic-in') || !kinds.has('attic-out') || !kinds.has('search-start')) {
    throw new Error('missing cine kinds');
  }

  // anim-v1: login-lobby kind (plays in the login layer), 300 ms reduced crossfade, spec frames and cues
  if (!kinds.has('login-lobby')) throw new Error('login-lobby kind');
  if (cineDurationMs(true, 'attic-in') !== 300) throw new Error('reduced motion is a 300 ms crossfade');
  if (doorSwingFrame(100) !== -1 || doorSwingFrame(200) !== 0 || doorSwingFrame(1100) !== 4 || doorSwingFrame(1200) !== 3 || doorSwingFrame(1300) !== 4) {
    throw new Error('door_swing f0-f4 at 200..1100 with the f4-f3-f4 overshoot');
  }
  if (doorCreakFrame(0) !== 0 || doorCreakFrame(900) !== 1 || doorCreakFrame(1250) !== 2 || doorCreakFrame(1600) !== 3 || doorCreakFrame(2000) !== 4) {
    throw new Error('door_creak f0-f3 then door_open');
  }
  if (searchSconceFrame(0, 0) !== null || searchSconceFrame(300, 0) !== 3 || searchSconceFrame(620, 0) !== 5 || searchSconceFrame(620, 1) !== null || searchSconceFrame(1500, 1) !== 5) {
    throw new Error('search-start sconces 0→3→4→5 at 300 + i×700 ms');
  }
  // cues line up with the art (transition-*.md): one table, each on its beat
  const cueStr = (k: keyof typeof CINE_CUES) => CINE_CUES[k].map((c) => c.join(':')).join(',');
  if (cueStr('attic-in') !== '0:phase,1000:footstep,1400:footstep,1600:claw') throw new Error('attic-in cues');
  if (cueStr('door-game') !== '0:chime,900:door-open,2200:phase') throw new Error('door-game cues: chime, creak on f1, phase');
  if (doorCreakFrame(900) !== 1 || doorCreakFrame(899) !== 0) throw new Error('door-open lands on door_creak f1');
  if (cueStr('attic-out') !== '2200:phase') throw new Error('attic-out phase at 2200');
  if (cueStr('search-start') !== '2300:phase') throw new Error('search-start phase at 2300');
  if (cueStr('login-lobby') !== '') throw new Error('login-lobby cues live on the backdrop timeline');
  for (const k of CINE_KINDS) {
    const names = CINE_CUES[k].map((c) => c[1]);
    if (new Set(names.filter((n) => n !== 'footstep')).size !== names.filter((n) => n !== 'footstep').length) throw new Error(`${k}: a cue fires twice`);
  }
  if (reducedCues('door-game').map((c) => c.join(':')).join(',') !== '0:chime,0:phase') throw new Error('reduced: round signals at the start');
  if (reducedCues('attic-in').map((c) => c.join(':')).join(',') !== '0:phase') throw new Error('reduced attic-in: phase only');
  // nothing else stings these at the cut any more (they would double / land early)
  const src = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');
  const game = src('../scenes/GameScene.ts');
  if (/playCinematic\([^)]*\);\s*\n\s*sting\('phase'\)/.test(game)) throw new Error('GameScene stings phase at the cinematic cut');
  if (/cine === 'door-game'\) sting\('door-open'\)/.test(game)) throw new Error('GameScene stings door-open at the door cut');
  if (/playEndJingle\(/.test(game)) throw new Error('GameScene plays the end jingle before the doors');
  if (/sting\('door-open'\)/.test(src('../main.ts'))) throw new Error('offline start stings door-open at the cut');
  // the end jingle waits for the doors (slam at 760); a fallback fires it if no end shot runs
  if (Math.round(END_TIMING.shutBy * 2500) !== 760) throw new Error('slam at 760');
  if (END_JINGLE_FALLBACK_MS <= 760 + 400) throw new Error('fallback after the slam (+ art wait)');
  queueEndJingle('phantom-wins');
  if (!hasPendingEndJingle()) throw new Error('jingle queued');
  flushEndJingle();
  if (hasPendingEndJingle()) throw new Error('jingle flushed once');
  flushEndJingle();
  if (CINE_CUES['door-foyer'].map((c) => c.join(':')).join(',') !== '200:door-open,1800:footstep') throw new Error('door-foyer cues');
  for (const k of CINE_KINDS) for (const [at] of CINE_CUES[k]) if (at < 0 || at > CINE_MS) throw new Error('cue inside the shot');

  // Round start (T3): door-game for both views.
  if (cinematicForTransition(null, 'hiding', 'phantom') !== 'door-game') throw new Error('round start door (phantom)');
  if (cinematicForTransition(null, 'hiding', 'player') !== 'door-game') throw new Error('round start door (player)');
  if (cinematicForTransition('lobby', 'hiding', 'player') !== 'door-game') throw new Error('lobby-to-hiding player door');

  // Search start (T4): attic-in is the Phantom hide-click, not the search phase change.
  if (cinematicForTransition('hiding', 'search', 'phantom') !== null) throw new Error('phantom search must not replay attic-in');
  if (cinematicForTransition('hiding', 'search', 'player') !== 'search-start') throw new Error('player search start');
  if (cinematicForHideClick('phantom', 'hiding') !== 'attic-in') throw new Error('hide-click attic-in');
  if (cinematicForHideClick('player', 'hiding') !== null) throw new Error('players do not attic-in');
  if (cinematicForHideClick('phantom', 'search') !== null) throw new Error('hide-click only during hiding');
  // Real End hiding and DEV_SKIP_HIDING Skip hiding share cinematicForHideClick.
  if (cinematicForHideClick('phantom', 'hiding') !== 'attic-in') throw new Error('skip-hiding uses the same helper');
  if (cinematicForPhantomSearchEntry(true) !== null) throw new Error('no second attic-in after hide-click');
  if (cinematicForPhantomSearchEntry(false) !== 'attic-in') throw new Error('forceSearch still gets attic-in');

  if (cinematicForTransition('search', 'chase', 'phantom') !== 'attic-out') throw new Error('fog pull-back');
  if (cinematicForTransition('search', 'chase', 'player') !== null) throw new Error('no extra player chase cine');
  if (!shouldPlayChaseStartCue('search', 'chase')) throw new Error('players get a chase-start cue');
  if (!shouldPlayChaseStartCue('search', 'chase')) throw new Error('the Phantom also gets the chase-start cue');
  if (shouldPlayChaseStartCue(null, 'chase')) throw new Error('no chase cue on mid-chase rejoin');
  if (shouldPlayChaseStartCue('chase', 'chase')) throw new Error('no repeat chase cue');
  if (shouldPlayChaseStartCue('search', 'search')) throw new Error('no chase cue during search');
  if (cinematicForTransition('search', 'search', 'phantom') !== null) throw new Error('no repeat on same phase');
  if (cinematicForTransition(null, 'search', 'phantom') !== null) throw new Error('reload into search has no attic-in');

  // T6: sconces dim one by one, then the rise.
  if (SEARCH_START.sconceCount < 2) throw new Error('need at least two sconces to stagger');
  if (sconceDimProgress(0, 0) !== 0 || sconceDimProgress(0, 1) !== 0) throw new Error('sconces start bright');
  const midFirst = SEARCH_START.sconceStart + SEARCH_START.sconceDimDur * 0.6;
  if (!(sconceDimProgress(midFirst, 0) > 0.2 && sconceDimProgress(midFirst, 0) < 1)) {
    throw new Error('first sconce should be mid-dim while the second is still waiting');
  }
  if (sconceDimProgress(midFirst, 1) !== 0) throw new Error('second sconce must not dim with the first');
  const afterFirst = SEARCH_START.sconceStart + SEARCH_START.sconceDimDur + 0.01;
  if (sconceDimProgress(afterFirst, 0) !== 1) throw new Error('first sconce should be fully dim before the second finishes');
  if (!(sconceDimProgress(afterFirst, 1) < sconceDimProgress(afterFirst, 0))) {
    throw new Error('stagger should leave the second sconce brighter');
  }
  const bothDone = SEARCH_START.sconceStart + SEARCH_START.sconceStagger + SEARCH_START.sconceDimDur;
  if (sconceDimProgress(bothDone, 0) !== 1 || sconceDimProgress(bothDone, 1) !== 1) {
    throw new Error('both sconces dim before the rise');
  }
  if (!(bothDone <= SEARCH_START.riseAt + 1e-6)) throw new Error('rise must start at or after both sconces have dimmed');
  if (SEARCH_START.riseAt >= 1) throw new Error('rise needs room to play');

  setClockHush(true);
  if (!isClockHushed()) throw new Error('clock hush should engage');
  setClockHush(false);
  if (isClockHushed()) throw new Error('clock hush should clear');

  console.log('  ✓ skippable 2–3s kinds, player/phantom mapping, hide-click, sconce stagger, cues on their beats, end jingle on the doors');
}
