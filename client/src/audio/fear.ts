/**
 * Player fear 0–1 from distance to the Phantom. Pure, so it is unit-tested.
 * A close reading maps to 1, a far (or other-floor) reading to 0. Hysteresis
 * stops the value from flickering at the edges; callers ease toward the target
 * over a couple of seconds.
 */
export const FEAR_NEAR_PX = 96;
export const FEAR_FAR_PX = 560;
export const FEAR_FLOOR_PENALTY_PX = 280;
export const FEAR_HYSTERESIS_PX = 36;
export const FEAR_EASE_MS = 2000;
/** Phantom client: never fully playful, never full horror. */
export const PHANTOM_FEAR_MIN = 0.28;
export const PHANTOM_FEAR_MAX = 0.58;

export type Point = { x: number; y: number; f: number };

export function rangeDistance(self: Point, other: Point): number {
  const planar = Math.hypot(other.x - self.x, other.y - self.y);
  return planar + (self.f === other.f ? 0 : FEAR_FLOOR_PENALTY_PX);
}

/** Smoothstep of inverted distance, clamped to 0–1. */
export function fearFromDistance(dist: number): number {
  if (!Number.isFinite(dist)) return 0;
  if (dist <= FEAR_NEAR_PX) return 1;
  if (dist >= FEAR_FAR_PX) return 0;
  const t = (dist - FEAR_NEAR_PX) / (FEAR_FAR_PX - FEAR_NEAR_PX);
  const u = 1 - t;
  return u * u * (3 - 2 * u);
}

/**
 * If fear was rising, use the raw distance; if it was falling, add hysteresis
 * so the value has to move farther away before it drops.
 */
export function fearTargetWithHysteresis(dist: number, previousTarget: number): number {
  const rising = fearFromDistance(dist);
  const falling = fearFromDistance(dist + FEAR_HYSTERESIS_PX);
  const next = rising >= previousTarget - 1e-6 ? rising : falling;
  return next;
}

export function approachFear(current: number, target: number, dtMs: number, easeMs = FEAR_EASE_MS): number {
  if (!Number.isFinite(current)) current = 0;
  if (!Number.isFinite(target)) target = 0;
  if (dtMs <= 0) return current;
  const k = 1 - Math.exp(-dtMs / Math.max(1, easeMs));
  const next = current + (target - current) * k;
  if (Math.abs(target - next) < 0.002) return target;
  return Math.max(0, Math.min(1, next));
}

export function playerFearTarget(self: Point, phantom: Point | null, previousTarget = 0): number {
  if (!phantom) return 0;
  return fearTargetWithHysteresis(rangeDistance(self, phantom), previousTarget);
}

/** Mid-low tension, nudged by the nearest living player when one is around. */
export function phantomFearTarget(self: Point, nearestPlayer: Point | null, previousTarget = PHANTOM_FEAR_MIN): number {
  if (!nearestPlayer) return PHANTOM_FEAR_MIN;
  const raw = fearTargetWithHysteresis(rangeDistance(self, nearestPlayer), previousTarget);
  return PHANTOM_FEAR_MIN + raw * (PHANTOM_FEAR_MAX - PHANTOM_FEAR_MIN);
}
