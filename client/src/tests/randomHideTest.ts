/**
 * V13 random auto-hide: core rules, tier relaxation, and unique ids.
 */
import assert from 'node:assert/strict';
import type { ItemKind, WorldItem } from '../logic/items';
import {
  ROOM_ITEM_CAP,
  autoHideAllPending,
  candidateRoomsFor,
  coreHideRuleBreaks,
  hideSpotMeta,
  kitFullyHidden,
  pendingHideSlots,
} from '../logic/randomHide';
import { HIDING_MENU_SLOTS } from '../ui/phantomHideSlots';
import { mulberry32 } from '../logic/seededRng';
import { bedroomItemCount, isBedroomSpot } from '../logic/bedroomHide';

export function runRandomHideTest(): void {
  assert.equal(ROOM_ITEM_CAP, 2);
  assert.equal(HIDING_MENU_SLOTS.length, 13);
  const spots = hideSpotMeta();
  assert.ok(spots.length > 20, 'expected many hide spots');
  assert.ok(spots.every((s) => s.roomId && s.unitId), 'every spot has room + furniture piece');

  let seq = 1;
  const alloc = (kind: ItemKind) => `hide-${kind}-${seq++}`;

  for (const seed of [1, 2, 3, 11, 77, 1001, 0xDEAD, 555_555]) {
    seq = 1;
    const items: WorldItem[] = [];
    autoHideAllPending(items, mulberry32(seed), alloc, spots);
    assert.equal(items.length, 13, `seed ${seed}`);
    assert.equal(coreHideRuleBreaks(items, spots).join('; '), '');
    assert.ok(kitFullyHidden(items));
    const key = items.find((i) => i.kind === 'room_key')!;
    assert.ok(key.spotId && !isBedroomSpot(key.spotId));
    assert.ok(bedroomItemCount(items) <= 3);
    assert.equal(new Set(items.map((i) => i.id)).size, 13);
  }

  // Pending list skips already-hidden placements and reuses held leftovers.
  const mixed: WorldItem[] = [{
    id: 'a', kind: 'stun_gun', spotId: spots.find((s) => !isBedroomSpot(s.id))!.id, x: 1, y: 1, f: 0, heldBy: null,
  }, {
    id: 'b', kind: 'room_key', spotId: null, x: 50, y: 50, f: 0, heldBy: 'p',
  }];
  const pending = pendingHideSlots(mixed);
  assert.ok(!pending.some((p) => p.kind === 'stun_gun'));
  assert.ok(pending.some((p) => p.kind === 'room_key' && p.item?.id === 'b'));
  assert.equal(pending.length, 12);

  // Tier 0 candidate rooms respect the soft room cap when a room is full.
  const fullRoomId = spots[0]!.roomId;
  const fillers: WorldItem[] = spots.filter((s) => s.roomId === fullRoomId).slice(0, ROOM_ITEM_CAP).map((s, i) => ({
    id: `f${i}`, kind: 'battery' as const, variant: String(i + 1), spotId: s.id,
    x: s.x, y: s.y, f: 0, heldBy: null,
  }));
  const tier0 = candidateRoomsFor('wire_cutter', fillers, spots, 0);
  assert.ok(!tier0.includes(fullRoomId) || fillers.length < ROOM_ITEM_CAP);
  const tier2 = candidateRoomsFor('wire_cutter', fillers, spots, 2);
  assert.ok(tier2.length >= tier0.length);

  console.log('  ✓ V13 random auto-hide core rules + multi-seed fuzz');
}
