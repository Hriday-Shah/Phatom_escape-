/**
 * Multi-client play-through against a running server: 1 Phantom + 3 players as scripted
 * Colyseus clients that walk legally (speed-capped steps, real doorways and stairs).
 *   PE_SERVER=http://localhost:2590 npx tsx server/src/tests/botPlay.ts
 * Game A: hiding (the Phantom walks and hides all 13 items, sets the code), search (players
 * fetch items across both floors, cut the wire, insert batteries, place cars, throw, load the
 * gun), chase (shot + stun, Catch, walk out) — every phone must agree on the result.
 * Game B: chase where the Phantom catches all three players: instant Phantom win.
 */
import assert from 'node:assert/strict';
import { Client, Room } from 'colyseus.js';
import { movementBlockersForFloor, spotFloor } from '../../../client/src/logic/floorMovement';
import { FLOOR_GROUND, FLOOR_UPPER, STAIR_LAND_GROUND, STAIR_LAND_UPPER, STAIR_PAD_GROUND, STAIR_PAD_UPPER, poseInsideFloor, type FloorId } from '../../../client/src/data/houseFloors';
import { PLAYER_BODY_RADIUS, canUseSpot, hasLineOfSight, losBlockers, pointBlocked } from '../../../client/src/logic/worldCollision';
import { hidingSpotList } from '../../../client/src/logic/itemRound';
import { isBedroomSpot } from '../../../client/src/logic/bedroomHide';
import { HIDING_MENU_SLOTS } from '../../../client/src/ui/phantomHideSlots';
import { puzzleStation } from '../../../client/src/data/upperFloorLayout';
import { mainDoorRect, doorThresholdY } from '../../../client/src/logic/escapePuzzle';
import { CATCH_RANGE } from '../../../client/src/logic/combat';

const URL_ = process.env.PE_SERVER ?? 'http://localhost:2590';
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const log = (...a: unknown[]) => console.log(...a);
let checks = 0;
const ok = (c: unknown, m: string) => { assert.ok(c, m); checks++; log('  ✓', m); };

import { free, nearestFree, pathOn, type NavOpts, type P } from './botNav';

