/**
 * Darkness and flashlights (Hriday's item 6). There is no ambient light: everyone
 * sees only faint silhouettes in a small radius. Players carry a flashlight, a
 * cone in front of them they can switch off. The Phantom has no flashlight, a
 * slightly wider dark vision, and sees players' beams (and the glow of the bulb)
 * from much further away. The server's interest check uses these same numbers.
 */
import type { RoundRole } from '../logic/roundPhase';

/** Half of fx_light_mask worldSize (416). Manifest test locks this to the art. */
export const LIGHT_MASK_RADIUS = 208;

/** Ambient light everywhere (0 = pitch dark). */
export const AMBIENT_LIGHT = 0;

/** Faint silhouettes around a player (world px). */
export const PLAYER_DIM_RADIUS = 72;
/** The Phantom's dark vision (world px). A player with the flashlight off is seen only inside this. */
export const PHANTOM_DARK_VISION_RADIUS = 96;
/** How much of the darkness the dim circle lifts at its centre (0..1). Silhouettes, not light. */
export const PLAYER_DIM_STRENGTH = 0.32;
export const PHANTOM_DIM_STRENGTH = 0.42;

/** Flashlight cone: reach (world px) and half-angle (radians). */
export const FLASHLIGHT_RANGE = 250;
export const FLASHLIGHT_HALF_ANGLE = Math.PI / 6;
/** A lit flashlight (bulb or beam) is visible from this far, with a clear line of sight. */
export const BEAM_SEEN_RANGE = 560;
/** Point along the beam tested for line of sight (seeing the beam round a corner). */
export const BEAM_PROBE = 120;

export function darkVisionRadius(role: RoundRole | null): number {
  return role === 'phantom' ? PHANTOM_DARK_VISION_RADIUS : PLAYER_DIM_RADIUS;
}

export function dimStrength(role: RoundRole | null): number {
  return role === 'phantom' ? PHANTOM_DIM_STRENGTH : PLAYER_DIM_STRENGTH;
}

/** Only players have a flashlight. */
export function hasFlashlight(role: RoundRole | null): boolean {
  return role !== 'phantom';
}

/** Facing in whole degrees (0 = east, clockwise, y down) from a direction vector. */
export function facingDegrees(x: number, y: number): number {
  if (!x && !y) return 90;
  return ((Math.round(Math.atan2(y, x) * 180 / Math.PI) % 360) + 360) % 360;
}

/** Facing angle in degrees for the 4-way dir index (down, left, right, up). */
export function dirDegrees(d: number): number {
  return [90, 180, 0, 270][d] ?? 90;
}

/** Is point (px,py) inside the cone from (x,y) facing `deg`? `slack` widens it (radians). */
export function inFlashCone(x: number, y: number, deg: number, px: number, py: number, slack = 0, range = FLASHLIGHT_RANGE): boolean {
  const dx = px - x, dy = py - y;
  const dist = Math.hypot(dx, dy);
  if (dist > range) return false;
  if (dist < 1) return true;
  const a = Math.atan2(dy, dx) - deg * Math.PI / 180;
  const diff = Math.abs(Math.atan2(Math.sin(a), Math.cos(a)));
  return diff <= FLASHLIGHT_HALF_ANGLE + slack;
}

/** The Phantom works in a fully lit house while hiding. Darkness returns at search. */
export function phantomHouseIsLit(role: RoundRole | null, phase: string | null): boolean {
  return role === 'phantom' && phase === 'hiding';
}

/**
 * Survivors (and an unknown role) see a fully lit house unless Flashlight mode is on.
 * The Phantom's vision is not affected by this setting.
 */
export function survivorHouseIsLit(role: RoundRole | null, flashlightMode: boolean): boolean {
  return role !== 'phantom' && !flashlightMode;
}

/** Whether the darkness overlay should be hidden for this phone. */
export function houseIsFullyLit(
  role: RoundRole | null, phase: string | null, flashlightMode: boolean,
): boolean {
  return phantomHouseIsLit(role, phase) || survivorHouseIsLit(role, flashlightMode);
}
