/** Door art, station prompts, and the escape winner line. */
import assert from 'node:assert/strict';
import { puzzleStation } from '../data/upperFloorLayout';
import {
  carSlotPoint, doorArtFor, DOOR_ART, emptyPuzzle, escapeLine, mainDoorRect, puzzleAction, puzzlePrompt,
  type PuzzleSnapshot,
} from '../logic/escapePuzzle';

export function runEscapePuzzleTest(): void {
  console.log('Escape puzzle');
  const closed = emptyPuzzle();
  assert.equal(doorArtFor(closed), 'closed');
  assert.equal(DOOR_ART.closed, 'main_door');

  const cut: PuzzleSnapshot = { ...closed, wireCut: true };
  assert.equal(doorArtFor(cut), 'wire-cut');
  assert.equal(DOOR_ART['wire-cut'], 'main_door_wire_cut');

  const three = { ...cut, batteries: ['a', 'b', 'c', null] };
  assert.equal(doorArtFor(three), 'wire-cut', 'three batteries stay on the cut-wire art');

  const batteriesOnly: PuzzleSnapshot = { ...closed, batteries: ['a', 'b', 'c', 'd'] };
  assert.equal(doorArtFor(batteriesOnly), 'closed', 'batteries without the cut wire stay closed');

  const powered: PuzzleSnapshot = { ...cut, batteries: ['a', 'b', 'c', 'd'] };
  assert.equal(doorArtFor(powered), 'powered');
  assert.equal(DOOR_ART.powered, 'main_door_powered');

  const open: PuzzleSnapshot = {
    ...powered,
    cars: ['red', 'blue', 'violet', 'yellow'],
    doorOpen: true,
  };
  assert.equal(doorArtFor(open), 'open');
  assert.equal(DOOR_ART.open, 'main_door_open');

  const wire = puzzleStation('main_door_wire')!;
  const atWire = { x: wire.x, y: wire.y, f: wire.floor as 0 | 1 };
  const cutting = {
    pose: atWire,
    role: 'player' as const,
    phase: 'search' as const,
    held: { kind: 'wire_cutter' },
    puzzle: closed,
  };
  assert.equal(puzzleAction(cutting)?.action, 'cut-wire');
  assert.equal(puzzlePrompt(puzzleAction(cutting), false), '[E] Cut the wire');
  assert.equal(puzzlePrompt(puzzleAction(cutting), true), 'Cut the wire');
  assert.equal(puzzleAction({ ...cutting, phase: 'hiding' }), null, 'hiding has no station prompt');
  assert.equal(puzzleAction({ ...cutting, role: 'phantom' }), null, 'the Phantom has no station prompt');
  assert.equal(puzzleAction({ ...cutting, pose: { ...atWire, f: 0 } }), null, 'wrong floor');
  assert.equal(puzzleAction({ ...cutting, held: { kind: 'battery' } }), null, 'wrong item');
  assert.equal(puzzleAction({ ...cutting, phase: 'chase' })?.action, 'cut-wire', 'chase can cut the wire');

  const table = puzzleStation('car_table')!;
  for (let slot = 0; slot < 4; slot++) {
    const point = carSlotPoint(slot, table);
    assert.ok(Math.hypot(point.x - table.x, point.y - table.y) < table.reach, `car slot ${slot} sits on the table`);
  }

  const door = mainDoorRect();
  const atDoor = { x: door.x + door.width / 2, y: door.y, f: 0 as const };
  const leaving = { pose: atDoor, role: 'player' as const, phase: 'search' as const, held: null, puzzle: open };
  assert.equal(puzzleAction(leaving), null, 'search does not offer walk out');
  assert.equal(puzzleAction({ ...leaving, phase: 'chase' })?.action, 'walk-out');
  assert.equal(puzzlePrompt(puzzleAction({ ...leaving, phase: 'chase' }), false), '[E] Walk out');
  assert.equal(puzzleAction({ ...leaving, phase: 'chase', role: 'phantom' }), null);

  assert.equal(escapeLine(true, 'Asha'), 'You escaped.');
  assert.equal(escapeLine(false, 'Asha'), 'Asha escaped.');
  assert.equal(escapeLine(true, 'Asha').includes('Time is up'), false);
  assert.equal(escapeLine(false, 'Asha').includes('Time is up'), false);
  console.log('  ✓ door art, station prompts, car slots, and escape copy');
  console.log('\n✅ ESCAPE PUZZLE TEST PASSED');
}