class Bot {
  room!: Room; id = ''; name: string; pose: P = { x: 0, y: 0, f: 0 };
  phase: any = null; phases: any[] = []; items: any[] = []; noise: any[] = []; rejected: any[] = [];
  shots: any[] = []; caught: string[] = []; catchReady = false; held = 0; codeReveal: any = null;
  constructor(name: string) { this.name = name; }
  bind(room: Room) {
    this.room = room;
    room.onMessage('welcome', (m) => { this.id = m.selfId; });
    room.onMessage('phase', (m) => {
      this.phase = m; this.phases.push(m);
      const e = m.entries?.find((x: any) => x.id === this.id);
      if (e) this.pose = { x: e.x, y: e.y, f: e.f };
    });
    room.onMessage('poses', (m) => { const me = m.p.find((r: any) => r[0] === this.id); if (me) this.serverPose = { x: me[1], y: me[2], f: me[5] }; });
    room.onMessage('items', (m) => { this.items = m.items; });
    room.onMessage('noise', (m) => this.noise.push(m));
    room.onMessage('rejected', (m) => this.rejected.push(m));
    room.onMessage('shot', (m) => this.shots.push(m));
    room.onMessage('caught', (m) => this.caught.push(m.id));
    room.onMessage('catchReady', (m) => { this.catchReady = !!m.on; });
    room.onMessage('held', (m) => { this.held++; this.pose = { x: m.x, y: m.y, f: m.f }; });
    room.onMessage('codeReveal', (m) => { this.codeReveal = m.code; });
    for (const t of ['lobby', 'spots', 'spot', 'map', 'round', 'left', 'hb', 'pace', 'kicked', 'minigameStartOk', 'minigameReveal']) room.onMessage(t, () => {});
  }
  serverPose: P | null = null;
  trace: string[] = [];
  get role(): string { return this.phase?.roles.find((r: any) => r.id === this.id)?.role; }
  send(t: string, m: unknown = {}) { this.room.send(t, m); }
  /** Walk a route at walking speed (12 Hz steps), taking the stairs when the floor differs. */
  async walkTo(to: P, o: NavOpts = {}) {
    if (to.f !== this.pose.f) {
      const pad = this.pose.f === FLOOR_GROUND ? STAIR_PAD_GROUND : STAIR_PAD_UPPER;
      // Stop just off the pad (ground: south of it; upper: north of it), then one step onto it.
      // More steps on the pad would ride straight back (the server treats a step across a pad as the stairs).
      const approachY = this.pose.f === FLOOR_GROUND ? pad.y + pad.height + 12 : pad.y - 12;
      await this.walkTo({ x: pad.x + pad.width / 2, y: approachY, f: this.pose.f }, o);
      this.send('pos', { x: pad.x + pad.width / 2, y: pad.y + pad.height / 2, f: this.pose.f, d: this.pose.f === FLOOR_GROUND ? 3 : 0, m: 1, l: 1 });
      await wait(250);
      const land = this.pose.f === FLOOR_GROUND ? STAIR_LAND_UPPER : STAIR_LAND_GROUND;
      // The server moved us to the landing when we stepped on the pad.
      this.pose = { x: land.x, y: land.y, f: to.f };
      await wait(200);
    }
    const route = pathOn(this.pose.f, this.pose, to, o);
    const step = 200 * 0.083 * 0.85;
    for (let i = 1; i < route.length; i++) {
      const tgt = route[i]!;
      for (;;) {
        const dx = tgt.x - this.pose.x, dy = tgt.y - this.pose.y, d = Math.hypot(dx, dy);
        if (d < 0.5) break;
        const k = Math.min(1, step / d);
        this.pose = { x: Math.round((this.pose.x + dx * k) * 10) / 10, y: Math.round((this.pose.y + dy * k) * 10) / 10, f: this.pose.f };
        const dir = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 2 : 1) : (dy > 0 ? 0 : 3);
        this.send('pos', { ...this.pose, d: dir, m: 1, l: 1, a: Math.round(((Math.atan2(dy, dx) * 180 / Math.PI) + 360) % 360 / 15) * 15 });
        this.trace.push(`${this.pose.x},${this.pose.y},${this.pose.f} srv=${this.serverPose ? `${this.serverPose.x},${this.serverPose.y},${this.serverPose.f}` : '-'}`);
        if (this.trace.length > 400) this.trace.shift();
        await wait(83);
      }
    }
    this.send('pos', { ...this.pose, d: 0, m: 0, l: 1 });
    await wait(250);
    if (this.serverPose && this.serverPose.f === this.pose.f && Math.hypot(this.serverPose.x - this.pose.x, this.serverPose.y - this.pose.y) > 6) {
      console.log(this.trace.join('\n'));
      throw new Error(`${this.name} drifted: server ${JSON.stringify(this.serverPose)} vs local ${JSON.stringify(this.pose)}`);
    }
  }
}

/** A reachable point about `dist` from `t` with a clear line to it. */
function near(from: P, t: P, dist: number, o: NavOpts = {}): P {
  for (const d of [dist, dist - 15, dist + 15, dist - 30]) for (let a = 0; a < 24; a++) {
    const x = t.x + Math.cos(a * Math.PI / 12) * d, y = t.y + Math.sin(a * Math.PI / 12) * d;
    if (!free(t.f, x, y, o) || !hasLineOfSight(x, y, t.x, t.y, losBlockers(false, t.f))) continue;
    if (from.f === t.f) { try { pathOn(t.f, from, { x, y }, o); } catch { continue; } }
    return { x, y, f: t.f };
  }
  throw new Error('no point near target');
}

function besideSpot(spotId: string): P {
  const s = hidingSpotList().find((x) => x.id === spotId)!;
  const f = spotFloor(spotId);
  const cx = s.x + s.width / 2, cy = s.y + s.height / 2;
  for (const d of [20, 28, 36, 44, 52, 60, 70]) for (const [dx, dy] of [[0, d], [0, -d], [d, 0], [-d, 0], [d, d], [-d, d], [d, -d], [-d, -d]]) {
    const p = { x: cx + dx!, y: cy + dy!, f };
    if (free(f, p.x, p.y, {}) && canUseSpot(p, spotId)) return p;
  }
  throw new Error(`no pose beside ${spotId}`);
}

/** Ground-floor hiding spots outside the bedroom, nearest the entrance first, with a reachable pose. */
function groundSpots(): { id: string; p: P }[] {
  const spots = hidingSpotList().filter((s) => spotFloor(s.id) === FLOOR_GROUND && !isBedroomSpot(s.id) && !s.id.startsWith('tv_unit'))
    .map((s) => { try { const p = besideSpot(s.id); pathOn(0, { x: 316, y: 430 }, p, {}); return { id: s.id, p }; } catch { return null; } })
    .filter(Boolean) as { id: string; p: P }[];
  return spots.sort((a, b) => Math.hypot(a.p.x - 300, a.p.y - 430) - Math.hypot(b.p.x - 300, b.p.y - 430));
}

