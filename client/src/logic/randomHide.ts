/**
 * V13 random auto-hide: place every missing hide-menu item when hiding ends early
 * (timer or last Phantom gone). Core bedroom / one-per-spot rules never relax;
 * furniture-piece, room-cap, and toy-car rules relax in tiers.
 */
import { ALL_HIDING_SPOTS } from '../data/allSpots';
import { houseLayout } from '../data/houseLayout';
import { upperFloorLayout } from '../data/upperFloorLayout';
import { HIDING_MENU_SLOTS, type HideMenuSlot } from '../ui/phantomHideSlots';
import { bedroomHideError, isBedroomItem } from './bedroomHide';
import { spotFloor } from './floorMovement';
import { hideInstances, isHiddenPlacement } from './hidePlacement';
import type { ItemKind, WorldItem } from './items';
import { buildInteractables } from './spotTargeting';

/** Soft cap: prefer rooms with fewer than this many items (tier 0–1). */
export const ROOM_ITEM_CAP = 2;

export type SpotMeta = {
  id: string;
  unitId: string;
  roomId: string;
  x: number;
  y: number;
  width: number;
  height: number;
};

type RoomRect = { id: string; x: number; y: number; width: number; height: number };

const ALL_ROOMS: readonly RoomRect[] = [
  ...houseLayout.rooms.map((r) => ({ id: r.id, x: r.x, y: r.y, width: r.width, height: r.height })),
  ...upperFloorLayout.rooms.map((r) => ({ id: r.id, x: r.x, y: r.y, width: r.width, height: r.height })),
];

function roomContaining(cx: number, cy: number): string {
  for (const r of ALL_ROOMS) {
    if (cx >= r.x && cx < r.x + r.width && cy >= r.y && cy < r.y + r.height) return r.id;
  }
  // Spots on a doorway / wall seam: nearest room centre.
  let best = ALL_ROOMS[0]?.id ?? 'unknown';
  let bestD = Infinity;
  for (const r of ALL_ROOMS) {
    const d = Math.hypot(cx - (r.x + r.width / 2), cy - (r.y + r.height / 2));
    if (d < bestD) { bestD = d; best = r.id; }
  }
  return best;
}

/** All interactable spots with furniture-piece (unit) and room ids. */
export function hideSpotMeta(): SpotMeta[] {
  return buildInteractables([...ALL_HIDING_SPOTS]).map((s) => {
    const cx = s.x + s.width / 2;
    const cy = s.y + s.height / 2;
    return {
      id: s.id,
      unitId: s.unitId,
      roomId: roomContaining(cx, cy),
      x: s.x,
      y: s.y,
      width: s.width,
      height: s.height,
    };
  });
}

function shuffleInPlace<T>(arr: T[], rng: () => number): void {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.min(i, Math.floor(Math.max(0, rng()) * (i + 1)));
    const tmp = arr[i]!;
    arr[i] = arr[j]!;
    arr[j] = tmp;
  }
}

function pickIndex(rng: () => number, n: number): number {
  if (n <= 1) return 0;
  return Math.min(n - 1, Math.floor(Math.max(0, rng()) * n));
}

/** An item that still needs a legal hide spot (held, origin leftover, or missing). */
export type PendingHide = {
  kind: ItemKind;
  variant?: string;
  /** Existing world row to reuse, if any. */
  item?: WorldItem;
};

/**
 * Build the pending list for the 13 hide-menu slots: reuse unhidden/held rows,
 * create nothing for already-hidden placements, never touch paper_code.
 */
export function pendingHideSlots(items: readonly WorldItem[]): PendingHide[] {
  const pending: PendingHide[] = [];
  for (const slot of HIDING_MENU_SLOTS) {
    const existing = hideInstances(slot.kind, slot.variant, items);
    const hidden = existing.find(isHiddenPlacement);
    if (hidden) continue;
    const reuse = existing[0] as WorldItem | undefined;
    pending.push({ kind: slot.kind, variant: slot.variant, item: reuse });
  }
  return pending;
}

/** True when every hide-menu slot has a unique hidden placement. */
export function kitFullyHidden(items: readonly WorldItem[]): boolean {
  return HIDING_MENU_SLOTS.every((s) =>
    hideInstances(s.kind, s.variant, items).some(isHiddenPlacement),
  );
}

function roomItemCount(items: readonly WorldItem[], roomId: string, spots: readonly SpotMeta[]): number {
  let n = 0;
  for (const item of items) {
    if (item.heldBy) continue;
    if (item.spotId) {
      const spot = spots.find((s) => s.id === item.spotId);
      if (spot?.roomId === roomId) n++;
      continue;
    }
    if ((item.x ?? 0) === 0 && (item.y ?? 0) === 0) continue;
    if (roomContaining(item.x, item.y) === roomId) n++;
  }
  return n;
}

function pieceHasItem(items: readonly WorldItem[], unitId: string, spots: readonly SpotMeta[]): boolean {
  for (const item of items) {
    if (!item.spotId || item.heldBy) continue;
    const spot = spots.find((s) => s.id === item.spotId);
    if (spot?.unitId === unitId) return true;
  }
  return false;
}

function roomHasToyCar(items: readonly WorldItem[], roomId: string, spots: readonly SpotMeta[]): boolean {
  for (const item of items) {
    if (item.kind !== 'toy_car' || item.heldBy) continue;
    if (item.spotId) {
      const spot = spots.find((s) => s.id === item.spotId);
      if (spot?.roomId === roomId) return true;
      continue;
    }
    if ((item.x ?? 0) === 0 && (item.y ?? 0) === 0) continue;
    if (roomContaining(item.x, item.y) === roomId) return true;
  }
  return false;
}

