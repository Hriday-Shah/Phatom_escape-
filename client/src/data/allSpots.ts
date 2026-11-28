/**
 * Every hiding spot in the house, both floors, and which floor each is on.
 * Floor 2 lives in its own world rect, so no spot rect overlaps another floor's.
 */
import { houseLayout, type HidingSpot } from './houseLayout';
import { upperFloorLayout } from './upperFloorLayout';
import { FLOOR_GROUND, FLOOR_UPPER, type FloorId } from './houseFloors';

export const ALL_HIDING_SPOTS: readonly HidingSpot[] = [...houseLayout.hidingSpots, ...upperFloorLayout.hidingSpots];

const UPPER_UNITS = new Set(upperFloorLayout.hidingSpots.map((s) => s.id));
const OPEN_SURFACES = new Set(ALL_HIDING_SPOTS.filter((s) => s.openSurface).map((s) => s.id));

/** `f2_closet_d3` belongs to unit `f2_closet`. */
function unitOf(spotId: string): string {
  const m = /^(.*)_d\d+$/.exec(spotId);
  return m && (UPPER_UNITS.has(m[1]) || houseLayout.hidingSpots.some((s) => s.id === m[1])) ? m[1] : spotId;
}

export function spotFloorOf(spotId: string): FloorId {
  return UPPER_UNITS.has(unitOf(spotId)) ? FLOOR_UPPER : FLOOR_GROUND;
}

/** A table top: always open, so whatever is on it is seen without opening anything. */
export function isOpenSurfaceSpot(spotId: string): boolean {
  return OPEN_SURFACES.has(spotId);
}

export function openSurfaceSpotIds(): string[] {
  return [...OPEN_SURFACES];
}
