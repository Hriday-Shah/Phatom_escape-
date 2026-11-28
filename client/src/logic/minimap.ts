/**
 * Circular minimap geometry. Fog is this player's own light (seen this round or
 * lit now). Other people are a bearing on the rim, never a dot at their x,y.
 */
import { getStaticColliders, type Rect } from '../data/colliders';
import { FLOOR_GROUND, floorBounds, type FloorId } from '../data/houseFloors';
import { upperFloorLayout } from '../data/upperFloorLayout';
import type { Box } from '../ui/shellLayout';
import { BEARING_SECTORS } from './interest';
import { wallDoorBlockers } from './worldCollision';
import type { RoundRole } from './roundPhase';

export interface RevealStamp { floor: FloorId; x: number; y: number; r: number }

export interface MinimapBearing { id: string; sector: number; tint: number }

export interface MinimapSilhouette { id: string; x: number; y: number; tint: number }

/** World pixels across the circle: a cropped section of the floor plan around you. */
export const MINIMAP_WINDOW = 300;

/** World point to circle-local pixels (0..size), centred on the player. */
export function windowToMinimap(wx: number, wy: number, cx: number, cy: number, size: number): { x: number; y: number } {
  const k = size / MINIMAP_WINDOW;
  return { x: size / 2 + (wx - cx) * k, y: size / 2 + (wy - cy) * k };
}

export function rectsInWindow(rects: readonly Rect[], cx: number, cy: number): Rect[] {
  const h = MINIMAP_WINDOW / 2;
  return rects.filter((r) => r.x < cx + h && r.x + r.width > cx - h && r.y < cy + h && r.y + r.height > cy - h);
}

/**
 * The Phantom's crop is unfogged and at constant brightness (no exploration
 * shading). Players keep a tighter crop with exploration fog. Both stay centred
 * on the local body.
 */
export function minimapShowsFullPlan(role: RoundRole | null): boolean {
  return role === 'phantom';
}

/** Real wall and door rects of this floor (same data collision uses). */
export function allMinimapWalls(floor: FloorId): Rect[] {
  return wallDoorBlockers(false, floor, false);
}

/** Real wall and door rects of this floor that touch the window. */
export function minimapWalls(floor: FloorId, cx: number, cy: number) {
  return rectsInWindow(allMinimapWalls(floor), cx, cy);
}

/**
 * Furniture and hiding-spot footprints (beds, tables, sofas, drawers, and so on)
 * from the same layout collision uses, on either floor.
 */
export function allMinimapFurniture(floor: FloorId): Rect[] {
  const c = floor === FLOOR_GROUND ? getStaticColliders(false) : getStaticColliders(false, undefined, upperFloorLayout);
  const seen = new Set<string>();
  const out: Rect[] = [];
  for (const r of [...c.furniture, ...c.spots]) {
    const key = `${r.x},${r.y},${r.width},${r.height}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(r);
  }
  return out;
}

export function minimapFurniture(floor: FloorId, cx: number, cy: number): Rect[] {
  return rectsInWindow(allMinimapFurniture(floor), cx, cy);
}

/** Angle of a facing vector in screen space, or null when there is no direction. */
export function facingAngle(facing?: { x: number; y: number } | null): number | null {
  if (!facing || (facing.x === 0 && facing.y === 0)) return null;
  return Math.atan2(facing.y, facing.x);
}

/** Silhouettes that fall inside the circular window. Others stay arrows only. */
export function silhouettesInWindow(list: readonly MinimapSilhouette[], cx: number, cy: number): MinimapSilhouette[] {
  const r = MINIMAP_WINDOW / 2 * 0.92;
  return list.filter((s) => Math.hypot(s.x - cx, s.y - cy) <= r);
}

export interface MinimapFrame {
  show: boolean;
  floor: FloorId;
  x: number;
  y: number;
  radius: number;
  /** More circles lit this frame (the flashlight beam). */
  extraReveal?: { x: number; y: number; r: number }[];
  role: RoundRole | null;
  bearings: MinimapBearing[];
  /**
   * People this phone already holds an exact pose for (the server's interest
   * filter has run). Drawn as silhouettes. Never contains anyone it may not see.
   */
  silhouettes: MinimapSilhouette[];
  /** Offline ?debug=nolight may light the whole floor. Online play leaves this false. */
  fullReveal: boolean;
  /** Your facing, in screen-space radians. Used for the direction wedge. */
  facing: number | null;
}

export interface MinimapFit { ox: number; oy: number; scale: number }

/** Fit the current floor inside the circle's inscribed square. */
export function minimapFit(floor: FloorId, box: Box): MinimapFit {
  const b = floorBounds(floor);
  const side = box.w * Math.SQRT1_2;
  const margin = (box.w - side) / 2;
  const scale = side / Math.max(b.width, b.height);
  const drawnW = b.width * scale;
  const drawnH = b.height * scale;
  return {
    ox: box.x + margin + (side - drawnW) / 2,
    oy: box.y + margin + (side - drawnH) / 2,
    scale,
  };
}

export function floorToMinimap(floor: FloorId, x: number, y: number, box: Box): { x: number; y: number } {
  const b = floorBounds(floor);
  const fit = minimapFit(floor, box);
  return { x: fit.ox + (x - b.x) * fit.scale, y: fit.oy + (y - b.y) * fit.scale };
}

/** Arrow tip sits on a ring around the centre. Distance does not move it. */
export function arrowAnchor(cx: number, cy: number, radius: number, sector: number, sectors = BEARING_SECTORS): { x: number; y: number } {
  const ang = (sector / sectors) * Math.PI * 2;
  const d = radius * 0.72;
  return { x: cx + Math.cos(ang) * d, y: cy + Math.sin(ang) * d };
}

export function revealCovers(stamps: readonly RevealStamp[], floor: FloorId, x: number, y: number): boolean {
  return stamps.some((s) => s.floor === floor && Math.hypot(s.x - x, s.y - y) <= s.r + 1e-6);
}

/** Append a light circle unless the last stamp on this floor already covers the step. */
export function pushReveal(stamps: readonly RevealStamp[], floor: FloorId, x: number, y: number, r: number): RevealStamp[] {
  if (!(r > 0)) return stamps as RevealStamp[];
  // Look at the last few stamps on this floor: the dim circle and the beam alternate.
  const recent = [...stamps].reverse().filter((s) => s.floor === floor).slice(0, 8);
  if (recent.some((l) => Math.hypot(l.x - x, l.y - y) < Math.max(8, r * 0.2) && Math.abs(l.r - r) < 1)) return stamps as RevealStamp[];
  return [...stamps, { floor, x, y, r }];
}