async function lobby(n: number, settings: Record<string, unknown>): Promise<Bot[]> {
  const bots = Array.from({ length: n }, (_, i) => new Bot(`Bot${i}`));
  const c = new Client(URL_);
  const host = await c.create('house', { nickname: bots[0]!.name }); bots[0]!.bind(host);
  for (let i = 1; i < n; i++) { const r = await new Client(URL_).joinById(host.roomId, { nickname: bots[i]!.name }); bots[i]!.bind(r); }
  await wait(400);
  bots[0]!.send('settings', { patch: settings });
  for (const b of bots.slice(1)) b.send('ready', { ready: true });
  await wait(300);
  bots[0]!.send('start', {});
  await wait(800);
  return bots;
}

const CODE = ['yellow', 'red', 'blue', 'violet'];
const roleSplit = (bots: Bot[]) => ({ phantom: bots.find((b) => b.role === 'phantom')!, players: bots.filter((b) => b.role === 'player') });
function sameEverywhere(bots: Bot[], f: (b: Bot) => unknown, m: string) {
  const vals = bots.map((b) => JSON.stringify(f(b)));
  ok(vals.every((v) => v === vals[0]), `${m} (same on all ${bots.length} phones)`);
}

async function fetchItem(b: Bot, kind: string, variant: string | undefined, where: Map<string, string>) {
  const spot = where.get(`${kind}:${variant ?? ''}`)!;
  await b.walkTo(besideSpot(spot), { passBedroom: false });
  b.send('spot', { id: spot, open: true });
  await wait(400);
  const it = b.items.find((i: any) => i.spotId === spot && i.kind === kind);
  assert.ok(it, `${b.name} sees ${kind} ${variant ?? ''} in ${spot}`);
  b.send('itemPickup', { id: it.id });
  await wait(400);
  return it.id as string;
}
const holding = (b: Bot) => b.items.find((i: any) => i.heldBy === b.id);

/** The Phantom walks the house and hides the kit (ground floor, not the bedroom), sets the code, ends hiding. */
async function hideEverything(phantom: Bot): Promise<Map<string, string>> {
  // The Phantom walks the house and hides the kit (ground floor, not the bedroom), then sets the code.
  phantom.pose = phantom.serverPose ?? { x: 300, y: 430, f: 0 };
  const spots = groundSpots();
  const where = new Map<string, string>();
  let si = 0;
  for (const slot of HIDING_MENU_SLOTS) {
    for (;;) {
      const s = spots[si++]; if (!s) throw new Error('ran out of spots');
      await phantom.walkTo(s.p);
      const before = phantom.rejected.length;
      phantom.send('hideItem', { kind: slot.kind, spotId: s.id, variant: slot.variant });
      await wait(300);
      if (phantom.rejected.length === before) { where.set(`${slot.kind}:${slot.variant ?? ''}`, s.id); break; }
    }
  }
  ok(where.size === 13, 'the Phantom hid all 13 items by walking to each spot');
  phantom.send('setPaperCode', { code: CODE }); await wait(200);
  phantom.send('endHiding'); await wait(800);
  return where;
}

