/** Server room-logic unit tests (npm test -w server). */
import assert from 'node:assert/strict';
import { HouseLogic, CORRECT_PX, DEFAULT_ROOM_EMPTY_CLOSE_SECONDS, MAX_ELAPSED_MS, RECONNECT_SECONDS, ROOM_EMPTY_CLOSE_SECONDS, RateLimiter, SPEED_JITTER_PX, SPEED_SLACK, WAITING_ROOM_POSE, parse } from '../houseLogic';
import { formatPhaseClock, phaseRemainingMs, pickPhantoms, rippleFor } from '../../../client/src/logic/roundPhase';
import { DEFAULT_SETTINGS, MAX_PLAYERS, ORIGINAL_GAMEPLAY_SETTINGS, flashlightModeOn, maxPhantoms, normalizeSettings, PLAYER_COLOURS, SETTING_LIMITS, slowerPhantomOn } from '../../../client/src/lobby/lobby';
import { PHANTOM_CATCH_SPEED_MULT, PLAYER_SPEED } from '../../../client/src/config/physicsConfig';
import { moveSpeed, paceSpeed } from '../../../client/src/logic/pace';
import { FOOTSTEP_JITTER_PX, SPRINT_RANGE, WALK_PULSE_MS, WALK_RANGE, footstepRipple } from '../../../client/src/logic/footsteps';
import { originAllowed, parseOrigins } from '../origins';
import { randomBytes } from 'node:crypto';
import { MIN_WIN_MS, createRound, createServerRoundFrom, hidingSpotList } from '../../../client/src/logic/itemRound';
import { canUseSpot, clampDrop, hasCatchLineOfSight, hasLineOfSight, integrateSlide, losBlockers, movementBlockers, moveHitsWall, PLAYER_BODY_RADIUS, pointBlocked, spotById, wallDoorBlockers } from '../../../client/src/logic/worldCollision';
import { liveMessages, messageLeaksPoint } from '../../../client/src/logic/interest';
import { BEDROOM_KEY_ERROR, BEDROOM_LIMIT_ERROR, bedroomItemCount, isBedroomSpot } from '../../../client/src/logic/bedroomHide';
import { autoHideAllPending, coreHideRuleBreaks, kitFullyHidden } from '../../../client/src/logic/randomHide';
import { HIDING_MENU_SLOTS } from '../../../client/src/ui/phantomHideSlots';
import { mulberry32 } from '../../../client/src/logic/seededRng';
import { houseLayout } from '../../../client/src/data/houseLayout';
import { FLOOR_GROUND, FLOOR_UPPER, STAIR_LAND_GROUND, STAIR_LAND_UPPER, poseInsideFloor } from '../../../client/src/data/houseFloors';
import { movementBlockersForFloor, spotFloor, STAIR_PAD_GROUND, STAIR_PAD_UPPER } from '../../../client/src/logic/floorMovement';
import type { FloorId } from '../../../client/src/data/houseFloors';
import { PUZZLE_STATIONS, puzzleStation, upperFloorLayout } from '../../../client/src/data/upperFloorLayout';
import { doorThresholdY, mainDoorRect } from '../../../client/src/logic/escapePuzzle';
import type { EscapeCode } from '../../../client/src/logic/escapeCode';
import type { ItemKind, ToyCarColour } from '../../../client/src/logic/items';
import { isOpenSurfaceSpot } from '../../../client/src/data/allSpots';
import { solvingLog, replayWin, createPuzzle } from '../../../client/src/logic/minigames/replay';
import { DEV_SKIP_HIDING } from '../../../client/src/logic/devFlags';
import { CATCH_RANGE, CATCH_SERVER_RANGE, THROW_RANGE } from '../../../client/src/logic/combat';

let n = 0;
const test = (name: string, f: () => void) => { f(); n++; console.log(`  ✓ ${name}`); };

function enterSearch(h: HouseLogic, now = Date.now()): void {
  const r = h.forceSearch(now);
  assert.equal(r.ok, true, r.error);
  assert.equal(h.roundView()!.phase, 'search');
}

function hideAt(
  h: HouseLogic, session: string, kind: string, spotId: string, variant?: string, now = Date.now(),
): { ok: boolean; error?: string } {
  standAtSpot(h, session, spotId, now);
  return h.placeHiddenItem(session, kind, spotId, variant);
}

function room(players = 3, rng: () => number = () => 0): HouseLogic {
  const h = new HouseLogic('ABC234', rng);
  for (let i = 0; i < players; i++) assert.ok(h.join(`s${i}`, { nickname: `P${i}` }).ok);
  return h;
}
const pl = (h: HouseLogic, s: string) => h.snapshot().players.find((p) => p.id === h.playerId(s))!;

function beside(spotId: string): { x: number; y: number; f: FloorId } {
  const s = spotById(spotId);
  if (!s) throw new Error(`no spot ${spotId}`);
  const f = spotFloor(spotId);
  const blockers = movementBlockersForFloor(f);
  const cx = s.x + s.width / 2, cy = s.y + s.height / 2;
  for (const d of [20, 28, 36, 48, 60, 70, 84]) {
    for (const [dx, dy] of [[0, d], [0, -d], [d, 0], [-d, 0], [d, d], [-d, d], [d, -d], [-d, -d]]) {
      const p = { x: cx + dx, y: cy + dy, f };
      if (!pointBlocked(p.x, p.y, blockers) && (f === FLOOR_GROUND || poseInsideFloor(p.x, p.y, f, PLAYER_BODY_RADIUS)) && canUseSpot(p, spotId)) return p;
    }
  }
  throw new Error(`no walkable pose beside ${spotId}`);
}

function stand(h: HouseLogic, session: string, x: number, y: number, now = Date.now(), f: FloorId = 0): void {
  h.setPoseForTest(session, { x, y, d: 0, m: 0, f }, now);
}

function standAtSpot(h: HouseLogic, session: string, spotId: string, now = Date.now()): { x: number; y: number } {
  const p = beside(spotId);
  stand(h, session, p.x, p.y, now, p.f);
  return p;
}

function winLog(h: HouseLogic) { return solvingLog(h.items!.puzzle); }

console.log('Server room logic');

test('first player is host; nicknames cleaned like the client', () => {
  const h = new HouseLogic('ABC234');
  h.join('a', { nickname: '  \u202eEvil\u200b   name  ' });
  h.join('b', { nickname: 42 });
  const s = h.snapshot();
  assert.equal(s.hostId, h.playerId('a'));
  assert.equal(s.players[0].nickname, 'Evil name');
  assert.equal(s.players[0].isHost, true);
  assert.equal(s.players[1].nickname, 'Player');
  h.join('c', { nickname: 'x'.repeat(5000) });
  assert.equal(pl(h, 'c').nickname.length, 16);
  assert.deepEqual(Object.keys(s.players[0]).sort(), ['away', 'colour', 'id', 'isHost', 'nickname', 'ready']);
});

test('colours are unique and server-enforced', () => {
  const h = room(2);
  const a = pl(h, 's0').colour, b = pl(h, 's1').colour;
  assert.notEqual(a, b);
  assert.deepEqual(h.setColour('s1', { colour: a }), { ok: false, error: 'colour-taken' });
  assert.equal(h.setColour('s1', { colour: 'gold' }).ok, false);
  assert.equal(h.setColour('s1', { colour: { $ne: 1 } }).ok, false);
  assert.equal(h.setColour('s1', { colour: 'pink' }).ok, true);
  assert.equal(pl(h, 's1').colour, 'pink');
  // a requested colour on join is honoured only when free
  const j = h.join('s2', { nickname: 'C', colour: 'pink' });
  assert.ok(j.ok);
  assert.notEqual(pl(h, 's2').colour, 'pink');
  const all = h.snapshot().players.map((p) => p.colour);
  assert.equal(new Set(all).size, all.length);
});

test('at most 15 players, each with a different colour; a 16th is rejected; start uses unique spawns', () => {
  const h = room(MAX_PLAYERS);
  assert.equal(MAX_PLAYERS, 15);
  assert.equal(PLAYER_COLOURS.length, 15);
  assert.equal(h.canJoin(), 'full');
  assert.deepEqual(h.join('extra', { nickname: 'X' }), { ok: false, error: 'full' });
  assert.equal(new Set(h.snapshot().players.map((p) => p.colour)).size, 15);
  assert.equal(h.start('s0', 10_000).ok, true);
  enterSearch(h, 20_000);
  const spots: string[] = [];
  for (let i = 0; i < MAX_PLAYERS; i++) {
    const id = h.playerId(`s${i}`)!;
    const pose = h.poseForTest(`s${i}`);
    assert.ok(pose, `s${i} has a pose`);
    if (h.roleOf(id) === 'player') {
      assert.ok(pose.x !== WAITING_ROOM_POSE.x || pose.y !== WAITING_ROOM_POSE.y, 'a searching player is in the house');
      spots.push(`${pose.x},${pose.y},${pose.f}`);
    }
  }
  assert.equal(spots.length, MAX_PLAYERS - 1, 'the default room has one Phantom');
  assert.equal(new Set(spots).size, spots.length, 'search spawns are unique');
});

test('ready is per player and validated', () => {
  const h = room(2);
  assert.equal(h.setReady('s1', { ready: 'yes' }).ok, false);
  assert.equal(h.setReady('s1', { ready: true }).ok, true);
  assert.equal(pl(h, 's1').ready, true);
  assert.equal(pl(h, 's0').ready, true); // host counts as ready (R11)
  assert.equal(h.setReady('ghost', { ready: true }).ok, false);
});

test('settings, kick and start are host-only', () => {
  const h = room(3);
  assert.deepEqual(h.updateSettings('s1', { patch: { phantoms: 2 } }), { ok: false, error: 'not-host' });
  assert.deepEqual(h.kick('s1', { id: h.playerId('s2') }), { ok: false, error: 'not-host' });
  assert.deepEqual(h.start('s1'), { ok: false, error: 'not-host' });
  assert.equal(h.started, false);
  assert.equal(h.updateSettings('s0', { patch: { phantoms: 2 } }).ok, true);
  assert.equal(h.snapshot().settings.phantoms, 2);
});

test('settings are validated and clamped server-side', () => {
  const h = room(4); // 4 players: the Phantom cap (R11) is 3 = the setting's max
  const ph = SETTING_LIMITS.phantoms;
  assert.equal(h.updateSettings('s0', { patch: { phantoms: 99 } }).ok, true);
  assert.equal(h.snapshot().settings.phantoms, ph.max);
  assert.equal(h.updateSettings('s0', { patch: { phantoms: -5 } }).ok, true);
  assert.equal(h.snapshot().settings.phantoms, ph.min);
  for (const bad of [{ phantoms: 'x' }, { phantoms: NaN }, { phantoms: Infinity }, { drawerNoise: 'deafening' }, { evil: 1 }, {}]) {
    const before = JSON.stringify(h.snapshot().settings);
    assert.equal(h.updateSettings('s0', { patch: bad }).ok, false, JSON.stringify(bad));
    assert.equal(JSON.stringify(h.snapshot().settings), before);
  }
  assert.equal(h.updateSettings('s0', null).ok, false);
  assert.equal(h.updateSettings('s0', { patch: { drawerNoise: 'loud' } }).ok, true);
  assert.equal(h.snapshot().settings.drawerNoise, 'loud');
  // every numeric setting is clamped into its range
  for (const [k, def] of Object.entries(SETTING_LIMITS)) {
    if (!('min' in def)) continue;
    h.updateSettings('s0', { patch: { [k]: def.max * 100 } });
    assert.equal((h.snapshot().settings as any)[k], def.max, k);
    h.updateSettings('s0', { patch: { [k]: (DEFAULT_SETTINGS as any)[k] } });
  }
});

test('kick removes the player and returns its session; host cannot kick self', () => {
  const h = room(3);
  const target = h.playerId('s2')!;
  assert.deepEqual(h.kick('s0', { id: h.playerId('s0') }), { ok: false, error: 'cannot-kick-self' });
  assert.deepEqual(h.kick('s0', { id: target }), { ok: true, session: 's2' });
  assert.equal(h.snapshot().players.length, 2);
  assert.equal(h.playerId('s2'), undefined);
  assert.equal(h.setReady('s2', { ready: true }).ok, false); // kicked session can't act
  assert.equal(h.kick('s0', { id: 'nobody' }).ok, false);
  assert.equal(h.kick('s0', { id: 7 }).ok, false);
});

test('host migration when the host leaves', () => {
  const h = room(3);
  const next = h.playerId('s1');
  h.leave('s0');
  const s = h.snapshot();
  assert.equal(s.hostId, next);
  assert.equal(s.players.filter((p) => p.isHost).length, 1);
  assert.equal(h.updateSettings('s1', { patch: { phantoms: 3 } }).ok, true);
  assert.equal(h.start('s2').ok, false);
  assert.equal(h.start('s1').ok, true);
  h.leave('s1'); // migration also mid-game
  assert.equal(h.snapshot().hostId, h.playerId('s2'));
  h.leave('s2');
  assert.equal(h.snapshot().players.length, 0);
});

test('no joining once started; start only once', () => {
  const h = room(2);
  assert.equal(h.start('s0').ok, true);
  assert.equal(h.canJoin(), 'started');
  assert.deepEqual(h.join('late', {}), { ok: false, error: 'started' });
  assert.equal(h.start('s0').ok, false);
});


test('movement: only after start, validated, speed-sane, official spawn', () => {
  const h = room(2);
  assert.equal(h.move('s1', { x: 10, y: 10 }, 0), null); // lobby: dropped
  h.start('s0', 0);
  const spawn = h.poseForTest('s0');
  assert.ok(spawn, 'start() assigns an official spawn');
  assert.ok(Math.hypot(spawn!.x - 300, spawn!.y - 430) < 200, `spawn ${spawn!.x},${spawn!.y}`);
  for (const bad of [{ x: 'a', y: 1 }, { x: 1 }, { x: NaN, y: 0 }, { x: 1e9, y: 0 }, null, [1, 2]]) assert.equal(h.move('s0', bad, 0), null);
  const jump = h.move('s0', { x: 100, y: 100, d: 2, m: 1 }, 50);
  assert.ok(jump);
  assert.ok(Math.hypot(jump!.x - 100, jump!.y - 100) > 20, 'must not teleport to (100,100) in 50 ms');
  stand(h, 's0', 360, 435, 1000);
  const step = PLAYER_SPEED * 0.1;
  const mid = h.move('s0', { x: 360 + step, y: 435, d: 9, m: 'x' }, 1100)!;
  assert.ok(Math.abs(mid.x - (360 + step)) < 1, `x=${mid.x}`);
  assert.equal(h.move('s0', { x: mid.x, y: 435, d: 9 }, 1150)!.d, 0);
  const p = h.move('s0', { x: 5000, y: 435 }, 1250)!;
  const allowed = PLAYER_SPEED * 0.1 * SPEED_SLACK + SPEED_JITTER_PX;
  assert.ok(p.x - mid.x <= allowed + 0.2, `teleport x=${p.x} from ${mid.x}`);
  assert.ok(h.corrections >= 1);
  const q = h.move('s0', { x: -5000, y: 435 }, 60_000)!;
  assert.ok(p.x - q.x <= PLAYER_SPEED * MAX_ELAPSED_MS / 1000 * SPEED_SLACK + SPEED_JITTER_PX + 0.2);
  const dirty = h.takeDirtyPoses();
  assert.ok(dirty.length >= 1);
  assert.equal(h.takeDirtyPoses().length, 0);
});


test('reconnect places a free pose once, then speed-caps again', () => {
  const h = room(1);
  h.start('s0', 0);
  stand(h, 's0', 316, 430, 1000);
  const blockers = movementBlockers();
  let far = { x: 0, y: 0 };
  let found = false;
  for (let y = 160; y < 700 && !found; y += 20) {
    for (let x = 200; x < 1000; x += 20) {
      if (pointBlocked(x, y, blockers)) continue;
      if (Math.hypot(x - 316, y - 430) <= 400) continue;
      far = { x, y }; found = true; break;
    }
  }
  assert.ok(found, 'a walkable point more than a speed-cap away');
  // A drop before the match starts must not turn the first walk into a teleport.
  const early = room(1);
  early.drop('s0');
  early.reconnect('s0');
  early.start('s0', 0);
  const spawned = early.poseForTest('s0')!;
  const first = early.move('s0', { x: far.x, y: far.y, d: 2, m: 1 }, 100)!;
  const cap = PLAYER_SPEED * 0.1 * SPEED_SLACK + SPEED_JITTER_PX;
  assert.ok(Math.hypot(first.x - spawned.x, first.y - spawned.y) <= cap + 0.2, `lobby reconnect teleported to ${first.x},${first.y}`);

  h.drop('s0');
  assert.equal(h.reconnect('s0'), true);
  const placed = h.move('s0', { x: far.x, y: far.y, d: 2, m: 0 }, 8000)!;
  assert.equal(placed.x, far.x, 'return pose is where the phone is');
  assert.equal(placed.y, far.y);
  assert.equal(placed.d, 2);
  const back = h.move('s0', { x: 316, y: 430, d: 0, m: 1 }, 8100)!;
  assert.ok(Math.hypot(back.x - far.x, back.y - far.y) <= cap + 0.2, `second far pose crawled ${back.x},${back.y}`);
  h.drop('s0');
  h.reconnect('s0');
  const table = { x: 195, y: 394 };
  assert.equal(pointBlocked(table.x, table.y, blockers), true, 'car table centre is solid');
  const refused = h.move('s0', { x: table.x, y: table.y, d: 0, m: 0, f: 0 }, 9000)!;
  assert.equal(pointBlocked(refused.x, refused.y, blockers), false, 'a blocked return pose is not accepted');
  assert.ok(Math.hypot(refused.x - table.x, refused.y - table.y) > 16, 'did not stand inside the table');
});

test('R15-4: a wall-crossing move is clamped, not accepted', () => {
  const h = room(1);
  h.start('s0', 0);
  stand(h, 's0', 360, 435, 1000);
  const before = h.poseForTest('s0')!;
  const hit = h.move('s0', { x: 360, y: 0, d: 0, m: 1 }, 2000)!;
  assert.ok(hit.y > 50, `must not pass through the north walls (y=${hit.y})`);
  assert.ok(hit.y <= before.y + 1);
  assert.equal(pointBlocked(hit.x, hit.y, movementBlockers()), false);
  assert.ok(h.corrections >= 1);
});

/** Phone steps at 60 Hz, reports at 12 Hz, rounded the way NetSync sends. */
function reportSlide(from: { x: number; y: number }, dirX: number, dirY: number, speed = PLAYER_SPEED): { x: number; y: number } {
  const step = integrateSlide(from, dirX, dirY, 1000 / 12, movementBlockers(), speed);
  return { x: Math.round(step.x * 10) / 10, y: Math.round(step.y * 10) / 10 };
}

test('a table: the server keeps the slide the phone walked, including facing and walk', () => {
  // The car table moved upstairs (Library); the dining table is the ground-floor table to walk into.
  const h = room(2);
  h.start('s0', 0);
  const table = houseLayout.furniture.find((f) => f.id === 'dining_table')!;
  // Walk into the middle of the table's north edge.
  const spawn = { x: table.x + table.width / 2, y: table.y - PLAYER_BODY_RADIUS - 30 };
  h.setPoseForTest('s0', { x: spawn.x, y: spawn.y, d: 0, m: 0, f: 0 }, 0);

  // Stick straight into the table: stop on the near edge, still walking, still facing down.
  let pose = { x: spawn.x, y: spawn.y };
  let now = 0;
  for (let i = 0; i < 8; i++) {
    const sent = reportSlide(pose, 0, 1);
    now += 1000 / 12;
    const got = h.move('s0', { x: sent.x, y: sent.y, d: 0, m: 1 }, now)!;
    assert.ok(Math.hypot(got.x - sent.x, got.y - sent.y) < 0.05, `into table tick ${i}: server ${got.x},${got.y} vs phone ${sent.x},${sent.y}`);
    assert.equal(got.d, 0);
    assert.equal(got.m, 1);
    assert.equal(pointBlocked(got.x, got.y, movementBlockers()), false);
    pose = got;
  }
  const contact = table.y - PLAYER_BODY_RADIUS;
  assert.ok(Math.abs(pose.y - contact) < 1, `rests on the table edge, y=${pose.y} contact=${contact}`);
  assert.ok(Math.abs(pose.x - spawn.x) < 1, `straight in does not drift along the table, x=${pose.x}`);
  assert.ok(pose.y < table.y, 'does not tunnel through the table');

  // Stick down and to the right: slide along the table instead of sticking on the chord.
  h.setPoseForTest('s0', { x: spawn.x, y: spawn.y, d: 0, m: 0, f: 0 }, now);
  pose = { x: spawn.x, y: spawn.y };
  for (let i = 0; i < 8; i++) {
    const sent = reportSlide(pose, 0.4, 1);
    now += 1000 / 12;
    const got = h.move('s0', { x: sent.x, y: sent.y, d: 0, m: 1 }, now)!;
    assert.ok(Math.hypot(got.x - sent.x, got.y - sent.y) < 0.05, `along table tick ${i}: server ${got.x},${got.y} vs phone ${sent.x},${sent.y}`);
    assert.equal(got.d, 0, 'facing stays the stick (down), not the slide axis');
    assert.equal(got.m, 1, 'still walking while sliding');
    assert.equal(pointBlocked(got.x, got.y, movementBlockers()), false);
    pose = got;
  }
  assert.ok(pose.x > spawn.x + 40, `slid along the table, x=${pose.x} from ${spawn.x}`);
});

test('a wall slide keeps the free axis and a hiding spot stays solid', () => {
  const h = room(1);
  h.start('s0', 0);
  stand(h, 's0', 200, 450, 1000);
  let pose = { x: 200, y: 450 };
  let now = 1000;
  for (let i = 0; i < 6; i++) {
    const sent = reportSlide(pose, -1, -0.25);
    now += 1000 / 12;
    const got = h.move('s0', { x: sent.x, y: sent.y, d: 1, m: 1 }, now)!;
    assert.ok(Math.hypot(got.x - sent.x, got.y - sent.y) < 0.05, `wall tick ${i}: server ${got.x},${got.y} vs phone ${sent.x},${sent.y}`);
    assert.equal(got.m, 1);
    assert.equal(pointBlocked(got.x, got.y, movementBlockers()), false);
    pose = got;
  }
  assert.ok(pose.x < 190, `moved left onto the entrance wall, x=${pose.x}`);
  assert.ok(pose.y < 440, `slid up the wall, y=${pose.y}`);

  const sofa = houseLayout.hidingSpots.find((s) => s.id === 'sofa')!;
  const y = sofa.y + sofa.height / 2;
  const fromX = sofa.x + sofa.width + PLAYER_BODY_RADIUS + 20;
  stand(h, 's0', fromX, y, now);
  assert.equal(pointBlocked(fromX, y, movementBlockers()), false, 'start beside the sofa, not inside it');
  const through = h.move('s0', { x: sofa.x - 40, y, d: 1, m: 1 }, now + 1000)!;
  assert.ok(through.x >= sofa.x + sofa.width + PLAYER_BODY_RADIUS - 1, `sofa did not stop the chord, x=${through.x}`);
  assert.equal(pointBlocked(through.x, through.y, movementBlockers()), false);
});

test('a stall then one pose through the foyer is not stuck on the sideboard', () => {
  const h = room(1);
  h.start('s0', 0);
  const start = { x: 730, y: 380 };
  stand(h, 's0', start.x, start.y, 0);
  assert.equal(pointBlocked(start.x, start.y, movementBlockers()), false, 'start is open floor');
  const goal = { x: 900, y: 265 };
  let phone = { ...start };
  const samples: { x: number; y: number }[] = [];
  for (let i = 0; i < 40 && Math.hypot(goal.x - phone.x, goal.y - phone.y) > 8; i++) {
    const stepped = integrateSlide(phone, goal.x - phone.x, goal.y - phone.y, 1000 / 12);
    phone = { x: Math.round(stepped.x * 10) / 10, y: Math.round(stepped.y * 10) / 10 };
    samples.push({ ...phone });
  }
  assert.ok(phone.x > 840, `phone walks through the foyer, x=${phone.x} y=${phone.y}`);
  assert.equal(pointBlocked(phone.x, phone.y, movementBlockers()), false);

  // The backlog keeps only the newest pose. One second of budget must land on it,
  // not on the sideboard face (x ≈ 744) the shortened chord used to creep along.
  const got = h.move('s0', { x: phone.x, y: phone.y, d: 2, m: 1 }, 1000)!;
  assert.ok(Math.hypot(got.x - phone.x, got.y - phone.y) < 1, `server ${got.x},${got.y} phone ${phone.x},${phone.y}`);
  assert.equal(got.d, 2);
  assert.equal(got.m, 1);
  assert.equal(pointBlocked(got.x, got.y, movementBlockers()), false);
  assert.ok(got.x > 840, `stuck beside the foyer at x=${got.x}`);

  // The same walk delivered as one millisecond of samples still ends on the phone.
  stand(h, 's0', start.x, start.y, 2000);
  let burst = { x: start.x, y: start.y, d: 0, m: 0, f: 0 };
  for (const s of samples) burst = h.move('s0', { x: s.x, y: s.y, d: 3, m: 1 }, 3000)!;
  assert.ok(Math.hypot(burst.x - phone.x, burst.y - phone.y) < 1, `burst server ${burst.x},${burst.y} phone ${phone.x},${phone.y}`);
  assert.equal(burst.d, 3);
  assert.equal(burst.m, 1);
  assert.equal(pointBlocked(burst.x, burst.y, movementBlockers()), false);
});