function takenSpots(items: readonly WorldItem[]): Set<string> {
  return new Set(items.filter((i) => i.spotId && !i.heldBy).map((i) => i.spotId as string));
}

/**
 * Legal empty spots in `roomId` for this kind under the given relaxation tier.
 * tier 0: empty furniture piece + (toy_car → no other car in room) + room < cap
 * tier 1: relax furniture-piece
 * tier 2: also relax room cap
 * tier 3: also relax toy-car
 * Core (never relaxed): empty spot, bedroom key/limit.
 */
export function candidateSpotsFor(
  kind: ItemKind,
  roomId: string,
  items: readonly WorldItem[],
  spots: readonly SpotMeta[],
  tier: number,
): SpotMeta[] {
  const taken = takenSpots(items);
  const enforcePiece = tier < 1;
  const enforceCap = tier < 2;
  const enforceToy = tier < 3;
  if (enforceCap && roomItemCount(items, roomId, spots) >= ROOM_ITEM_CAP) return [];
  if (enforceToy && kind === 'toy_car' && roomHasToyCar(items, roomId, spots)) return [];
  const out: SpotMeta[] = [];
  for (const spot of spots) {
    if (spot.roomId !== roomId) continue;
    if (taken.has(spot.id)) continue;
    if (enforcePiece && pieceHasItem(items, spot.unitId, spots)) continue;
    if (bedroomHideError(kind, spot.id, items)) continue;
    out.push(spot);
  }
  return out;
}

/** Rooms that currently have at least one legal candidate spot at this tier. */
export function candidateRoomsFor(
  kind: ItemKind,
  items: readonly WorldItem[],
  spots: readonly SpotMeta[],
  tier: number,
): string[] {
  const rooms = new Set(spots.map((s) => s.roomId));
  const out: string[] = [];
  for (const roomId of rooms) {
    if (candidateSpotsFor(kind, roomId, items, spots, tier).length) out.push(roomId);
  }
  return out;
}

export type AllocId = (kind: ItemKind) => string;

function placeIntoSpot(item: WorldItem, spot: SpotMeta): void {
  item.spotId = spot.id;
  item.x = spot.x + spot.width / 2;
  item.y = spot.y + spot.height / 2;
  item.heldBy = null;
  item.f = spotFloor(spot.id);
}

/**
 * Ensure every hide-menu item exists and is legally placed (V13). Mutates `items`.
 * Creates missing rows via `allocId`. Reuses held / origin leftovers.
 */
export function autoHideAllPending(
  items: WorldItem[],
  rng: () => number,
  allocId: AllocId,
  spots: SpotMeta[] = hideSpotMeta(),
): WorldItem[] {
  const pending = pendingHideSlots(items);
  shuffleInPlace(pending, rng);

  for (const p of pending) {
    let item = p.item;
    if (!item) {
      item = {
        id: allocId(p.kind),
        kind: p.kind,
        variant: p.variant,
        spotId: null,
        x: 0,
        y: 0,
        f: 0,
        heldBy: null,
      };
      items.push(item);
    }

    let placed = false;
    for (let tier = 0; tier <= 3 && !placed; tier++) {
      const rooms = candidateRoomsFor(p.kind, items, spots, tier);
      if (!rooms.length) continue;
      shuffleInPlace(rooms, rng);
      const roomId = rooms[pickIndex(rng, rooms.length)]!;
      const cands = candidateSpotsFor(p.kind, roomId, items, spots, tier);
      if (!cands.length) continue;
      shuffleInPlace(cands, rng);
      placeIntoSpot(item, cands[pickIndex(rng, cands.length)]!);
      placed = true;
    }

    // Absolute fallback: any legal empty spot (core rules only). Should be rare.
    if (!placed) {
      const taken = takenSpots(items);
      const free = spots.filter((s) => !taken.has(s.id) && !bedroomHideError(p.kind, s.id, items));
      if (free.length) {
        shuffleInPlace(free, rng);
        placeIntoSpot(item, free[pickIndex(rng, free.length)]!);
      }
    }
  }
  return items;
}

/** Core-rule audit for fuzz tests. */
export function coreHideRuleBreaks(items: readonly WorldItem[], spots: readonly SpotMeta[] = hideSpotMeta()): string[] {
  const breaks: string[] = [];
  const bySpot = new Map<string, string[]>();
  for (const item of items) {
    if (!item.spotId || item.heldBy) continue;
    const list = bySpot.get(item.spotId) ?? [];
    list.push(item.id);
    bySpot.set(item.spotId, list);
  }
  for (const [spotId, ids] of bySpot) {
    if (ids.length > 1) breaks.push(`multi-item spot ${spotId}: ${ids.join(',')}`);
  }
  const bedroom = items.filter(isBedroomItem);
  if (bedroom.length > 3) breaks.push(`bedroom count ${bedroom.length}`);
  for (const item of bedroom) {
    if (item.kind === 'room_key') breaks.push(`room_key in bedroom (${item.spotId ?? 'floor'})`);
  }
  for (const slot of HIDING_MENU_SLOTS as readonly HideMenuSlot[]) {
    const found = hideInstances(slot.kind, slot.variant, items).filter(isHiddenPlacement);
    if (found.length !== 1) breaks.push(`slot ${slot.slotId} hidden count=${found.length}`);
  }
  const ids = items.map((i) => i.id);
  if (new Set(ids).size !== ids.length) breaks.push('duplicate item ids');
  void spots;
  return breaks;
}
