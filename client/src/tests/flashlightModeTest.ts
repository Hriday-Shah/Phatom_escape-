/** Flashlight mode lighting and Phantom vision (mode on or off). */
import {
  AMBIENT_LIGHT, PHANTOM_DARK_VISION_RADIUS, PHANTOM_DIM_STRENGTH, PLAYER_DIM_RADIUS, PLAYER_DIM_STRENGTH,
  darkVisionRadius, dimStrength, hasFlashlight, houseIsFullyLit, phantomHouseIsLit, survivorHouseIsLit,
} from '../config/lightConfig';

export function runFlashlightModeTest(): void {
  console.log('\n=== FLASHLIGHT MODE / LIGHTING ===');
  const t = (ok: boolean, msg: string) => { if (!ok) throw new Error(msg); };

  t(AMBIENT_LIGHT === 0, 'ambient light constant is still 0 (used when Flashlight mode is on)');
  t(darkVisionRadius('player') === PLAYER_DIM_RADIUS, 'survivor dim radius unchanged');
  t(darkVisionRadius('phantom') === PHANTOM_DARK_VISION_RADIUS, 'Phantom dark vision radius unchanged');
  t(dimStrength('player') === PLAYER_DIM_STRENGTH, 'survivor dim strength unchanged');
  t(dimStrength('phantom') === PHANTOM_DIM_STRENGTH, 'Phantom dim strength unchanged');
  t(hasFlashlight('player') === true && hasFlashlight('phantom') === false, 'only survivors can carry a flashlight');

  t(survivorHouseIsLit('player', false) === true, 'survivors are fully lit when Flashlight mode is off');
  t(survivorHouseIsLit(null, false) === true, 'unknown role is fully lit when Flashlight mode is off');
  t(survivorHouseIsLit('player', true) === false, 'survivors are not fully lit when Flashlight mode is on');
  t(survivorHouseIsLit('phantom', false) === false, 'Phantom vision is not the survivor full-light path');
  t(survivorHouseIsLit('phantom', true) === false, 'Phantom vision is unchanged when Flashlight mode is on');

  t(houseIsFullyLit('player', 'search', false) === true, 'default search: no darkness for survivors');
  t(houseIsFullyLit('player', 'chase', false) === true, 'default chase: no darkness for survivors');
  t(houseIsFullyLit('player', 'hiding', false) === true, 'default hiding: no darkness for waiting survivors');
  t(houseIsFullyLit('player', 'search', true) === false, 'Flashlight mode on restores darkness for searching survivors');
  t(houseIsFullyLit('player', 'chase', true) === false, 'Flashlight mode on restores darkness for chased survivors');

  t(phantomHouseIsLit('phantom', 'hiding') === true, 'Phantom house is lit while hiding');
  t(houseIsFullyLit('phantom', 'hiding', false) === true, 'Phantom stays fully lit in hiding when Flashlight mode is off');
  t(houseIsFullyLit('phantom', 'hiding', true) === true, 'Phantom stays fully lit in hiding when Flashlight mode is on');
  t(houseIsFullyLit('phantom', 'search', false) === false, 'Phantom dark vision in search is unchanged (mode off)');
  t(houseIsFullyLit('phantom', 'search', true) === false, 'Phantom dark vision in search is unchanged (mode on)');
  t(houseIsFullyLit('phantom', 'chase', false) === false, 'Phantom dark vision in chase is unchanged (mode off)');
  t(houseIsFullyLit('phantom', 'chase', true) === false, 'Phantom dark vision in chase is unchanged (mode on)');

  console.log('✓ default lighting has no survivor darkness; Flashlight mode on restores it; Phantom vision unchanged');
  console.log('✅ FLASHLIGHT MODE TEST PASSED');
}