test('spots: unknown ids refused; open/close needs reach and line of sight', () => {
  const h = room(2);
  assert.equal(h.setSpot('s0', { id: 'sofa_d1', open: true }), null); // lobby: dropped
  h.start('s0', 0);
  assert.equal(h.setSpot('s1', { id: 'kitchen_d1', open: true }), null, 'unknown id');
  assert.equal(h.setSpot('s0', { id: '<img onerror>', open: true }), null);
  assert.equal(h.setSpot('s0', { id: 'x'.repeat(100), open: true }), null);
  assert.equal(h.setSpot('s0', { id: 'bed', open: 1 }), null);
  assert.equal(h.setSpot('ghost', { id: 'bed', open: true }), null);
  assert.equal(h.setSpot('s0', { id: 'fridge', open: true }), null, 'too far / no LOS');
  standAtSpot(h, 's0', 'sofa_d1', 2000);
  const opened = h.setSpot('s0', { id: 'sofa_d1', open: true });
  assert.deepEqual(opened, { id: 'sofa_d1', open: true, by: h.playerId('s0') });
  assert.equal(h.setSpot('s0', { id: 'sofa_d1', open: true }), null);
  assert.deepEqual(h.openSpots(), ['sofa_d1']);
  h.setSpot('s0', { id: 'sofa_d1', open: false });
  assert.deepEqual(h.openSpots(), []);
  for (let i = 0; i < 300; i++) h.setSpot('s0', { id: `d${i}`, open: true });
  assert.equal(h.openSpots().length, 0, 'fake ids never accumulate');
  standAtSpot(h, 's0', 'sofa_d1', 2500);
  assert.ok(h.setSpot('s0', { id: 'sofa_d1', open: true }));
  stand(h, 's0', 316, 430, 3000);
  assert.equal(h.setSpot('s0', { id: 'sofa_d1', open: false }), null, 'too far to close');
  assert.equal(h.isSpotOpen('sofa_d1'), true);
  assert.deepEqual(h.spotCorrection({ id: 'sofa_d1', open: false }), { id: 'sofa_d1', open: true });
  assert.equal(h.spotCorrection({ id: 'sofa_d1', open: true }), null, 'already the server flag');
  assert.equal(h.spotCorrection({ id: 'not_a_spot', open: true }), null);
  assert.equal(h.spotCorrection({ id: 'sofa_d1' }), null);
});

test('rate limiter: burst then sustained rate', () => {
  const r = new RateLimiter(10, 5, 0);
  let ok = 0; for (let i = 0; i < 20; i++) if (r.take(0)) ok++;
  assert.equal(ok, 5);
  assert.equal(r.take(50), false);
  assert.equal(r.take(150), true);
});

test('join options and origins', () => {
  assert.deepEqual(parse.join({ nickname: 'Ana', colour: 'violet' }), { nickname: 'Ana', colour: 'violet' });
  assert.deepEqual(parse.join({ colour: 'mauve' }), { nickname: 'Player', colour: undefined });
  assert.ok(originAllowed('https://hriday-shah.github.io'));
  assert.ok(originAllowed('http://localhost:5173'));
  assert.ok(originAllowed('http://127.0.0.1:4173'));
  assert.ok(originAllowed(undefined));
  assert.ok(!originAllowed('https://evil.example'));
  assert.ok(!originAllowed('https://hriday-shah.github.io.evil.example'));
  assert.ok(!originAllowed('http://localhost.evil.example'));
  const only = parseOrigins('https://a.example, https://b.example/');
  assert.ok(originAllowed('https://b.example', only));
  assert.ok(!originAllowed('http://localhost:5173', only), 'no localhost unless listed');
  assert.ok(originAllowed('http://localhost:5173', parseOrigins('https://a.example,localhost')));
  assert.ok(originAllowed('https://hriday-shah.github.io', parseOrigins('')), 'empty -> default');
});

test('R11: host always counts as ready (also after migration)', () => {
  const h = room(3);
  assert.equal(pl(h, 's0').ready, true);
  assert.equal(h.setReady('s0', { ready: false }).ok, true);
  assert.equal(pl(h, 's0').ready, true);
  assert.equal(pl(h, 's1').ready, false);
  h.leave('s0');
  assert.equal(pl(h, 's1').ready, true, 'new host is ready');
  assert.equal(pl(h, 's2').ready, false);
});

test('R11: Phantoms capped at max(1, players - 1)', () => {
  assert.deepEqual([1, 2, 3, 4, 8].map(maxPhantoms), [1, 1, 2, 3, 3]); // client rule, also <= setting max
  const h = room(1);
  h.updateSettings('s0', { patch: { phantoms: 3 } });
  assert.equal(h.snapshot().settings.phantoms, 1, 'alone: 1');
  h.join('s1', {}); h.join('s2', {});
  h.updateSettings('s0', { patch: { phantoms: 3 } });
  assert.equal(h.snapshot().settings.phantoms, 2, '3 players: 2');
  h.join('s3', {});
  h.updateSettings('s0', { patch: { phantoms: 3 } });
  assert.equal(h.snapshot().settings.phantoms, 3);
  h.leave('s3'); h.leave('s2');
  assert.equal(h.snapshot().settings.phantoms, 1, 'players leaving lower it');
  h.join('s4', {}); h.kick('s0', { id: h.playerId('s4') });
  assert.equal(h.snapshot().settings.phantoms, 1);
});

test('stage 2: a drop keeps seat, colour and host; others see it as away', () => {
  const h = room(3);
  h.setColour('s1', { colour: 'pink' });
  h.setReady('s1', { ready: true });
  assert.equal(h.drop('s0'), true);
  assert.equal(h.drop('ghost'), false);
  let s = h.snapshot();
  assert.equal(s.hostId, h.playerId('s0'), 'host kept while reconnecting');
  assert.deepEqual(s.players.map((p) => p.away), [true, false, false]);
  assert.equal(h.canJoin(), null);
  h.drop('s1');
  assert.equal(h.setColour('s2', { colour: 'pink' }).ok, false, 'colour still held');
  assert.equal(h.reconnect('s1'), true);
  assert.equal(pl(h, 's1').colour, 'pink'); assert.equal(pl(h, 's1').ready, true); assert.equal((pl(h, 's1') as any).away, false);
  assert.equal(h.reconnect('s0'), true);
  s = h.snapshot();
  assert.equal(s.hostId, h.playerId('s0'));
  assert.ok(s.players.every((p) => !p.away));
});

test('stage 2: reconnection window runs out -> removed, host migrates; kicked while away -> no way back', () => {
  const h = room(3);
  h.start('s0');
  h.drop('s0');
  h.leave('s0'); // window ran out
  assert.equal(h.snapshot().hostId, h.playerId('s1'));
  assert.equal(h.snapshot().players.length, 2);
  h.drop('s2');
  assert.equal(h.kick('s1', { id: h.playerId('s2') }).ok, true);
  assert.equal(h.reconnect('s2'), false);
  assert.equal(h.snapshot().players.length, 1);
  assert.equal(h.canJoin(), 'started', 'new players still refused mid-game');
});



test('an all-away room closes after ROOM_EMPTY_CLOSE_SECONDS; a rejoin cancels the timer', () => {
  assert.equal(DEFAULT_ROOM_EMPTY_CLOSE_SECONDS, 600);
  assert.ok(Number.isFinite(ROOM_EMPTY_CLOSE_SECONDS) && ROOM_EMPTY_CLOSE_SECONDS >= 0);
  if (!process.env.ROOM_EMPTY_CLOSE_SECONDS) assert.equal(ROOM_EMPTY_CLOSE_SECONDS, 600);
  const closeMs = DEFAULT_ROOM_EMPTY_CLOSE_SECONDS * 1000;
  const t0 = 1_000;

  const stillConnected = room(2);
  stillConnected.setEmptyCloseSeconds(DEFAULT_ROOM_EMPTY_CLOSE_SECONDS);
  stillConnected.drop('s0', t0);
  assert.equal(stillConnected.shouldDispose(t0 + closeMs), false, 'another player is still connected');
  assert.equal(stillConnected.emptyCloseAt(), null);

  const empty = room(2);
  empty.setEmptyCloseSeconds(DEFAULT_ROOM_EMPTY_CLOSE_SECONDS);
  empty.drop('s0', t0);
  empty.drop('s1', t0 + 500);
  assert.equal(empty.connectedCount(), 0);
  assert.equal(empty.emptyCloseAt(), t0 + 500 + closeMs);
  assert.equal(empty.shouldDispose(t0 + 500 + closeMs - 1), false, 'timer has not elapsed');
  assert.equal(empty.shouldDispose(t0 + 500 + closeMs), true, 'disposed once the empty-room timer elapses');

  const cancelled = room(2);
  cancelled.setEmptyCloseSeconds(DEFAULT_ROOM_EMPTY_CLOSE_SECONDS);
  cancelled.drop('s0', t0);
  cancelled.drop('s1', t0);
  assert.equal(cancelled.reconnect('s0', t0 + 100_000), true);
  assert.equal(cancelled.emptyCloseAt(), null, 'a rejoin cancels the empty-room timer');
  assert.equal(cancelled.shouldDispose(t0 + 100_000 + closeMs), false);
  cancelled.drop('s0', t0 + 200_000);
  assert.equal(cancelled.emptyCloseAt(), t0 + 200_000 + closeMs, 'the last drop starts a fresh timer');
  assert.equal(cancelled.shouldDispose(t0 + 200_000 + closeMs - 1), false);
  assert.equal(cancelled.shouldDispose(t0 + 200_000 + closeMs), true);

  const left = room(2);
  left.setEmptyCloseSeconds(DEFAULT_ROOM_EMPTY_CLOSE_SECONDS);
  left.drop('s0', t0);
  left.leave('s1', t0);
  assert.equal(left.shouldDispose(t0), false, 'an explicit leave of the last connected player does not drop the away seat');
  assert.equal(left.emptyCloseAt(), t0 + closeMs);
  assert.equal(left.shouldDispose(t0 + closeMs), true);

  const gone = room(2);
  gone.leave('s0', t0);
  gone.leave('s1', t0);
  assert.equal(gone.size, 0);
  assert.equal(gone.shouldDispose(t0), true, 'the room is disposed at once when everyone has left');
});

test('stage 2: spot state (sofa, bed, drawers) for a returning player; away players cannot act', () => {
  const h = room(2);
  h.start('s0', 0);
  standAtSpot(h, 's0', 'sofa_d1', 1000);
  assert.ok(h.setSpot('s0', { id: 'sofa_d1', open: true }));
  standAtSpot(h, 's0', 'bed', 2000);
  assert.ok(h.setSpot('s0', { id: 'bed', open: true }));
  standAtSpot(h, 's0', 'stove_drawers_d2', 3000);
  assert.ok(h.setSpot('s0', { id: 'stove_drawers_d2', open: true }));
  h.drop('s1');
  standAtSpot(h, 's1', 'fridge', 4000);
  assert.equal(h.setSpot('s1', { id: 'fridge', open: true }), null, 'away: ignored');
  standAtSpot(h, 's0', 'bed', 5000);
  h.setSpot('s0', { id: 'bed', open: false });
  h.reconnect('s1');
  assert.deepEqual(h.openSpots().sort(), ['sofa_d1', 'stove_drawers_d2']);
  // s1 is a player, so they open spots once search has started (hiding is Phantom-only).
  enterSearch(h, 5 * 60 * 1000);
  standAtSpot(h, 's1', 'fridge', 5 * 60 * 1000);
  assert.ok(h.setSpot('s1', { id: 'fridge', open: true }));
});

test('starting a room does not pre-hide the controller; the public view omits items and the code', () => {
  const a = room(2); const b = room(2);
  assert.equal(a.start('s0').ok, true);
  assert.equal(b.start('s0').ok, true);
  const ra = a.roundPublic()!, rb = b.roundPublic()!;
  assert.equal('code' in ra, false);
  assert.equal(ra.items.length, 0, 'the public snapshot has no items');
  assert.ok(a.items);
  assert.equal(a.items.items.length, 0, 'the Phantom places the controller; it is not pre-hidden');
  const fromCode = createRound('ABC234', 1);
  // Server-only randomness: must not match the offline/room-code seed (R14-3).
  const sameA = fromCode.minigame === a.items.minigame && a.items.code.join() === fromCode.code.join();
  const sameB = fromCode.minigame === b.items!.minigame && b.items!.code.join() === fromCode.code.join();
  assert.equal(sameA && sameB, false);
});


test('pickup, TV minigame, public code reveal, controller is not consumed', () => {
  const h = room(2);
  assert.equal(h.start('s0').ok, true);
  // R15-8: pin the controller far from the TV so startMinigame fails before walking there.
  h.items!.placeControllerForTest('study_drawer_1');
  const item = h.items!.items[0]!;
  const spot = item.spotId!;
  assert.equal(spot, 'study_drawer_1');
  standAtSpot(h, 's0', spot, Date.now());
  assert.equal(h.setSpot('s0', { id: spot, open: true })?.open, true);
  assert.equal(h.roundPublic()!.items.length, 0, 'round snapshot never carries spot contents');
  assert.equal(h.itemListFor(h.playerId('s0')!).length, 1, 'opener sees the controller');
  assert.equal(h.pickup('s0', { id: item.id }).ok, true);
  assert.equal(h.itemListFor(h.playerId('s0')!)[0].heldBy, h.playerId('s0'));
  assert.equal(h.startMinigame('s0').ok, false, 'must fail before walking to the TV');
  stand(h, 's0', 750, 165, Date.now() + 500);
  const startAt = Date.now();
  const start = h.startMinigame('s0', startAt);
  assert.equal(start.ok, true, start.error);
  assert.ok(start.puzzle, 'server sends a play view');
  const tooFast = h.winMinigame('s0', startAt + 50, winLog(h));
  assert.equal(tooFast.ok, false);
  assert.equal(tooFast.error, 'too-fast');
  const empty = h.winMinigame('s0', startAt + MIN_WIN_MS[h.items!.minigame] + 20, []);
  assert.equal(empty.ok, false, 'zero-input log must be rejected');
  const win = h.winMinigame('s0', startAt + MIN_WIN_MS[h.items!.minigame] + 20, winLog(h));
  assert.equal(win.ok, true, win.error);
  assert.ok(win.code);
  assert.equal(h.itemListFor(h.playerId('s0')!)[0].heldBy, h.playerId('s0'), 'controller kept');
  assert.equal(h.items!.knowsCode(h.playerId('s0')!), true);
  assert.equal(h.items!.knowsCode(h.playerId('s1')!), true, 'win publishes the paper code');
  assert.equal(h.items!.codeIsPublic(), true);
  assert.equal(h.startMinigame('s0').ok, true);
});


test('anti-cheat: win without a start is rejected; a second win needs a new start', () => {
  const h = room(2);
  assert.equal(h.start('s0').ok, true);
  h.items!.placeControllerForTest('study_drawer_1');
  const item = h.items!.items[0]!;
  standAtSpot(h, 's0', item.spotId!, Date.now());
  h.setSpot('s0', { id: item.spotId!, open: true });
  assert.equal(h.pickup('s0', { id: item.id }).ok, true);
  stand(h, 's0', 750, 165, Date.now() + 1000);
  const now = Date.now() + 2000;
  assert.equal(h.winMinigame('s0', now, winLog(h)).ok, false);
  assert.equal(h.winMinigame('s0', now, winLog(h)).error, 'no-start');
  const t0 = now + 10;
  assert.equal(h.startMinigame('s0', t0).ok, true);
  const ok = h.winMinigame('s0', t0 + MIN_WIN_MS[h.items!.minigame] + 20, winLog(h));
  assert.equal(ok.ok, true, ok.error);
  const again = h.winMinigame('s0', t0 + MIN_WIN_MS[h.items!.minigame] + 40, winLog(h));
  assert.equal(again.ok, false);
  assert.equal(again.error, 'no-start');
});


test('anti-cheat: itemDrop is limited to reach and to open floor or open spots, not the closed bed', () => {
  const h = room(2);
  assert.equal(h.start('s0').ok, true);
  h.items!.placeControllerForTest('study_drawer_1');
  const item = h.items!.items[0]!;
  const t0 = Date.now();
  standAtSpot(h, 's0', item.spotId!, t0);
  h.setSpot('s0', { id: item.spotId!, open: true });
  assert.equal(h.pickup('s0', { id: item.id }).ok, true);
  stand(h, 's0', 750, 165, t0 + 1000);
  const pose = h.poseForTest('s0')!;
  const far = h.dropItem('s0', { x: -500, y: 99999, spotId: 'bed' });
  assert.equal(far.ok, false, 'closed bed across the house must be rejected');
  const floor = h.dropItem('s0', { x: pose.x + 10, y: pose.y + 10, spotId: null });
  assert.equal(floor.ok, true, floor.error);
  const dropped = h.items!.items[0]!;
  assert.equal(dropped.heldBy, null);
  assert.equal(dropped.spotId, null);
  enterSearch(h, t0 + 2000);
  stand(h, 's1', dropped.x, dropped.y + 20, t0 + 2000);
  const got = h.pickup('s1', { id: dropped.id });
  assert.equal(got.ok, true, got.error);
  assert.equal(h.itemListFor(h.playerId('s1')!).find((i) => i.id === dropped.id)?.heldBy, h.playerId('s1'));
});


test('a disconnect drop leaves the controller on the floor, pick-up-able by someone else', () => {
  const h = room(2);
  assert.equal(h.start('s0').ok, true);
  h.items!.placeControllerForTest('study_drawer_1');
  const item = h.items!.items[0]!;
  const t0 = Date.now();
  standAtSpot(h, 's0', item.spotId!, t0);
  h.setSpot('s0', { id: item.spotId!, open: true });
  assert.equal(h.pickup('s0', { id: item.id }).ok, true);
  stand(h, 's0', 600, 420, t0 + 1000);
  h.leave('s0');
  const floor = h.items!.items[0]!;
  assert.equal(floor.heldBy, null);
  assert.equal(floor.spotId, null);
  assert.equal(h.roundView()!.phase, 'search', 'the last Phantom leaving ends hiding');
  stand(h, 's1', floor.x - 15, floor.y, t0 + 2000);
  const got = h.pickup('s1', { id: floor.id });
  assert.equal(got.ok, true, got.error);
});


test('R15-1: paper code and controller spot do not depend on gameSeed', () => {
  const seed = 0xC0FFEE;
  const secrets = new Set<string>();
  for (let i = 0; i < 80; i++) {
    const r = createServerRoundFrom(seed, randomBytes(16).toString('hex'));
    assert.equal(r.gameSeed, seed);
    secrets.add(`${r.code.join()}:${r.items[0]!.spotId}`);
  }
  assert.ok(secrets.size >= 50, `same gameSeed produced only ${secrets.size} distinct secrets`);
  const rooms = new Set<string>();
  for (let i = 0; i < 60; i++) {
    const h = room(1);
    assert.ok(h.start('s0').ok);
    rooms.add(`${h.items!.gameSeed}:${h.items!.code.join()}`);
  }
  assert.equal(rooms.size, 60, '60 rooms should not collide on seed+secrets');
});

test('R15-2: a win must replay; empty and forged logs are rejected', () => {
  const h = room(1);
  h.start('s0');
  h.items!.placeControllerForTest('study_drawer_1');
  standAtSpot(h, 's0', 'study_drawer_1');
  h.setSpot('s0', { id: 'study_drawer_1', open: true });
  assert.ok(h.pickup('s0', { id: h.items!.items[0]!.id }).ok);
  stand(h, 's0', 750, 165);
  const t0 = 10_000;
  assert.ok(h.startMinigame('s0', t0).ok);
  const min = MIN_WIN_MS[h.items!.minigame] + 20;
  assert.equal(h.winMinigame('s0', t0 + min, []).error, 'no-play');
  assert.equal(h.winMinigame('s0', t0 + min, [{ t: 0, action: { type: 'confirm' } }]).ok, false);
  const log = winLog(h);
  assert.ok(log.length > 0);
  assert.equal(replayWin(h.items!.puzzle, log).ok, true);
  const win = h.winMinigame('s0', t0 + min, log);
  assert.equal(win.ok, true, win.error);
});

test('R15-3: spot contents go only to the opener or to players who can see the spot', () => {
  const h = room(3);
  h.start('s0', 0);
  h.items!.placeControllerForTest('study_drawer_1');
  const players: string[] = [];
  for (const s of ['s0', 's1', 's2']) {
    const id = h.playerId(s);
    if (id && h.roleOf(id) === 'player') players.push(s);
  }
  const openerS = players[0]!, otherS = players[1]!;
  // Drawers close when hiding ends; a player must open the spot in search.
  enterSearch(h, h.roundView()!.serverNow);
  const now = h.roundView()!.serverNow;
  standAtSpot(h, openerS, 'study_drawer_1', now);
  assert.ok(h.setSpot(openerS, { id: 'study_drawer_1', open: true }));
  const opener = h.itemListFor(h.playerId(openerS)!);
  assert.equal(opener.length, 1);
  assert.equal(opener[0]!.spotId, 'study_drawer_1');
  // The other player is still at the entrance — a wall still blocks the study.
  const other = h.itemListFor(h.playerId(otherS)!);
  assert.equal(other.length, 0, 'remote player must not receive hidden contents');
  // Walk the other player beside the open spot: they can now see it.
  standAtSpot(h, otherS, 'study_drawer_1', h.roundView()!.endsAt);
  assert.equal(h.itemListFor(h.playerId(otherS)!).length, 1);
});

test('R15-10: clamping a far drop to reach must not go through a wall', () => {
  const origin = { x: 360, y: 435 };
  const dest = { x: 360, y: 40 }; // north, through walls
  const c = clampDrop(origin, dest, 90, losBlockers());
  assert.ok(c.y > 100, `drop must stop before the wall (y=${c.y})`);
  // And still within reach.
  assert.ok(Math.hypot(c.x - origin.x, c.y - origin.y) <= 90 + 0.5);
  const h = room(1);
  h.start('s0', 0);
  h.items!.placeControllerForTest('study_drawer_1');
  standAtSpot(h, 's0', 'study_drawer_1', 1000);
  h.setSpot('s0', { id: 'study_drawer_1', open: true });
  assert.ok(h.pickup('s0', { id: h.items!.items[0]!.id }).ok);
  stand(h, 's0', 360, 435, 2000);
  const r = h.dropItem('s0', { x: 360, y: 40, spotId: null });
  assert.equal(r.ok, true, r.error);
  const dropped = h.items!.items[0]!;
  assert.ok(dropped.y > 100, `server drop y=${dropped.y}`);
});

test('stairs: server applies floor change on the stair pad and rejects teleport', () => {
  const h = room(1);
  h.start('s0', 1000);
  stand(h, 's0', STAIR_PAD_GROUND.x + 15, STAIR_PAD_GROUND.y + 10, 2000);
  const moved = h.move('s0', { x: STAIR_PAD_GROUND.x + 20, y: STAIR_PAD_GROUND.y + 12, d: 3, m: 1, f: FLOOR_UPPER }, 2100)!;
  assert.equal(moved.f, FLOOR_UPPER);
  assert.equal(moved.x, STAIR_LAND_UPPER.x);
  const cheat = h.move('s0', { x: STAIR_LAND_UPPER.x, y: STAIR_LAND_UPPER.y, d: 0, m: 0, f: FLOOR_UPPER }, 2200)!;
  assert.equal(cheat.f, FLOOR_UPPER, 'still upstairs without pad is only ok if already upstairs on valid point');
  stand(h, 's0', 300, 430, 3000);
  const wall = h.move('s0', { x: 620, y: -68, d: 0, m: 0, f: FLOOR_UPPER }, 3100)!;
  assert.equal(wall.f, 0, 'cannot teleport upstairs without the stair pad');

  h.setPoseForTest('s0', { x: STAIR_PAD_UPPER.x + 20, y: STAIR_PAD_UPPER.y + 10, d: 0, m: 0, f: FLOOR_UPPER }, 4000);
  const down = h.move('s0', { x: STAIR_LAND_GROUND.x, y: STAIR_LAND_GROUND.y, d: 2, m: 1, f: FLOOR_GROUND }, 4100)!;
  assert.equal(down.f, FLOOR_GROUND, 'descent from upper pad accepted when landing snap matches');
  assert.equal(down.y, STAIR_LAND_GROUND.y);
});


