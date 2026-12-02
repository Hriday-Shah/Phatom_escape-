/**
 * Floor 2, from Hriday's hand-drawn plan (page-up = north). The stairs come up
 * at the top-middle into Living room 2, the big centre room. Bedroom 2 is the
 * upper-left room, the Store room the lower-left (about 40% of the left column),
 * and the Library the tall narrow room on the right. Every room opens onto
 * Living room 2; Bedroom 2 and the Store room do not connect directly (a door
 * there would cut through the bedroom closet / store shelf the sketch shows on
 * that wall).
 *
 * The floor sits above the ground house in world space (negative y) so its
 * walls, spots and items can never be confused with ground-floor geometry, even
 * by code that only checks x,y. Floor membership still comes from `f`.
 */
import type { HouseLayout } from './houseLayout';

/** Outer rect of floor 2 (walls included). */
export const FLOOR2_RECT = { x: 180, y: -640, width: 805, height: 580 };

/** Approved upstairs layout is in. Kept so older call sites can still ask. */
export const UPPER_FLOOR_LAYOUT_PENDING = false;

/** Stage 4 puzzle stations. The rules live in logic/escapePuzzle.ts. Floor 1 = upstairs. */
export interface PuzzleStation {
  id: 'car_table' | 'main_door_wire' | 'battery_station';
  name: string;
  /** Floor index: 0 = ground (Hriday's "floor 1"), 1 = upstairs ("floor 2"). */
  floor: 0 | 1;
  /** Interaction point in world px. */
  x: number;
  y: number;
  /** World px from the point the player centre must be within. */
  reach: number;
  /** Item slots at the station (the battery station holds four batteries). */
  slots?: number;
}

export const PUZZLE_STATIONS: readonly PuzzleStation[] = [
  // Moved from the ground-floor entrance (160,380) to the Library's top-right corner.
  { id: 'car_table', name: 'Car Table', floor: 1, x: 940, y: -616, reach: 70 },
  // The main door's wire: Living room 2, left wall, middle height.
  { id: 'main_door_wire', name: 'Main Door Wire', floor: 1, x: 472, y: -350, reach: 60 },
  // Four battery slots in the ground-floor bathroom, east wall (replaces a lock on the main door).
  { id: 'battery_station', name: 'Battery Station', floor: 0, x: 950, y: 172, reach: 60, slots: 4 },
];

export function puzzleStation(id: PuzzleStation['id']): PuzzleStation | undefined {
  return PUZZLE_STATIONS.find((s) => s.id === id);
}