async function gameA() {
  log('\nGame A: hiding → search → chase → escape (1 Phantom + 3 players)');
  const bots = await lobby(4, { phantoms: 1, searchMinutes: 1, chaseMinutes: 5, stunSeconds: 10, reloadMinutes: 1 });
  sameEverywhere(bots, (b) => b.phase?.phase, 'hiding started');
  const { phantom, players } = roleSplit(bots);
  ok(players.length === 3, '3 players, 1 Phantom');
  // Players wait outside: any move is held.
  players[0]!.send('pos', { x: 300, y: 300, d: 0, m: 1, f: 0 }); await wait(300);
  ok(players[0]!.held > 0, 'a waiting player cannot walk into the house during hiding');
  const where = await hideEverything(phantom);
  sameEverywhere(bots, (b) => b.phase?.phase, 'search started on End hiding');
  for (const p of players) p.pose = p.phase.entries?.find((e: any) => e.id === p.id) ?? p.serverPose ?? { x: 300, y: 430, f: 0 };
  ok(players.every((p) => p.pose.y > 300), 'players were let in at the entrance');
  phantom.send('pos', { x: phantom.pose.x + 10, y: phantom.pose.y, d: 0, m: 1, f: phantom.pose.f }); await wait(300);
  ok(phantom.held > 0, 'the Phantom waits outside during search');

  const [A, B, C] = players as [Bot, Bot, Bot];
  // A: wire cutter → upstairs → cut the wire. B: batteries → bathroom. C: cars → library, in code order.
  const jobA = (async () => {
    await fetchItem(A, 'wire_cutter', undefined, where);
    const w = puzzleStation('main_door_wire')!;
    await A.walkTo({ ...nearestFree(w.floor, w, {}), f: w.floor });
    A.send('cutWire'); await wait(500);
    // Drop the cutter and load the gun for chase.
    A.send('itemDrop', { x: A.pose.x, y: A.pose.y + 10, spotId: null }); await wait(300);
    await fetchItem(A, 'stun_gun', undefined, where);
    await fetchItem(A, 'bullet', undefined, where);
  })();
  const jobB = (async () => {
    const st = puzzleStation('battery_station')!;
    for (const n of ['1', '2', '3', '4']) {
      await fetchItem(B, 'battery', n, where);
      await B.walkTo({ ...nearestFree(st.floor, st, {}), f: st.floor });
      B.send('battery', { op: 'insert' }); await wait(400);
    }
  })();
  const jobC = (async () => {
    const st = puzzleStation('car_table')!;
    for (const colour of CODE) {
      await fetchItem(C, 'toy_car', colour, where);
      await C.walkTo({ ...nearestFree(st.floor, st, {}), f: st.floor });
      C.send('car', { op: 'place' }); await wait(400);
      if (colour === CODE[0]) {
        // Take it back and put it again (allowed until the door opens; the last car is still out).
        C.send('car', { op: 'remove' }); await wait(400);
        ok(holding(C)?.kind === 'toy_car', 'a car can be taken back before the door opens');
        C.send('car', { op: 'place' }); await wait(400);
      }
    }
  })();
  await Promise.all([jobA, jobB, jobC]);
  const pz = bots[0]!.phase.puzzle;
  sameEverywhere(bots, (b) => b.phase?.puzzle, 'puzzle state');
  ok(pz.wireCut && pz.batteries.every(Boolean) && JSON.stringify(pz.cars) === JSON.stringify(CODE), 'wire cut, 4 batteries in, cars in code order');
  ok(pz.doorOpen, 'the main door opened');
  const g = holding(A);
  ok(g?.kind === 'stun_gun' && g.loaded, 'gun + bullet loaded into one item');
  C.send('car', { op: 'remove' }); await wait(300);
  ok(C.rejected.some((r) => r.action === 'car' && r.error === 'door-open'), 'pieces cannot be taken back after the door opens');
  // Throw in search: the Phantom (outside) hears a big ripple; players never do.
  await fetchItem(B, 'room_key', undefined, where).catch(() => {});
  const heardBefore = phantom.noise.filter((n) => n.kind === 'throw').length;
  if (holding(B)) { B.send('throw', { dx: 1, dy: 0 }); await wait(400); }
  ok(phantom.noise.filter((n) => n.kind === 'throw').length === heardBefore + 1, 'a thrown item plants a big ripple for the Phantom');
  ok(players.every((p) => !p.noise.some((n) => n.kind === 'throw')), 'players never receive the throw ripple');
  ok(!('id' in phantom.noise.find((n) => n.kind === 'throw')), 'the ripple carries no thrower id');
  // Walk-out refused in search even with the door open.
  const door = mainDoorRect();
  await B.walkTo({ x: door.x + door.width / 2, y: door.y - 30, f: 0 });
  B.send('walkOut'); await wait(300);
  ok(B.rejected.some((r) => r.action === 'walkOut'), 'walking out during search is refused');

  // Chase.
  log('  …waiting for chase');
  while (bots[0]!.phase.phase !== 'chase') await wait(500);
  await wait(400);
  phantom.pose = phantom.phase.entries?.find((e: any) => e.id === phantom.id) ?? phantom.serverPose!;
  sameEverywhere(bots, (b) => b.phase?.phase, 'chase started');
  // A shoots the Phantom from close range.
  await A.walkTo(near(A.pose, phantom.pose, 90, { passMain: true }), { passMain: true });
  const dx = phantom.pose.x - A.pose.x, dy = phantom.pose.y - A.pose.y;
  A.send('shoot', { dx, dy }); await wait(500);
  ok(A.shots.at(-1)?.hit === true, 'the stun gun hit the Phantom');
  ok(phantom.shots.at(-1)?.hit === true, 'the stunned Phantom is told');
  sameEverywhere(bots, (b) => b.phase?.stunned?.map((s: any) => s.id), 'stun state');
  const heldBefore = phantom.held;
  phantom.send('pos', { x: phantom.pose.x + 8, y: phantom.pose.y, d: 2, m: 1, f: 0 }); await wait(300);
  ok(phantom.held > heldBefore, 'a stunned Phantom cannot move');
  phantom.send('catch'); await wait(300);
  ok(phantom.rejected.some((r) => r.action === 'catch' && r.error === 'stunned'), 'a stunned Phantom cannot Catch');
  A.send('shoot', { dx, dy }); await wait(300);
  ok(A.rejected.some((r) => r.action === 'shoot'), 'a second shot is refused (empty / reloading)');
  // Wait out the 10s stun, then the Phantom catches C (who is upstairs → comes down to her).
  log('  …stun wears off');
  await wait(10_500);
  await C.walkTo(near(C.pose, phantom.pose, CATCH_RANGE - 20, { passMain: true }), { passMain: true });
  await wait(300);
  ok(phantom.catchReady, 'Catch lights up on the Phantom phone with a player in range');
  phantom.send('catch'); await wait(500);
  ok(bots.every((b) => b.caught.includes(C.id)), 'every phone hears that a player was caught');
  sameEverywhere(bots, (b) => b.phase?.out, 'caught list');
  ok(bots[0]!.phase.phase === 'chase', 'the round goes on with players left');
  // B walks out of the open main door.
  await B.walkTo({ x: door.x + door.width / 2, y: door.y - 24, f: 0 }, { passMain: true });
  // Straight out through the open doorway, step by step.
  for (let y = B.pose.y; y <= doorThresholdY() + 24; y += 12) {
    B.pose = { ...B.pose, y };
    B.send('pos', { ...B.pose, d: 0, m: 1, l: 1 }); await wait(83);
  }
  await wait(600);
  sameEverywhere(bots, (b) => [b.phase?.phase, b.phase?.result, b.phase?.winnerId], 'escape result');
  ok(bots[0]!.phase.result === 'escaped' && bots[0]!.phase.winnerId === B.id, `${B.name} escaped and won alone`);
  for (const b of bots) void b.room.leave();
}