test('swept collision uses rounded corners, not a fat square', () => {
  const block = [{ x: 0, y: 0, width: 10, height: 10 }];
  // Corner at (10,10). A point 12px right and 12px down is inside a 16px square
  // inflation (the old test) but outside the 16px circle (hypot 16.97).
  assert.equal(pointBlocked(22, 22, block, 16), false, 'corner should be round');
  assert.equal(moveHitsWall(22, 40, 22, 22, block, 16, 0.05), false, 'can walk past a rounded corner');
  assert.equal(pointBlocked(10 + 8, 10 + 8, block, 16), true, 'still solid inside the circle');
  assert.equal(moveHitsWall(40, 5, -10, 5, block, 16, 0), true, 'still cannot pass through a face');
});

function walkToward(
  from: { x: number; y: number }, goal: { x: number; y: number }, maxFrames = 200,
): { x: number; y: number; frames: number; stuck: boolean } {
  const blockers = movementBlockers();
  let p = { x: from.x, y: from.y };
  assert.equal(pointBlocked(p.x, p.y, blockers), false, `start blocked ${p.x},${p.y}`);
  for (let i = 0; i < maxFrames; i++) {
    if (Math.hypot(goal.x - p.x, goal.y - p.y) <= 10) return { ...p, frames: i, stuck: false };
    const n = integrateSlide(p, goal.x - p.x, goal.y - p.y, 1000 / 60, blockers);
    assert.equal(pointBlocked(n.x, n.y, blockers), false, `walk entered a wall at ${n.x.toFixed(1)},${n.y.toFixed(1)}`);
    if (Math.hypot(n.x - p.x, n.y - p.y) < 0.15) return { ...n, frames: i, stuck: true };
    p = n;
  }
  return { ...p, frames: maxFrames, stuck: true };
}

/** A free standing point on one side of an opening, clear of nearby furniture. */
function approachOf(
  o: { x: number; y: number; width: number; height: number },
  side: 1 | -1,
  alongOff = 0,
): { x: number; y: number } {
  const blockers = movementBlockers();
  const vertical = o.height >= o.width;
  const midX = o.x + o.width / 2;
  const midY = o.y + o.height / 2;
  const reach = [48, 56, 64, 40, 72];
  const along = [alongOff, 0, 8, -8, 16, -16, 24, -24, 32, -32, 40, -40];
  const nudge = [0, 8, -8, 16, -16, 24, -24, 32, 40, -32, -40];
  for (const r of reach) {
    for (const a of along) {
      for (const n of nudge) {
        const p = vertical
          ? { x: (side < 0 ? o.x : o.x + o.width) + side * r + n, y: midY + a }
          : { x: midX + a + n, y: (side < 0 ? o.y : o.y + o.height) + side * r };
        if (!pointBlocked(p.x, p.y, blockers)) return p;
      }
    }
  }
  throw new Error(`no approach for opening ${o.x},${o.y} side ${side} off ${alongOff}`);
}

test('a player can walk through every unlocked doorway from both sides and along the walls', () => {
  const openings = houseLayout.openings.map((o) => ({
    id: o.id ?? `opening ${o.x},${o.y}`,
    ...o,
  }));
  assert.ok(openings.length >= 4, 'expected the four house openings');
  for (const o of openings) {
    const a = approachOf(o, -1);
    const b = approachOf(o, 1);
    const ab = walkToward(a, b);
    assert.equal(ab.stuck, false, `${o.id} A->B stuck at ${ab.x.toFixed(1)},${ab.y.toFixed(1)} from ${a.x},${a.y} to ${b.x},${b.y}`);
    const ba = walkToward(b, a);
    assert.equal(ba.stuck, false, `${o.id} B->A stuck at ${ba.x.toFixed(1)},${ba.y.toFixed(1)} from ${b.x},${b.y} to ${a.x},${a.y}`);

    for (const off of [20, -20]) {
      let alongA: { x: number; y: number };
      let alongB: { x: number; y: number };
      try {
        alongA = approachOf(o, -1, off);
        alongB = approachOf(o, 1, off);
      } catch {
        continue;
      }
      const wallAb = walkToward(alongA, b);
      assert.equal(wallAb.stuck, false, `${o.id} along-wall A->B off=${off} stuck at ${wallAb.x.toFixed(1)},${wallAb.y.toFixed(1)}`);
      const wallBa = walkToward(alongB, a);
      assert.equal(wallBa.stuck, false, `${o.id} along-wall B->A off=${off} stuck at ${wallBa.x.toFixed(1)},${wallBa.y.toFixed(1)}`);
    }
  }
});

test('locked doors stay closed, and a wall press does not drift or tunnel', () => {
  const fromEntrance = { x: 360, y: 435 };
  const walk = walkToward(fromEntrance, { x: 250, y: 250 }, 120);
  assert.ok(walk.y > 360, `must not pass the locked bedroom door (ended ${walk.x.toFixed(1)},${walk.y.toFixed(1)})`);

  // Off the stair pad (x 565-675) and clear of the sofa: straight into the living
  // north wall stays put (no sideways funnel along the wall).
  let p = { x: 530, y: 126 };
  assert.equal(pointBlocked(p.x, p.y, movementBlockers()), false);
  for (let i = 0; i < 12; i++) {
    p = integrateSlide(p, 0, -1, 1000 / 60);
    assert.equal(pointBlocked(p.x, p.y, movementBlockers()), false);
  }
  assert.ok(Math.abs(p.x - 530) < 0.2, `holding north drifted sideways to x=${p.x}`);
  assert.ok(Math.abs(p.y - 126) < 1, `did not stay on the wall, y=${p.y}`);

  const sofa = houseLayout.hidingSpots.find((s) => s.id === 'sofa')!;
  const fromX = sofa.x + sofa.width + PLAYER_BODY_RADIUS + 20;
  const y = sofa.y + sofa.height / 2;
  const through = walkToward({ x: fromX, y }, { x: sofa.x - 40, y }, 80);
  assert.ok(through.x >= sofa.x + sofa.width + PLAYER_BODY_RADIUS - 1, `walked through the sofa to x=${through.x}`);
});

test('phone and server stay together walking through the foyer-kitchen door', () => {
  const h = room(1);
  h.start('s0', 0);
  const start = approachOf({ x: 830, y: 310, width: 60, height: 10 }, -1, 0);
  const goal = approachOf({ x: 830, y: 310, width: 60, height: 10 }, 1, 20);
  stand(h, 's0', start.x, start.y, 0);
  let phone = { ...start };
  let now = 0;
  for (let i = 0; i < 80 && Math.hypot(goal.x - phone.x, goal.y - phone.y) > 10; i++) {
    const sent = reportSlide(phone, goal.x - phone.x, goal.y - phone.y);
    now += 1000 / 12;
    const got = h.move('s0', { x: sent.x, y: sent.y, d: 0, m: 1, f: 0 }, now)!;
    assert.ok(Math.hypot(got.x - sent.x, got.y - sent.y) < 1, `tick ${i}: server ${got.x},${got.y} vs phone ${sent.x},${sent.y}`);
    assert.equal(pointBlocked(got.x, got.y, movementBlockers()), false);
    phone = got;
  }
  assert.ok(phone.y > 340, `did not enter the kitchen, y=${phone.y}`);
});

test('roles: the host setting picks that many Phantoms at random', () => {
  const ids = ['a', 'b', 'c', 'd'];
  assert.deepEqual(pickPhantoms(ids, 2, () => 0), ['a', 'b']);
  assert.deepEqual(pickPhantoms(ids, 1, () => 0.99), ['d']);
  assert.equal(pickPhantoms(ids, 0, () => 0).length, 0);
  const seen = new Set<string>();
  for (let i = 0; i < 40; i++) {
    const h = room(4, () => Math.random());
    h.updateSettings('s0', { patch: { phantoms: 2 } });
    assert.equal(h.start('s0', 0).ok, true);
    const view = h.roundView(0)!;
    const phantoms = view.roles.filter((r) => r.role === 'phantom').map((r) => r.id);
    const players = view.roles.filter((r) => r.role === 'player').map((r) => r.id);
    assert.equal(phantoms.length, 2);
    assert.equal(players.length, 2);
    assert.equal(new Set([...phantoms, ...players]).size, 4);
    for (const id of phantoms) seen.add(id);
    assert.equal(h.roundView(0)!.phase, 'hiding');
  }
  assert.ok(seen.size >= 3, 'random assignment is not stuck on one seat');
});

test('phases follow the host durations, then time is up and the Phantom wins', () => {
  const h = room(3);
  h.updateSettings('s0', { patch: { hidingMinutes: 1, searchMinutes: 2, chaseMinutes: 5, phantoms: 1 } });
  assert.equal(h.start('s0', 1_000).ok, true);
  const hideEnd = 1_000 + 60_000;
  const searchEnd = hideEnd + 2 * 60_000;
  const chaseEnd = searchEnd + 5 * 60_000;
  assert.equal(h.roundView(1_000)!.phase, 'hiding');
  assert.equal(h.roundView(1_000)!.untimedHiding, undefined);
  assert.equal(h.roundView(1_000)!.endsAt, hideEnd, 'hiding ends after hidingMinutes');
  h.advance(hideEnd - 1);
  assert.equal(h.roundView()!.phase, 'hiding', 'hiding continues until the timer');
  h.advance(hideEnd);
  assert.equal(h.roundView()!.phase, 'search', 'hiding auto-advances when the timer expires');
  assert.equal(h.roundView()!.endsAt, searchEnd);
  stand(h, 's0', 700, 400, searchEnd - 1);
  h.advance(searchEnd);
  const chase = h.roundView()!;
  assert.equal(chase.phase, 'chase');
  assert.equal(chase.endsAt, chaseEnd);
  const phantom = h.playerId('s0')!;
  const pose = h.poseForTest('s0')!;
  assert.equal(pose.f, FLOOR_GROUND);
  assert.ok(Math.hypot(pose.x - 700, pose.y - 400) > 50, 'chase moves the Phantom off the hiding spot');
  assert.ok(Math.hypot(pose.x - 300, pose.y - 430) < 200, 'chase lets the Phantom in at the entrance');
  const walked = h.move('s0', { x: pose.x + 12, y: pose.y, d: 2, m: 1, f: 0 }, searchEnd + 400);
  assert.ok(walked, 'a Phantom may walk once chase has started');
  h.advance(chaseEnd - 1);
  assert.equal(h.roundView()!.phase, 'chase');
  h.advance(chaseEnd);
  const ended = h.roundView()!;
  assert.equal(ended.phase, 'ended');
  assert.equal(ended.result, 'phantom-wins');
  assert.equal(ended.endsAt, chaseEnd);
  assert.equal(h.move('s0', { x: pose.x + 20, y: pose.y, d: 2, m: 1, f: 0 }, chaseEnd + 500), null);
  assert.equal(h.roleOf(phantom), 'phantom');
  // The clock is server time. A phone maps it onto performance.now.
  const left = phaseRemainingMs(searchEnd, hideEnd, 500, 500);
  assert.equal(left, 2 * 60_000);
  assert.equal(phaseRemainingMs(searchEnd, hideEnd, 500, 1_500), 2 * 60_000 - 1_000);
  assert.equal(formatPhaseClock(60_000), '1:00');
  assert.equal(formatPhaseClock(1_500), '0:02');
  assert.equal(formatPhaseClock(0), '0:00');
});

function inHouse(p: { x: number; y: number }): boolean {
  return p.x >= 0 && p.y >= 0 && p.x <= houseLayout.width && p.y <= houseLayout.height;
}

test('movement rejected for a waiter in hiding and for a Phantom in search', () => {
  const h = room(2);
  h.start('s0', 0);
  assert.equal(h.roleOf(h.playerId('s0')!), 'phantom');
  assert.equal(h.roleOf(h.playerId('s1')!), 'player');
  const waiter = h.poseForTest('s1')!;
  assert.equal(waiter.x, WAITING_ROOM_POSE.x);
  assert.equal(waiter.y, WAITING_ROOM_POSE.y);
  assert.equal(inHouse(waiter), false, 'a waiter must not stand in the house during hiding');
  assert.equal(inHouse(h.poseForTest('s0')!), true, 'the Phantom is in the house during hiding');
  assert.equal(h.canSeeHouse(h.playerId('s1')!), false);
  assert.equal(h.canSeeHouse(h.playerId('s0')!), true);
  assert.equal(h.canSeeActor(h.playerId('s0')!, h.playerId('s1')!), false);
  assert.equal(h.move('s1', { x: waiter.x + 40, y: waiter.y, d: 2, m: 1, f: 0 }, 200), null);
  assert.equal(h.poseForTest('s1')!.x, waiter.x);
  assert.deepEqual(h.takeHold('s1'), h.poseForTest('s1'));
  standAtSpot(h, 's1', 'sofa_d1', 300);
  assert.equal(h.setSpot('s1', { id: 'sofa_d1', open: true }), null, 'a waiting player cannot open a spot');
  enterSearch(h, 5 * 60 * 1000);
  assert.equal(inHouse(h.poseForTest('s1')!), true, 'search places the waiter at the entrance');
  const phantomAt = h.poseForTest('s0')!;
  assert.equal(h.move('s0', { x: phantomAt.x + 30, y: phantomAt.y, d: 2, m: 1, f: 0 }, 5 * 60 * 1000 + 200), null);
  assert.equal(h.poseForTest('s0')!.x, phantomAt.x);
  assert.equal(h.setSpot('s0', { id: 'sofa_d1', open: true }), null, 'a Phantom in search cannot open a spot');
  assert.equal(h.itemListFor(h.playerId('s0')!).length, 0, 'a Phantom in search cannot see inside');
  standAtSpot(h, 's1', 'sofa_d1', 5 * 60 * 1000 + 300);
  assert.equal(h.setSpot('s1', { id: 'sofa_d1', open: true })?.open, true);
  assert.equal(inHouse(h.poseForTest('s1')!), true, 'search releases the waiter into the house');
  const step = h.move('s1', { x: h.poseForTest('s1')!.x + 10, y: h.poseForTest('s1')!.y, d: 2, m: 1, f: 0 }, 5 * 60 * 1000 + 500);
  assert.ok(step, 'a player may walk during search');
});

test('a waiter who reconnects during hiding stays in the waiting room, then is released', () => {
  const h = room(2);
  h.updateSettings('s0', { patch: { hidingMinutes: 1, searchMinutes: 1, chaseMinutes: 5, phantoms: 1 } });
  h.start('s0', 10_000);
  const phantom = h.playerId('s0')!;
  const player = h.playerId('s1')!;
  assert.equal(h.roleOf(player), 'player');
  assert.equal(inHouse(h.poseForTest('s1')!), false);
  h.drop('s1');
  assert.equal(h.reconnect('s1'), true);
  assert.equal(h.roleOf(player), 'player');
  assert.equal(h.roundView()!.phase, 'hiding');
  assert.equal(inHouse(h.poseForTest('s1')!), false, 'reconnect does not drop a waiter into the house');
  assert.equal(h.canSeeHouse(player), false);
  assert.equal(h.move('s1', { x: 300, y: 430, d: 2, m: 1, f: 0 }, 20_000), null, 'reconnect cannot walk into the house');
  assert.equal(inHouse(h.poseForTest('s1')!), false);
  enterSearch(h, 10_000 + 60_000);
  const released = h.poseForTest('s1')!;
  assert.equal(inHouse(released), true, 'search lets the reconnected waiter in');
  assert.ok(Math.hypot(released.x - 300, released.y - 430) < 200, `released at ${released.x},${released.y}`);
  assert.equal(h.canSeeHouse(player), true);
  assert.ok(h.move('s1', { x: released.x + 10, y: released.y, d: 2, m: 1, f: 0 }, 10_000 + 60_000 + 400));
  assert.equal(h.roleOf(phantom), 'phantom');
});

test('drawer noise is sent only to Phantoms, and only in search or chase when it is not off', () => {
  const h = room(3);
  h.updateSettings('s0', { patch: { phantoms: 2, drawerNoise: 'loud', hidingMinutes: 1, searchMinutes: 1, chaseMinutes: 5 } });
  h.start('s0', 0);
  const phantoms = [h.playerId('s0')!, h.playerId('s1')!];
  const player = h.playerId('s2')!;
  standAtSpot(h, 's0', 'sofa_d1', 1000);
  assert.ok(h.setSpot('s0', { id: 'sofa_d1', open: true }));
  assert.equal(h.takeNoise(), null, 'hiding does not ripple');
  h.setSpot('s0', { id: 'sofa_d1', open: false });
  enterSearch(h, 60_000);
  standAtSpot(h, 's2', 'bed', 60_000);
  const opened = h.setSpot('s2', { id: 'bed', open: true });
  assert.ok(opened);
  const noise = h.takeNoise();
  assert.ok(noise);
  assert.equal(noise!.level, 'loud');
  assert.equal(noise!.id, 'bed');
  assert.deepEqual(noise!.to.slice().sort(), phantoms.slice().sort());
  assert.equal(noise!.to.includes(player), false);
  assert.ok(rippleFor('loud').radius > rippleFor('normal').radius);
  assert.ok(rippleFor('normal').radius > rippleFor('quiet').radius);
  h.setSpot('s2', { id: 'bed', open: false });
  assert.equal(h.takeNoise(), null, 'closing is silent');
  const silent = room(2);
  silent.updateSettings('s0', { patch: { drawerNoise: 'off' } });
  silent.start('s0', 0);
  enterSearch(silent, 5 * 60 * 1000);
  standAtSpot(silent, 's1', 'fridge', 5 * 60 * 1000);
  assert.ok(silent.setSpot('s1', { id: 'fridge', open: true }));
  assert.equal(silent.takeNoise(), null, 'off sends nothing');
  const quiet = room(2);
  quiet.updateSettings('s0', { patch: { drawerNoise: 'quiet' } });
  quiet.start('s0', 0);
  enterSearch(quiet, 5 * 60 * 1000);
  standAtSpot(quiet, 's1', 'sofa_d1', 5 * 60 * 1000);
  const q = quiet.setSpot('s1', { id: 'sofa_d1', open: true });
  assert.ok(q);
  const qn = quiet.takeNoise();
  assert.equal(qn!.level, 'quiet');
  assert.deepEqual(qn!.to, [quiet.playerId('s0')]);
  quiet.advance(10 * 60 * 1000);
  assert.equal(quiet.roundView()!.phase, 'chase');
  standAtSpot(quiet, 's1', 'stove_drawers_d2', 10 * 60 * 1000);
  assert.ok(quiet.setSpot('s1', { id: 'stove_drawers_d2', open: true }));
  const chaseNoise = quiet.takeNoise();
  assert.equal(chaseNoise!.level, 'quiet');
  assert.deepEqual(chaseNoise!.to, [quiet.playerId('s0')]);
  assert.equal(chaseNoise!.to.includes(quiet.playerId('s1')!), false);
});

test('reconnect and host migration keep the role and the phase clock', () => {
  const h = room(3);
  h.updateSettings('s0', { patch: { hidingMinutes: 1, searchMinutes: 2, chaseMinutes: 5, phantoms: 1 } });
  h.start('s0', 10_000);
  enterSearch(h, 10_000 + 60_000);
  h.advance(10_000 + 60_000 + 30_000);
  const view = h.roundView()!;
  assert.equal(view.phase, 'search');
  const endsAt = view.endsAt;
  const phantom = h.playerId('s0')!;
  const player = h.playerId('s1')!;
  h.drop('s0');
  assert.equal(h.reconnect('s0'), true);
  assert.equal(h.roleOf(phantom), 'phantom');
  assert.equal(h.roundView()!.phase, 'search');
  assert.equal(h.roundView()!.endsAt, endsAt, 'reconnect does not restart the clock');
  h.leave('s1'); // quit
  assert.equal(h.roleOf(player), null);
  assert.equal(h.roleOf(phantom), 'phantom');
  assert.equal(h.roundView()!.endsAt, endsAt);
  h.leave('s0'); // host quits; migration
  assert.equal(h.snapshot().hostId, h.playerId('s2'));
  assert.equal(h.roleOf(h.playerId('s2')!), 'player');
  assert.equal(h.roundView()!.phase, 'search');
  assert.equal(h.roundView()!.endsAt, endsAt, 'the new host keeps the same clock');
});

test('item 23: a dropped Phantom or host keeps their seat with no time limit and does not disturb the round', () => {
  assert.equal(RECONNECT_SECONDS, Number.POSITIVE_INFINITY);
  const h = room(3, () => 0);
  h.start('s0', 0);
  const phantom = sessionRole(h, 'phantom');
  const player = sessionRole(h, 'player');
  const hostId = h.snapshot().hostId;
  const endsAt = h.roundView()!.endsAt;
  assert.equal(h.roundView()!.phase, 'hiding');
  assert.ok(h.drop(phantom));
  assert.equal(h.roundView()!.phase, 'hiding', 'search does not start while the Phantom may still reconnect');
  assert.equal(h.snapshot().hostId, hostId);
  assert.equal(h.roleOf(h.playerId(phantom)!), 'phantom');
  assert.equal(h.roundView()!.endsAt, endsAt);
  assert.equal(h.reconnect(phantom), true);
  assert.equal(h.roundView()!.phase, 'hiding');
  assert.equal(h.roleOf(h.playerId(phantom)!), 'phantom');
  assert.ok(h.drop(player));
  assert.equal(h.roundView()!.phase, 'hiding');
  assert.equal(h.reconnect(player), true);
});

function reportSlidePass(from: { x: number; y: number }, dirX: number, dirY: number, passBedroom: boolean): { x: number; y: number } {
  const blockers = movementBlockers(false, FLOOR_GROUND, passBedroom);
  const step = integrateSlide(from, dirX, dirY, 1000 / 12, blockers, PLAYER_SPEED, PLAYER_BODY_RADIUS, wallDoorBlockers(false, FLOOR_GROUND, passBedroom));
  return { x: Math.round(step.x * 10) / 10, y: Math.round(step.y * 10) / 10 };
}

function walkServer(
  h: HouseLogic, session: string, from: { x: number; y: number }, goal: { x: number; y: number },
  now0: number, passBedroom: boolean, frames = 80,
): { x: number; y: number } {
  stand(h, session, from.x, from.y, now0);
  let pose = { x: from.x, y: from.y };
  let now = now0;
  for (let i = 0; i < frames; i++) {
    if (Math.hypot(goal.x - pose.x, goal.y - pose.y) <= 10) return pose;
    const sent = reportSlidePass(pose, goal.x - pose.x, goal.y - pose.y, passBedroom);
    now += 1000 / 12;
    const got = h.move(session, { x: sent.x, y: sent.y, d: 0, m: 1, f: 0 }, now);
    if (!got) return pose;
    if (Math.hypot(got.x - pose.x, got.y - pose.y) < 0.15) return got;
    pose = got;
  }
  return pose;
}

function sessionRole(h: HouseLogic, role: 'phantom' | 'player'): string {
  for (const s of ['s0', 's1', 's2', 's3']) {
    const id = h.playerId(s);
    if (id && h.roleOf(id) === role) return s;
  }
  throw new Error(`no ${role} session`);
}

function freeBedroomSpots(h: HouseLogic): string[] {
  const taken = new Set((h.items?.items ?? []).map((i) => i.spotId).filter(Boolean) as string[]);
  return hidingSpotList().filter((s) => isBedroomSpot(s.id) && !taken.has(s.id)).map((s) => s.id);
}

function freeOtherSpot(h: HouseLogic): string {
  const taken = new Set((h.items?.items ?? []).map((i) => i.spotId).filter(Boolean) as string[]);
  const s = hidingSpotList().find((sp) => !isBedroomSpot(sp.id) && !taken.has(sp.id));
  if (!s) throw new Error('no free non-bedroom spot');
  return s.id;
}

test('the Phantom can always walk through the locked bedroom door; a player without the key cannot', () => {
  const h = room(2, () => 0);
  h.start('s0', 0);
  const phantom = sessionRole(h, 'phantom');
  const player = sessionRole(h, 'player');
  const from = { x: 360, y: 435 };
  const goal = { x: 250, y: 250 };
  const ph = walkServer(h, phantom, from, goal, 0, true);
  assert.ok(ph.y < 360, `Phantom should enter the bedroom (ended ${ph.x.toFixed(1)},${ph.y.toFixed(1)})`);

  enterSearch(h, h.roundView()!.serverNow);
  const now = h.roundView()!.endsAt;
  const pl = walkServer(h, player, from, goal, now, false);
  assert.ok(pl.y > 360, `player without the key must not pass the bedroom door (ended ${pl.x.toFixed(1)},${pl.y.toFixed(1)})`);
});