export const upperFloorLayout: HouseLayout = {
  width: FLOOR2_RECT.width,
  height: FLOOR2_RECT.height,
  rooms: [
    { id: 'bedroom2', name: 'Bedroom 2', x: 180, y: -640, width: 285, height: 360, floorColor: 0x8b7355 },
    { id: 'store', name: 'Store Room', x: 180, y: -280, width: 285, height: 220, floorColor: 0x7d7468 },
    { id: 'living2', name: 'Living Room 2', x: 465, y: -640, width: 320, height: 580, floorColor: 0xa0826d },
    { id: 'library', name: 'Library', x: 785, y: -640, width: 200, height: 580, floorColor: 0x8a6a50 },
  ],
  walls: [
    // Outer shell.
    { x: 180, y: -640, width: 805, height: 10 }, // top (the stairs come up through it)
    { x: 180, y: -70, width: 805, height: 10 }, // bottom
    { x: 180, y: -640, width: 10, height: 580 }, // left
    { x: 975, y: -640, width: 10, height: 580 }, // right
    // Bedroom 2 / Store room (solid).
    { x: 190, y: -290, width: 265, height: 10 },
    // Living room 2 west wall: Bedroom 2 doorway y -590..-510, Store doorway y -245..-165.
    { x: 455, y: -630, width: 10, height: 40 },
    { x: 455, y: -510, width: 10, height: 265 },
    { x: 455, y: -165, width: 10, height: 95 },
    // Living room 2 east wall: Library doorway y -470..-390.
    { x: 785, y: -630, width: 10, height: 160 },
    { x: 785, y: -390, width: 10, height: 320 },
  ],
  doors: [],
  openings: [
    { id: 'bedroom2_door', x: 455, y: -590, width: 10, height: 80 },
    { id: 'store_door', x: 455, y: -245, width: 10, height: 80 },
    { id: 'library_door', x: 785, y: -470, width: 10, height: 80 },
  ],
  windows: [],
  hidingSpots: [
    // Bedroom 2
    {
      id: 'f2_round_table', name: 'Round Table', x: 198, y: -626, width: 40, height: 40,
      type: 'furniture', contents: [], interactRange: 60, openSurface: true,
    },
    {
      id: 'f2_plant_shelf', name: 'Plant Shelf', x: 405, y: -630, width: 46, height: 26,
      type: 'cabinet', contents: [], interactRange: 60,
    },
    {
      id: 'f2_bed', name: 'Bed', x: 345, y: -495, width: 110, height: 70,
      type: 'furniture', contents: [], interactRange: 70,
    },
    {
      id: 'f2_closet', name: 'Closet', x: 240, y: -328, width: 150, height: 38,
      type: 'closet', contents: [], interactRange: 60,
    },
    // Store room
    {
      id: 'f2_store_shelf_top', name: 'Store Shelf (top)', x: 230, y: -280, width: 190, height: 26,
      type: 'cabinet', contents: [], interactRange: 70,
    },
    {
      id: 'f2_store_shelf_bottom', name: 'Store Shelf (bottom)', x: 230, y: -96, width: 150, height: 26,
      type: 'cabinet', contents: [], interactRange: 70,
    },
    {
      id: 'f2_store_small_shelf', name: 'Small Shelf', x: 425, y: -160, width: 30, height: 36,
      type: 'cabinet', contents: [], interactRange: 60,
    },
    // Living room 2
    {
      id: 'f2_living_shelf', name: 'Small Shelf', x: 715, y: -630, width: 70, height: 16,
      type: 'cabinet', contents: [], interactRange: 60,
    },
    {
      id: 'f2_tall_shelf', name: 'Tall Shelf', x: 745, y: -330, width: 40, height: 150,
      type: 'cabinet', contents: [], interactRange: 60,
    },
    {
      id: 'f2_piano_bench', name: 'Piano Bench', x: 595, y: -146, width: 50, height: 18,
      type: 'furniture', contents: [], interactRange: 60,
    },
    // Library
    {
      id: 'f2_bookshelf', name: 'Bookshelf', x: 939, y: -420, width: 36, height: 180,
      type: 'cabinet', contents: [], interactRange: 70,
    },
    {
      id: 'f2_library_sofa', name: 'Library Sofa', x: 805, y: -120, width: 160, height: 50,
      type: 'furniture', contents: [], interactRange: 70, rotation: 270, artSize: { w: 25, h: 80 },
    },
  ],
  furniture: [
    // Decor (walkable)
    { id: 'f2_rug', name: 'Rug', x: 240, y: -490, width: 90, height: 70, blocking: false, texture: 'ph_rug' },
    { id: 'f2_carpet', name: 'Carpet', x: 540, y: -330, width: 160, height: 140, blocking: false, texture: 'ph_carpet' },
    // Decor that collides
    { id: 'f2_lamp', name: 'Lamp', x: 429, y: -523, width: 26, height: 28, blocking: true, texture: 'ph_lamp' },
    { id: 'f2_tyre', name: 'Tyre', x: 190, y: -232, width: 36, height: 36, blocking: true, texture: 'ph_tyre' },
    { id: 'f2_ladder', name: 'Ladder', x: 190, y: -182, width: 20, height: 72, blocking: true, texture: 'ph_ladder' },
    { id: 'f2_dryer', name: 'Dryer', x: 403, y: -124, width: 52, height: 54, blocking: true, texture: 'ph_dryer' },
    { id: 'f2_piano', name: 'Piano', x: 565, y: -128, width: 110, height: 58, blocking: true, texture: 'ph_piano' },
    { id: 'f2_library_table', name: 'Round Table', x: 865, y: -194, width: 40, height: 40, blocking: true, texture: 'ph_round_table' },
    { id: 'f2_clock', name: 'Grandfather clock', x: 280, y: -626, width: 28, height: 24, blocking: false, texture: 'ph_clock' },
    { id: 'f2_portrait', name: 'Portrait', x: 786, y: -620, width: 12, height: 32, blocking: false, texture: 'ph_portrait', rotation: 90 },
    { id: 'f2_urn', name: 'Urn', x: 955, y: -500, width: 20, height: 20, blocking: false, texture: 'ph_urn' },
    { id: 'f2_candelabra', name: 'Candelabra', x: 480, y: -624, width: 28, height: 20, blocking: false, texture: 'ph_candelabra' },
    { id: 'f2_sconce', name: 'Sconce', x: 190, y: -400, width: 12, height: 12, blocking: false, texture: 'ph_sconce' },
    // Stage 4 car table (moved here from the ground-floor entrance).
    { id: 'car_table', name: 'Car Table', x: 905, y: -630, width: 70, height: 28, blocking: true },
  ],
};
