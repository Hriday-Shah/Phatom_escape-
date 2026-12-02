/**
 * Stage 4 escape puzzle. Stations come from upperFloorLayout (id, floor, x, y,
 * reach, slots). The main door rect comes from houseLayout. Room code asks
 * these helpers instead of embedding coordinates.
 */
import { houseLayout } from '../data/houseLayout';
import { normaliseFloor } from '../data/houseFloors';
import { puzzleStation, PUZZLE_STATIONS, type PuzzleStation } from '../data/upperFloorLayout';
import type { EscapeCode } from './escapeCode';
import { TOY_CAR_COLOURS, type ToyCarColour } from './items';

export type DoorArt = 'closed' | 'wire-cut' | 'powered' | 'open';

/** Approved door sprites, in the order the lock actually opens. */
export const DOOR_ART: Record<DoorArt, string> = {
  closed: 'main_door',
  'wire-cut': 'main_door_wire_cut',
  powered: 'main_door_powered',
  open: 'main_door_open',
};

export interface PuzzleSnapshot {
  wireCut: boolean;
  /** Item id in each battery slot, or null. Length is the station's slot count. */
  batteries: (string | null)[];
  /** Toy-car colour in each table slot, or null. */
  cars: (ToyCarColour | null)[];
  doorOpen: boolean;
}

export type PuzzleOp =
  | { action: 'cut-wire' }
  | { action: 'battery'; op: 'insert' | 'remove'; slot: number }
  | { action: 'car'; op: 'place' | 'remove'; slot: number }
  | { action: 'walk-out' };

export const CAR_SLOTS = 4;
/** How close a player must be to the main door to walk out. */
export const DOOR_REACH = 60;

export function batterySlotCount(): number {
  return puzzleStation('battery_station')?.slots ?? CAR_SLOTS;
}

export function emptyPuzzle(): PuzzleSnapshot {
  return {
    wireCut: false,
    batteries: Array.from({ length: batterySlotCount() }, () => null),
    cars: Array.from({ length: CAR_SLOTS }, () => null),
    doorOpen: false,
  };
}

export function isToyColour(value: string | undefined): value is ToyCarColour {
  return !!value && (TOY_CAR_COLOURS as readonly string[]).includes(value);
}

export function carsMatchCode(cars: readonly (ToyCarColour | null)[], code: readonly ToyCarColour[]): boolean {
  return cars.length === code.length && cars.every((c, i) => c === code[i]);
}

/** Closed, wire cut, powered (wire cut and every battery in), then open. */
/** Toast when a player tries the sealed main door before the puzzle is finished. */
export function mainDoorBlockedMessage(puzzle: Pick<PuzzleSnapshot, 'wireCut' | 'batteries' | 'cars' | 'doorOpen'>): string {
  if (puzzle.doorOpen) return 'The main door is open.';
  const missing: string[] = [];
  if (!puzzle.wireCut) missing.push('cut the wire');
  if (!puzzle.batteries.length || puzzle.batteries.some((s) => s == null)) missing.push('insert all four batteries');
  if (!puzzle.cars.length || puzzle.cars.some((c) => c == null)) missing.push('place the toy cars in code order');
  if (!missing.length) return 'The main door will not open yet. Finish the last escape task.';
  return `The main door will not open yet. Still to do: ${missing.join('; ')}.`;
}

export function doorArtFor(puzzle: Pick<PuzzleSnapshot, 'wireCut' | 'batteries' | 'doorOpen'>): DoorArt {
  if (puzzle.doorOpen) return 'open';
  const full = puzzle.batteries.length > 0 && puzzle.batteries.every((slot) => slot != null);
  if (puzzle.wireCut && full) return 'powered';
  if (puzzle.wireCut) return 'wire-cut';
  return 'closed';
}

export function stationRangeError(
  pose: { x: number; y: number; f?: number },
  station: PuzzleStation,
): 'wrong-floor' | 'too-far' | null {
  if (normaliseFloor(pose.f) !== station.floor) return 'wrong-floor';
  if (Math.hypot(pose.x - station.x, pose.y - station.y) > station.reach) return 'too-far';
  return null;
}

export function stationAt(pose: { x: number; y: number; f?: number }): PuzzleStation | null {
  for (const station of PUZZLE_STATIONS) {
    if (!stationRangeError(pose, station)) return station;
  }
  return null;
}

export function mainDoorRect(): { x: number; y: number; width: number; height: number } {
  const door = houseLayout.doors.find((d) => d.id === 'main_door');
  if (!door) return { x: 290, y: 484, width: 90, height: 14 };
  return { x: door.x, y: door.y, width: door.width, height: door.height };
}

/** South edge of the main door: past this, on the ground floor, the player has left. */
export function doorThresholdY(): number {
  const door = mainDoorRect();
  return door.y + door.height;
}

export function nearMainDoor(pose: { x: number; y: number; f?: number }, reach = DOOR_REACH): boolean {
  if (normaliseFloor(pose.f) !== 0) return false;
  const door = mainDoorRect();
  const dx = Math.max(door.x - pose.x, 0, pose.x - (door.x + door.width));
  const dy = Math.max(door.y - pose.y, 0, pose.y - (door.y + door.height));
  return Math.hypot(dx, dy) <= reach;
}

export function outsideMainDoor(pose: { x: number; y: number; f?: number }): boolean {
  const door = mainDoorRect();
  const pad = 12;
  return normaliseFloor(pose.f) === 0
    && pose.y > doorThresholdY()
    && pose.x >= door.x - pad
    && pose.x <= door.x + door.width + pad;
}