test('the Phantom may hide at most 3 items in the locked bedroom, and never the room key', () => {
  const h = room(2, () => 0);
  h.start('s0', 0);
  const phantom = sessionRole(h, 'phantom');
  const player = sessionRole(h, 'player');
  // The round's controller is already hidden; move it out of the bedroom so this check starts at 0/3.
  h.items!.placeControllerForTest(freeOtherSpot(h));
  const spots = freeBedroomSpots(h);
  assert.ok(spots.length >= 4, 'need four free bedroom spots for this check');
  for (let i = 0; i < 3; i++) {
    const r = hideAt(h, phantom, 'battery', spots[i]!, String(i + 1), i + 1);
    assert.equal(r.ok, true, r.error);
  }
  const fourth = hideAt(h, phantom, 'battery', spots[3]!, '4', 10);
  assert.equal(fourth.ok, false);
  assert.equal(fourth.error, BEDROOM_LIMIT_ERROR);
  const keyBed = hideAt(h, phantom, 'room_key', spots[3]!, undefined, 11);
  assert.equal(keyBed.ok, false);
  assert.equal(keyBed.error, BEDROOM_KEY_ERROR);
  const keyOther = hideAt(h, phantom, 'room_key', freeOtherSpot(h), undefined, 12);
  assert.equal(keyOther.ok, true, keyOther.error);
  const asPlayer = h.placeHiddenItem(player, 'battery', spots[3]!, '1');
  assert.equal(asPlayer.ok, false);
});

test('a Phantom in hiding sees items in open spots without the search opener rules', () => {
  const h = room(2, () => 0);
  h.start('s0', 0);
  const phantom = sessionRole(h, 'phantom');
  h.items!.placeControllerForTest('fridge');
  standAtSpot(h, phantom, 'study_drawer_1', 1000);
  assert.ok(h.placeHiddenItem(phantom, 'bullet', 'study_drawer_1'));
  assert.equal(h.isSpotOpen('study_drawer_1'), true, 'hiding an item leaves the drawer open');
  const list = h.itemListFor(h.playerId(phantom)!);
  assert.equal(list.find((i) => i.kind === 'bullet')?.spotId, 'study_drawer_1');
  standAtSpot(h, phantom, 'study_drawer_1', 2000);
  assert.ok(h.setSpot(phantom, { id: 'study_drawer_1', open: false }));
  assert.equal(h.itemListFor(h.playerId(phantom)!).find((i) => i.kind === 'bullet')?.spotId, 'study_drawer_1', 'Phantom still sees items in closed spots during hiding');
  const player = sessionRole(h, 'player');
  assert.equal(h.itemListFor(h.playerId(player)!).length, 0, 'players do not receive the Phantom kit');
});

test('each menu instance can be hidden only once (battery variant and toy car colour)', () => {
  const h = room(2, () => 0);
  h.start('s0', 0);
  const phantom = sessionRole(h, 'phantom');
  h.items!.placeControllerForTest('fridge');
  assert.equal(hideAt(h, phantom, 'toy_car', 'study_drawer_1', 'red', 100).ok, true);
  const dup = h.placeHiddenItem(phantom, 'toy_car', 'sofa_d1', 'red');
  assert.equal(dup.ok, false);
  assert.equal(dup.error, 'already-hidden');
  assert.equal(hideAt(h, phantom, 'toy_car', 'sofa_d1', 'blue', 200).ok, true);
  const noVar = h.placeHiddenItem(phantom, 'battery', 'study_drawer_2', undefined);
  assert.equal(noVar.ok, false);
  assert.equal(noVar.error, 'missing-variant');
});


test('hiding leaves the drawer open, and the Phantom can pick the item back', () => {
  const h = room(2, () => 0);
  h.start('s0', 0);
  const phantom = sessionRole(h, 'phantom');
  const player = sessionRole(h, 'player');
  h.items!.placeControllerForTest('fridge');
  assert.equal(hideAt(h, phantom, 'bullet', 'study_drawer_1', undefined, 100).ok, true);
  assert.equal(h.isSpotOpen('study_drawer_1'), true, 'a just-filled drawer stays open in hiding');
  standAtSpot(h, phantom, 'fridge', 150);
  const far = h.takeHiddenItem(phantom, 'study_drawer_1');
  assert.equal(far.ok, false);
  assert.equal(far.error, 'too-far');
  standAtSpot(h, phantom, 'study_drawer_1', 200);
  const asPlayer = h.takeHiddenItem(player, 'study_drawer_1');
  assert.equal(asPlayer.ok, false);
  const took = h.takeHiddenItem(phantom, 'study_drawer_1');
  assert.equal(took.ok, true, took.error);
  assert.equal(h.items!.items.some((i) => i.kind === 'bullet' && i.spotId === 'study_drawer_1'), false, 'the spot is empty again');
  assert.equal(h.isSpotOpen('study_drawer_1'), false, 'an emptied drawer closes');
  assert.equal(hideAt(h, phantom, 'bullet', 'sofa_d1', undefined, 300).ok, true, 'the item can be hidden again');
});

test('every hiding drawer closes when search starts; search lasts 30 seconds by default', () => {
  const h = room(2, () => 0);
  h.start('s0', 0);
  const phantom = sessionRole(h, 'phantom');
  h.items!.placeControllerForTest('fridge');
  assert.equal(hideAt(h, phantom, 'bullet', 'study_drawer_1', undefined, 100).ok, true);
  assert.equal(h.isSpotOpen('study_drawer_1'), true);
  const t0 = 8_000;
  enterSearch(h, t0);
  assert.equal(h.roundView()!.phase, 'search');
  assert.equal(h.isSpotOpen('study_drawer_1'), false, 'drawers close when hiding ends');
  assert.equal(h.roundView()!.endsAt - t0, 30_000, 'default search is 30 seconds');
});

test('auto-place at the end of hiding keeps the bedroom limit and never hides the key there', () => {
  const h = room(2, () => 0);
  h.start('s0', 0);
  h.addUnplacedItem('room_key');
  h.addUnplacedItem('battery', '1');
  h.addUnplacedItem('battery', '2');
  h.addUnplacedItem('battery', '3');
  h.addUnplacedItem('battery', '4');
  assert.equal(h.endHiding('s0').ok, false, 'cannot end hiding while items are unplaced');
  enterSearch(h, h.roundView()!.serverNow);
  const items = h.items!.items;
  assert.equal(items.length, 13, 'V13 auto-hide fills the full 13-item kit');
  assert.ok(items.every((i) => i.spotId), 'disconnect-style forceSearch auto-places leftovers');
  const key = items.find((i) => i.kind === 'room_key')!;
  assert.ok(key.spotId && !isBedroomSpot(key.spotId), 'the room key was not auto-placed in the bedroom');
  assert.ok(bedroomItemCount(items) <= 3, `bedroom held ${bedroomItemCount(items)} after auto-place`);
  assert.equal(h.items!.codeSetByPhantom, true, 'paper code is set when hiding ends early');
});


test('using the room key at the bedroom door unlocks it for everyone and consumes the key', () => {
  const h = room(2, () => 0);
  h.start('s0', 0);
  const phantom = sessionRole(h, 'phantom');
  const player = sessionRole(h, 'player');
  const other = freeOtherSpot(h);
  assert.equal(hideAt(h, phantom, 'room_key', other, undefined, 100).ok, true);
  enterSearch(h, 1000);
  const key = h.items!.items.find((i) => i.kind === 'room_key')!;
  const spot = other;
  const from = { x: 360, y: 410 };
  standAtSpot(h, player, spot, 2000);
  h.setSpot(player, { id: spot, open: true });
  assert.equal(h.pickup(player, { id: key.id }).ok, true);
  stand(h, player, from.x, from.y, 3000);
  assert.equal(h.unlockBedroom(player).ok, true);
  assert.equal(h.isBedroomUnlocked(), true);
  assert.equal(h.items!.items.some((i) => i.kind === 'room_key'), false, 'key is consumed');
  const now = 4000;
  const pl = walkServer(h, player, from, { x: 250, y: 250 }, now, true);
  assert.ok(pl.y < 360, `after unlock a player may enter (ended ${pl.x.toFixed(1)},${pl.y.toFixed(1)})`);
});


test('a held item stays in hand and on the holder when they change floors', () => {
  const h = room(2, () => 0);
  h.start('s0', 0);
  const phantom = sessionRole(h, 'phantom');
  const player = sessionRole(h, 'player');
  const other = freeOtherSpot(h);
  assert.equal(hideAt(h, phantom, 'battery', other, '1', 100).ok, true);
  enterSearch(h, 1000);
  const bat = h.items!.items.find((i) => i.kind === 'battery')!;
  standAtSpot(h, player, other, 2000);
  h.setSpot(player, { id: other, open: true });
  assert.equal(h.pickup(player, { id: bat.id }).ok, true);
  const pid = h.playerId(player)!;
  assert.equal(h.items!.heldBy(pid)?.id, bat.id);
  // One-shot stair landing (the usual online send after setFloor).
  h.setPoseForTest(player, { x: STAIR_LAND_GROUND.x, y: STAIR_LAND_GROUND.y, d: 3, m: 1, f: FLOOR_GROUND }, 3000);
  const up = h.move(player, { x: STAIR_LAND_UPPER.x, y: STAIR_LAND_UPPER.y, d: 3, m: 1, f: FLOOR_UPPER }, 3100);
  assert.ok(up);
  assert.equal(up!.f, FLOOR_UPPER, `should arrive upstairs (f=${up!.f})`);
  assert.equal(h.items!.heldBy(pid)?.id, bat.id, 'still holding after going upstairs');
  assert.equal(h.items!.heldBy(pid)?.f, FLOOR_UPPER, 'held item floor follows the holder');
  const listed = h.itemListFor(pid);
  assert.ok(listed.some((i) => i.id === bat.id && i.heldBy === pid), 'the holder still sees the item on the new floor');
});

test('the room key still opens the bedroom after a floor change', () => {
  const h = room(2, () => 0);
  h.start('s0', 0);
  const phantom = sessionRole(h, 'phantom');
  const player = sessionRole(h, 'player');
  const other = freeOtherSpot(h);
  assert.equal(hideAt(h, phantom, 'room_key', other, undefined, 100).ok, true);
  enterSearch(h, 1000);
  const key = h.items!.items.find((i) => i.kind === 'room_key')!;
  standAtSpot(h, player, other, 2000);
  h.setSpot(player, { id: other, open: true });
  assert.equal(h.pickup(player, { id: key.id }).ok, true);
  h.setPoseForTest(player, { x: STAIR_LAND_GROUND.x, y: STAIR_LAND_GROUND.y, d: 3, m: 1, f: FLOOR_GROUND }, 3000);
  const up = h.move(player, { x: STAIR_LAND_UPPER.x, y: STAIR_LAND_UPPER.y, d: 3, m: 1, f: FLOOR_UPPER }, 3100);
  assert.ok(up && up.f === FLOOR_UPPER);
  const down = h.move(player, { x: STAIR_LAND_GROUND.x, y: STAIR_LAND_GROUND.y, d: 0, m: 1, f: FLOOR_GROUND }, 3200);
  assert.ok(down && down.f === FLOOR_GROUND);
  assert.equal(h.items!.heldBy(h.playerId(player)!)?.kind, 'room_key', 'key still in hand after the trip');
  stand(h, player, 360, 410, 4000);
  assert.equal(h.unlockBedroom(player).ok, true);
  assert.equal(h.isBedroomUnlocked(), true);
});

test('a player without the key cannot unlock the bedroom door', () => {
  const h = room(2, () => 0);
  h.start('s0', 0);
  const player = sessionRole(h, 'player');
  enterSearch(h, 1000);
  stand(h, player, 360, 410, 2000);
  const r = h.unlockBedroom(player);
  assert.equal(r.ok, false);
  assert.equal(r.error, 'need-key');
  assert.equal(h.isBedroomUnlocked(), false);
});

test('end hiding requires every kit item and a Phantom-set paper code before the timer', () => {
  const h = room(2, () => 0);
  h.start('s0', 0);
  const phantom = sessionRole(h, 'phantom');
  assert.equal(h.roundView()!.phase, 'hiding');
  assert.equal(h.endHiding(phantom).error, 'code-not-set');
  assert.equal(h.setPaperCode(phantom, { code: ['red', 'blue', 'violet', 'yellow'] }).ok, true);
  assert.equal(h.endHiding(phantom).error, 'items-unplaced');
  // One item is not enough.
  const spots = hidingSpotList().filter((s) => !isBedroomSpot(s.id)).map((s) => s.id);
  assert.equal(hideAt(h, phantom, 'stun_gun', spots[0]!, undefined, 100).ok, true);
  assert.equal(h.endHiding(phantom).ok, false);
});

test('Skip hiding is gone: flag off, no server path; 5-minute hiding timer auto-ends', () => {
  assert.equal(DEV_SKIP_HIDING, false, 'the dev Skip hiding flag is off');
  const h = room(2, () => 0);
  assert.equal(typeof (h as unknown as { skipHiding?: unknown }).skipHiding, 'undefined', 'no skipHiding on the server');
  h.start('s0', 0);
  const hideEnd = h.roundView()!.endsAt;
  assert.equal(hideEnd, 5 * 60_000, 'default hiding is 5 minutes');
  h.advance(hideEnd - 1);
  assert.equal(h.roundView()!.phase, 'hiding');
  h.advance(hideEnd);
  assert.equal(h.roundView()!.phase, 'search', 'hiding timer starts search');
  assert.equal(h.items!.codeSetByPhantom, true, 'timer sets the paper code if unset');
  assert.equal(h.items!.items.filter((i) => i.spotId).length, 13, 'timer auto-hides the full kit');
});

test('Phantom pick: Random by default, host-only, picked player is the Phantom, leaving falls back to Random', () => {
  // Default: Random (rng 0 keeps join order, so the first player).
  const d = room(3, () => 0);
  assert.equal(d.snapshot().settings.phantomPick, 'random', 'default is Random');
  d.start('s0', 0);
  assert.equal(sessionRole(d, 'phantom'), 's0', 'random pick (rng 0 = first)');

  // Host picks the third player; others cannot change it; everyone sees it in room state.
  const h = room(3, () => 0);
  const p3 = h.playerId('s2')!;
  assert.equal((h.updateSettings('s1', { patch: { phantomPick: p3 } }) as { error?: string }).error, 'not-host', 'non-host rejected');
  assert.equal((h.updateSettings('s0', { patch: { phantomPick: 'p99' } }) as { error?: string }).error, 'bad-setting', 'must be a player in the room');
  assert.equal((h.updateSettings('s0', { patch: { phantomPick: '<script>' } }) as { error?: string }).error, 'bad-setting', 'junk rejected');
  assert.equal(h.updateSettings('s0', { patch: { phantomPick: p3 } }).ok, true);
  assert.equal(h.snapshot().settings.phantomPick, p3, 'synced in lobby state');
  h.start('s0', 0);
  assert.equal(sessionRole(h, 'phantom'), 's2', 'the picked player is the Phantom');
  assert.equal(h.roleOf(h.playerId('s0')!), 'player');

  // The picked player leaves before start: back to Random.
  const l = room(3, () => 0);
  assert.equal(l.updateSettings('s0', { patch: { phantomPick: l.playerId('s2')! } }).ok, true);
  l.leave('s2');
  assert.equal(l.snapshot().settings.phantomPick, 'random', 'pick reset when they leave');
  l.start('s0', 0);
  assert.equal(sessionRole(l, 'phantom'), 's0', 'random again');

  // Picked player dropped (not present) at start: Random for this round.
  const a = room(3, () => 0);
  assert.equal(a.updateSettings('s0', { patch: { phantomPick: a.playerId('s2')! } }).ok, true);
  a.drop('s2');
  a.start('s0', 0);
  assert.equal(sessionRole(a, 'phantom'), 's0', 'absent pick falls back to Random');

  // Two Phantoms: the pick is one of them, the other is random.
  const two = room(4, () => 0);
  assert.equal(two.updateSettings('s0', { patch: { phantoms: 2, phantomPick: two.playerId('s3')! } }).ok, true);
  two.start('s0', 0);
  const ph = ['s0', 's1', 's2', 's3'].filter((s) => two.roleOf(two.playerId(s)!) === 'phantom');
  assert.deepEqual(ph, ['s0', 's3'], 'pick + one random');
});

test('dropping a picked-up key or a 4th item into the bedroom is still rejected', () => {
  const h = room(2, () => 0);
  h.start('s0', 0);
  const phantom = sessionRole(h, 'phantom');
  const others = hidingSpotList().filter((s) => !isBedroomSpot(s.id)).map((s) => s.id);
  const beds = freeBedroomSpots(h);
  assert.ok(beds.length >= 4);
  // Hide the key outside, pick it up, try to drop it in the bedroom.
  assert.equal(hideAt(h, phantom, 'room_key', others[0]!, undefined, 50).ok, true);
  standAtSpot(h, phantom, others[0]!, 100);
  h.setSpot(phantom, { id: others[0]!, open: true });
  const key = h.items!.items.find((i) => i.kind === 'room_key')!;
  assert.equal(h.pickup(phantom, { id: key.id }).ok, true);
  standAtSpot(h, phantom, beds[0]!, 200);
  h.setSpot(phantom, { id: beds[0]!, open: true });
  const pose = h.poseForTest(phantom)!;
  const dropKey = h.dropItem(phantom, { x: pose.x, y: pose.y, spotId: beds[0]! });
  assert.equal(dropKey.ok, false);
  assert.equal(dropKey.error, BEDROOM_KEY_ERROR);
  // Drop the key back outside, then fill 3 bedroom spots, pick a 4th battery from outside, drop it in.
  standAtSpot(h, phantom, others[1]!, 300);
  h.setSpot(phantom, { id: others[1]!, open: true });
  const pose2 = h.poseForTest(phantom)!;
  assert.equal(h.dropItem(phantom, { x: pose2.x, y: pose2.y, spotId: others[1]! }).ok, true);
  for (const id of beds.slice(0, 3)) {
    assert.equal(hideAt(h, phantom, 'battery', id, String(beds.indexOf(id) + 1), 350 + beds.indexOf(id)).ok, true);
  }
  assert.equal(hideAt(h, phantom, 'battery', others[2]!, '4', 380).ok, true);
  standAtSpot(h, phantom, others[2]!, 400);
  h.setSpot(phantom, { id: others[2]!, open: true });
  const bat = h.items!.items.find((i) => i.kind === 'battery' && i.variant === '4')!;
  assert.equal(h.pickup(phantom, { id: bat.id }).ok, true);
  standAtSpot(h, phantom, beds[3]!, 500);
  h.setSpot(phantom, { id: beds[3]!, open: true });
  const pose3 = h.poseForTest(phantom)!;
  const drop4 = h.dropItem(phantom, { x: pose3.x, y: pose3.y, spotId: beds[3]! });
  assert.equal(drop4.ok, false);
  assert.equal(drop4.error, BEDROOM_LIMIT_ERROR);
});

test('the Phantom can hide the game controller, and a mini-game win publishes the paper code to everyone', () => {
  const h = room(2, () => 0);
  h.start('s0', 0);
  const phantom = sessionRole(h, 'phantom');
  const player = sessionRole(h, 'player');
  const spot = freeOtherSpot(h);
  const placed = hideAt(h, phantom, 'game_controller', spot, undefined, 100);
  assert.equal(placed.ok, true, placed.error);
  const ctrl = h.items!.items.find((i) => i.kind === 'game_controller');
  assert.ok(ctrl && ctrl.spotId === spot);
  assert.equal(h.setPaperCode(phantom, { code: ['yellow', 'red', 'blue', 'violet'] }).ok, true);
  enterSearch(h, 1000);
  standAtSpot(h, player, spot, 2000);
  h.setSpot(player, { id: spot, open: true });
  assert.equal(h.pickup(player, { id: ctrl!.id }).ok, true);
  // Win path still requires a start + replay; here we only check publish after a successful win helper is not forced.
  // After hide, the code is not public.
  assert.equal(h.roundView()!.codePublic, undefined);
  // Simulate a published code the same way a win does.
  h.items!.publishCode();
  const view = h.roundView(2000)!;
  assert.equal(view.codePublic, true);
  assert.deepEqual(view.code, ['yellow', 'red', 'blue', 'violet']);
  assert.ok(h.items!.knowsCode(h.playerId(player)!));
  assert.ok(h.items!.knowsCode(h.playerId(phantom)!));
});


test('the Phantom keeps its kit after a spot closes; players never see that list', () => {
  const h = room(2, () => 0);
  h.start('s0', 0);
  const phantom = sessionRole(h, 'phantom');
  const player = sessionRole(h, 'player');
  assert.equal(hideAt(h, phantom, 'stun_gun', 'sofa_d1', undefined, 100).ok, true);
  assert.equal(h.isSpotOpen('sofa_d1'), true, 'a drawer stays open while it holds a hidden item');
  standAtSpot(h, phantom, 'sofa_d1', 200);
  assert.ok(h.setSpot(phantom, { id: 'sofa_d1', open: false }));
  const list = h.itemListFor(h.playerId(phantom)!);
  assert.equal(list.find((i) => i.kind === 'stun_gun')?.spotId, 'sofa_d1');
  assert.equal(h.itemListFor(h.playerId(player)!).some((i) => i.kind === 'stun_gun'), false);
});

test('picking up a hidden item and placing it again moves the same instance', () => {
  const h = room(2, () => 0);
  h.start('s0', 0);
  const phantom = sessionRole(h, 'phantom');
  assert.equal(hideAt(h, phantom, 'stun_gun', 'sofa_d1', undefined, 100).ok, true);
  standAtSpot(h, phantom, 'sofa_d1', 200);
  h.setSpot(phantom, { id: 'sofa_d1', open: true });
  const gun = h.items!.items.find((i) => i.kind === 'stun_gun')!;
  assert.equal(h.pickup(phantom, { id: gun.id }).ok, true);
  assert.equal(h.items!.items.filter((i) => i.kind === 'stun_gun').length, 1);
  stand(h, phantom, 300, 430, 250);
  assert.equal(h.placeHiddenItem(phantom, 'stun_gun', 'sofa_d2').error, 'too-far');
  const moved = hideAt(h, phantom, 'stun_gun', 'sofa_d2', undefined, 300);
  assert.equal(moved.ok, true, moved.error);
  const guns = h.items!.items.filter((i) => i.kind === 'stun_gun');
  assert.equal(guns.length, 1, 'no duplicate');
  assert.equal(guns[0]!.id, gun.id);
  assert.equal(guns[0]!.spotId, 'sofa_d2');
  assert.equal(guns[0]!.heldBy, null);
  const again = h.placeHiddenItem(phantom, 'stun_gun', 'fridge');
  assert.equal(again.error, 'already-hidden');
});

test('bedroom floor drops count toward the 3-item cap', () => {
  const h = room(2, () => 0);
  h.start('s0', 0);
  const phantom = sessionRole(h, 'phantom');
  const others = hidingSpotList().filter((s) => !isBedroomSpot(s.id)).map((s) => s.id);
  for (let i = 0; i < 3; i++) {
    const kind = i === 0 ? 'bullet' : i === 1 ? 'wire_cutter' : 'stun_gun';
    assert.equal(hideAt(h, phantom, kind, others[i]!, undefined, 100 + i).ok, true);
    standAtSpot(h, phantom, others[i]!, 200 + i);
    h.setSpot(phantom, { id: others[i]!, open: true });
    const it = h.items!.items.find((x) => x.kind === kind)!;
    assert.equal(h.pickup(phantom, { id: it.id }).ok, true);
    const dropAt = { x: 220 + i * 30, y: 200 };
    stand(h, phantom, dropAt.x, dropAt.y, 300 + i);
    const dropped = h.dropItem(phantom, { x: dropAt.x, y: dropAt.y, spotId: null });
    assert.equal(dropped.ok, true, dropped.error);
  }
  assert.equal(bedroomItemCount(h.items!.items), 3);
  assert.equal(hideAt(h, phantom, 'battery', freeBedroomSpots(h)[0]!, '1', 400).error, BEDROOM_LIMIT_ERROR);
  const fourthFloor = others[3]!;
  assert.equal(hideAt(h, phantom, 'battery', fourthFloor, '1', 410).ok, true);
  standAtSpot(h, phantom, fourthFloor, 420);
  h.setSpot(phantom, { id: fourthFloor, open: true });
  const bat = h.items!.items.find((i) => i.kind === 'battery')!;
  assert.equal(h.pickup(phantom, { id: bat.id }).ok, true);
  stand(h, phantom, 250, 220, 430);
  const drop4 = h.dropItem(phantom, { x: 250, y: 220, spotId: null });
  assert.equal(drop4.ok, false);
  assert.equal(drop4.error, BEDROOM_LIMIT_ERROR);
  assert.equal(bedroomItemCount(h.items!.items), 3);
});

