/**
 * Footstep ripples. Only a Phantom hears them, and only as a place and a kind
 * (walk or sprint), never as a player id. Sneak and standing still are silent.
 * Ranges are multiples of the Phantom's chase dark-vision radius so they can be tuned here.
 */
import { LIGHT_MASK_RADIUS, PHANTOM_CHASE_LIGHT_RADIUS_SCALE } from '../config/lightConfig';
import type { PaceMode } from './pace';

/** The small circle the Phantom sees by during chase (mask radius × chase scale). */
export const PHANTOM_DARK_VISION_RADIUS = LIGHT_MASK_RADIUS * PHANTOM_CHASE_LIGHT_RADIUS_SCALE;

/** A walk is heard only when the Phantom is close. */
export const WALK_HEAR_SCALE = 1.2;
/** A sprint is heard from much farther away. */
export const SPRINT_HEAR_SCALE = 2.5;

export const WALK_RANGE = PHANTOM_DARK_VISION_RADIUS * WALK_HEAR_SCALE;
export const SPRINT_RANGE = PHANTOM_DARK_VISION_RADIUS * SPRINT_HEAR_SCALE;

/** How often a moving player plants a pulse, in milliseconds. */
export const WALK_PULSE_MS = 400;
export const SPRINT_PULSE_MS = 250;

/** Sent coordinates are nudged so a pulse is not an exact tracking point. */
export const FOOTSTEP_JITTER_PX = 6;

export const WALK_RIPPLE_RADIUS = 46;
export const SPRINT_RIPPLE_RADIUS = WALK_RIPPLE_RADIUS * 2;
export const WALK_RIPPLE_ALPHA = 0.34;
export const SPRINT_RIPPLE_ALPHA = 0.52;
export const WALK_RIPPLE_MS = 700;
export const SPRINT_RIPPLE_MS = 900;

export type FootstepKind = 'walk' | 'sprint';

export interface FootstepRipple {
  radius: number;
  alpha: number;
  ms: number;
}

/** Walk and sprint make a pulse. Sneak and standing still do not. */
export function footstepKind(mode: PaceMode, moving: boolean): FootstepKind | null {
  if (!moving || mode === 'sneak') return null;
  return mode === 'sprint' ? 'sprint' : 'walk';
}

export function footstepInterval(kind: FootstepKind): number {
  return kind === 'sprint' ? SPRINT_PULSE_MS : WALK_PULSE_MS;
}

export function footstepRange(kind: FootstepKind): number {
  return kind === 'sprint' ? SPRINT_RANGE : WALK_RANGE;
}

/** True when the Phantom is close enough to hear this pulse. Distance is in world px. */
export function hearsFootstep(dx: number, dy: number, kind: FootstepKind): boolean {
  const range = footstepRange(kind);
  return dx * dx + dy * dy <= range * range;
}

export function footstepRipple(kind: FootstepKind): FootstepRipple {
  if (kind === 'sprint') return { radius: SPRINT_RIPPLE_RADIUS, alpha: SPRINT_RIPPLE_ALPHA, ms: SPRINT_RIPPLE_MS };
  return { radius: WALK_RIPPLE_RADIUS, alpha: WALK_RIPPLE_ALPHA, ms: WALK_RIPPLE_MS };
}

/** `rng` returns a value in [0, 1). The result stays inside ±FOOTSTEP_JITTER_PX. */
export function jitterFootstep(x: number, y: number, rng: () => number): { x: number; y: number } {
  const nudge = (roll: number): number => {
    const u = Number.isFinite(roll) ? Math.min(0.999999, Math.max(0, roll)) : 0;
    return (u * 2 - 1) * FOOTSTEP_JITTER_PX;
  };
  return {
    x: Math.round((x + nudge(rng())) * 10) / 10,
    y: Math.round((y + nudge(rng())) * 10) / 10,
  };
}
