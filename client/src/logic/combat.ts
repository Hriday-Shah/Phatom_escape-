/**
 * Stage 5 and 6 rules shared by the server and the phone: Catch, item throw, and the
 * stun gun. Pure functions, so the server's checks and the HUD's hints use the same numbers.
 */
import { PHANTOM_DARK_VISION_RADIUS } from '../config/lightConfig';
import { pointBlocked } from './worldCollision';
import type { Rect } from '../data/colliders';

/** Catch reach. Shorter than the Phantom's 96px dark vision (Hriday, 28 Nov). */
export const CATCH_RANGE = 56;
/**
 * Extra reach the server (and the in-range hint) allows so a grab still counts when the
 * Phantom's last accepted pose lags behind what she sees — 12 Hz sends, sprint is 320 px/s.
 * CATCH_RANGE + this must stay shorter than her dark vision.
 */
export const CATCH_TOLERANCE = 32;
export const CATCH_SERVER_RANGE = CATCH_RANGE + CATCH_TOLERANCE;
/** Within this distance a thin wall-corner clip is ignored; two bodies cannot occupy a wall. */
export const CATCH_POINT_BLANK = 32;
/** How far a thrown item can fly before it lands. */
export const THROW_RANGE = 200;
/** A thrown item's landing noise reaches Phantoms on the same floor within this distance. */
export { THROW_RANGE_HEARD as THROW_HEAR_RANGE } from './footsteps';
/** A drag shorter than this (CSS px) is a plain Drop, not a throw. */
export const THROW_DRAG_MIN = 18;
/** Stun gun range and the Phantom's hit radius along the shot. */
export const STUN_RANGE = 320;
export const PHANTOM_HIT_RADIUS = 16;
const RAY_STEP = 4;

export interface Body { id: string; x: number; y: number; f: number }

if (CATCH_RANGE >= PHANTOM_DARK_VISION_RADIUS) throw new Error('Catch range must be shorter than the Phantom sight');
if (CATCH_SERVER_RANGE >= PHANTOM_DARK_VISION_RADIUS) throw new Error('Catch server range must stay shorter than the Phantom sight');

/** Unit vector, or null for a zero / non-finite aim. */
export function unitAim(dx: unknown, dy: unknown): { x: number; y: number } | null {
  if (typeof dx !== 'number' || typeof dy !== 'number' || !Number.isFinite(dx) || !Number.isFinite(dy)) return null;
  const len = Math.hypot(dx, dy);
  if (len < 1e-6) return null;
  return { x: dx / len, y: dy / len };
}

/**
 * Walk from `from` along `dir` until `max` or just before a wall / locked door.
 * Returns the last free point (a thrown item or a bullet lands there).
 */
export function castRay(
  from: { x: number; y: number }, dir: { x: number; y: number }, max: number, blockers: Rect[], radius = 3,
): { x: number; y: number; dist: number } {
  let last = { x: from.x, y: from.y, dist: 0 };
  for (let d = RAY_STEP; d <= max; d += RAY_STEP) {
    const x = from.x + dir.x * d, y = from.y + dir.y * d;
    if (pointBlocked(x, y, blockers, radius)) break;
    last = { x, y, dist: d };
  }
  return { x: Math.round(last.x * 10) / 10, y: Math.round(last.y * 10) / 10, dist: last.dist };
}

/** Closest uncaught player Catch can reach: same floor, inside `range`, nothing blocking. */
export function catchTarget(
  phantom: Body, players: readonly Body[], los: (f: number, ax: number, ay: number, bx: number, by: number) => boolean,
  range = CATCH_RANGE,
): string | null {
  let best: string | null = null, bestD = Infinity;
  for (const p of players) {
    if (p.f !== phantom.f) continue;
    const d = Math.hypot(p.x - phantom.x, p.y - phantom.y);
    if (d > range || d >= bestD) continue;
    if (d > CATCH_POINT_BLANK && !los(phantom.f, phantom.x, phantom.y, p.x, p.y)) continue;
    best = p.id; bestD = d;
  }
  return best;
}

/**
 * When Catch should show as in-range. Online rooms use only the server hint
 * (`catchReady`); the local fallback is for offline play and, when given, a
 * wall-aware `los`.
 */
export function catchButtonLit(input: {
  canAttempt: boolean;
  online: boolean;
  serverHint: boolean;
  self: Body;
  others: readonly Body[];
  los: (f: number, ax: number, ay: number, bx: number, by: number) => boolean;
}): boolean {
  if (!input.canAttempt) return false;
  if (input.online) return input.serverHint;
  if (!input.others.length) return false;
  return !!catchTarget(input.self, input.others, input.los, CATCH_SERVER_RANGE);
}

/** Short cue when the server refuses a Catch press. */
export function catchRejectedMessage(error?: string): string {
  if (error === 'stunned') return 'Stunned! You cannot move or Catch.';
  if (error === 'not-allowed') return "Can't Catch now.";
  return 'Catch missed — no one in reach.';
}

/** First body the segment from -> to passes within `radius` of, and the impact point on the line. */
export function firstHit(
  from: { x: number; y: number }, to: { x: number; y: number }, bodies: readonly Body[], radius = PHANTOM_HIT_RADIUS,
): { id: string; x: number; y: number } | null {
  const vx = to.x - from.x, vy = to.y - from.y;
  const len2 = vx * vx + vy * vy;
  if (len2 < 1e-6) return null;
  let best: { id: string; x: number; y: number; t: number } | null = null;
  for (const b of bodies) {
    const t = Math.max(0, Math.min(1, ((b.x - from.x) * vx + (b.y - from.y) * vy) / len2));
    const px = from.x + vx * t, py = from.y + vy * t;
    if (Math.hypot(b.x - px, b.y - py) > radius) continue;
    if (!best || t < best.t) best = { id: b.id, x: Math.round(px * 10) / 10, y: Math.round(py * 10) / 10, t };
  }
  return best ? { id: best.id, x: best.x, y: best.y } : null;
}

/** Shoot is usable: a loaded gun in hand, search or chase, reload over, not caught. */
export function canShoot(input: {
  role: 'phantom' | 'player' | null; phase: string | null; loaded: boolean; readyAt: number; now: number; out: boolean;
}): boolean {
  return input.role === 'player' && !input.out && input.loaded && input.now >= input.readyAt
    && (input.phase === 'search' || input.phase === 'chase');
}

/** Whole seconds left on the reload, for the gun slot. 0 when ready. */
export function reloadSecondsLeft(readyAt: number, now: number): number {
  return Math.max(0, Math.ceil((readyAt - now) / 1000));
}

/** End-of-round line for everyone. */
export function endLine(result: string | undefined, reason: string | undefined): string | null {
  if (result === 'phantom-wins' && reason === 'caught') return 'The Phantom caught everyone. The Phantom wins.';
  return null;
}
