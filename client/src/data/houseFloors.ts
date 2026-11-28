/**
 * Two floors. The ground floor is houseLayout; floor 2 is upperFloorLayout
 * (Hriday's plan), placed above the house in world space (negative y).
 */
import type { Rect } from './colliders';
import { houseLayout, type WindowRect } from './houseLayout';
import { FLOOR2_RECT, upperFloorLayout } from './upperFloorLayout';

export const FLOOR_GROUND = 0;
export const FLOOR_UPPER = 1;
export type FloorId = typeof FLOOR_GROUND | typeof FLOOR_UPPER;

/** Former living-room window opening (now stairs art, not a window tile). */
export const LIVING_STAIR_OPENING = { x: 540, y: 100, width: 160, height: 10 };

/** Keep living-room stairs out of composed window tiles (even if windows[] was stale). */
export function composeWindowRects(windows: readonly WindowRect[]): WindowRect[] {
  const o = LIVING_STAIR_OPENING;
  return windows.filter((w) => !(w.x < o.x + o.width && w.x + w.width > o.x && w.y < o.y + o.height && w.y + w.height > o.y));
}

/** Floor 2's outer rect (kept under the old name for existing call sites). */
export const UPPER_DECK: Rect = { ...FLOOR2_RECT };

/** World bounds that include the upper deck and the full ground house. */
export function worldPixelBounds(): Rect {
  const minY = UPPER_DECK.y - 20;
  return {
    x: 0,
    y: minY,
    width: houseLayout.width,
    height: houseLayout.height - minY,
  };
}

/** Axis-aligned bounds used to validate poses on each floor. */
export function floorBounds(floor: FloorId): Rect {
  if (floor === FLOOR_UPPER) return { ...UPPER_DECK };
  return { x: 0, y: 0, width: houseLayout.width, height: houseLayout.height };
}

/** Walk-on pads: ground to go up, upper to go down (see logic/floorMovement.ts). */
export const STAIR_PAD_GROUND: Rect = { x: 565, y: 118, width: 110, height: 28 };
/**
 * Floor 2: the stairs come up at the top-middle of Living room 2. A phone that
 * climbs while holding "up" steps off at the landing between the stairwell and
 * the north wall, so it walks into the wall, never straight back down. Going
 * down is a step south into the stairwell (this pad).
 */
export const STAIR_PAD_UPPER: Rect = { x: 565, y: -588, width: 110, height: 28 };

/** Landings after a stair transition (see logic/floorMovement.ts stair pads). */
/** South of the ground stair pad so a landing does not immediately re-trigger going up. */
/** 40px south of the ground pad (which ends at y=146) so descent does not instantly re-ride up. */
export const STAIR_LAND_GROUND = { x: 620, y: 186 };
/** Floor-2 landing: north of the stairwell (pad top y=-588), 2px clear of the north wall. */
export const STAIR_LAND_UPPER = { x: 620, y: -612 };

export function normaliseFloor(f: unknown): FloorId {
  return f === FLOOR_UPPER ? FLOOR_UPPER : FLOOR_GROUND;
}

/** Floor 2 wall rects (layout rects; bodies come from colliders.wallBodyRects). */
export function upperFloorWalls(): Rect[] {
  return upperFloorLayout.walls.map((w) => ({ ...w }));
}

export function poseInsideFloor(x: number, y: number, floor: FloorId, radius: number): boolean {
  const b = floorBounds(floor);
  return (
    x >= b.x + radius &&
    y >= b.y + radius &&
    x <= b.x + b.width - radius &&
    y <= b.y + b.height - radius
  );
}