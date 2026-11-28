/**
 * Interest and minimap rules (stage 3). A hidden x,y must not survive in the
 * wire payload or in the pose map a phone keeps. Bearings are a sector, not a
 * point on the map.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { LIGHT_MASK_RADIUS, PLAYER_DIM_RADIUS } from '../config/lightConfig';
import { FLOOR_GROUND, FLOOR_UPPER } from '../data/houseFloors';
import {
  authoritativePoseMap, bearingSector, filterIncomingPoses, liveMessages, messageLeaksPoint,
  minimapWire, mayShareExactPose, posesForViewer, readBearings, teammateBearings, type InterestActor, type InterestPhase, type WirePose,
} from '../logic/interest';
import {
  allMinimapFurniture, allMinimapWalls, arrowAnchor, facingAngle, floorToMinimap, MINIMAP_WINDOW, minimapFurniture, minimapShowsFullPlan, minimapWalls, pushReveal, revealCovers, silhouettesInWindow, windowToMinimap,
} from '../logic/minimap';
import { minimapBox } from '../ui/shellLayout';
import { computeShellLayout } from '../ui/shellLayout';

const chase: InterestPhase = {
  phase: 'chase',
  roles: [
    { id: 'me', role: 'player' },
    { id: 'mate', role: 'player' },
    { id: 'ph', role: 'phantom' },
    { id: 'up', role: 'player' },
  ],
};

const me: InterestActor = { id: 'me', role: 'player', x: 400, y: 400, f: FLOOR_GROUND, d: 2, m: 0 };
const mate: InterestActor = { id: 'mate', role: 'player', x: 440, y: 420, f: FLOOR_GROUND, d: 2, m: 1 };
const phantom: InterestActor = { id: 'ph', role: 'phantom', x: 408.5, y: 401.5, f: FLOOR_GROUND, d: 0, m: 0 };
const phantomFar: InterestActor = { id: 'ph', role: 'phantom', x: 900.5, y: 100.5, f: FLOOR_GROUND, d: 0, m: 0 };
const upstairs: InterestActor = { id: 'up', role: 'player', x: 420, y: 380, f: FLOOR_UPPER, d: 0, m: 0 };
const far: InterestActor = { id: 'mate', role: 'player', x: 900.5, y: 700.5, f: FLOOR_GROUND, d: 1, m: 1, l: 0 };

export function runInterestTest(): void {
  console.log('Interest and minimap');
  const manifest = JSON.parse(readFileSync(join(process.cwd(), 'public/assets/manifest.json'), 'utf8'));
  const mask = manifest.assets.find((a: { key: string }) => a.key === 'fx_light_mask');
  assert.equal(mask.worldSize[0] / 2, LIGHT_MASK_RADIUS, 'server light radius matches the approved mask');

  const actors = [me, mate, phantom, upstairs];
  const visible = posesForViewer(me, actors, 'chase');
  assert.ok(visible.some((row) => row[0] === 'mate' && row[1] === 440 && row[2] === 420), 'teammate in the light is included');
  assert.ok(visible.some((row) => row[0] === 'ph'), 'a close Phantom is in the snapshot');
  assert.equal(visible.some((row) => row[0] === 'up'), false, 'a cross-floor pose is omitted');
  assert.equal(posesForViewer(me, [me, phantomFar], 'chase').some((row) => row[0] === 'ph'), false, 'a far Phantom is omitted');
  assert.equal(posesForViewer(me, actors, 'search').some((row) => row[0] === 'ph'), false, 'search never includes a Phantom pose');

  const bearings = teammateBearings(me, actors, 'chase');
  assert.ok(bearings.some((row) => row[0] === 'mate'));
  assert.equal(bearings.some((row) => row[0] === 'ph'), false, 'never an arrow toward a Phantom');
  assert.equal(bearings.some((row) => row[0] === 'up'), false, 'no arrow to another floor');
  assert.deepEqual(teammateBearings({ ...me, role: 'phantom' }, actors, 'chase'), [], 'a Phantom gets no arrows');

  // The live messages a phone would receive once the teammate has left the light.
  const still = posesForViewer(me, [me, far, phantomFar, upstairs], 'chase');
  const wire = liveMessages(still, ['mate'], teammateBearings(me, [me, far, phantomFar, upstairs], 'chase'));
  assert.equal(wire.poses.p.some((row) => row[0] === 'mate'), false);
  assert.deepEqual(wire.poses.drop, ['mate']);
  assert.equal(messageLeaksPoint(wire, phantomFar.x, phantomFar.y), false, 'a far Phantom x,y must not be sent');
  assert.equal(messageLeaksPoint(wire, upstairs.x, upstairs.y), false, 'cross-floor x,y must not be sent');
  assert.equal(messageLeaksPoint(wire, far.x, far.y), false, 'a hidden teammate x,y must not be sent');
  assert.equal(wire.map.b.some((row) => row[0] === 'mate'), true, 'the bearing remains without coordinates');
  for (const row of wire.map.b) assert.equal(row.length, 2);
  assert.equal(JSON.stringify(wire.map).includes('"x"'), false);
  assert.equal(Object.keys(minimapWire(bearings)).join(), 'b');

  // A bad payload that tacks coordinates onto a bearing must not be remembered.
  const leaked = readBearings({ b: [['mate', 2, far.x, far.y], ['ph', 1], ['nope', 1.5]] });
  assert.deepEqual(leaked, [['mate', 2], ['ph', 1]], 'only id and sector are kept');
  assert.equal(leaked.every((row) => row.length === 2), true);
  assert.equal(messageLeaksPoint(leaked, far.x, far.y), false, 'minimap memory drops hidden coordinates');

  const phase = chase;
  const raw = [
    [me.id, me.x, me.y, 2, 0, 0],
    [phantomFar.id, phantomFar.x, phantomFar.y, 0, 0, 0],
    [upstairs.id, upstairs.x, upstairs.y, 0, 0, 1],
    [far.id, far.x, far.y, 1, 1, 0, 0, 180],
    [mate.id, mate.x, mate.y, 2, 1, 0],
  ] as const;
  const kept = filterIncomingPoses(raw, 'me', phase);
  assert.equal(messageLeaksPoint(kept, phantomFar.x, phantomFar.y), false);
  assert.equal(messageLeaksPoint(kept, upstairs.x, upstairs.y), false);
  assert.equal(messageLeaksPoint(kept, far.x, far.y), false);
  assert.ok(kept.some((row) => row[0] === 'mate'));

  const prev = new Map(raw.map((row) => [row[0], [row[0], row[1], row[2], row[3], row[4], row[5], 1, 0] as WirePose]));
  const next = authoritativePoseMap(prev, { p: kept, drop: [] }, 'me', phase);
  assert.equal(next.has('ph'), false);
  assert.equal(next.has('up'), false);
  assert.equal(next.has('mate'), true);
  assert.equal(messageLeaksPoint([...next.values()], phantom.x, phantom.y), false);

  const near = bearingSector(10, 0);
  const away = bearingSector(400, 0);
  assert.equal(near, away, 'bearing ignores distance');
  const box = { x: 0, y: 0, w: 80, h: 80 };
  const arrow = arrowAnchor(40, 40, 40, near!);
  const plotted = floorToMinimap(FLOOR_GROUND, 900.5, 400, box);
  assert.ok(Math.hypot(arrow.x - plotted.x, arrow.y - plotted.y) > 8, 'the arrow is not a map sprite at their x,y');
  assert.deepEqual(arrow, arrowAnchor(40, 40, 40, away!), 'same sector, same arrow, any distance');

  let stamps = pushReveal([], FLOOR_GROUND, 400, 400, 80);
  assert.equal(revealCovers(stamps, FLOOR_GROUND, 450, 400), true);
  assert.equal(revealCovers(stamps, FLOOR_GROUND, 900, 400), false, 'unseen floor stays dark');
  assert.equal(revealCovers(stamps, FLOOR_UPPER, 400, 400), false, 'the other floor is not revealed');
  const again = pushReveal(stamps, FLOOR_GROUND, 900, 500, 40);
  assert.equal(revealCovers(again, FLOOR_GROUND, 450, 400), true, 'seen-this-round stays lit');
  assert.equal(revealCovers(again, FLOOR_GROUND, 900, 500), true);

  const portrait = minimapBox(computeShellLayout(390, 844, { top: 0, right: 0, bottom: 0, left: 0 }, 2));
  const landscape = minimapBox(computeShellLayout(844, 390, { top: 0, right: 0, bottom: 0, left: 0 }, 2));
  assert.ok(portrait.w > 0 && landscape.w > 0);
  assert.ok(portrait.y > landscape.y || portrait.x !== landscape.x, 'portrait and landscape place the circle with the screen');

  // Minimap is a cropped section of the real floor plan, with silhouettes only for allowed bodies.
  const walls = minimapWalls(FLOOR_GROUND, 400, 400);
  assert.ok(walls.length > 0, 'the real walls of this floor are drawn');
  assert.ok(walls.every((w) => w.x < 400 + MINIMAP_WINDOW / 2 && w.x + w.width > 400 - MINIMAP_WINDOW / 2), 'cropped to the window');
  assert.deepEqual(windowToMinimap(400, 400, 400, 400, 100), { x: 50, y: 50 }, 'the player is the centre');
  const nearBody = { id: 'mate', x: 440, y: 420, tint: 1 };
  const farBody = { id: 'far', x: 400 + MINIMAP_WINDOW, y: 400, tint: 2 };
  assert.deepEqual(silhouettesInWindow([nearBody, farBody], 400, 400).map((s) => s.id), ['mate'], 'outside the crop is not drawn');
  // What reaches the silhouettes is the interest-filtered pose list: no far Phantom, no other floor.
  const allowed = posesForViewer(me, [me, mate, phantom, upstairs], chase.phase).map((r) => r[0]);
  assert.ok(allowed.includes('ph') && allowed.includes('mate') && !allowed.includes('up'), 'a close Phantom can be a silhouette; another floor cannot');

  const furn = minimapFurniture(FLOOR_GROUND, 560, 424);
  assert.ok(furn.some((r) => r.width === 120 && r.height === 56), 'the dining table footprint is on the map');
  assert.ok(furn.every((r) => r.x < 560 + MINIMAP_WINDOW / 2 && r.x + r.width > 560 - MINIMAP_WINDOW / 2));
  const up = minimapFurniture(FLOOR_UPPER, 580, -150);
  assert.ok(up.some((r) => r.width === 110 && r.height === 58), 'floor 2 furniture (the piano) is on the map');
  assert.ok(minimapWalls(FLOOR_UPPER, 580, -150).length >= 4, 'floor 2 walls are on the map');
  assert.ok(MINIMAP_WINDOW >= 260 && MINIMAP_WINDOW <= 347, 'the crop is about 1.5–2× tighter than the old 520 window');
  assert.equal(minimapShowsFullPlan('phantom'), true);
  assert.equal(minimapShowsFullPlan('player'), false);
  assert.ok(allMinimapFurniture(FLOOR_UPPER).length >= up.length, 'the Phantom map lists every floor 2 footprint');
  assert.ok(allMinimapWalls(FLOOR_UPPER).length >= minimapWalls(FLOOR_UPPER, 620, -350).length);

  // Darkness: flashlight cones, the off switch, and the Phantom seeing beams.
  const p1: InterestActor = { id: 'me', role: 'player', x: 0, y: 0, f: 0, d: 2, a: 0, l: 1 };
  const ahead: InterestActor = { id: 'mate', role: 'player', x: 200, y: 20, f: 0, l: 0 };
  const behind: InterestActor = { id: 'mate', role: 'player', x: -200, y: 0, f: 0, l: 0 };
  assert.equal(mayShareExactPose(p1, ahead, 'chase'), true, 'a teammate in my beam is seen');
  assert.equal(mayShareExactPose(p1, behind, 'chase'), false, 'a dark teammate behind me is not');
  assert.equal(mayShareExactPose({ ...p1, l: 0 }, ahead, 'chase'), false, 'my flashlight off: only dark vision');
  assert.equal(mayShareExactPose(p1, { ...behind, l: 1 }, 'chase'), true, 'a lit flashlight is seen from behind');
  const ph: InterestActor = { id: 'ph', role: 'phantom', x: 0, y: 0, f: 0, l: 1, a: 0 };
  const lit: InterestActor = { id: 'mate', role: 'player', x: 450, y: 0, f: 0, l: 1, a: 180 };
  assert.equal(mayShareExactPose(ph, lit, 'chase'), true, 'the Phantom spots a lit flashlight from far away');
  assert.equal(mayShareExactPose(ph, { ...lit, l: 0 }, 'chase'), false, 'flashlight off: invisible to the Phantom');
  assert.equal(mayShareExactPose(ph, { ...lit, l: 0, x: 80 }, 'chase'), true, 'except inside her dark vision');
  assert.equal(mayShareExactPose(ph, { ...lit, x: 200 }, 'chase', () => false), false, 'walls hide a beam');
  assert.equal(mayShareExactPose(ph, lit, 'search'), false, 'no player poses for the Phantom outside the chase');
  const hunter: InterestActor = { id: 'me', role: 'player', x: 0, y: 0, f: 0, d: 2, a: 0, l: 1 };
  const closePh: InterestActor = { id: 'ph', role: 'phantom', x: 40, y: 0, f: 0, l: 0 };
  const conePh: InterestActor = { id: 'ph', role: 'phantom', x: 200, y: 0, f: 0, l: 0 };
  const behindPh: InterestActor = { id: 'ph', role: 'phantom', x: -200, y: 0, f: 0, l: 0 };
  assert.equal(mayShareExactPose(hunter, closePh, 'chase'), true, 'Phantom inside the 72px dim radius is seen');
  assert.equal(mayShareExactPose(hunter, closePh, 'search'), false, 'search never shares a Phantom pose');
  assert.equal(mayShareExactPose(hunter, conePh, 'search'), false, 'a lit cone in search still sends nothing');
  assert.ok(Math.hypot(closePh.x - hunter.x, closePh.y - hunter.y) < PLAYER_DIM_RADIUS);
  assert.equal(mayShareExactPose(hunter, conePh, 'chase'), true, 'Phantom in the lit cone with LOS is seen');
  assert.equal(mayShareExactPose({ ...hunter, l: 0 }, conePh, 'chase'), false, 'flashlight off: not in dim radius, not seen');
  assert.equal(mayShareExactPose(hunter, behindPh, 'chase'), false, 'Phantom behind the beam is not sent');
  assert.equal(mayShareExactPose(hunter, { ...conePh, f: 1 }, 'chase'), false, 'cross-floor Phantom is omitted');
  assert.equal(mayShareExactPose(hunter, conePh, 'chase', () => false), false, 'a wall hides a cone but not dim-radius sight');
  assert.equal(mayShareExactPose(hunter, closePh, 'hiding'), false, 'waiting players get no Phantom pose');
  assert.equal(mayShareExactPose(hunter, conePh, 'ended'), false, 'only chase shares a Phantom pose');
  assert.equal(facingAngle({ x: 1, y: 0 }), 0);
  assert.equal(facingAngle({ x: 0, y: 0 }), null);

  console.log('  ✓ poses, bearings, hidden coordinates, fog, floor-plan minimap');
}
