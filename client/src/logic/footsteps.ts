/**
 * Footstep ripples. Only a Phantom hears them, and only as a place and a kind
 * (walk or sprint), never as a player id. Sneak and standing still are silent.
 * Ranges are multiples of the Phantom's dark vision in lightConfig (96px), not
 * the old chase light-radius scale.
 */
import { PHANTOM_DARK_VISION_RADIUS } from '../config/lightConfig';
import type { PaceMode } from './pace';

/** A walk is heard only when the Phantom is close. */
export const WALK_HEAR_SCALE = 1.2;
/** A sprint is heard from much farther away. */
export const SPRINT_HEAR_SCALE = 2.5;

export const WALK_RANGE = PHANTOM_DARK_VISION_RADIUS * WALK_HEAR_SCALE;
export const SPRINT_RANGE = PHANTOM_DARK_VISION_RADIUS * SPRINT_HEAR_SCALE;
/** Stage 5: a thrown item's landing is heard much further (see combat.ts THROW_HEAR_RANGE). */
export const THROW_RANGE_HEARD = PHANTOM_DARK_VISION_RADIUS * 5;

/** How often a moving player plants a pulse, in milliseconds. */
export const WALK_PULSE_MS = 400;
export const SPRINT_PULSE_MS = 250;

/** Sent coordinates are nudged so a pulse is not an exact tracking point. */
export const FOOTSTEP_JITTER_PX = 6;

export const WALK_RIPPLE_RADIUS = 72;
export const SPRINT_RIPPLE_RADIUS = WALK_RIPPLE_RADIUS * 2;
export const THROW_RIPPLE_RADIUS = WALK_RIPPLE_RADIUS * 3;
export const WALK_RIPPLE_ALPHA = 0.82;
export const SPRINT_RIPPLE_ALPHA = 0.96;
export const WALK_RIPPLE_MS = 1100;
export const SPRINT_RIPPLE_MS = 1400;
/**
 * Smallest on-screen size, in device pixels. The Phantom's search camera fits the
 * whole house, so a fixed world radius would draw as a speck. Sprint stays twice a walk.
 */
export const WALK_RIPPLE_MIN_SCREEN = 44;
export const SPRINT_RIPPLE_MIN_SCREEN = WALK_RIPPLE_MIN_SCREEN * 2;
/** Stroke thickness in device pixels. Divided by camera zoom when drawing. */
export const WALK_RIPPLE_STROKE = 5;
export const SPRINT_RIPPLE_STROKE = 8;

export type FootstepKind = 'walk' | 'sprint' | 'throw';

export interface FootstepRipple {
  radius: number;
  alpha: number;
  ms: number;
  /** Device pixels. The drawn world radius is at least this divided by camera zoom. */
  minScreen: number;
  /** Device pixels. The drawn stroke is this divided by camera zoom. */
  stroke: number;
}

/** Walk and sprint make a pulse. Sneak and standing still do not. */
export function footstepKind(mode: PaceMode, moving: boolean): FootstepKind | null {
  if (!moving || mode === 'sneak') return null;
  return mode === 'sprint' ? 'sprint' : 'walk';
}

export function footstepInterval(kind: FootstepKind): number {
  return kind === 'walk' ? WALK_PULSE_MS : SPRINT_PULSE_MS;
}

export function footstepRange(kind: FootstepKind): number {
  if (kind === 'throw') return THROW_RANGE_HEARD;
  return kind === 'sprint' ? SPRINT_RANGE : WALK_RANGE;
}

/** True when the Phantom is close enough to hear this pulse. Distance is in world px. */
export function hearsFootstep(dx: number, dy: number, kind: FootstepKind): boolean {
  const range = footstepRange(kind);
  return dx * dx + dy * dy <= range * range;
}

export function footstepRipple(kind: FootstepKind): FootstepRipple {
  if (kind === 'throw') {
    return {
      radius: THROW_RIPPLE_RADIUS, alpha: 1, ms: 1800,
      minScreen: SPRINT_RIPPLE_MIN_SCREEN * 1.5, stroke: 10,
    };
  }
  if (kind === 'sprint') {
    return {
      radius: SPRINT_RIPPLE_RADIUS, alpha: SPRINT_RIPPLE_ALPHA, ms: SPRINT_RIPPLE_MS,
      minScreen: SPRINT_RIPPLE_MIN_SCREEN, stroke: SPRINT_RIPPLE_STROKE,
    };
  }
  return {
    radius: WALK_RIPPLE_RADIUS, alpha: WALK_RIPPLE_ALPHA, ms: WALK_RIPPLE_MS,
    minScreen: WALK_RIPPLE_MIN_SCREEN, stroke: WALK_RIPPLE_STROKE,
  };
}

function safeZoom(zoom: number): number {
  return Number.isFinite(zoom) && zoom > 0.05 ? zoom : 1;
}

/**
 * World radius for this camera. Close-up chase uses the authored size. The zoomed-out
 * search view grows the ring so it stays at least `minScreen` device pixels across.
 */
export function footstepDrawRadius(kind: FootstepKind, zoom: number): number {
  const spec = footstepRipple(kind);
  return Math.max(spec.radius, spec.minScreen / safeZoom(zoom));
}

/** World-unit stroke that stays `stroke` device pixels thick at this zoom. */
export function footstepDrawStroke(kind: FootstepKind, zoom: number): number {
  return footstepRipple(kind).stroke / safeZoom(zoom);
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
