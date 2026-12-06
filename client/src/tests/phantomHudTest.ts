/**
 * Phantom hiding menu: 13 slots, cars/batteries expanded, error strings, icons on disk.
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import {
  HIDING_MENU_SLOTS,
  hidePlacementErrorMessage,
  hideSlotTaken,
  itemIconSrc,
  remainingHideSlots,
} from '../ui/phantomHideItems';
import { BEDROOM_KEY_ERROR, BEDROOM_LIMIT_ERROR } from '../logic/bedroomHide';
import type { WorldItem } from '../logic/items';
import { codeIsUnique, cycleCodeSlot } from '../logic/escapeCode';
import { phantomButtonState, shellHud } from '../logic/phantomControls';

const t = (ok: boolean, msg: string) => { if (!ok) throw new Error(msg); };

t(HIDING_MENU_SLOTS.length === 13, '13 hideable menu slots');
t(HIDING_MENU_SLOTS.filter((s) => s.kind === 'toy_car').length === 4, 'four toy cars');
t(HIDING_MENU_SLOTS.filter((s) => s.kind === 'battery').length === 4, 'four batteries');
t(HIDING_MENU_SLOTS.some((s) => s.kind === 'game_controller'), 'controller is in the menu');
t(!HIDING_MENU_SLOTS.some((s) => s.kind === 'paper_code'), 'paper code is not hidden');

for (const slot of HIDING_MENU_SLOTS) {
  const disk = join(process.cwd(), 'public', 'assets', 'items', `${slot.artKey}.png`);
  t(existsSync(disk), `menu icon on disk for ${slot.slotId} (${slot.artKey}.png)`);
  t(itemIconSrc(slot.artKey).includes(`items/${slot.artKey}.png`), `menu icon URL for ${slot.slotId}`);
}

const placedCar: WorldItem = {
  id: 'c1', kind: 'toy_car', variant: 'red', spotId: 'sofa_d1', x: 0, y: 0, f: 0, heldBy: null,
};
t(hideSlotTaken(HIDING_MENU_SLOTS.find((s) => s.slotId === 'toy_car:red')!, [placedCar]), 'red car leaves menu');
t(!hideSlotTaken(HIDING_MENU_SLOTS.find((s) => s.slotId === 'toy_car:blue')!, [placedCar]), 'blue car still listed');
t(remainingHideSlots([placedCar]).length === 12, 'one car hidden removes one row');

t(hidePlacementErrorMessage('already-hidden').includes('already'), 'already-hidden message');
t(hidePlacementErrorMessage(BEDROOM_LIMIT_ERROR) === BEDROOM_LIMIT_ERROR, 'bedroom limit passthrough');
t(hidePlacementErrorMessage(BEDROOM_KEY_ERROR) === BEDROOM_KEY_ERROR, 'bedroom key passthrough');

const cycled = cycleCodeSlot(['red', 'blue', 'violet', 'yellow'], 0);
t(cycled[0] === 'blue' && cycled[1] === 'blue', 'tap slot 0 changes only that colour');
t(!codeIsUnique(cycled), 'a draft may repeat a colour until Confirm');
t(codeIsUnique(['yellow', 'red', 'blue', 'violet']), 'a permutation is unique');


const hiding = shellHud('phantom', 'hiding');
t(phantomButtonState('hiding').catch === false && phantomButtonState('hiding').place === true, 'Catch off in hiding');
t(phantomButtonState('search').catch === false && phantomButtonState('search').drop === true, 'Catch off in search');
t(phantomButtonState('chase').catch === true && phantomButtonState('chase').place === false, 'Place/Drop off in chase');
t(hiding.flashlight === false, 'Phantom has no Light button in hiding');
t(hiding.labels === 'phantom', 'Phantom uses Place/Drop/Catch labels');
t(hiding.visible.shoot === false && hiding.visible.sprint === false, 'no Shoot or Sprint on the Phantom HUD');
t(hiding.visible.interact && hiding.visible.drop && hiding.visible.sneak, 'Place, Drop and Catch stay on the shell');
t(hiding.enabled.interact && hiding.enabled.drop && hiding.enabled.sneak === false, 'Catch is off during hiding');
t(shellHud('phantom', 'search').flashlight === false && shellHud('phantom', 'search').enabled.sneak === false, 'Catch still off in search');
t(shellHud('phantom', 'chase', { catch: true }).enabled.sneak && !shellHud('phantom', 'chase').enabled.interact && !shellHud('phantom', 'chase').enabled.drop, 'Catch only in chase');
t(shellHud('phantom', 'chase').enabled.sneak, 'Catch can be tapped throughout chase');
t(!shellHud('phantom', 'hiding').enabled.sneak && !shellHud('phantom', 'search').enabled.sneak, 'Catch stays off until chase');
t(!shellHud('phantom', 'search', { catch: true }).enabled.sneak, 'a stale in-range hint never enables Catch outside chase');
t(!shellHud('player', 'chase').enabled.shoot && shellHud('player', 'chase', { shoot: true }).enabled.shoot, 'Shoot only with a ready, loaded gun');
t(shellHud('phantom', null).flashlight === false, 'no Light button before a phase');
t(shellHud(null, 'chase').flashlight === false, 'no Light button until the role is known');
t(shellHud('player', 'hiding').flashlight === false, 'waiting players have no Light button');
t(shellHud('player', 'search').flashlight === false, 'searching players have no Light toggle when Flashlight mode is off');
t(shellHud('player', 'chase').flashlight === false, 'chased players have no Light toggle when Flashlight mode is off');
t(shellHud('player', 'search', {}, true).flashlight === true, 'searching players get the Light toggle when Flashlight mode is on');
t(shellHud('player', 'chase', {}, true).flashlight === true, 'chased players keep the Light toggle when Flashlight mode is on');
t(shellHud('phantom', 'search', {}, true).flashlight === false, 'Phantom has no Light button even when Flashlight mode is on');
t(shellHud('player', 'hiding', {}, true).flashlight === false, 'waiting players have no Light button when Flashlight mode is on');
t(shellHud('player', 'search').labels === 'player', 'players keep Use/Shoot/Sprint labels');
t(shellHud('player', 'search').visible.sprint && !shellHud('player', 'search').visible.sneak && !shellHud('player', 'search').enabled.sneak, 'player sneak is gone; sprint stays');

export function runPhantomHudTest(): void {
  console.log('✓ phantomHud tests passed');
}