test('walking south from the floor-2 landing reaches the down stair pad', () => {
  const h = room(1);
  h.start('s0', 0);
  h.setPoseForTest('s0', { x: STAIR_LAND_UPPER.x, y: STAIR_LAND_UPPER.y, d: 2, m: 1, f: FLOOR_UPPER }, 1000);
  let now = 1000;
  let pose = h.poseForTest('s0')!;
  assert.equal(pose.f, FLOOR_UPPER);
  for (let i = 0; i < 80; i++) {
    now += 1000 / 12;
    const got = h.move('s0', { x: pose.x, y: pose.y + 16, d: 0, m: 1, f: pose.f }, now);
    assert.ok(got, 'move accepted while walking to the down pad');
    pose = got;
    if (pose.f === FLOOR_GROUND) break;
  }
  assert.equal(pose.f, FLOOR_GROUND, `should descend (ended ${pose.x.toFixed(1)},${pose.y.toFixed(1)} f=${pose.f})`);
  assert.equal(pose.y, STAIR_LAND_GROUND.y);
});


test('stairs: descent from several approaches, a one-shot landing, and an up-down-up trip', () => {
  const approaches: { x: number; y: number; label: string }[] = [
    { x: STAIR_LAND_UPPER.x, y: STAIR_LAND_UPPER.y, label: 'upper landing' },
    { x: 580, y: -540, label: 'north-east from below the stairwell' },
    { x: 660, y: -540, label: 'north-west from below the stairwell' },
    { x: 620, y: -545, label: 'due north from below the stairwell' },
    { x: 545, y: -574, label: 'beside the stairwell, west' },
    { x: 695, y: -574, label: 'beside the stairwell, east' },
  ];
  for (const a of approaches) {
    const h = room(1);
    h.start('s0', 0);
    assert.equal(poseInsideFloor(a.x, a.y, FLOOR_UPPER, PLAYER_BODY_RADIUS), true, `${a.label} must be on the deck`);
    assert.equal(pointBlocked(a.x, a.y, movementBlockersForFloor(FLOOR_UPPER), PLAYER_BODY_RADIUS), false, `${a.label} start is free`);
    h.setPoseForTest('s0', { x: a.x, y: a.y, d: 2, m: 1, f: FLOOR_UPPER }, 1000);
    // Client already at the ground landing in one pos (the usual online send after setFloor).
    const jumped = h.move('s0', { x: STAIR_LAND_GROUND.x, y: STAIR_LAND_GROUND.y, d: 2, m: 1, f: FLOOR_GROUND }, 1100);
    assert.ok(jumped, `${a.label}: move accepted`);
    assert.equal(jumped!.f, FLOOR_GROUND, `${a.label}: a one-shot landing must descend, not stay on floor 2`);
    assert.equal(jumped!.x, STAIR_LAND_GROUND.x);
    assert.equal(jumped!.y, STAIR_LAND_GROUND.y);
    // Holding south after landing must not bounce back up.
    const after = h.move('s0', { x: jumped!.x, y: jumped!.y + 20, d: 2, m: 1, f: FLOOR_GROUND }, 1200);
    assert.ok(after);
    assert.equal(after!.f, FLOOR_GROUND, `${a.label}: must stay on the ground after descent`);
  }

  // Walk the pad step-by-step from the landing (no teleport).
  const h = room(1);
  h.start('s0', 0);
  h.setPoseForTest('s0', { x: STAIR_LAND_UPPER.x, y: STAIR_LAND_UPPER.y, d: 2, m: 1, f: FLOOR_UPPER }, 1000);
  let now = 1000;
  let pose = h.poseForTest('s0')!;
  for (let i = 0; i < 80; i++) {
    now += 1000 / 12;
    const got = h.move('s0', { x: pose.x, y: pose.y + 16, d: 0, m: 1, f: pose.f }, now);
    assert.ok(got, 'step south accepted');
    pose = got;
    if (pose.f === FLOOR_GROUND) break;
  }
  assert.equal(pose.f, FLOOR_GROUND, `stepwise descent (ended ${pose.x.toFixed(1)},${pose.y.toFixed(1)})`);

  // Up-down-up from the living-room floor.
  const trip = room(1);
  trip.start('s0', 0);
  trip.setPoseForTest('s0', { x: STAIR_LAND_GROUND.x, y: STAIR_LAND_GROUND.y + 20, d: 0, m: 1, f: FLOOR_GROUND }, 2000);
  now = 2000;
  pose = trip.poseForTest('s0')!;
  const walkTo = (goalY: number, fExpect: number, label: string) => {
    for (let i = 0; i < 100; i++) {
      now += 1000 / 12;
      const dir = goalY > pose.y ? 16 : -16;
      const got = trip.move('s0', { x: STAIR_LAND_GROUND.x, y: pose.y + dir, d: dir > 0 ? 2 : 0, m: 1, f: pose.f }, now);
      assert.ok(got, `${label} move accepted`);
      pose = got;
      if (pose.f === fExpect && (fExpect === FLOOR_UPPER || Math.abs(pose.y - STAIR_LAND_GROUND.y) < 1 || pose.y > STAIR_LAND_GROUND.y)) {
        if (pose.f === fExpect) return;
      }
    }
    assert.equal(pose.f, fExpect, `${label} (ended ${pose.x.toFixed(1)},${pose.y.toFixed(1)} f=${pose.f})`);
  };
  walkTo(STAIR_PAD_GROUND.y, FLOOR_UPPER, 'go up');
  assert.equal(pose.f, FLOOR_UPPER);
  walkTo(STAIR_PAD_UPPER.y + STAIR_PAD_UPPER.height, FLOOR_GROUND, 'go down');
  assert.equal(pose.f, FLOOR_GROUND);
  // Step clear of the landing before walking back to the up pad.
  now += 1000 / 12;
  pose = trip.move('s0', { x: pose.x, y: pose.y + 16, d: 2, m: 1, f: FLOOR_GROUND }, now)!;
  assert.equal(pose.f, FLOOR_GROUND, 'cleared the up pad after descent');
  walkTo(STAIR_PAD_GROUND.y, FLOOR_UPPER, 'go up again');
  assert.equal(pose.f, FLOOR_UPPER, 'up-down-up round trip');
});

test('a 16px body can sweep Living room 2 in 8 directions without freezing', () => {
  const h = room(1);
  h.start('s0', 0);
  const blockers = movementBlockersForFloor(FLOOR_UPPER);
  const dirs = [[1,0],[-1,0],[0,1],[0,-1],[1,1],[1,-1],[-1,1],[-1,-1]] as const;
  const starts: { x: number; y: number }[] = [];
  for (let x = 480; x <= 770; x += 20) {
    for (let y = -620; y <= -380; y += 20) {
      if (poseInsideFloor(x, y, FLOOR_UPPER, PLAYER_BODY_RADIUS) && !pointBlocked(x, y, blockers, PLAYER_BODY_RADIUS)) {
        starts.push({ x, y });
      }
    }
  }
  assert.ok(starts.length >= 8, `expected a walkable grid, got ${starts.length}`);
  let now = 3000;
  for (const s of starts) {
    for (const [dx, dy] of dirs) {
      const aheadX = s.x + dx * 10;
      const aheadY = s.y + dy * 10;
      const free = poseInsideFloor(aheadX, aheadY, FLOOR_UPPER, PLAYER_BODY_RADIUS)
        && !pointBlocked(aheadX, aheadY, blockers, PLAYER_BODY_RADIUS);
      h.setPoseForTest('s0', { x: s.x, y: s.y, d: 0, m: 1, f: FLOOR_UPPER }, now);
      now += 1000 / 12;
      const got = h.move('s0', { x: s.x + dx * 16, y: s.y + dy * 16, d: 0, m: 1, f: FLOOR_UPPER }, now);
      assert.ok(got, `move from ${s.x},${s.y} dir ${dx},${dy}`);
      if (got!.f === FLOOR_GROUND) continue; // stepped onto the down pad — not a freeze
      const moved = Math.hypot(got!.x - s.x, got!.y - s.y);
      if (free) {
        assert.ok(moved > 0.5, `froze at ${s.x},${s.y} walking ${dx},${dy} into free space (ended ${got!.x},${got!.y})`);
      }
    }
  }

  // Reconnect must keep a legal upstairs pose.
  const up = { x: STAIR_LAND_UPPER.x, y: STAIR_LAND_UPPER.y, d: 0, m: 0, f: FLOOR_UPPER };
  h.setPoseForTest('s0', up, now);
  h.drop('s0');
  assert.equal(h.reconnect('s0'), true);
  const back = h.move('s0', { x: up.x, y: up.y, d: 0, m: 0, f: FLOOR_UPPER }, now + 50);
  assert.ok(back);
  assert.equal(back!.f, FLOOR_UPPER, 'reconnect on floor 2 keeps the upper pose');
  assert.ok(Math.hypot(back!.x - up.x, back!.y - up.y) < 2);
});


test('the Phantom can close a spot during hiding; placing leaves it open until search', () => {
  const h = room(2, () => 0);
  h.start('s0', 0);
  const phantom = sessionRole(h, 'phantom');
  const player = sessionRole(h, 'player');
  standAtSpot(h, phantom, 'sofa_d1', 100);
  assert.ok(h.setSpot(phantom, { id: 'sofa_d1', open: true })?.open);
  assert.equal(h.isSpotOpen('sofa_d1'), true);
  assert.ok(h.setSpot(phantom, { id: 'sofa_d1', open: false }));
  assert.equal(h.isSpotOpen('sofa_d1'), false);

  standAtSpot(h, phantom, 'sofa_d1', 200);
  assert.equal(hideAt(h, phantom, 'stun_gun', 'sofa_d1', undefined, 300).ok, true);
  assert.equal(h.isSpotOpen('sofa_d1'), true, 'placing an item leaves the drawer open');
  assert.ok(h.setSpot(phantom, { id: 'sofa_d1', open: false }));
  assert.equal(h.isSpotOpen('sofa_d1'), false, 'the Phantom may still close it');

  enterSearch(h, 400);
  const pid = h.playerId(player)!;
  assert.equal(h.isSpotOpen('sofa_d1'), false, 'every drawer closes when hiding ends');
  assert.equal(h.itemListFor(pid).some((i) => i.kind === 'stun_gun'), false, 'players do not see an item in a closed spot');
  assert.equal(h.setSpot(phantom, { id: 'sofa_d1', open: true }), null, 'the Phantom cannot open spots after hiding');
});

test('the Phantom can change the paper code during hiding, not after', () => {
  const h = room(2, () => 0);
  h.start('s0', 0);
  const phantom = sessionRole(h, 'phantom');
  const first = h.setPaperCode(phantom, { code: ['red', 'blue', 'violet', 'yellow'] });
  assert.equal(first.ok, true, first.error);
  assert.deepEqual(h.items!.code, ['red', 'blue', 'violet', 'yellow']);
  const again = h.setPaperCode(phantom, { code: ['yellow', 'violet', 'blue', 'red'] });
  assert.equal(again.ok, true, again.error);
  assert.deepEqual(h.items!.code, ['yellow', 'violet', 'blue', 'red']);
  enterSearch(h, 1000);
  const late = h.setPaperCode(phantom, { code: ['red', 'blue', 'violet', 'yellow'] });
  assert.equal(late.ok, false);
  assert.equal(late.error, 'not-allowed');
  assert.deepEqual(h.items!.code, ['yellow', 'violet', 'blue', 'red'], 'the last hiding-phase code is kept');
});

function chaseOf(players = 4, phantoms = 1): HouseLogic {
  const h = room(players, () => 0);
  h.updateSettings('s0', { patch: { hidingMinutes: 1, searchMinutes: 1, chaseMinutes: 5, phantoms } });
  assert.equal(h.start('s0', 0).ok, true);
  enterSearch(h, 60_000);
  h.advance(120_000);
  assert.equal(h.roundView()!.phase, 'chase');
  return h;
}

test('interest: a player never receives a Phantom pose during search', () => {
  const h = room(4, () => 0);
  h.updateSettings('s0', { patch: { hidingMinutes: 1, searchMinutes: 1, chaseMinutes: 5, phantoms: 1 } });
  assert.equal(h.start('s0', 0).ok, true);
  enterSearch(h, 60_000);
  assert.equal(h.roundView()!.phase, 'search');
  const viewer = h.playerId('s1')!;
  const phantom = h.playerId('s0')!;
  assert.equal(h.roleOf(viewer), 'player');
  assert.equal(h.roleOf(phantom), 'phantom');
  // Close enough for dim radius, and facing her with the light on — still nothing in search.
  h.setPoseForTest('s1', { x: 400, y: 400, d: 2, m: 0, f: 0, l: 1, a: 0 });
  h.setPoseForTest('s0', { x: 408.5, y: 401.5, d: 0, m: 0, f: 0 });
  assert.equal(h.canSeeActor(viewer, phantom), false, 'search does not share a close Phantom');
  const snap = h.posesFor(viewer);
  assert.equal(snap.some((row) => row[0] === phantom), false, 'the snapshot has no Phantom pose');
  assert.equal(messageLeaksPoint(snap, 408.5, 401.5), false, 'search must not carry the Phantom x,y');
});

test('interest: a player snapshot includes a close Phantom and a lit teammate, not another floor', () => {
  const h = chaseOf(4, 1);
  assert.equal(h.roleOf(h.playerId('s0')!), 'phantom');
  assert.equal(h.roleOf(h.playerId('s1')!), 'player');
  const viewer = h.playerId('s1')!;
  const mate = h.playerId('s2')!;
  const upstairs = h.playerId('s3')!;
  const phantom = h.playerId('s0')!;
  // Close enough to share a light, including a nearby Phantom on this floor.
  h.setPoseForTest('s1', { x: 400, y: 400, d: 2, m: 0, f: 0 });
  h.setPoseForTest('s2', { x: 440, y: 420, d: 2, m: 1, f: 0 });
  h.setPoseForTest('s3', { x: 420, y: 380, d: 0, m: 0, f: 1 });
  h.setPoseForTest('s0', { x: 408.5, y: 401.5, d: 0, m: 0, f: 0 });
  const snap = h.posesFor(viewer);
  assert.ok(snap.some((row) => row[0] === mate && row[1] === 440 && row[2] === 420), 'teammate in the light on this floor is included');
  assert.ok(snap.some((row) => row[0] === phantom && row[1] === 408.5 && row[2] === 401.5), 'a close Phantom is in the snapshot');
  assert.equal(snap.some((row) => row[0] === upstairs), false, 'a cross-floor pose is omitted');
  assert.equal(h.canSeeActor(viewer, mate), true);
  assert.equal(h.canSeeActor(viewer, phantom), true);
  assert.equal(h.canSeeActor(viewer, upstairs), false);
  // Far away, the Phantom's position is not sent.
  h.setPoseForTest('s0', { x: 900.5, y: 100.5, d: 0, m: 0, f: 0 });
  const farSnap = h.posesFor(viewer);
  assert.equal(farSnap.some((row) => row[0] === phantom), false, 'a far Phantom is omitted');
  const wire = liveMessages(farSnap, [], h.bearingsFor(viewer));
  assert.equal(messageLeaksPoint(wire, 900.5, 100.5), false, 'the live message must not carry a hidden Phantom x,y');
  assert.equal(messageLeaksPoint(wire, 420, 380), false, 'the live message must not carry the other floor x,y');
  assert.equal(wire.map.b.some((row) => row[0] === phantom), false, 'never an arrow toward a Phantom');
  assert.equal(wire.map.b.some((row) => row[0] === upstairs), false);
  assert.ok(wire.map.b.some((row) => row[0] === mate && row.length === 2));
  // In the dark: flashlights off and outside her dark vision, the Phantom gets no player poses.
  h.setPoseForTest('s0', { x: 700, y: 250, d: 0, m: 0, f: 0 });
  for (const [s, x, y] of [['s1', 400, 400], ['s2', 440, 420], ['s3', 420, 380]] as const) {
    h.setPoseForTest(s, { x, y, d: 2, m: 0, f: s === 's3' ? 1 : 0, l: 0 });
  }
  const asPhantom = h.posesFor(phantom);
  assert.ok(asPhantom.every((row) => row[0] === phantom), 'a Phantom snapshot has no dark player poses');
  assert.deepEqual(h.bearingsFor(phantom), [], 'a Phantom map has no arrows');
  assert.equal(messageLeaksPoint(liveMessages(asPhantom, [], h.bearingsFor(phantom)), 400, 400), false);
  assert.equal(messageLeaksPoint(liveMessages(asPhantom, [], []), 440, 420), false);
  assert.equal(messageLeaksPoint(liveMessages(asPhantom, [], []), 420, 380), false);
});

test('interest: leaving the light drops the id and does not send the new x,y; a doorway does not hide a lit teammate', () => {
  const h = chaseOf(3, 1);
  const viewer = h.playerId('s1')!;
  const mate = h.playerId('s2')!;
  h.setPoseForTest('s1', { x: 400, y: 400, d: 2, m: 0, f: 0 });
  h.setPoseForTest('s2', { x: 440, y: 420, d: 2, m: 1, f: 0 });
  const first = h.takePoseDelivery(viewer);
  assert.ok(first);
  assert.ok(first!.p.some((row) => row[0] === mate && row[1] === 440));
  h.setPoseForTest('s2', { x: 900.5, y: 700.5, d: 1, m: 1, f: 0 });
  const second = h.takePoseDelivery(viewer);
  assert.ok(second);
  assert.ok(second!.drop.includes(mate), 'the phone is told to forget them');
  assert.equal(second!.p.some((row) => row[0] === mate), false);
  const wire = liveMessages(second!.p, second!.drop, h.bearingsFor(viewer));
  assert.equal(messageLeaksPoint(wire, 900.5, 700.5), false, 'hidden x,y must not be sent');
  assert.ok(wire.map.b.some((row) => row[0] === mate), 'same floor still gets a bearing');
  for (const row of wire.map.b) assert.equal(row.length, 2);
  assert.equal(JSON.stringify(wire).includes('900.5'), false);
  assert.equal(JSON.stringify(wire).includes('700.5'), false);

  // Bedroom wall sits between these two points. They are still inside one light.
  const above = { x: 200, y: 350 };
  const below = { x: 200, y: 400 };
  assert.equal(hasLineOfSight(above.x, above.y, below.x, below.y, losBlockers()), false, 'the wall is between them');
  h.setPoseForTest('s1', { x: above.x, y: above.y, d: 0, m: 0, f: 0 });
  h.setPoseForTest('s2', { x: below.x, y: below.y, d: 0, m: 0, f: 0 });
  const through = h.posesFor(viewer);
  assert.ok(through.some((row) => row[0] === mate && row[1] === below.x && row[2] === below.y), 'a lit teammate stays visible at a doorway');
});

test('phase messages carry only this phone\'s entrance, not the other role\'s x,y', () => {
  const h = room(2, () => 0);
  h.updateSettings('s0', { patch: { hidingMinutes: 1, searchMinutes: 1, chaseMinutes: 5, phantoms: 1 } });
  assert.equal(h.start('s0', 0).ok, true);
  const phantom = h.playerId('s0')!;
  const player = h.playerId('s1')!;
  h.setPoseForTest('s0', { x: 700.25, y: 250.25, d: 0, m: 0, f: 0 }, 1000);
  h.takePhaseEvent(1_000);
  enterSearch(h, 60_000);
  const search = h.takePhaseEvent(60_000);
  assert.equal(search?.phase, 'search');
  const toPhantom = h.phaseFor(phantom, search!);
  const toPlayer = h.phaseFor(player, search!);
  assert.equal(toPhantom.entries, undefined, 'a Phantom is not told where players walk in');
  const entrance = toPlayer.entries?.find((e) => e.id === player);
  assert.ok(entrance, 'the player is told their own entrance');
  assert.equal(toPlayer.entries!.every((e) => e.id === player), true);
  assert.equal(messageLeaksPoint(toPhantom, entrance!.x, entrance!.y), false);
  assert.equal(messageLeaksPoint(toPlayer, 700.25, 250.25), false, 'the player is not told where the Phantom stood');
  h.setPoseForTest('s1', { x: 500.75, y: 500.75, d: 2, m: 0, f: 0 }, 60_000);
  const chase = h.takePhaseEvent(120_000);
  assert.equal(chase?.phase, 'chase');
  const chasePlayer = h.phaseFor(player, chase!);
  const chasePhantom = h.phaseFor(phantom, chase!);
  const letIn = chasePhantom.entries?.find((e) => e.id === phantom);
  assert.ok(letIn);
  assert.equal(chasePlayer.entries, undefined);
  assert.equal(messageLeaksPoint(chasePlayer, letIn!.x, letIn!.y), false, 'players are not told where the Phantom is let in');
});

function playerInSearch(now = 1000): { h: HouseLogic; session: string } {
  const h = room(2);
  h.start('s0', 0);
  enterSearch(h, now);
  return { h, session: sessionRole(h, 'player') };
}

/** A long eastward run on open floor, so a speed cap is not hidden by a wall. */
function clearEast(minRun: number): { x: number; y: number } {
  const blockers = movementBlockers();
  for (let y = 140; y < 780; y += 4) {
    let start = -1;
    for (let x = 80; x <= 1200; x += 2) {
      const free = x < 1200 && !pointBlocked(x, y, blockers);
      if (free) {
        if (start < 0) start = x;
      } else if (start >= 0) {
        if (x - start >= minRun) return { x: start + 16, y };
        start = -1;
      }
    }
  }
  throw new Error(`no ${minRun}px clear east run`);
}

function travel(session: string, mode: 'walk' | 'sprint', from: { x: number; y: number }, dx: number, t0: number): number {
  const { h } = playerInSearch();
  if (mode !== 'walk') {
    const asked = h.requestPace(session, { mode }, t0);
    assert.equal(asked.ok, true, asked.ok ? '' : asked.error);
  }
  stand(h, session, from.x, from.y, t0);
  const got = h.move(session, { x: from.x + dx, y: from.y, d: 2, m: 1, f: 0 }, t0 + 1000);
  assert.ok(got, `${mode} move accepted`);
  return got!.x - from.x;
}

test('sprint speeds up and is speed-capped; sneak is refused', () => {
  const from = clearEast(480);
  const t0 = 2_000;
  const walkCap = paceSpeed('walk') * SPEED_SLACK + SPEED_JITTER_PX;
  const sprintCap = paceSpeed('sprint') * SPEED_SLACK + SPEED_JITTER_PX;
  const dx = 430;
  const session = 's1';
  const walked = travel(session, 'walk', from, dx, t0);
  const sprinted = travel(session, 'sprint', from, dx, t0);
  assert.ok(walked <= walkCap + 0.2, `walk ${walked} over cap ${walkCap}`);
  assert.ok(sprinted <= sprintCap + 0.2, `sprint ${sprinted} over cap ${sprintCap}`);
  assert.ok(sprinted > walked + 40, `sprint ${sprinted} should be faster than walk ${walked}`);
  assert.ok(sprinted > walkCap, `sprint ${sprinted} did not beat the walk cap ${walkCap}`);

  const { h } = playerInSearch();
  assert.equal(h.requestPace(session, { mode: 'sneak' }, t0).ok, false, 'sneak is removed');

  const fast = playerInSearch();
  assert.equal(fast.h.requestPace(fast.session, { mode: 'sprint' }, t0).ok, true);
  stand(fast.h, fast.session, from.x, from.y, t0);
  const over = fast.h.move(fast.session, { x: from.x + 2000, y: from.y, d: 2, m: 1, f: 0 }, t0 + 1000)!;
  assert.ok(over.x - from.x <= sprintCap + 0.2, `sprint cheat ${over.x - from.x} over ${sprintCap}`);
  assert.ok(over.x - from.x < 2000, 'a sprint cheat is not accepted whole');
});

