/**
 * Cinematic timing, skip policy, and phase-transition mapping. Pure — no canvas.
 */
import { CINE_KINDS, CINE_MS, cineDurationMs, cineEase, cineProgress, cinematicForTransition } from '../fx/cinematics';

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
  if (cinematicForTransition(null, 'hiding', 'phantom') !== 'door-game') throw new Error('round start door');
  if (cinematicForTransition(null, 'hiding', 'player') !== null) throw new Error('players stay in foyer at hiding');
  if (cinematicForTransition('hiding', 'search', 'phantom') !== 'attic-in') throw new Error('hiding-to-attic');
  if (cinematicForTransition('hiding', 'search', 'player') !== 'search-start') throw new Error('player search start');
  if (cinematicForTransition('search', 'chase', 'phantom') !== 'attic-out') throw new Error('fog pull-back');
  if (cinematicForTransition('search', 'chase', 'player') !== null) throw new Error('no extra player chase cine');
  if (cinematicForTransition('search', 'search', 'phantom') !== null) throw new Error('no repeat on same phase');
  console.log('  ✓ skippable 2–3s kinds and phase mapping');
}
