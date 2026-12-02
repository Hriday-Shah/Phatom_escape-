/** Player pickup: open-drawer taps must not close before contents arrive; server reach is forgiving. */
import assert from 'node:assert/strict';
import { resolveOpenSpotTap } from '../logic/spotPickup';
import { ITEM_SERVER_REACH, NEAR_ITEM, itemReachableFrom, ItemRound } from '../logic/itemRound';

export function runPickupTest(): void {
  console.log('Player pickup');
  assert.equal(resolveOpenSpotTap({ pickedUp: true, hasItem: true, pending: false }), 'done');
  assert.equal(resolveOpenSpotTap({ pickedUp: false, hasItem: false, pending: true }), 'wait', 'do not close while contents are in flight');
  assert.equal(resolveOpenSpotTap({ pickedUp: false, hasItem: true, pending: false }), 'wait', 'do not close when the item is visible but pickup failed');
  assert.equal(resolveOpenSpotTap({ pickedUp: false, hasItem: false, pending: false }), 'close', 'an empty drawer may close');

  assert.ok(ITEM_SERVER_REACH > NEAR_ITEM, 'server pick-up reach has lag tolerance');
  const pose = { x: 0, y: 0, f: 0 };
  const floor = { x: NEAR_ITEM + 10, y: 0, f: 0 };
  assert.equal(itemReachableFrom(pose, floor, NEAR_ITEM), false, 'nominal reach misses a slightly lagged pose');
  assert.equal(itemReachableFrom(pose, floor, ITEM_SERVER_REACH), true, 'server reach still accepts it');
  assert.equal(itemReachableFrom(pose, { x: ITEM_SERVER_REACH + 8, y: 0, f: 0 }, ITEM_SERVER_REACH), false);

  const round = ItemRound.fromSeed('pickup-regression');
  const item: (typeof round.items)[0] = { id: 'floor-bat', kind: 'battery', variant: '1', x: NEAR_ITEM + 10, y: 0, f: 0, spotId: null, heldBy: null };
  round.items.push(item);
  assert.equal(round.pickup('p1', item.id, pose, [], NEAR_ITEM).error, 'too-far');
  assert.equal(round.pickup('p1', item.id, pose, [], ITEM_SERVER_REACH).ok, true);
  console.log('  ✓ open-drawer taps wait for contents; lagged floor pick-up is accepted');
}