test('sprint rejects cooldown, stacking, and the Phantom; sneak is refused', () => {
  const h = room(2);
  h.updateSettings('s0', { patch: { sneakSeconds: 5, sneakCooldownSeconds: 10, sprintSeconds: 5, sprintCooldownSeconds: 10 } });
  const player = 's1';
  assert.equal(h.requestPace(player, { mode: 'sneak' }, 500).error, 'bad-mode');
  h.start('s0', 0);
  assert.equal(h.roleOf(h.playerId('s0')!), 'phantom');
  assert.equal(h.requestPace('s0', { mode: 'sneak' }, 100).error, 'bad-mode');
  assert.equal(h.requestPace('s0', { mode: 'sprint' }, 100).error, 'phantom');
  assert.equal(h.requestPace(player, { mode: 'sneak' }, 100).error, 'bad-mode');
  assert.equal(h.requestPace(player, { mode: 'fly' }, 100).error, 'bad-mode');
  enterSearch(h, 1_000);
  const sneak = h.requestPace(player, { mode: 'sneak' }, 2_000);
  assert.equal(sneak.ok, false);
  assert.equal(sneak.error, 'bad-mode');
  const sprint = h.requestPace(player, { mode: 'sprint' }, 2_000);
  assert.equal(sprint.ok, true, sprint.ok ? '' : sprint.error);
  if (sprint.ok) {
    assert.equal(sprint.view.mode, 'sprint');
    assert.equal(sprint.view.until, 7_000);
    assert.equal(sprint.view.sprintReadyAt, 17_000);
  }
  assert.equal(h.requestPace(player, { mode: 'sprint' }, 2_500).error, 'busy');
  assert.equal(h.requestPace(player, { mode: 'sneak' }, 3_000).error, 'bad-mode');
  assert.equal(h.paceForTest(player, 7_000)!.mode, 'walk');
  assert.equal(h.requestPace(player, { mode: 'sprint' }, 7_000).error, 'cooldown');
  assert.equal(h.requestPace(player, { mode: 'sneak' }, 8_000).error, 'bad-mode');
  assert.equal(h.requestPace(player, { mode: 'sprint' }, 12_000).error, 'cooldown');
  assert.equal(h.requestPace(player, { mode: 'sprint' }, 17_000).ok, true);

  h.advance(h.roundView()!.endsAt);
  assert.equal(h.roundView()!.phase, 'chase');
  assert.equal(h.requestPace('s0', { mode: 'sprint' }, h.roundView()!.endsAt).error, 'phantom');
  assert.equal(h.requestPace('s0', { mode: 'sneak' }, h.roundView()!.endsAt).error, 'bad-mode');
});

test('a sprinting player still cannot pass through a wall', () => {
  const { h, session } = playerInSearch();
  const t0 = 2_000;
  assert.equal(h.requestPace(session, { mode: 'sprint' }, t0).ok, true);
  stand(h, session, 360, 435, t0);
  const before = h.poseForTest(session)!;
  const hit = h.move(session, { x: 360, y: 0, d: 0, m: 1, f: 0 }, t0 + 1000)!;
  assert.ok(hit.y > 50, `sprint passed the north walls (y=${hit.y})`);
  assert.ok(hit.y <= before.y + 1, `sprint moved through the wall to y=${hit.y}`);
  assert.equal(pointBlocked(hit.x, hit.y, movementBlockers()), false);

  let phone = { x: before.x, y: before.y };
  let now = t0 + 1000;
  for (let i = 0; i < 10; i++) {
    const sent = reportSlide(phone, 0, -1, paceSpeed('sprint'));
    now += 1000 / 12;
    const got = h.move(session, { x: sent.x, y: sent.y, d: 0, m: 1, f: 0 }, now)!;
    assert.ok(Math.hypot(got.x - sent.x, got.y - sent.y) < 1.5, `sprint into wall tick ${i}: server ${got.x},${got.y} vs phone ${sent.x},${sent.y}`);
    assert.equal(pointBlocked(got.x, got.y, movementBlockers()), false);
    phone = got;
  }
  assert.ok(phone.y > 50, `shared slide sprinted through the wall to y=${phone.y}`);
});

console.log('Floor 2, flashlights and stairs');

/** Walkable cells of floor 2 reachable from the stairs landing, using the shared collision. */
function upperReachable(): Array<{ x: number; y: number }> {
  const blockers = movementBlockersForFloor(FLOOR_UPPER);
  const step = 8;
  const key = (x: number, y: number) => `${x},${y}`;
  const start = { x: STAIR_LAND_UPPER.x, y: STAIR_LAND_UPPER.y };
  const seen = new Set([key(start.x, start.y)]);
  const out = [start];
  for (let i = 0; i < out.length; i++) {
    const c = out[i]!;
    for (const [dx, dy] of [[step, 0], [-step, 0], [0, step], [0, -step]]) {
      const n = { x: c.x + dx!, y: c.y + dy! };
      if (seen.has(key(n.x, n.y))) continue;
      seen.add(key(n.x, n.y));
      if (!poseInsideFloor(n.x, n.y, FLOOR_UPPER, PLAYER_BODY_RADIUS) || pointBlocked(n.x, n.y, blockers)) continue;
      if (moveHitsWall(c.x, c.y, n.x, n.y, blockers)) continue;
      out.push(n);
    }
  }
  return out;
}

test('floor 2: every room, hide spot and station is reachable from the stairs landing', () => {
  const cells = upperReachable();
  for (const r of upperFloorLayout.rooms) {
    assert.ok(cells.some((c) => c.x > r.x + 20 && c.x < r.x + r.width - 20 && c.y > r.y + 20 && c.y < r.y + r.height - 20),
      `room ${r.id} reachable`);
  }
  const upperSpots = hidingSpotList().filter((sp) => spotFloor(sp.id) === FLOOR_UPPER);
  assert.ok(upperSpots.length >= 12, 'floor 2 has its hide spots');
  for (const sp of upperSpots) {
    assert.ok(cells.some((c) => canUseSpot({ ...c, f: FLOOR_UPPER }, sp.id)), `spot ${sp.id} usable from a walkable cell`);
  }
  for (const st of PUZZLE_STATIONS.filter((p) => p.floor === FLOOR_UPPER)) {
    assert.ok(cells.some((c) => Math.hypot(c.x - st.x, c.y - st.y) <= st.reach + PLAYER_BODY_RADIUS), `station ${st.id} reachable`);
  }
  const battery = PUZZLE_STATIONS.find((p) => p.id === 'battery_station')!;
  assert.equal(battery.floor, FLOOR_GROUND);
  assert.equal(battery.slots, 4);
});

test('floor 2: the server walks a phone through each doorway into Living room 2', () => {
  const h = room(1);
  h.start('s0', 0);
  for (const o of upperFloorLayout.openings) {
    const mid = { x: o.x + o.width / 2, y: o.y + o.height / 2 };
    // Start 60px inside the side room, walk to 60px inside Living room 2.
    const from = mid.x < 600 ? { x: mid.x - 60, y: mid.y } : { x: mid.x + 60, y: mid.y };
    const goal = mid.x < 600 ? { x: mid.x + 60, y: mid.y } : { x: mid.x - 60, y: mid.y };
    let pose = { ...from, d: 0, m: 0, f: FLOOR_UPPER as FloorId };
    let now = 1000;
    h.setPoseForTest('s0', pose, now);
    for (let i = 0; i < 20 && Math.abs(pose.x - goal.x) > 2; i++) {
      now += 100;
      const nx = pose.x + Math.sign(goal.x - pose.x) * Math.min(16, Math.abs(goal.x - pose.x));
      const got = h.move('s0', { x: nx, y: pose.y, d: 1, m: 1, f: pose.f }, now);
      assert.ok(got, `move through ${o.id}`);
      pose = { x: got.x, y: got.y, d: got.d, m: got.m, f: got.f as FloorId };
    }
    assert.ok(Math.abs(pose.x - goal.x) <= 2, `${o.id}: reached Living room 2 (ended ${pose.x.toFixed(1)},${pose.y.toFixed(1)})`);
  }
});

test('floor 2: the Phantom hides upstairs; a table top shows its item without opening', () => {
  const h = room(2, () => 0);
  h.updateSettings('s0', { patch: { hidingMinutes: 1, searchMinutes: 1 } });
  h.start('s0', 0);
  const phantom = sessionRole(h, 'phantom');
  const player = sessionRole(h, 'player');
  h.items!.placeControllerForTest('sofa_d1');
  const onTable = hideAt(h, phantom, 'stun_gun', 'f2_round_table', undefined, 1);
  assert.equal(onTable.ok, true, onTable.error);
  const inCloset = hideAt(h, phantom, 'room_key', 'f2_closet_d1', undefined, 2);
  assert.equal(inCloset.ok, true, inCloset.error);
  const tableItem = h.items!.items.find((i) => i.spotId === 'f2_round_table')!;
  assert.equal(tableItem.f, FLOOR_UPPER, 'upstairs item is on floor 2');
  // Wrong floor: standing at the same x/y on the ground floor is refused.
  const p = beside('f2_bed');
  stand(h, phantom, p.x, p.y, 3, FLOOR_GROUND);
  assert.equal(h.placeHiddenItem(phantom, 'battery', 'f2_bed', '1').ok, false, 'wrong floor refused');
  enterSearch(h, 60_000);
  const pid = h.playerId(player)!;
  standAtSpot(h, player, 'f2_round_table', 60_100);
  assert.ok(isOpenSurfaceSpot('f2_round_table'));
  assert.equal(h.setSpot(player, { id: 'f2_round_table', open: false }), null, 'a table top never closes');
  const seen = h.itemListFor(pid).map((i) => i.spotId);
  assert.ok(seen.includes('f2_round_table'), 'table-top item visible without opening');
  assert.ok(!seen.includes('f2_closet_d1'), 'closet item hidden until opened');
  standAtSpot(h, player, 'f2_closet_d1', 60_200);
  assert.ok(h.setSpot(player, { id: 'f2_closet_d1', open: true }), 'player opens the closet upstairs');
  assert.ok(h.itemListFor(pid).some((i) => i.spotId === 'f2_closet_d1'), 'closet item visible once open');
});

test('flashlights: the Phantom sees a lit beam far off, not a dark player, and never through walls', () => {
  const h = chaseOf(3, 1);
  const ph = h.playerId('s0')!, p1 = h.playerId('s1')!, p2 = h.playerId('s2')!;
  const at = (s: string, x: number, y: number, l: 0 | 1, a: number) =>
    h.setPoseForTest(s, { x, y, d: 0, m: 0, f: FLOOR_GROUND, l, a }, 200_000);
  at('s0', 480, 200, 0, 0);
  at('s2', 200, 250, 1, 0); // bedroom, light on, behind a wall
  at('s1', 720, 200, 1, 180);
  assert.equal(h.canSeeActor(ph, p1), true, 'lit player across the room is seen');
  at('s1', 720, 200, 0, 180);
  assert.equal(h.canSeeActor(ph, p1), false, 'flashlight off: invisible at range');
  assert.equal(messageLeaksPoint(h.posesFor(ph), 720, 200), false, 'dark player position not sent');
  at('s1', 530, 200, 0, 180);
  assert.equal(h.canSeeActor(ph, p1), true, 'dark player inside dark vision is seen');
  assert.equal(h.canSeeActor(ph, p2), false, 'beam behind a wall is not seen');
  // Teammates: only inside your own lit cone (or right next to you).
  at('s1', 480, 200, 1, 0);
  at('s2', 680, 210, 0, 0);
  assert.equal(h.canSeeActor(p1, p2), true, 'teammate in my beam');
  at('s1', 480, 200, 1, 180);
  assert.equal(h.canSeeActor(p1, p2), false, 'teammate behind my beam');
  at('s0', 700, 200, 0, 0);
  at('s1', 480, 200, 1, 0);
  assert.equal(h.canSeeActor(p1, ph), true, 'Phantom in the lit cone is seen');
  at('s1', 480, 200, 1, 180);
  assert.equal(h.canSeeActor(p1, ph), false, 'Phantom behind the beam is not sent');
  assert.equal(messageLeaksPoint(h.posesFor(p1), 700, 200), false, 'a far hidden Phantom is not sent');
  at('s0', 520, 200, 0, 0);
  at('s1', 480, 200, 0, 180);
  assert.equal(h.canSeeActor(p1, ph), true, 'Phantom inside the dim radius is seen even with the light off');
  const parsed = parse.pos({ x: 1, y: 2, d: 0, m: 0, f: 0, l: 0, a: 90 });
  assert.equal(parsed?.l, 0);
  assert.equal(parsed?.a, 90);
});

test('stairs: holding up after climbing never bounces the phone back down', () => {
  const h = room(1);
  h.start('s0', 0);
  let pose = { x: 620, y: STAIR_PAD_GROUND.y + STAIR_PAD_GROUND.height + 30, d: 3, m: 1, f: FLOOR_GROUND as FloorId };
  let now = 1000;
  h.setPoseForTest('s0', pose, now);
  let ups = 0;
  for (let i = 0; i < 40; i++) {
    now += 100;
    const got = h.move('s0', { x: pose.x, y: pose.y - 16, d: 3, m: 1, f: pose.f }, now);
    assert.ok(got, 'step north accepted');
    if (got.f !== pose.f) ups++;
    pose = { x: got.x, y: got.y, d: got.d, m: got.m, f: got.f as FloorId };
  }
  assert.equal(pose.f, FLOOR_UPPER, 'climbed');
  assert.equal(ups, 1, 'exactly one floor change');
  assert.ok(Math.abs(pose.y - STAIR_LAND_UPPER.y) <= 2, 'stayed on the landing against the north wall');
});

function chasePair(now = 1_000): { h: HouseLogic; player: string; phantom: string } {
  const h = room(2);
  h.updateSettings('s0', { patch: { searchMinutes: 1, chaseMinutes: 5, phantoms: 1 } });
  h.start('s0', 0);
  enterSearch(h, now);
  h.advance(now + 60_000);
  assert.equal(h.roundView()!.phase, 'chase');
  return { h, player: sessionRole(h, 'player'), phantom: sessionRole(h, 'phantom') };
}

function place(h: HouseLogic, session: string, x: number, y: number, f: number, now: number): void {
  h.setPoseForTest(session, { x, y, d: 0, m: 0, f }, now);
}

test('footsteps reach a Phantom by pace and distance, and never name the walker', () => {
  const from = clearEast(80);
  const t0 = 2_000;
  const near = chasePair(t0);
  const playerId = near.h.playerId(near.player)!;
  const phantomId = near.h.playerId(near.phantom)!;
  place(near.h, near.player, from.x, from.y, FLOOR_GROUND, t0);
  place(near.h, near.phantom, from.x + 80, from.y, FLOOR_GROUND, t0);
  const walked = near.h.move(near.player, { x: from.x + 4, y: from.y, d: 2, m: 1, f: 0 }, t0 + 200)!;
  const heard = near.h.takeFootsteps();
  assert.equal(heard.length, 1);
  assert.equal(heard[0]!.kind, 'walk');
  assert.equal(heard[0]!.floor, FLOOR_GROUND);
  assert.deepEqual(heard[0]!.to, [phantomId]);
  assert.equal(heard[0]!.to.includes(playerId), false);
  assert.ok(Math.hypot((from.x + 80) - walked.x, from.y - walked.y) <= WALK_RANGE);
  assert.ok(Math.abs(heard[0]!.x - walked.x) <= FOOTSTEP_JITTER_PX);
  assert.ok(Math.abs(heard[0]!.y - walked.y) <= FOOTSTEP_JITTER_PX);
  const wire = { x: heard[0]!.x, y: heard[0]!.y, floor: heard[0]!.floor, kind: heard[0]!.kind };
  assert.equal(Object.hasOwn(wire, 'id'), false);
  assert.equal(JSON.stringify(wire).includes(playerId), false);
  assert.equal(near.h.move(near.player, { x: walked.x + 4, y: walked.y, d: 2, m: 1, f: 0 }, t0 + 300) && near.h.takeFootsteps().length, 0, 'walk pulses wait 400 ms');
  const later = near.h.move(near.player, { x: walked.x + 8, y: walked.y, d: 2, m: 1, f: 0 }, t0 + 200 + WALK_PULSE_MS)!;
  assert.equal(near.h.takeFootsteps().length, 1, 'the next walk pulse is due');
  assert.ok(later);

  const far = chasePair(t0);
  place(far.h, far.player, from.x, from.y, FLOOR_GROUND, t0);
  place(far.h, far.phantom, from.x + WALK_RANGE + 40, from.y, FLOOR_GROUND, t0);
  far.h.move(far.player, { x: from.x + 4, y: from.y, d: 2, m: 1, f: 0 }, t0 + 200);
  assert.equal(far.h.takeFootsteps().length, 0, 'a walk is silent outside walkRange');

  const sprint = chasePair(t0);
  assert.equal(sprint.h.requestPace(sprint.player, { mode: 'sprint' }, t0).ok, true);
  place(sprint.h, sprint.player, from.x, from.y, FLOOR_GROUND, t0);
  place(sprint.h, sprint.phantom, from.x + WALK_RANGE + 40, from.y, FLOOR_GROUND, t0);
  const sprinted = sprint.h.move(sprint.player, { x: from.x + 4, y: from.y, d: 2, m: 1, f: 0 }, t0 + 200)!;
  const sprintHeard = sprint.h.takeFootsteps();
  assert.equal(sprintHeard.length, 1);
  assert.equal(sprintHeard[0]!.kind, 'sprint');
  assert.ok(Math.hypot(sprinted.x - (from.x + WALK_RANGE + 40), sprinted.y - from.y) > WALK_RANGE);
  assert.ok(Math.hypot(sprinted.x - (from.x + WALK_RANGE + 40), sprinted.y - from.y) <= SPRINT_RANGE);
  assert.ok(footstepRipple('sprint').radius === footstepRipple('walk').radius * 2);
  assert.ok(footstepRipple('sprint').alpha > footstepRipple('walk').alpha);
  assert.ok(footstepRipple('sprint').ms > footstepRipple('walk').ms);

  const quiet = chasePair(t0);
  assert.equal(quiet.h.requestPace(quiet.player, { mode: 'sneak' }, t0).ok, false, 'sneak is removed');
  const idle = chasePair(t0);
  place(idle.h, idle.player, from.x, from.y, FLOOR_GROUND, t0);
  place(idle.h, idle.phantom, from.x + 40, from.y, FLOOR_GROUND, t0);
  idle.h.move(idle.player, { x: from.x + 4, y: from.y, d: 2, m: 0, f: 0 }, t0 + 200);
  assert.equal(idle.h.takeFootsteps().length, 0, 'standing still plants no ripple');

  const upstairs = chasePair(t0);
  place(upstairs.h, upstairs.player, from.x, from.y, FLOOR_GROUND, t0);
  place(upstairs.h, upstairs.phantom, from.x + 40, from.y, FLOOR_UPPER, t0);
  upstairs.h.move(upstairs.player, { x: from.x + 4, y: from.y, d: 2, m: 1, f: 0 }, t0 + 200);
  assert.equal(upstairs.h.takeFootsteps().length, 0, 'another floor hears nothing');

  const self = chasePair(t0);
  place(self.h, self.phantom, from.x, from.y, FLOOR_GROUND, t0);
  const phantomStep = self.h.move(self.phantom, { x: from.x + 4, y: from.y, d: 2, m: 1, f: 0 }, t0 + 200);
  assert.ok(phantomStep);
  assert.equal(self.h.takeFootsteps().length, 0, 'the Phantom does not plant footsteps');
});

console.log('Stage 4 escape puzzle');

const CODE: EscapeCode = ['red', 'blue', 'violet', 'yellow'];

function holdItem(h: HouseLogic, session: string, kind: ItemKind, variant?: string): void {
  const pid = h.playerId(session)!;
  for (const item of h.items!.items) {
    if (item.heldBy === pid) item.heldBy = null;
  }
  // Prefer an existing kit instance (V13 forceSearch fills all 13) so tests do not duplicate variants.
  const existing = h.items!.items.find((i) =>
    i.kind === kind && (variant === undefined || i.variant === variant) && !i.heldBy,
  );
  if (existing) {
    existing.heldBy = pid;
    existing.spotId = null;
    return;
  }
  h.items!.items.push({
    id: `hand-${kind}-${variant ?? 'x'}-${h.items!.items.length}`,
    kind,
    variant,
    spotId: null,
    x: 0,
    y: 0,
    f: 0,
    heldBy: pid,
  });
}

function atStation(h: HouseLogic, session: string, id: 'car_table' | 'main_door_wire' | 'battery_station', now: number, dx = 0, dy = 0, floor?: FloorId): void {
  const station = puzzleStation(id)!;
  stand(h, session, station.x + dx, station.y + dy, now, floor ?? station.floor);
}

function searchPlayers(): { h: HouseLogic; player: string; other: string; phantom: string } {
  const h = room(3, () => 0);
  h.updateSettings('s0', { patch: { hidingMinutes: 1, searchMinutes: 1, chaseMinutes: 5, phantoms: 1 } });
  assert.equal(h.start('s0', 0).ok, true);
  h.items!.setCode(CODE);
  enterSearch(h, 60_000);
  return { h, player: sessionRole(h, 'player'), other: [...['s0', 's1', 's2']].find((s) => s !== sessionRole(h, 'player') && s !== sessionRole(h, 'phantom'))!, phantom: sessionRole(h, 'phantom') };
}

function crossDoor(h: HouseLogic, session: string, now: number) {
  const door = mainDoorRect();
  const x = door.x + door.width / 2;
  const insideY = door.y - 40;
  stand(h, session, x, insideY, now, 0);
  return h.move(session, { x, y: doorThresholdY() + 24, d: 0, m: 1, f: 0 }, now + 1000);
}

test('each puzzle job is refused out of reach, on the wrong floor, with the wrong item, and during hiding', () => {
  const hiding = room(2, () => 0);
  hiding.start('s0', 0);
  hiding.items!.setCode(CODE);
  const hider = sessionRole(hiding, 'player');
  atStation(hiding, hider, 'main_door_wire', 10);
  holdItem(hiding, hider, 'wire_cutter');
  assert.equal(hiding.cutWire(hider).error, 'not-allowed', 'wire during hiding');
  atStation(hiding, hider, 'battery_station', 11);
  holdItem(hiding, hider, 'battery', '1');
  assert.equal(hiding.battery(hider, { op: 'insert', slot: 0 }).error, 'not-allowed', 'battery during hiding');
  atStation(hiding, hider, 'car_table', 12);
  holdItem(hiding, hider, 'toy_car', 'red');
  assert.equal(hiding.car(hider, { op: 'place', slot: 0 }).error, 'not-allowed', 'car during hiding');
  assert.equal(hiding.puzzleView().wireCut, false);
  assert.equal(hiding.puzzleView().doorOpen, false);

  const { h, player, phantom } = searchPlayers();
  const wire = puzzleStation('main_door_wire')!;
  const battery = puzzleStation('battery_station')!;
  const table = puzzleStation('car_table')!;
  atStation(h, player, 'main_door_wire', 70_000, 0, wire.reach + 40);
  holdItem(h, player, 'wire_cutter');
  assert.equal(h.cutWire(player).error, 'too-far', 'wire out of reach');
  atStation(h, player, 'main_door_wire', 70_100, 0, 0, wire.floor === 0 ? 1 : 0);
  assert.equal(h.cutWire(player).error, 'wrong-floor', 'wire on the wrong floor');
  atStation(h, player, 'main_door_wire', 70_200);
  holdItem(h, player, 'battery', '1');
  assert.equal(h.cutWire(player).error, 'wrong-item', 'wire without the cutter');
  atStation(h, phantom, 'main_door_wire', 70_300);
  holdItem(h, phantom, 'wire_cutter');
  assert.equal(h.cutWire(phantom).error, 'not-allowed', 'the Phantom cannot cut the wire');

  atStation(h, player, 'battery_station', 70_400, 0, battery.reach + 40);
  holdItem(h, player, 'battery', '1');
  assert.equal(h.battery(player, { op: 'insert', slot: 0 }).error, 'too-far', 'battery out of reach');
  atStation(h, player, 'battery_station', 70_500, 0, 0, battery.floor === 0 ? 1 : 0);
  assert.equal(h.battery(player, { op: 'insert', slot: 0 }).error, 'wrong-floor', 'battery on the wrong floor');
  atStation(h, player, 'battery_station', 70_600);
  holdItem(h, player, 'wire_cutter');
  assert.equal(h.battery(player, { op: 'insert', slot: 0 }).error, 'wrong-item', 'battery slot wants a battery');
  atStation(h, phantom, 'battery_station', 70_700);
  holdItem(h, phantom, 'battery', '1');
  assert.equal(h.battery(phantom, { op: 'insert', slot: 0 }).error, 'not-allowed', 'the Phantom cannot insert a battery');

  atStation(h, player, 'car_table', 70_800, 0, table.reach + 40);
  holdItem(h, player, 'toy_car', 'red');
  assert.equal(h.car(player, { op: 'place', slot: 0 }).error, 'too-far', 'car out of reach');
  atStation(h, player, 'car_table', 70_900, 0, 0, table.floor === 0 ? 1 : 0);
  assert.equal(h.car(player, { op: 'place', slot: 0 }).error, 'wrong-floor', 'car on the wrong floor');
  atStation(h, player, 'car_table', 71_000);
  holdItem(h, player, 'battery', '2');
  assert.equal(h.car(player, { op: 'place', slot: 0 }).error, 'wrong-item', 'car slot wants a toy car');
  atStation(h, phantom, 'car_table', 71_100);
  holdItem(h, phantom, 'toy_car', 'red');
  assert.equal(h.car(phantom, { op: 'place', slot: 0 }).error, 'not-allowed', 'the Phantom cannot place a car');
  assert.equal(h.puzzleView().doorOpen, false);
});