/**
 * True when this step's segment crosses the open doorway from inside the house
 * to the outside. Both poses must be on the ground floor.
 */
export function crossedMainDoor(
  prev: { x: number; y: number; f?: number },
  next: { x: number; y: number; f?: number },
): boolean {
  if (normaliseFloor(prev.f) !== 0 || normaliseFloor(next.f) !== 0) return false;
  const edge = doorThresholdY();
  if (!(prev.y <= edge && next.y > edge)) return false;
  const dy = next.y - prev.y;
  const t = dy === 0 ? 0 : (edge - prev.y) / dy;
  const x = prev.x + (next.x - prev.x) * t;
  const door = mainDoorRect();
  const pad = 12;
  return x >= door.x - pad && x <= door.x + door.width + pad;
}

/** A step just outside the doorway, kept inside the door's x span. */
export function exitPose(from: { x: number }): { x: number; y: number } {
  const door = mainDoorRect();
  const x = Math.min(door.x + door.width - 8, Math.max(door.x + 8, from.x));
  return { x, y: doorThresholdY() + 20 };
}

/** Centres of the four car slots, spaced across the station point. */
export function carSlotPoint(slot: number, station: PuzzleStation | undefined = puzzleStation('car_table')): { x: number; y: number } {
  const pitch = 16;
  return {
    x: (station?.x ?? 0) + (slot - (CAR_SLOTS - 1) / 2) * pitch,
    y: station?.y ?? 0,
  };
}

/**
 * Centres of the battery grooves. ph_battery_station is an 8×20 placeholder
 * drawn at 2× with its origin in the middle; the four grooves start 2px down.
 */
export function batterySlotPoint(slot: number, station: PuzzleStation | undefined = puzzleStation('battery_station')): { x: number; y: number } {
  const artCenter = 10;
  const groove = 3.5 + slot * 4;
  return {
    x: station?.x ?? 0,
    y: (station?.y ?? 0) + (groove - artCenter) * 2,
  };
}

export function firstEmpty(slots: readonly unknown[]): number {
  return slots.findIndex((slot) => slot == null);
}

export function lastFilled(slots: readonly unknown[]): number {
  for (let i = slots.length - 1; i >= 0; i--) if (slots[i] != null) return i;
  return -1;
}

export function puzzleReady(puzzle: PuzzleSnapshot, code: EscapeCode | readonly ToyCarColour[] | null | undefined): boolean {
  if (!code) return false;
  return puzzle.wireCut
    && puzzle.batteries.length > 0
    && puzzle.batteries.every((slot) => slot != null)
    && carsMatchCode(puzzle.cars, code);
}

/**
 * What Interact does at a station or the open main door. Null when this pose
 * has nothing to do (wrong role, hiding, too far, wrong item, or the door is
 * already open and the pieces are locked in).
 */
export function puzzleAction(input: {
  pose: { x: number; y: number; f?: number };
  role: 'phantom' | 'player' | null;
  phase: 'hiding' | 'search' | 'chase' | 'ended' | null;
  held: { kind: string; variant?: string } | null;
  puzzle: PuzzleSnapshot;
}): PuzzleOp | null {
  if (input.role !== 'player') return null;
  if (input.phase !== 'search' && input.phase !== 'chase') return null;
  const station = stationAt(input.pose);
  if (station && !input.puzzle.doorOpen) {
    if (station.id === 'main_door_wire' && !input.puzzle.wireCut && input.held?.kind === 'wire_cutter') {
      return { action: 'cut-wire' };
    }
    if (station.id === 'battery_station') {
      if (input.held?.kind === 'battery') {
        const slot = firstEmpty(input.puzzle.batteries);
        if (slot >= 0) return { action: 'battery', op: 'insert', slot };
      } else if (!input.held) {
        const slot = lastFilled(input.puzzle.batteries);
        if (slot >= 0) return { action: 'battery', op: 'remove', slot };
      }
    }
    if (station.id === 'car_table') {
      if (input.held?.kind === 'toy_car' && isToyColour(input.held.variant) && !input.puzzle.cars.includes(input.held.variant)) {
        const slot = firstEmpty(input.puzzle.cars);
        if (slot >= 0) return { action: 'car', op: 'place', slot };
      } else if (!input.held) {
        const slot = lastFilled(input.puzzle.cars);
        if (slot >= 0) return { action: 'car', op: 'remove', slot };
      }
    }
  }
  if (input.phase === 'chase' && input.puzzle.doorOpen && nearMainDoor(input.pose)) {
    return { action: 'walk-out' };
  }
  return null;
}

const PROMPT: Record<PuzzleOp['action'], string> = {
  'cut-wire': 'Cut the wire',
  battery: 'Insert battery',
  car: 'Place car',
  'walk-out': 'Walk out',
};

export function puzzlePrompt(op: PuzzleOp | null, touch: boolean): string | null {
  if (!op) return null;
  const label = op.action === 'battery'
    ? (op.op === 'remove' ? 'Take battery' : 'Insert battery')
    : op.action === 'car'
      ? (op.op === 'remove' ? 'Take car' : 'Place car')
      : PROMPT[op.action];
  return touch ? label : `[E] ${label}`;
}

/** Winner copy. An escape never uses the "time is up" line. */
export function escapeLine(isSelf: boolean, name: string): string {
  const who = name.trim() || 'A player';
  return isSelf ? 'You escaped.' : `${who} escaped.`;
}