async function gameB() {
  log('\nGame B: the Phantom catches everyone in chase');
  const bots = await lobby(4, { phantoms: 1, searchMinutes: 1, chaseMinutes: 5 });
  const { phantom, players } = roleSplit(bots);
  await hideEverything(phantom);
  ok(bots[0]!.phase.phase === 'search', 'End hiding starts search');
  for (const p of players) p.pose = p.phase.entries?.find((e: any) => e.id === p.id) ?? p.serverPose!;
  // Spread the players: one upstairs, two on the ground floor.
  await Promise.all([
    players[0]!.walkTo({ x: 640, y: -400, f: FLOOR_UPPER }),
    players[1]!.walkTo(groundSpots()[3]!.p),
    players[2]!.walkTo(groundSpots()[9]!.p),
  ]);
  phantom.send('catch'); await wait(300);
  ok(phantom.rejected.some((r) => r.action === 'catch'), 'Catch is refused in search');
  log('  …waiting for chase');
  while (bots[0]!.phase.phase !== 'chase') await wait(500);
  await wait(400);
  phantom.pose = phantom.phase.entries?.find((e: any) => e.id === phantom.id) ?? phantom.serverPose!;
  for (const [i, p] of players.entries()) {
    await phantom.walkTo(near(phantom.pose, p.pose, 24));
    await wait(300);
    phantom.send('catch'); await wait(500);
    ok(bots[0]!.caught.includes(p.id), `player ${i + 1} caught${p.pose.f ? ' upstairs' : ''}`);
    p.send('pos', { x: p.pose.x + 10, y: p.pose.y, d: 0, m: 1, f: p.pose.f }); await wait(200);
    ok(p.held > 0, 'a caught player cannot walk');
  }
  sameEverywhere(bots, (b) => [b.phase?.phase, b.phase?.result, b.phase?.reason], 'all-caught result');
  ok(bots[0]!.phase.phase === 'ended' && bots[0]!.phase.reason === 'caught', 'every player caught: the Phantom wins at once');
  for (const b of bots) void b.room.leave();
}

await gameA();
await gameB();
log(`\n✅ bot play-through: ${checks} checks passed`);
process.exit(0);