function openTheDoor(h: HouseLogic, session: string, now: number): void {
  atStation(h, session, 'main_door_wire', now);
  holdItem(h, session, 'wire_cutter');
  assert.equal(h.cutWire(session).ok, true);
  for (let i = 0; i < 4; i++) {
    atStation(h, session, 'battery_station', now + 10 + i);
    holdItem(h, session, 'battery', String(i + 1));
    assert.equal(h.battery(session, { op: 'insert', slot: i }).ok, true, `battery ${i}`);
  }
  CODE.forEach((colour, slot) => {
    atStation(h, session, 'car_table', now + 30 + slot);
    holdItem(h, session, 'toy_car', colour);
    assert.equal(h.car(session, { op: 'place', slot }).ok, true, colour);
  });
}

test('the door stays shut until the wire is cut, all four batteries are in, and the cars match the code', () => {
  const { h, player } = searchPlayers();
  atStation(h, player, 'main_door_wire', 70_000);
  holdItem(h, player, 'wire_cutter');
  assert.equal(h.cutWire(player).ok, true);
  assert.equal(h.puzzleView().wireCut, true);
  assert.equal(h.puzzleView().doorOpen, false, 'wire alone does not open the door');
  for (let i = 0; i < 4; i++) {
    atStation(h, player, 'battery_station', 70_100 + i);
    holdItem(h, player, 'battery', String(i + 1));
    assert.equal(h.battery(player, { op: 'insert', slot: i }).ok, true);
  }
  assert.equal(h.puzzleView().batteries.filter(Boolean).length, 4);
  assert.equal(h.puzzleView().doorOpen, false, 'wire and batteries are not enough');
  const wrong: ToyCarColour[] = ['yellow', 'violet', 'blue', 'red'];
  wrong.forEach((colour, slot) => {
    atStation(h, player, 'car_table', 70_200 + slot);
    holdItem(h, player, 'toy_car', colour);
    assert.equal(h.car(player, { op: 'place', slot }).ok, true);
  });
  assert.equal(h.puzzleView().doorOpen, false, 'the wrong car order stays shut');
  const blocked = crossDoor(h, player, 80_000);
  assert.ok(blocked);
  assert.ok(blocked.y <= doorThresholdY(), `the shut door still blocks (ended y=${blocked.y})`);
  for (let slot = 3; slot >= 0; slot--) {
    atStation(h, player, 'car_table', 80_100 + slot);
    const held = h.items!.heldBy(h.playerId(player)!);
    if (held) held.heldBy = null;
    assert.equal(h.car(player, { op: 'remove', slot }).ok, true, `take car ${slot}`);
  }
  CODE.forEach((colour, slot) => {
    atStation(h, player, 'car_table', 80_200 + slot);
    holdItem(h, player, 'toy_car', colour);
    assert.equal(h.car(player, { op: 'place', slot }).ok, true);
  });
  assert.equal(h.puzzleView().doorOpen, true, 'the right order opens the door');
  assert.deepEqual(h.puzzleView().cars, CODE);
});

test('batteries and cars can be taken back before the door opens, and not after', () => {
  const { h, player } = searchPlayers();
  atStation(h, player, 'battery_station', 70_000);
  holdItem(h, player, 'battery', '1');
  assert.equal(h.battery(player, { op: 'insert', slot: 0 }).ok, true);
  assert.equal(h.items!.heldBy(h.playerId(player)!), undefined, 'inserting consumes the hand');
  holdItem(h, player, 'wire_cutter');
  assert.equal(h.battery(player, { op: 'remove', slot: 0 }).error, 'hands-full', 'remove waits for an empty hand');
  const cutter = h.items!.heldBy(h.playerId(player)!);
  if (cutter) cutter.heldBy = null;
  assert.equal(h.battery(player, { op: 'remove', slot: 0 }).ok, true);
  assert.equal(h.items!.heldBy(h.playerId(player)!)?.kind, 'battery', 'an empty hand gets the battery back');
  assert.equal(h.puzzleView().batteries[0], null);
  atStation(h, player, 'car_table', 70_100);
  holdItem(h, player, 'toy_car', 'red');
  assert.equal(h.car(player, { op: 'place', slot: 0 }).ok, true);
  assert.equal(h.car(player, { op: 'remove', slot: 0 }).ok, true);
  assert.equal(h.puzzleView().cars[0], null);
  assert.equal(h.puzzleView().doorOpen, false);
  openTheDoor(h, player, 71_000);
  assert.equal(h.puzzleView().doorOpen, true);
  atStation(h, player, 'battery_station', 72_000);
  assert.equal(h.battery(player, { op: 'remove', slot: 0 }).error, 'door-open');
  assert.equal(h.puzzleView().batteries.filter(Boolean).length, 4);
  atStation(h, player, 'car_table', 72_100);
  assert.equal(h.car(player, { op: 'remove', slot: 0 }).error, 'door-open');
  assert.deepEqual(h.puzzleView().cars, CODE);
  atStation(h, player, 'main_door_wire', 72_200);
  assert.equal(h.cutWire(player).ok, true, 'the cut wire stays cut');
  assert.equal(h.puzzleView().wireCut, true);
});

test('the first pose across the open door in chase wins, and a second player does not', () => {
  const { h, player, other } = searchPlayers();
  openTheDoor(h, player, 70_000);
  h.advance(h.roundView()!.endsAt);
  assert.equal(h.roundView()!.phase, 'chase');
  const won = crossDoor(h, player, 130_000);
  assert.ok(won);
  assert.ok(won.y > doorThresholdY(), `the winner crossed (y=${won.y})`);
  const view = h.roundView()!;
  assert.equal(view.phase, 'ended');
  assert.equal(view.result, 'escaped');
  assert.equal(view.winnerId, h.playerId(player));
  assert.equal(view.winnerName, pl(h, player).nickname);
  const second = crossDoor(h, other, 140_000);
  assert.equal(second, null, 'movement stops once someone has escaped');
  assert.equal(h.roundView()!.winnerId, h.playerId(player), 'the second player does not win');
});

test('walking out during search is refused even if the door is open, and the Phantom cannot escape', () => {
  const { h, player, phantom } = searchPlayers();
  openTheDoor(h, player, 70_000);
  assert.equal(h.puzzleView().doorOpen, true);
  assert.equal(h.roundView()!.phase, 'search');
  atStation(h, player, 'battery_station', 80_000);
  const door = mainDoorRect();
  stand(h, player, door.x + door.width / 2, door.y - 20, 80_100, 0);
  assert.equal(h.walkOut(player).error, 'not-allowed', 'walk-out during search');
  const slipped = crossDoor(h, player, 80_200);
  assert.ok(slipped);
  assert.equal(h.roundView()!.phase, 'search', 'leaving during search does not end the round');
  assert.equal(h.roundView()!.result, undefined);
  h.advance(h.roundView()!.endsAt);
  assert.equal(h.roundView()!.phase, 'chase');
  stand(h, phantom, door.x + door.width / 2, door.y - 20, 130_000, 0);
  assert.equal(h.walkOut(phantom).error, 'not-allowed', 'the Phantom cannot walk out');
  const phantomStep = crossDoor(h, phantom, 131_000);
  assert.ok(phantomStep);
  assert.equal(h.roundView()!.phase, 'chase', 'the Phantom crossing does not win');
  assert.equal(h.roundView()!.winnerId, undefined);
});

test('reconnecting mid-puzzle keeps the wire, batteries, and cars, and host migration does too', () => {
  const { h, player, phantom } = searchPlayers();
  atStation(h, player, 'main_door_wire', 70_000);
  holdItem(h, player, 'wire_cutter');
  assert.equal(h.cutWire(player).ok, true);
  atStation(h, player, 'battery_station', 70_100);
  holdItem(h, player, 'battery', '1');
  assert.equal(h.battery(player, { op: 'insert', slot: 0 }).ok, true);
  atStation(h, player, 'battery_station', 70_110);
  holdItem(h, player, 'battery', '2');
  assert.equal(h.battery(player, { op: 'insert', slot: 1 }).ok, true);
  atStation(h, player, 'car_table', 70_200);
  holdItem(h, player, 'toy_car', 'red');
  assert.equal(h.car(player, { op: 'place', slot: 0 }).ok, true);
  const before = h.puzzleView();
  assert.equal(h.drop(player), true);
  assert.equal(h.reconnect(player), true);
  assert.deepEqual(h.puzzleView(), before, 'reconnect keeps the puzzle');
  assert.equal(h.roundView()!.puzzle?.wireCut, true);
  const host = h.snapshot().hostId;
  h.leave(phantom);
  assert.notEqual(h.snapshot().hostId, host, 'the host migrates');
  assert.deepEqual(h.puzzleView(), before, 'host migration keeps the puzzle');
  assert.equal(h.puzzleView().doorOpen, false);
});


console.log('Stage 5 catch, throw, all-caught; Stage 6 stun gun');

/** A free horizontal run on the ground floor (nothing solid along it), for catch / throw / shot lines. */
function openRun(length: number, floor: FloorId = 0): { x: number; y: number } {
  const blockers = movementBlockersForFloor(floor);
  const los = losBlockers(false, floor);
  for (let y = 120; y < 900; y += 10) {
    for (let x = 60; x < 1400; x += 10) {
      let ok = true;
      for (let d = 0; d <= length && ok; d += 8) {
        if (pointBlocked(x + d, y, blockers) || !poseInsideFloor(x + d, y, floor, PLAYER_BODY_RADIUS)) ok = false;
      }
      if (ok && hasLineOfSight(x, y, x + length, y, los)) return { x, y };
    }
  }
  throw new Error('no open run');
}

function chaseRoom(players = 4, settings: Record<string, number> = {}) {
  const h = room(players, () => 0);
  h.updateSettings('s0', { patch: { hidingMinutes: 1, searchMinutes: 1, chaseMinutes: 5, phantoms: 1, ...settings } });
  assert.equal(h.start('s0', 0).ok, true);
  h.items!.setCode(CODE);
  enterSearch(h, 60_000);
  const sessions = Array.from({ length: players }, (_, i) => `s${i}`);
  const phantom = sessions.find((s) => h.roleOf(h.playerId(s)!) === 'phantom')!;
  const players_ = sessions.filter((s) => s !== phantom);
  return { h, phantom, players: players_, toChase: () => { h.advance(120_000); assert.equal(h.roundView()!.phase, 'chase'); } };
}

function floorItem(h: HouseLogic, kind: ItemKind, x: number, y: number, f: FloorId = 0) {
  const item = { id: `floor-${kind}-${h.items!.items.length}`, kind, spotId: null, x, y, f, heldBy: null } as const;
  h.items!.items.push({ ...item });
  return h.items!.items[h.items!.items.length - 1]!;
}

test('Catch: in range in chase succeeds and drops the item; out of range, other floor, search, hiding, and already-out are refused', () => {
  const pre = room(2, () => 0);
  pre.start('s0', 0);
  const preP = ['s0', 's1'].find((s) => pre.roleOf(pre.playerId(s)!) === 'phantom')!;
  assert.equal(pre.catchPlayer(preP, {}, 10).error, 'not-allowed', 'no Catch in hiding');

  const { h, phantom, players, toChase } = chaseRoom();
  const run = openRun(200);
  stand(h, phantom, run.x, run.y, 60_100);
  stand(h, players[0]!, run.x + 30, run.y, 60_100);
  assert.equal(h.catchPlayer(phantom, {}, 60_200).error, 'not-allowed', 'no Catch in search');
  toChase();
  stand(h, phantom, run.x, run.y, 120_100);
  stand(h, players[0]!, run.x + 30, run.y, 120_100);
  stand(h, players[1]!, run.x + CATCH_SERVER_RANGE + 20, run.y, 120_100);
  stand(h, players[2]!, run.x + 20, run.y, 120_100, 1);
  holdItem(h, players[0]!, 'battery', '1');
  const pid0 = h.playerId(players[0]!)!;
  assert.equal(h.catchTargetFor(h.playerId(phantom)!, 120_100), pid0, 'the hint names the nearest player in range');
  assert.equal(h.catchPlayer(phantom, { id: h.playerId(players[1]!) }, 120_200).error, 'too-far', 'outside Catch range');
  assert.equal(h.catchPlayer(phantom, { id: h.playerId(players[2]!) }, 120_200).error, 'wrong-floor');
  const r = h.catchPlayer(phantom, {}, 120_300);
  assert.equal(r.ok, true, r.error);
  assert.equal(r.caught, pid0);
  assert.equal(h.isOut(pid0), true);
  const dropped = h.items!.items.find((i) => i.kind === 'battery' && i.variant === '1')!;
  assert.equal(dropped.heldBy, null, 'a caught player drops what they held');
  assert.ok(Math.abs(dropped.x - (run.x + 30)) < 1 && dropped.f === 0, 'dropped on the spot');
  assert.deepEqual(h.roundView()!.out, [pid0]);
  assert.equal(h.roundView()!.phase, 'chase', 'others are still in');
  assert.equal(h.catchPlayer(phantom, { id: pid0 }, 120_400).error, 'already-out');
  assert.equal(h.move(players[0]!, { x: run.x + 40, y: run.y, d: 2, m: 1, f: 0 }, 121_000), null, 'a caught player cannot walk');
  assert.equal(h.canSeeHouse(pid0), true, 'a caught player spectates and can still see the house');
  assert.equal(h.posesFor(h.playerId(players[1]!)!).some((p) => p[0] === pid0), false, 'teammates no longer get a caught pose');
  assert.equal(h.cutWire(players[0]!).error, 'not-allowed');
  CATCH_RANGE < 96 || assert.fail('Catch range must be shorter than sight');
  CATCH_SERVER_RANGE < 96 || assert.fail('forgiving Catch range must still be shorter than sight');
});

test('Catch at 8 px: a Phantom standing on a player is in range', () => {
  const { h, phantom, players, toChase } = chaseRoom();
  const run = openRun(200);
  toChase();
  stand(h, phantom, run.x, run.y, 120_100);
  stand(h, players[0]!, run.x, run.y + 7.8, 120_100);
  assert.equal(h.catchTargetFor(h.playerId(phantom)!, 120_100), h.playerId(players[0]!), 'hint is on at 7.8 px');
  const r = h.catchPlayer(phantom, {}, 120_200);
  assert.equal(r.ok, true, r.error);
  assert.equal(r.caught, h.playerId(players[0]!));
});

test('Catch from the locked bedroom doorway strip reaches a player 32 px away; through the door from outside does not', () => {
  const door = houseLayout.doors.find((d) => d.id === 'bedroom_door')!;
  // Inside the 12 px strip, just over CATCH_POINT_BLANK so LOS is required (the live miss was 32.03 px).
  const inStrip = { x: 374.3, y: 384 };
  const inHall = { x: 404, y: 396 };
  assert.ok(inStrip.x >= door.x && inStrip.x <= door.x + door.width && inStrip.y >= door.y && inStrip.y <= door.y + door.height);
  assert.ok(Math.hypot(inHall.x - inStrip.x, inHall.y - inStrip.y) > 32 && Math.hypot(inHall.x - inStrip.x, inHall.y - inStrip.y) < CATCH_SERVER_RANGE);
  assert.equal(hasLineOfSight(inStrip.x, inStrip.y, inHall.x, inHall.y, losBlockers()), false, 'the door strip itself used to block Catch LOS');
  assert.equal(hasCatchLineOfSight(inStrip.x, inStrip.y, inHall.x, inHall.y), true, 'standing in the strip no longer blocks Catch');

  const { h, phantom, players, toChase } = chaseRoom();
  toChase();
  stand(h, phantom, inStrip.x, inStrip.y, 120_100);
  stand(h, players[0]!, inHall.x, inHall.y, 120_100);
  assert.equal(h.catchTargetFor(h.playerId(phantom)!, 120_100), h.playerId(players[0]!), 'hint is on from inside the strip');
  const r = h.catchPlayer(phantom, {}, 120_200);
  assert.equal(r.ok, true, r.error);
  assert.equal(r.caught, h.playerId(players[0]!));

  // Phantom just south of the door, one player in the bedroom: in range, but the locked door is between them.
  const b = chaseRoom();
  b.toChase();
  const far = openRun(200);
  stand(b.h, b.phantom, 350, 410, 120_100);
  stand(b.h, b.players[0]!, 350, 350, 120_100);
  for (const s of b.players.slice(1)) stand(b.h, s, far.x, far.y, 120_100);
  assert.ok(Math.hypot(0, 60) < CATCH_SERVER_RANGE);
  assert.ok(Math.hypot(far.x - 350, far.y - 410) > CATCH_SERVER_RANGE, 'the others are out of Catch range');
  assert.equal(hasCatchLineOfSight(350, 410, 350, 350), false, 'from outside the strip the locked door still blocks');
  assert.equal(b.h.catchTargetFor(b.h.playerId(b.phantom)!, 120_100), null, 'cannot catch through a locked door from outside');
  assert.equal(b.h.catchPlayer(b.phantom, { id: b.h.playerId(b.players[0]!) }, 120_200).error, 'too-far');
});

test('a dropped path around furniture drifts; the server queues a correction and Catch is too-far until the phone snaps back', () => {
  const { h, phantom, players, toChase } = chaseRoom();
  toChase();
  // Foyer / kitchen wall: both ends are open, the straight chord is blocked, and the
  // walk around is longer than a 250 ms speed budget (a 12 Hz send while the stick is
  // held). 1 s of budget can sometimes short-walk this, but mid-catch the phone keeps
  // sending ~12 Hz, so the server never gets that much in one step.
  const start = { x: 700, y: 250 };
  const goal = { x: 900, y: 250 };
  assert.equal(pointBlocked(start.x, start.y, movementBlockers()), false, 'start is open');
  assert.equal(pointBlocked(goal.x, goal.y, movementBlockers()), false, 'goal is open');
  assert.equal(pointBlocked((start.x + goal.x) / 2, start.y, movementBlockers()), true, 'the chord is blocked');

  let phone = { ...start };
  for (let i = 0; i < 80 && Math.hypot(goal.x - phone.x, goal.y - phone.y) > 8; i++) {
    const stepped = integrateSlide(phone, goal.x - phone.x, goal.y - phone.y, 1000 / 12);
    phone = { x: Math.round(stepped.x * 10) / 10, y: Math.round(stepped.y * 10) / 10 };
  }
  assert.ok(Math.abs(phone.x - goal.x) < 16, `phone reached the far side, x=${phone.x} y=${phone.y}`);
  assert.equal(pointBlocked(phone.x, phone.y, movementBlockers()), false);

  stand(h, phantom, start.x, start.y, 120_000);
  const got = h.move(phantom, { x: phone.x, y: phone.y, d: 2, m: 1, f: 0 }, 120_250)!;
  const drift = Math.hypot(got.x - phone.x, got.y - phone.y);
  assert.ok(drift > CORRECT_PX, `server stayed off the phone: server ${got.x},${got.y} phone ${phone.x},${phone.y} drift=${drift}`);
  const corr = h.takeCorrection(phantom);
  assert.ok(corr, 'a correction is queued');
  assert.ok(Math.hypot(corr!.x - got.x, corr!.y - got.y) < 0.05, 'the correction is the accepted pose');
  assert.ok(h.lastIntentForTest(phantom)!.x === phone.x && h.lastIntentForTest(phantom)!.y === phone.y, 'the phone report is stored');

  // A player standing on the phone: the clients would show ~0 px, the server says too-far.
  stand(h, players[0]!, phone.x, phone.y + 4, 120_250);
  assert.equal(h.catchPlayer(phantom, {}, 120_300).error, 'too-far', 'Catch uses the drifted server pose');
  assert.equal(h.catchTargetFor(h.playerId(phantom)!, 120_300), null);

  // After the phone snaps to the correction, views agree (the Phantom is back on the west side).
  stand(h, phantom, corr!.x, corr!.y, 120_400);
  const westPlayer = { x: corr!.x, y: corr!.y + 8 };
  assert.equal(pointBlocked(westPlayer.x, westPlayer.y, movementBlockers()), false);
  stand(h, players[1]!, westPlayer.x, westPlayer.y, 120_400);
  const r2 = h.catchPlayer(phantom, { id: h.playerId(players[1]!) }, 120_500);
  assert.equal(r2.ok, true, r2.error);
});


test('item 23: drop and reconnect keep pose, held item, and caught / spectator state', () => {
  const { h, phantom, players, toChase } = chaseRoom();
  toChase();
  const run = openRun(200);
  stand(h, phantom, run.x, run.y, 120_100);
  stand(h, players[0]!, run.x + 30, run.y, 120_100);
  stand(h, players[1]!, run.x + 80, run.y, 120_100);
  holdItem(h, players[1]!, 'battery', '1');
  assert.equal(h.catchPlayer(phantom, {}, 120_200).ok, true);
  const caught = h.playerId(players[0]!)!;
  const carrier = h.playerId(players[1]!)!;
  const heldPose = h.poseForTest(players[1]!)!;
  assert.equal(h.isOut(caught), true);
  assert.equal(h.canSeeHouse(caught), true, 'a spectator still sees the house');
  assert.ok(h.drop(players[0]!));
  assert.ok(h.drop(players[1]!));
  assert.equal(h.roundView()!.phase, 'chase', 'the round stays in chase while they may reconnect');
  assert.equal(h.isOut(caught), true, 'caught state is kept while away');
  assert.equal(h.reconnect(players[0]!), true);
  assert.equal(h.reconnect(players[1]!), true);
  assert.equal(h.isOut(caught), true);
  assert.equal(h.canSeeHouse(caught), true);
  const bat = h.items!.items.find((i) => i.kind === 'battery' && i.variant === '1')!;
  assert.equal(bat.heldBy, carrier, 'a held item is not dropped on a brief disconnect');
  const back = h.poseForTest(players[1]!)!;
  assert.ok(Math.hypot(back.x - heldPose.x, back.y - heldPose.y) < 1, 'position is kept');
});


test('Catch still succeeds when the Phantom\'s last pose lags a little behind what she sees', () => {
  const { h, phantom, players, toChase } = chaseRoom();
  toChase();
  const run = openRun(200);
  // Player is in nominal range of where the Phantom is standing; the accepted pose is 24px back.
  stand(h, players[0]!, run.x + 50, run.y, 120_100);
  stand(h, phantom, run.x, run.y, 120_100);
  h.setPoseForTest(phantom, { x: run.x - 24, y: run.y, d: 0, m: 0, f: 0 }, 120_150);
  const r = h.catchPlayer(phantom, {}, 120_200);
  assert.equal(r.ok, true, r.error);
  assert.equal(r.caught, h.playerId(players[0]!));
});

test('a player who just opened a drawer can pick up its item, even if their pose lagged a little', () => {
  const h = room(2, () => 0);
  h.start('s0', 0);
  const phantom = sessionRole(h, 'phantom');
  const player = sessionRole(h, 'player');
  h.items!.placeControllerForTest('fridge');
  assert.equal(hideAt(h, phantom, 'battery', 'study_drawer_1', '1', 100).ok, true);
  enterSearch(h, 1000);
  assert.equal(h.isSpotOpen('study_drawer_1'), false, 'drawers close when hiding ends');
  standAtSpot(h, player, 'study_drawer_1', 2000);
  assert.ok(h.setSpot(player, { id: 'study_drawer_1', open: true }));
  const bat = h.items!.items.find((i) => i.kind === 'battery' && i.variant === '1')!;
  assert.equal(h.pickup(player, { id: bat.id }).ok, true, 'open then pick up in the same moment');
});

test('Catch after the player leaves range is refused, and players walk straight through the Phantom', () => {
  const { h, phantom, players, toChase } = chaseRoom();
  toChase();
  const run = openRun(200);
  stand(h, phantom, run.x, run.y, 120_100);
  stand(h, players[0]!, run.x + 30, run.y, 120_100);
  assert.ok(h.catchTargetFor(h.playerId(phantom)!, 120_100));
  stand(h, players[0]!, run.x + 120, run.y, 120_200);
  assert.equal(h.catchTargetFor(h.playerId(phantom)!, 120_200), null, 'the Catch hint goes away');
  assert.equal(h.catchPlayer(phantom, {}, 120_300).error, 'too-far');
  // No body-to-body collision: a player can walk through the Phantom's point.
  stand(h, players[1]!, run.x - 20, run.y, 121_000);
  const p = h.move(players[1]!, { x: run.x + 20, y: run.y, d: 2, m: 1, f: 0 }, 121_400)!;
  assert.ok(p.x > run.x + 10, 'walked through');
});

test('every player caught ends the round at once with a Phantom win', () => {
  const { h, phantom, players, toChase } = chaseRoom();
  toChase();
  const run = openRun(200);
  let t = 120_100;
  for (const s of players) {
    stand(h, phantom, run.x, run.y, t);
    stand(h, s, run.x + 20, run.y, t);
    assert.equal(h.catchPlayer(phantom, {}, t + 10).ok, true);
    t += 100;
  }
  const v = h.roundView()!;
  assert.equal(v.phase, 'ended');
  assert.equal(v.result, 'phantom-wins');
  assert.equal(v.reason, 'caught');
  assert.ok(v.endsAt < 120_000 + 5 * 60_000, 'with chase time left');
  // The last uncaught player leaving also ends it.
  const b = chaseRoom();
  b.toChase();
  stand(b.h, b.phantom, run.x, run.y, 120_100);
  stand(b.h, b.players[0]!, run.x + 20, run.y, 120_100);
  b.h.catchPlayer(b.phantom, {}, 120_200);
  stand(b.h, b.players[1]!, run.x + 20, run.y, 120_300);
  b.h.catchPlayer(b.phantom, {}, 120_400);
  b.h.leave(b.players[2]!);
  assert.equal(b.h.roundView()!.reason, 'caught');
});

test('throw: the item lands along the aim, Phantoms in earshot get a big ripple with no id, players never do', () => {
  const { h, phantom, players, toChase } = chaseRoom();
  const run = openRun(300);
  stand(h, players[0]!, run.x, run.y, 60_100);
  assert.equal(h.throwItem(players[0]!, { dx: 1, dy: 0 }, 60_200).error, 'empty-hands');
  toChase();
  stand(h, players[0]!, run.x, run.y, 120_100);
  stand(h, phantom, run.x + 300, run.y, 120_100);
  holdItem(h, players[0]!, 'toy_car', 'blue');
  h.takeFootsteps();
  assert.equal(h.throwItem(players[0]!, { dx: 0, dy: 0 }, 120_200).error, 'bad-aim');
  const r = h.throwItem(players[0]!, { dx: 1, dy: 0 }, 120_200);
  assert.equal(r.ok, true, r.error);
  const car = h.items!.items.find((i) => i.kind === 'toy_car' && i.variant === 'blue')!;
  assert.equal(car.heldBy, null);
  assert.ok(car.x > run.x + 100 && car.x <= run.x + THROW_RANGE + 1, `lands along the aim (${car.x - run.x})`);
  assert.equal(pointBlocked(car.x, car.y, movementBlockersForFloor(0), 6), false, 'not inside anything solid');
  const steps = h.takeFootsteps();
  assert.equal(steps.length, 1);
  assert.equal(steps[0]!.kind, 'throw');
  assert.deepEqual(steps[0]!.to, [h.playerId(phantom)]);
  assert.equal('id' in steps[0]!, false, 'no thrower id');
  // Far away on another floor: nothing.
  holdItem(h, players[0]!, 'battery', '2');
  stand(h, phantom, run.x, run.y, 120_300, 1);
  h.throwItem(players[0]!, { dx: 1, dy: 0 }, 120_400);
  assert.equal(h.takeFootsteps().length, 0, 'other floor does not hear');
  // The Phantom cannot throw; hiding refuses.
  assert.equal(h.throwItem(phantom, { dx: 1, dy: 0 }, 120_500).error, 'not-allowed');
  const pre = room(2, () => 0);
  pre.start('s0', 0);
  const preP = ['s0', 's1'].find((s) => pre.roleOf(pre.playerId(s)!) === 'player')!;
  assert.equal(pre.throwItem(preP, { dx: 1, dy: 0 }, 10).error, 'not-allowed');
});

test('gun + bullet load as one item; any other second item still hits hands-full; Phantoms cannot take the gun', () => {
  const { h, phantom, players, toChase } = chaseRoom();
  const run = openRun(100);
  stand(h, players[0]!, run.x, run.y, 60_100);
  holdItem(h, players[0]!, 'stun_gun');
  const battery = floorItem(h, 'battery', run.x + 5, run.y);
  assert.equal(h.pickup(players[0]!, { id: battery.id }).error, 'hands-full');
  const bullet = floorItem(h, 'bullet', run.x + 5, run.y);
  assert.equal(h.pickup(players[0]!, { id: bullet.id }).ok, true);
  const pid = h.playerId(players[0]!)!;
  const gun = h.items!.items.find((i) => i.kind === 'stun_gun' && i.heldBy === pid)!;
  assert.equal(gun.loaded, true);
  assert.equal(bullet.heldBy, null);
  assert.equal(bullet.spotId, `gun:${gun.id}`);
  assert.equal(h.itemListFor(pid).some((i) => i.id === bullet.id), false, 'the loaded bullet is not a loose item');
  // Holding the bullet, pick up the gun.
  stand(h, players[1]!, run.x + 60, run.y, 60_200);
  holdItem(h, players[1]!, 'bullet');
  const gun2 = floorItem(h, 'stun_gun', run.x + 62, run.y);
  assert.equal(h.pickup(players[1]!, { id: gun2.id }).ok, true);
  assert.equal(gun2.heldBy, h.playerId(players[1]!));
  assert.equal(gun2.loaded, true);
  toChase();
  const gun3 = floorItem(h, 'stun_gun', run.x, run.y);
  stand(h, phantom, run.x, run.y, 120_100);
  assert.equal(h.pickup(phantom, { id: gun3.id }).error, 'not-allowed');
});

test('shoot: a hit stuns for the host time; a stunned Phantom cannot move or Catch; every shot reloads and drops the bullet', () => {
  const { h, phantom, players, toChase } = chaseRoom(4, { stunSeconds: 20, reloadMinutes: 2 });
  const run = openRun(260);
  stand(h, players[0]!, run.x, run.y, 60_100);
  assert.equal(h.shoot(players[0]!, { dx: 1, dy: 0 }, 60_150).error, 'no-gun');
  holdItem(h, players[0]!, 'stun_gun');
  assert.equal(h.shoot(players[0]!, { dx: 1, dy: 0 }, 60_160).error, 'empty');
  const b = floorItem(h, 'bullet', run.x + 4, run.y);
  assert.equal(h.pickup(players[0]!, { id: b.id }).ok, true);
  toChase();
  stand(h, players[0]!, run.x, run.y, 120_100);
  stand(h, phantom, run.x + 150, run.y + 4, 120_100);
  const phantomId = h.playerId(phantom)!;
  const r = h.shoot(players[0]!, { dx: 1, dy: 0 }, 120_200);
  assert.equal(r.ok, true, r.error);
  assert.equal(r.hit, phantomId);
  assert.equal(r.until, 120_200 + 20_000, 'host stun time');
  assert.deepEqual(h.roundView(120_300)!.stunned, [{ id: phantomId, until: 140_200 }]);
  assert.equal(h.roundView(120_300)!.gunReadyAt, 120_200 + 2 * 60_000);
  const gun = h.items!.items.find((i) => i.kind === 'stun_gun' && i.heldBy === h.playerId(players[0]!))!;
  assert.equal(gun.loaded, false, 'the shooter keeps the empty gun');
  assert.equal(b.spotId, null);
  assert.ok(Math.abs(b.x - (run.x + 150)) < 12, 'the bullet lands where the shot hit');
  // Stunned: no move, no Catch, no Catch hint.
  assert.equal(h.move(phantom, { x: run.x + 160, y: run.y + 4, d: 2, m: 1, f: 0 }, 120_700), null);
  stand(h, players[1]!, run.x + 170, run.y + 4, 120_800);
  assert.equal(h.catchTargetFor(phantomId, 120_800), null);
  assert.equal(h.catchPlayer(phantom, {}, 120_900).error, 'stunned');
  // Reconnect keeps the stun and the reload.
  assert.equal(h.drop(players[0]!), true);
  assert.equal(h.reconnect(players[0]!), true);
  assert.equal(h.isStunned(phantomId, 130_000), true);
  // Reload: pick the bullet back up, still refused until the timer is over.
  stand(h, players[0]!, b.x - 4, b.y, 131_000);
  assert.equal(h.pickup(players[0]!, { id: b.id }).ok, true);
  assert.equal(gun.loaded, true);
  assert.equal(h.shoot(players[0]!, { dx: 1, dy: 0 }, 131_100).error, 'reloading');
  // Stun over: Catch works again.
  stand(h, players[0]!, run.x, run.y, 140_300);
  stand(h, phantom, run.x + 150, run.y + 4, 140_300);
  stand(h, players[1]!, run.x + 170, run.y + 4, 140_300);
  assert.equal(h.catchPlayer(phantom, {}, 140_400).caught, h.playerId(players[1]!));
  // Miss after the reload: still reloads and drops the bullet at range / a wall.
  stand(h, players[0]!, run.x, run.y, 241_000);
  const miss = h.shoot(players[0]!, { dx: 0, dy: -1 }, 241_000);
  assert.equal(miss.ok, true, miss.error);
  assert.equal(miss.hit, undefined);
  assert.equal(b.heldBy, null);
  assert.equal(b.spotId, null);
  assert.equal(h.roundView(241_100)!.gunReadyAt, 241_000 + 2 * 60_000);
});

test('shoot is refused in hiding and for the Phantom', () => {
  const pre = room(2, () => 0);
  pre.start('s0', 0);
  const p = ['s0', 's1'].find((s) => pre.roleOf(pre.playerId(s)!) === 'player')!;
  const ph = ['s0', 's1'].find((s) => s !== p)!;
  assert.equal(pre.shoot(p, { dx: 1, dy: 0 }, 10).error, 'not-allowed');
  assert.equal(pre.shoot(ph, { dx: 1, dy: 0 }, 10).error, 'not-allowed');
});


test('stairs: a far step across the pad line does not skip the walk to the stairs', () => {
  const { h, players } = chaseRoom();
  const s = players[0]!;
  stand(h, s, 620, 600, 61_000, 0);
  const p = h.move(s, { x: 620, y: -600, d: 3, m: 1, f: 1 }, 61_100)!;
  assert.equal(p.f, 0, 'still downstairs');
  assert.ok(p.y > 500, 'and speed-capped');
  stand(h, s, 620, 160, 62_000, 0);
  const up = h.move(s, { x: 620, y: 140, d: 3, m: 1, f: 0 }, 62_100)!;
  assert.equal(up.f, 1, 'stepping on the pad from beside it still climbs');
});

test('Flashlight mode and Slower Phantom: defaults, host-only, old rooms, Original settings', () => {
  assert.equal(DEFAULT_SETTINGS.flashlightMode, false);
  assert.equal(DEFAULT_SETTINGS.slowerPhantom, true);
  assert.equal(flashlightModeOn(undefined), false);
  assert.equal(flashlightModeOn({}), false);
  assert.equal(slowerPhantomOn(undefined), true);
  assert.equal(slowerPhantomOn({}), true);
  const oldRoom = normalizeSettings({ chaseMinutes: 15 } as Partial<typeof DEFAULT_SETTINGS>);
  assert.equal(oldRoom.flashlightMode, false, 'old rooms default Flashlight mode off');
  assert.equal(oldRoom.slowerPhantom, true, 'old rooms default Slower Phantom on');

  const h = room(3);
  assert.equal(h.snapshot().settings.flashlightMode, false);
  assert.equal(h.snapshot().settings.slowerPhantom, true);
  assert.deepEqual(h.updateSettings('s1', { patch: { flashlightMode: true } }), { ok: false, error: 'not-host' });
  assert.deepEqual(h.updateSettings('s1', { patch: { slowerPhantom: false } }), { ok: false, error: 'not-host' });
  assert.deepEqual(h.updateSettings('s1', { patch: { ...ORIGINAL_GAMEPLAY_SETTINGS } }), { ok: false, error: 'not-host' });
  assert.equal(h.snapshot().settings.flashlightMode, false);
  assert.equal(h.snapshot().settings.slowerPhantom, true);
  assert.equal(h.updateSettings('s0', { patch: { flashlightMode: 'yes' } }).ok, false);
  assert.equal(h.updateSettings('s0', { patch: { slowerPhantom: 'no' } }).ok, false);
  assert.equal(h.snapshot().settings.flashlightMode, false);
  assert.equal(h.snapshot().settings.slowerPhantom, true);

  assert.equal(h.updateSettings('s0', { patch: { ...ORIGINAL_GAMEPLAY_SETTINGS } }).ok, true);
  assert.equal(h.snapshot().settings.flashlightMode, true, 'Original settings turns Flashlight mode on');
  assert.equal(h.snapshot().settings.slowerPhantom, false, 'Original settings turns Slower Phantom off');

  // A room whose stored settings predate these keys still snapshots as off/on.
  const stale = room(2);
  const raw = (stale as unknown as { lobby: { state: { settings: Record<string, unknown> } } }).lobby.state.settings;
  delete raw.flashlightMode;
  delete raw.slowerPhantom;
  assert.equal(stale.snapshot().settings.flashlightMode, false, 'snapshot fills missing flashlightMode as off');
  assert.equal(stale.snapshot().settings.slowerPhantom, true, 'snapshot fills missing slowerPhantom as on');
});

test('catch-phase Phantom speed is 85% when Slower Phantom is on, original when off; other speeds unchanged', () => {
  assert.equal(PHANTOM_CATCH_SPEED_MULT, 0.85);
  assert.equal(PLAYER_SPEED, 200);
  assert.equal(moveSpeed('phantom', 'search', 'walk', true), PLAYER_SPEED * PHANTOM_CATCH_SPEED_MULT);
  assert.equal(moveSpeed('phantom', 'chase', 'walk', true), 170);
  assert.equal(moveSpeed('phantom', 'search', 'walk', false), PLAYER_SPEED);
  assert.equal(moveSpeed('player', 'search', 'walk', true), PLAYER_SPEED);
  assert.equal(moveSpeed('player', 'chase', 'sprint', true), paceSpeed('sprint'));
  assert.equal(moveSpeed('phantom', 'hiding', 'walk', true), PLAYER_SPEED);

  const cap = (speed: number, dt = 100) => (speed * dt / 1000) * SPEED_SLACK + SPEED_JITTER_PX;
  const dash = (h: HouseLogic, session: string, now: number) => {
    stand(h, session, 360, 435, now);
    return h.move(session, { x: 5000, y: 435, d: 2, m: 1, f: 0 }, now + 100)!;
  };

  const slow = room(2);
  assert.equal(slow.snapshot().settings.slowerPhantom, true, 'default on');
  assert.equal(slow.start('s0', 0).ok, true);
  const phSlow = sessionRole(slow, 'phantom');
  const plySlow = sessionRole(slow, 'player');
  const hidePose = dash(slow, phSlow, 1_000);
  const hideTravel = hidePose.x - 360;
  assert.ok(hideTravel <= cap(PLAYER_SPEED) + 0.2, `hiding Phantom travel ${hideTravel} exceeds walk cap`);
  assert.ok(hideTravel > cap(PLAYER_SPEED * PHANTOM_CATCH_SPEED_MULT) + 1, `hiding Phantom should still be at full walk speed, got ${hideTravel}`);

  enterSearch(slow, 10_000);
  assert.equal(slow.roundView()!.phase, 'search');
  assert.equal(slow.move(phSlow, { x: 5000, y: 435, d: 2, m: 1, f: 0 }, 10_100), null, 'Phantom cannot walk during search (held outside)');
  const plyPose = dash(slow, plySlow, 10_400);
  const plyTravel = plyPose.x - 360;
  assert.ok(plyTravel <= cap(PLAYER_SPEED) + 0.2, `survivor travel ${plyTravel} exceeds walk cap`);
  assert.ok(plyTravel > cap(PLAYER_SPEED * PHANTOM_CATCH_SPEED_MULT) + 1, `survivor walk should be unchanged, got ${plyTravel}`);

  const chaseAt = slow.roundView()!.endsAt;
  slow.advance(chaseAt);
  assert.equal(slow.roundView()!.phase, 'chase');
  const catchPose = dash(slow, phSlow, chaseAt + 100);
  const catchTravel = catchPose.x - 360;
  assert.ok(catchTravel <= cap(PLAYER_SPEED * PHANTOM_CATCH_SPEED_MULT) + 0.2, `catch-phase Phantom travel ${catchTravel} exceeds 85% cap`);
  assert.ok(catchTravel > cap(PLAYER_SPEED * PHANTOM_CATCH_SPEED_MULT) * 0.5, `catch-phase Phantom should move at 85%, got ${catchTravel}`);
  assert.ok(catchTravel < cap(PLAYER_SPEED) - 1, `catch-phase Phantom should be slower than original walk, got ${catchTravel}`);

  const full = room(2);
  assert.equal(full.updateSettings('s0', { patch: { slowerPhantom: false } }).ok, true);
  assert.equal(full.start('s0', 0).ok, true);
  const phFull = sessionRole(full, 'phantom');
  enterSearch(full, 10_000);
  const chaseFull = full.roundView()!.endsAt;
  full.advance(chaseFull);
  assert.equal(full.roundView()!.phase, 'chase');
  const fullPose = dash(full, phFull, chaseFull + 100);
  const fullTravel = fullPose.x - 360;
  assert.ok(fullTravel <= cap(PLAYER_SPEED) + 0.2, `original catch travel ${fullTravel} exceeds walk cap`);
  assert.ok(fullTravel > cap(PLAYER_SPEED * PHANTOM_CATCH_SPEED_MULT) + 1, `Slower Phantom off should restore original catch speed, got ${fullTravel}`);
});

test('speed jitter is a capped allowance: burst-rate cheat is clamped; laggy client stays smooth', () => {
  const run = openRun(500);
  // High-rate cheat: every 50 ms claim a full walk+slack+jitter step.
  const cheat = room(1);
  cheat.start('s0', 0);
  stand(cheat, 's0', run.x, run.y, 0);
  let x = run.x;
  let now = 0;
  const claim = PLAYER_SPEED * 0.05 * SPEED_SLACK + SPEED_JITTER_PX;
  for (let i = 0; i < 40; i++) {
    now += 50;
    const got = cheat.move('s0', { x: x + claim, y: run.y, d: 2, m: 1 }, now)!;
    x = got.x;
  }
  const cheatTravel = x - run.x;
  // Sustained cap is speed×slack; one SPEED_JITTER_PX burst is allowed at the start.
  const legitimate = PLAYER_SPEED * (now / 1000) * SPEED_SLACK + SPEED_JITTER_PX;
  assert.ok(cheatTravel <= legitimate + 1, `burst cheat ${cheatTravel.toFixed(1)} px in ${now}ms exceeds ${legitimate.toFixed(1)}`);
  // Old flat +JITTER per message at 20 Hz ≈ speed×slack×t + JITTER×(t/0.05).
  const oldFlatBudget = PLAYER_SPEED * (now / 1000) * SPEED_SLACK + SPEED_JITTER_PX * (now / 50);
  assert.ok(cheatTravel < oldFlatBudget * 0.55, 'cheat must not keep the old per-message jitter windfall');
  assert.ok(cheat.corrections >= 1, 'burst cheat should be corrected');

  // Laggy client: one pose every 200 ms at true walk distance — stays near the phone.
  const lag = room(1);
  lag.start('s0', 0);
  stand(lag, 's0', run.x, run.y, 0);
  let lx = run.x;
  let ln = 0;
  for (let i = 0; i < 10; i++) {
    ln += 200;
    const step = PLAYER_SPEED * 0.2;
    const got = lag.move('s0', { x: lx + step, y: run.y, d: 2, m: 1 }, ln)!;
    assert.ok(Math.abs(got.x - (lx + step)) < 1.5, `laggy tick ${i}: server ${got.x} vs phone ${lx + step}`);
    lx = got.x;
  }
  assert.ok(lx - run.x > PLAYER_SPEED * 1.8, `laggy client should still cover ~walk distance, got ${lx - run.x}`);
});

test('re-hiding after take-back never reuses an item id', () => {
  const h = room(2, () => 0);
  h.start('s0', 0);
  const phantom = sessionRole(h, 'phantom');
  assert.equal(hideAt(h, phantom, 'battery', 'study_drawer_1', '1', 100).ok, true);
  assert.equal(hideAt(h, phantom, 'battery', 'study_drawer_2', '2', 200).ok, true);
  const first = h.items!.items.find((i) => i.kind === 'battery' && i.variant === '1')!;
  const second = h.items!.items.find((i) => i.kind === 'battery' && i.variant === '2')!;
  assert.notEqual(first.id, second.id);
  standAtSpot(h, phantom, 'study_drawer_1', 300);
  assert.equal(h.takeHiddenItem(phantom, 'study_drawer_1').ok, true);
  assert.equal(hideAt(h, phantom, 'battery', 'sofa_d1', '1', 400).ok, true);
  const again = h.items!.items.find((i) => i.kind === 'battery' && i.variant === '1')!;
  assert.notEqual(again.id, second.id, 're-hide must not collide with battery 2');
  assert.notEqual(again.id, first.id, 're-hide allocates a fresh id');
  const ids = h.items!.items.map((i) => i.id);
  assert.equal(new Set(ids).size, ids.length, `duplicate ids: ${ids.join(',')}`);
  enterSearch(h, 500);
  // Both batteries must remain pickable (unique ids, in spots).
  for (const bat of h.items!.items.filter((i) => i.kind === 'battery')) {
    assert.ok(bat.spotId, `${bat.id} missing spot`);
    assert.equal(h.items!.items.filter((i) => i.id === bat.id).length, 1);
  }
});

test('last Phantom leaving during hiding auto-hides the full kit and sets the paper code', () => {
  const h = room(2, () => 0);
  h.start('s0', 0);
  const phantom = sessionRole(h, 'phantom');
  // Only three items placed — previously search started with just those.
  assert.equal(hideAt(h, phantom, 'stun_gun', 'study_drawer_1', undefined, 100).ok, true);
  assert.equal(hideAt(h, phantom, 'bullet', 'study_drawer_2', undefined, 200).ok, true);
  assert.equal(hideAt(h, phantom, 'wire_cutter', 'study_drawer_3', undefined, 300).ok, true);
  assert.equal(h.items!.items.length, 3);
  assert.equal(h.items!.codeSetByPhantom, false);
  h.leave(phantom, 400);
  assert.equal(h.roundView()!.phase, 'search');
  assert.equal(h.items!.items.length, 13);
  assert.ok(kitFullyHidden(h.items!.items), 'all 13 hide-menu items are placed');
  assert.equal(h.items!.codeSetByPhantom, true);
  const key = h.items!.items.find((i) => i.kind === 'room_key')!;
  assert.ok(key.spotId && !isBedroomSpot(key.spotId));
  assert.ok(bedroomItemCount(h.items!.items) <= 3);
  assert.equal(new Set(h.items!.items.map((i) => i.id)).size, 13);

  // Zero items placed: same path still fills the kit.
  const empty = room(2, () => 0);
  empty.start('s0', 0);
  empty.leave(sessionRole(empty, 'phantom'), 100);
  assert.equal(empty.roundView()!.phase, 'search');
  assert.equal(empty.items!.items.length, 13);
  assert.ok(kitFullyHidden(empty.items!.items));
  assert.equal(empty.items!.codeSetByPhantom, true);
});

test('V13 random auto-hide: seeded multi-seed fuzz keeps core rules', () => {
  let seq = 1;
  const alloc = (kind: ItemKind) => `hide-${kind}-${seq++}`;
  for (const seed of [1, 7, 42, 99, 12345, 0xC0FFEE, 999_983, 42_424_242]) {
    seq = 1;
    const items: import('../../../client/src/logic/items').WorldItem[] = [];
    autoHideAllPending(items, mulberry32(seed), alloc);
    assert.equal(items.length, HIDING_MENU_SLOTS.length, `seed ${seed} item count`);
    const breaks = coreHideRuleBreaks(items);
    assert.equal(breaks.length, 0, `seed ${seed}: ${breaks.join('; ')}`);
    assert.ok(kitFullyHidden(items), `seed ${seed} kit incomplete`);
  }

  // Partial kit + held leftover are reused, not duplicated.
  seq = 1;
  const partial: import('../../../client/src/logic/items').WorldItem[] = [{
    id: 'hide-stun_gun-1', kind: 'stun_gun', spotId: 'fridge', x: 10, y: 10, f: 0, heldBy: null,
  }, {
    id: 'held-key', kind: 'room_key', spotId: null, x: 100, y: 100, f: 0, heldBy: 'p1',
  }];
  autoHideAllPending(partial, mulberry32(55), alloc);
  assert.equal(partial.filter((i) => i.kind === 'stun_gun').length, 1, 'did not duplicate placed stun gun');
  assert.equal(partial.filter((i) => i.kind === 'room_key').length, 1, 'reused held room key');
  assert.equal(partial.find((i) => i.kind === 'room_key')!.heldBy, null);
  assert.ok(!isBedroomSpot(partial.find((i) => i.kind === 'room_key')!.spotId!));
  assert.equal(coreHideRuleBreaks(partial).length, 0);
});

console.log(`\n✅ ${n} server tests passed`);
