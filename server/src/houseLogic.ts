/**
 * Authoritative room logic for one online house (trial of stage 2). Pure (no Colyseus, no
 * sockets), so it is unit-tested in src/tests. The Colyseus room (HouseRoom.ts) only maps
 * sessions to calls on this class and broadcasts what it returns.
 *
 * The lobby rules are the client's own `LobbyRoom` (client/src/lobby/lobby.ts), so host-only
 * actions, colour uniqueness, setting clamps and host migration behave exactly as offline; the
 * nickname is cleaned with the client's `displayNickname` (home/settings.ts).
 */
import {
  ColourId, DEFAULT_SETTINGS, DrawerNoise, LobbyPlayer, LobbyResult, LobbyRoom, LobbySettings, MAX_PLAYERS, PLAYER_COLOURS, flashlightModeOn, maxPhantoms, normalizeSettings, slowerPhantomOn, validSettings,
} from '../../client/src/lobby/lobby';
import {
  RoundPhase, RoundRole, canMove, canOpenSpot, canSeeInside, minutesToMs, searchDurationMs, pickPhantomsWithChoice,
} from '../../client/src/logic/roundPhase';
import {
  type InterestActor, type LosFn, interestSignature, mayShareExactPose, phaseEntriesFor, posesForViewer, teammateBearings, type WirePose,
} from '../../client/src/logic/interest';
import { displayNickname } from '../../client/src/home/settings';
import { randomBytes, randomInt } from 'node:crypto';
import {
  decidePace, freshPace, moveSpeed, paceViewAt, type PaceClock, type PaceError, type PaceMode,
} from '../../client/src/logic/pace';
import {
  footstepInterval, footstepKind, hearsFootstep, jitterFootstep, type FootstepKind,
} from '../../client/src/logic/footsteps';
import type { FootstepPayload, PaceView } from '../../client/src/net/protocol';
import { ItemRound, RoundPublic, createServerRoundFrom, hidingSpotList, ITEM_SERVER_REACH } from '../../client/src/logic/itemRound';
import { ITEM_KINDS, TOY_CAR_COLOURS, type ItemKind, type PublicItem, type ToyCarColour, type WorldItem } from '../../client/src/logic/items';
import { bedroomHideError } from '../../client/src/logic/bedroomHide';
import { hideInstanceAlreadyPlaced, hideVariantRequired } from '../../client/src/logic/hidePlacement';
import { autoHideAllPending } from '../../client/src/logic/randomHide';
import { BEDROOM_DOOR_REACH, canPassBedroomDoor, nearBedroomDoor } from '../../client/src/logic/doorAccess';
import { hidingComplete } from '../../client/src/ui/phantomHideSlots';
import { type EscapeCode } from '../../client/src/logic/escapeCode';
import {
  crossedMainDoor, emptyPuzzle, exitPose, isToyColour,
  nearMainDoor, outsideMainDoor, puzzleReady, stationRangeError, type PuzzleSnapshot,
} from '../../client/src/logic/escapePuzzle';
import { puzzleStation, type PuzzleStation } from '../../client/src/data/upperFloorLayout';
import {
  CATCH_SERVER_RANGE, STUN_RANGE, THROW_RANGE, castRay, catchTarget, firstHit, unitAim, type Body,
} from '../../client/src/logic/combat';
import { houseLayout } from '../../client/src/data/houseLayout';
import { onlineSpawnSlots } from '../../client/src/logic/onlineSpawn';
import { FLOOR_GROUND, STAIR_PAD_GROUND, STAIR_PAD_UPPER, normaliseFloor, poseInsideFloor } from '../../client/src/data/houseFloors';
import { isOpenSurfaceSpot, openSurfaceSpotIds } from '../../client/src/data/allSpots';
import {
  resolveStairAfterMove,
  movementBlockersForFloor,
  losBlockersForFloor,
  STAIR_NEAR_PAD,
  spotFloor,
} from '../../client/src/logic/floorMovement';
import {
  canUseSpot, distanceToRect, hasCatchLineOfSight, hasLineOfSight, losBlockers, PLAYER_BODY_RADIUS, pointBlocked, poseOnFloor, resolveMove, spotById,
} from '../../client/src/logic/worldCollision';
import type { PlayView } from '../../client/src/logic/minigames/replay';

export type JoinError = 'full' | 'started';
/** A lobby player as everyone sees it; `away` = dropped, the seat is kept while they reconnect. */
export type PublicPlayer = LobbyPlayer & { away: boolean };
export interface PublicLobby {
  code: string;
  hostId: string;
  players: PublicPlayer[];
  settings: LobbySettings;
  started: boolean;
}

/** One remote-visible pose: world x/y, direction 0..3 (down, left, right, up), moving 0/1, floor f. */
export interface Pose {
  x: number; y: number; d: number; m: number; f: number;
  /** Flashlight on (1) / off (0). Missing = on. Ignored for a Phantom. */
  l?: number;
  /** Facing, whole degrees (0 = east, clockwise). Missing = from `d`. */
  a?: number;
}

export interface RoundRoleRow { id: string; role: RoundRole }
/** Where a Phantom is put when chase starts (the entrance). Sent once, with that phase change. */
export interface RoundEntry { id: string; x: number; y: number; f: number }
/** Non-Phantoms wait here during hiding — outside the house, so they cannot appear inside. */
export const WAITING_ROOM_POSE: Pose = { x: -400, y: -400, d: 0, m: 0, f: FLOOR_GROUND };
export interface RoundView {
  phase: RoundPhase;
  /** Server epoch ms when this phase ends. On `ended`, the moment chase ran out. */
  endsAt: number;
  serverNow: number;
  roles: RoundRoleRow[];
  result?: 'phantom-wins' | 'escaped';
  /** Why the Phantom won: chase time ran out, or every player was caught. */
  reason?: 'time' | 'caught';
  /** Players caught by the Phantom (out for the rest of the round). */
  out?: string[];
  /** Phantoms stunned by the stun gun, until server epoch ms. */
  stunned?: { id: string; until: number }[];
  /** Server epoch ms when the stun gun may fire again (only while reloading). */
  gunReadyAt?: number;
  /** Set when a player walks out. Absent on a time-up win. */
  winnerId?: string;
  winnerName?: string;
  /** Wire, battery slots, car colours, and whether the main door is open. */
  puzzle?: PuzzleSnapshot;
  entries?: RoundEntry[];
  /**
   * Legacy flag: hiding is timed (5 min). Kept so older clients that still
   * branch on `untimedHiding` treat a missing/false value as timed.
   */
  untimedHiding?: boolean;
  bedroomUnlocked?: boolean;
  codePublic?: boolean;
  codeSet?: boolean;
  code?: EscapeCode;
}
/** Opening a spot in search or chase, when drawer noise is not off. `to` is Phantom player ids. */
export interface DrawerNoiseEvent {
  id: string;
  x: number;
  y: number;
  level: Exclude<DrawerNoise, 'off'>;
  to: string[];
}
/** A footstep pulse for the Phantoms in `to`. The wire copy omits `to` and any player id. */
export interface FootstepEvent extends FootstepPayload {
  to: string[];
}

interface RoundClock {
  phase: RoundPhase;
  endsAt: number;
  searchMs: number;
  chaseMs: number;
  result?: 'phantom-wins' | 'escaped';
  reason?: 'time' | 'caught';
  winnerId?: string;
  winnerName?: string;
}

const COLOUR_IDS = new Set<string>(PLAYER_COLOURS.map((c) => c.id));
/** Spot / section ids (drawers, sofa cushions, bed, fridge...) look like `sofa_d1`; anything else is refused. */
const SPOT_ID = /^[A-Za-z0-9_-]{1,48}$/;
/** At most this many distinct spot ids per room (the house has far fewer). */
export const MAX_SPOTS = 256;
/**
 * A dropped player keeps their seat (colour, host) with no per-player time limit
 * (Colyseus `allowReconnection(..., "manual")`). Env RECONNECT_SECONDS is ignored
 * so a production 60s leftover cannot expire a seat.
 * When every remaining seat is away, the room stays for ROOM_EMPTY_CLOSE_SECONDS
 * (default 600; env override of the same name) and then is disposed. Any rejoin
 * cancels that empty-room timer. An explicit Leave still removes that seat at once;
 * if no seats remain, the room disposes immediately.
 */
export const RECONNECT_GRACE = 'manual' as const;
/** No per-player time limit; kept as Infinity so existing checks can compare a duration. */
export const RECONNECT_SECONDS = Number.POSITIVE_INFINITY;

function envNumber(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

/** Default seconds an empty room (all remaining seats are away) stays before dispose. */
export const DEFAULT_ROOM_EMPTY_CLOSE_SECONDS = 600;
/** Seconds until an all-away room is disposed. Override with ROOM_EMPTY_CLOSE_SECONDS. */
export const ROOM_EMPTY_CLOSE_SECONDS = envNumber('ROOM_EMPTY_CLOSE_SECONDS', DEFAULT_ROOM_EMPTY_CLOSE_SECONDS);
/** Any position outside this box is refused (the house is well inside it). */
export const WORLD_LIMIT = 6000;
/**
 * Speed sanity: allowed distance = speed x elapsed x SLACK + jitter drawn from a
 * time-refilled token bucket (cap SPEED_JITTER_PX, refill SPEED_JITTER_PX per second).
 * A flat +JITTER on every message let high-rate clients exceed legitimate speed.
 */
export const SPEED_SLACK = 1.35;
export const SPEED_JITTER_PX = 24;
export const MAX_ELAPSED_MS = 1000;
/** Send a position correction when the accepted pose is further than this from what the phone sent. */
export const CORRECT_PX = 8;

function debugOn(): boolean {
  const v = process.env.PE_DEBUG;
  return !!v && v !== '0' && v !== 'false';
}

/** Simple token bucket (per client, per kind of message). */
export class RateLimiter {
  private tokens: number;
  private last: number;
  constructor(private ratePerSec: number, private burst: number, now: number) { this.tokens = burst; this.last = now; }
  take(now: number): boolean {
    this.tokens = Math.min(this.burst, this.tokens + ((now - this.last) / 1000) * this.ratePerSec);
    this.last = now;
    if (this.tokens < 1) return false;
    this.tokens -= 1;
    return true;
  }
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

function defaultRng(): number {
  return randomInt(0, 0x1_0000_0000) / 0x1_0000_0000;
}

/** Validators for every client message: the parsed value, or null to drop it. */
export const parse = {
  colour(m: unknown): ColourId | null { return isObj(m) && typeof m.colour === 'string' && COLOUR_IDS.has(m.colour) ? m.colour as ColourId : null; },
  ready(m: unknown): boolean | null { return isObj(m) && typeof m.ready === 'boolean' ? m.ready : null; },
  settings(m: unknown): Partial<LobbySettings> | null {
    if (!isObj(m) || !isObj(m.patch)) return null;
    const keys = Object.keys(m.patch);
    if (keys.length === 0 || keys.length > 16) return null;
    return m.patch as Partial<LobbySettings>; // values are checked / clamped by validSettings
  },
  kick(m: unknown): string | null { return isObj(m) && typeof m.id === 'string' && m.id.length <= 16 ? m.id : null; },
  pace(m: unknown): 'sprint' | null {
    return isObj(m) && m.mode === 'sprint' ? 'sprint' : null;
  },
  pos(m: unknown): Pose | null {
    if (!isObj(m) || !finite(m.x) || !finite(m.y)) return null;
    if (Math.abs(m.x) > WORLD_LIMIT || Math.abs(m.y) > WORLD_LIMIT) return null;
    const d = m.d === 0 || m.d === 1 || m.d === 2 || m.d === 3 ? m.d : 0;
    const f = normaliseFloor(m.f);
    const pose: Pose = { x: Math.round(m.x * 10) / 10, y: Math.round(m.y * 10) / 10, d, m: m.m === 1 || m.m === true ? 1 : 0, f };
    if (m.l === 0 || m.l === false) pose.l = 0;
    else if (m.l === 1 || m.l === true) pose.l = 1;
    if (finite(m.a)) pose.a = ((Math.round(m.a) % 360) + 360) % 360;
    return pose;
  },
  spot(m: unknown): { id: string; open: boolean } | null {
    return isObj(m) && typeof m.id === 'string' && SPOT_ID.test(m.id) && typeof m.open === 'boolean' ? { id: m.id, open: m.open } : null;
  },
  join(o: unknown): { nickname: string; colour?: ColourId } {
    const raw = isObj(o) && typeof o.nickname === 'string' ? o.nickname.slice(0, 200) : '';
    const colour = isObj(o) && typeof o.colour === 'string' && COLOUR_IDS.has(o.colour) ? o.colour as ColourId : undefined;
    return { nickname: displayNickname(raw), colour };
  },
};

interface Track { pose: Pose; at: number; dirty: boolean; creditMs: number; jitterPx: number }

/** Walls and locked doors block a flashlight beam (furniture does not). */
const LOS_CACHE = new Map<number, ReturnType<typeof losBlockers>>();
const SERVER_LOS: LosFn = (f, ax, ay, bx, by) => {
  let b = LOS_CACHE.get(f);
  if (!b) { b = losBlockers(false, f); LOS_CACHE.set(f, b); }
  return hasLineOfSight(ax, ay, bx, by, b);
};

/** Catch LOS: same as SERVER_LOS, but a locked door the Phantom is standing in does not block. */
const CATCH_LOS: LosFn = (f, ax, ay, bx, by) => hasCatchLineOfSight(ax, ay, bx, by, false, f);

export class HouseLogic {
  private lobby: LobbyRoom | null = null;
  /** session id -> lobby player id (and back). */
  private bySession = new Map<string, string>();
  private poses = new Map<string, Track>();
  /** Open / closed state of every hiding / search spot touched (drawers, sofa, bed, ...). */
  private spots = new Map<string, boolean>();
  /** Who last opened each currently-open spot (they may see its contents). */
  private spotOpener = new Map<string, string>();
  /** Dropped players (by session) whose seats are held for reconnection. */
  private away = new Set<string>();
  /** Server ms when the last connected player dropped or left; null if anyone is still connected. */
  private emptySince: number | null = null;
  private emptyCloseMs = ROOM_EMPTY_CLOSE_SECONDS * 1000;
  /**
   * Player ids whose next pose may be placed where the phone already is.
   * A reconnect otherwise speed-caps that step from the last accepted point,
   * so everyone else watches a crawl across the house.
   */
  private placeOnReturn = new Set<string>();
  /** Sneak / sprint clock per player id. Walk when missing. */
  private paces = new Map<string, PaceClock>();
  /** Server time of each player's last footstep pulse. */
  private lastFootstepAt = new Map<string, number>();
  private pendingFootsteps: FootstepEvent[] = [];
  /** Movement corrections (speed sanity) since start, for logs / tests. */
  corrections = 0;
  /** Last pose a phone reported, before the speed cap and slide (for debug logs). */
  private lastIntent = new Map<string, { x: number; y: number; f: number }>();
  /** Sessions whose latest accepted pose drifted from the phone's report. */
  private pendingCorrect = new Map<string, { x: number; y: number; f: number }>();
  /** Items + chosen mini-game, created when the host starts. */
  items: ItemRound | null = null;
  /** Monotonic counter for hide-* item ids (survives take-back / re-hide). */
  private nextItemSeq = 1;
  /** Player id -> role, assigned once at start. */
  private roles = new Map<string, RoundRole>();
  private round: RoundClock | null = null;
  /** Latest time the clock has been advanced to. Never moves backwards. */
  private clockNow = 0;
  /** A phase broadcast is waiting (start, or a transition). */
  private phaseDirty = false;
  /** Entrance placements for the chase transition. Consumed by the next phase event. */
  private queuedEntries: RoundEntry[] | null = null;
  /** Sessions whose latest move was refused because this phase does not let them walk. */
  private held = new Set<string>();
  private pendingNoise: DrawerNoiseEvent | null = null;
  /** Last pose snapshot sent to each player id, so a later tick can drop ids without repeating x,y. */
  private interestSig = new Map<string, string>();
  private interestIds = new Map<string, Set<string>>();
  /** Drawer noise captured when the host presses Start. */
  private drawerNoise: DrawerNoise = 'off';
  private bedroomUnlocked = false;
  private wireCut = false;
  private batterySlots: (string | null)[] = emptyPuzzle().batteries;
  private carSlots: (ToyCarColour | null)[] = emptyPuzzle().cars;
  private carItems: (string | null)[] = emptyPuzzle().cars.map(() => null);
  private doorOpen = false;
  /** Stage 5: caught players (out for the rest of the round). */
  private out = new Set<string>();
  /** Stage 6: Phantom id -> server ms her stun ends. */
  private stunUntil = new Map<string, number>();
  /** Stage 6: server ms the stun gun may fire again. */
  private gunReadyAt = 0;
  private stunMs = 30_000;
  private reloadMs = 5 * 60_000;

  constructor(readonly code: string, private readonly rng: () => number = defaultRng) {}

  get started(): boolean { return !!this.lobby?.state.started; }
  get size(): number { return this.bySession.size; }
  playerId(session: string): string | undefined { return this.bySession.get(session); }
  sessionOf(playerId: string): string | undefined {
    for (const [s, p] of this.bySession) if (p === playerId) return s;
    return undefined;
  }

  /** Why a new player may not join right now (checked before a seat is given). */
  canJoin(): JoinError | null {
    if (this.started) return 'started';
    if (this.size >= MAX_PLAYERS) return 'full';
    return null;
  }

  /** Add a player (the first one is the host). Returns its player id. */
  join(session: string, options: unknown, now = Date.now()): { ok: true; playerId: string } | { ok: false; error: JoinError } {
    const why = this.canJoin();
    if (why) return { ok: false, error: why };
    const { nickname, colour } = parse.join(options);
    let id: string;
    if (!this.lobby) { this.lobby = new LobbyRoom(this.code, nickname, colour); id = this.lobby.hostId; }
    else {
      try { id = this.lobby.add(nickname, colour).id; } catch { return { ok: false, error: 'full' }; }
    }
    this.bySession.set(session, id);
    this.capPhantoms();
    this.noteOccupancy(now);
    return { ok: true, playerId: id };
  }

  /** A player left (or was kicked / dropped): host migrates to the next player. */
  leave(session: string, now = Date.now()): void {
    const id = this.bySession.get(session);
    if (!id) return;
    this.bySession.delete(session);
    this.away.delete(session);
    const last = this.poses.get(id);
    const heldItem = this.items?.heldBy(id);
    this.items?.dropIfHeld(id, last?.pose.x ?? 0, last?.pose.y ?? 0);
    if (heldItem && !heldItem.heldBy && last) heldItem.f = last.pose.f ?? FLOOR_GROUND;
    this.poses.delete(id);
    this.out.delete(id);
    this.stunUntil.delete(id);
    this.placeOnReturn.delete(id);
    this.roles.delete(id);
    this.interestSig.delete(id);
    this.interestIds.delete(id);
    this.paces.delete(id);
    this.lastFootstepAt.delete(id);
    if (this.lobby?.state.players.some((p) => p.id === id)) this.lobby.leave(id);
    this.capPhantoms();
    this.endHidingIfNoPhantomLeft();
    this.endIfAllCaught();
    this.noteOccupancy(now);
  }

  /** R11: keep Phantoms within maxPhantoms(players) as players come and go (the client's rule). */
  private capPhantoms(): void {
    if (this.lobby?.state.players.length) this.lobby.capPhantoms();
  }

  /**
   * Connection dropped (not a deliberate leave): the seat, colour and host status are kept
   * with no per-player time limit. `leave()` if they are kicked or the empty room is disposed.
   */
  drop(session: string, now = Date.now()): boolean {
    if (!this.bySession.has(session)) return false;
    this.away.add(session);
    this.noteOccupancy(now);
    return true;
  }
  /** Back in time: still a player? (false when kicked meanwhile). Cancels the empty-room timer. */
  reconnect(session: string, now = Date.now()): boolean {
    const id = this.bySession.get(session);
    if (!id) return false;
    this.away.delete(session);
    // Mid-game only. A lobby reconnect has no pose, and a fresh start assigns the entrance slot.
    if (this.started && this.poses.has(id)) this.placeOnReturn.add(id);
    this.noteOccupancy(now);
    return true;
  }
  isAway(session: string): boolean { return this.away.has(session); }

  /** Connected (not away) seats. */
  connectedCount(): number {
    let n = 0;
    for (const s of this.bySession.keys()) if (!this.away.has(s)) n++;
    return n;
  }

  /**
   * When the last connected player drops or leaves, start the empty-room close
   * clock. Any connected seat cancels it. A later last-drop starts a fresh one.
   */
  private noteOccupancy(now: number): void {
    if (this.connectedCount() > 0) {
      this.emptySince = null;
      return;
    }
    if (this.emptySince === null) this.emptySince = now;
  }

  /** Server ms when an all-away room should dispose, or null if someone is connected / the room is already empty of seats. */
  emptyCloseAt(): number | null {
    if (this.emptySince === null || this.connectedCount() > 0 || this.away.size === 0) return null;
    return this.emptySince + this.emptyCloseMs;
  }

  /** True when no one is connected and either no seats remain or the empty-room timer has elapsed. */
  shouldDispose(now = Date.now()): boolean {
    if (this.connectedCount() > 0) return false;
    if (this.away.size === 0) return true;
    return this.emptySince !== null && now - this.emptySince >= this.emptyCloseMs;
  }

  /** Tests: pin the empty-room close window (seconds). */
  setEmptyCloseSeconds(seconds: number): void {
    this.emptyCloseMs = Math.max(0, seconds) * 1000;
  }

  private act(session: string, f: (lobby: LobbyRoom, id: string) => LobbyResult): LobbyResult {
    const id = this.bySession.get(session);
    if (!id || !this.lobby) return { ok: false, error: 'no-such-player' };
    return f(this.lobby, id);
  }
  setColour(session: string, msg: unknown): LobbyResult {
    const c = parse.colour(msg); if (!c) return { ok: false, error: 'bad-setting' };
    return this.act(session, (l, id) => l.setColour(id, c));
  }
  /** R11: the host always counts as ready (pressing Start is its "ready"); its own toggle is a no-op. */
  setReady(session: string, msg: unknown): LobbyResult {
    const r = parse.ready(msg); if (r === null) return { ok: false, error: 'bad-setting' };
    if (this.lobby && this.bySession.get(session) === this.lobby.hostId) return { ok: true };
    return this.act(session, (l, id) => l.setReady(id, r));
  }
  updateSettings(session: string, msg: unknown): LobbyResult {
    const patch = parse.settings(msg); if (!patch) return { ok: false, error: 'bad-setting' };
    return this.act(session, (l, id) => {
      if (id !== l.hostId) return { ok: false, error: 'not-host' };
      if (!validSettings(l.state.settings, patch)) return { ok: false, error: 'bad-setting' };
      const r = l.updateSettings(id, patch);
      this.capPhantoms();
      return r;
    });
  }
  /** Host only. On success returns the kicked player's session so the room can disconnect it. */
  kick(session: string, msg: unknown): LobbyResult & { session?: string } {
    const target = parse.kick(msg); if (!target) return { ok: false, error: 'no-such-player' };
    const r = this.act(session, (l, id) => l.kick(id, target));
    if (!r.ok) return r;
    const s = this.sessionOf(target);
    if (s) {
      this.bySession.delete(s); this.away.delete(s); this.poses.delete(target);
      this.placeOnReturn.delete(target); this.roles.delete(target);
      this.interestSig.delete(target); this.interestIds.delete(target);
      this.paces.delete(target);
      this.lastFootstepAt.delete(target);
    }
    return { ok: true, session: s };
  }
  start(session: string, now = Date.now()): LobbyResult {
    if (this.started) return { ok: false, error: 'bad-setting' };
    const r = this.act(session, (l, id) => l.start(id));
    if (r.ok) {
      // Independent CSPRNG streams: gameSeed (public, game + visuals) vs secret hex (never sent).
      const gameSeed = randomInt(0, 0x1_0000_0000);
      const secretHex = randomBytes(16).toString('hex');
      const init = createServerRoundFrom(gameSeed, secretHex, 1);
      init.items = []; // Phantom places the kit, including the controller; paper code is not a hidden item.
      this.items = new ItemRound(init);
      this.bedroomUnlocked = false;
      this.resetPuzzle();
      this.out.clear();
      this.stunUntil.clear();
      this.gunReadyAt = 0;
      // Only Phantoms spawn in the house during hiding. Everyone else waits outside it.
      const players = this.lobby?.state.players ?? [];
      this.assignRoles(players.map((p) => p.id));
      const inHouse = players.filter((p) => this.roles.get(p.id) === 'phantom');
      const slots = onlineSpawnSlots({ x: 300, y: 430 }, Math.max(inHouse.length, 1));
      inHouse.forEach((p, i) => {
        const s = slots[i % slots.length]!;
        this.poses.set(p.id, { pose: { x: s.x, y: s.y, d: 0, m: 0, f: FLOOR_GROUND }, at: now, dirty: true, creditMs: 0, jitterPx: SPEED_JITTER_PX });
      });
      for (const p of players) {
        if (this.roles.get(p.id) === 'player') {
          this.poses.set(p.id, { pose: { ...WAITING_ROOM_POSE }, at: now, dirty: true, creditMs: 0, jitterPx: SPEED_JITTER_PX });
        }
      }
      const settings = this.lobby?.state.settings;
      const hideMs = minutesToMs(settings?.hidingMinutes ?? 5);
      this.round = {
        phase: 'hiding',
        endsAt: now + hideMs,
        searchMs: searchDurationMs(settings),
        chaseMs: minutesToMs(settings?.chaseMinutes ?? 20),
      };
      this.nextItemSeq = 1;
      this.clockNow = now;
      this.drawerNoise = settings?.drawerNoise ?? 'off';
      this.stunMs = Math.max(1, settings?.stunSeconds ?? 30) * 1000;
      this.reloadMs = Math.max(1, settings?.reloadMinutes ?? 5) * 60_000;
      this.phaseDirty = true;
    }
    return r;
  }

  /**
   * `phantoms` from the host settings, already capped. The host's Phantom pick is one of them
   * when that player is still here and connected at start; otherwise (and for any extra
   * Phantoms) they are chosen at random.
   */
  private assignRoles(ids: string[]): void {
    const n = Math.min(this.lobby?.state.settings.phantoms ?? 1, maxPhantoms(ids.length));
    const pick = this.lobby?.state.settings.phantomPick;
    const pickSession = pick ? this.sessionOf(pick) : undefined;
    const present = !!pickSession && !this.away.has(pickSession);
    const phantoms = new Set(pickPhantomsWithChoice(ids, n, present ? pick : undefined, this.rng));
    this.roles.clear();
    for (const id of ids) this.roles.set(id, phantoms.has(id) ? 'phantom' : 'player');
  }

  roleOf(playerId: string): RoundRole | null {
    return this.roles.get(playerId) ?? null;
  }

  /**
   * Move the phase clock forward to `now`. Time only moves forward, so a late message
   * cannot rewind a phase. Crossing a boundary schedules the next phase from that
   * boundary (a late tick does not shorten the following phase).
   */
  advance(now: number): boolean {
    if (!this.round) return false;
    if (now < this.clockNow) now = this.clockNow;
    this.clockNow = now;
    let changed = false;
    while (this.round.phase !== 'ended' && now >= this.round.endsAt) {
      if (this.round.phase === 'hiding') this.finishHidingEarly();
      else this.enterNext();
      changed = true;
    }
    return changed;
  }

  private enterNext(): void {
    const r = this.round!;
    const boundary = r.endsAt;
    this.placeOnReturn.clear();
    if (r.phase === 'hiding') {
      this.closeAllHideSpots();
      const start = this.clockNow || boundary;
      r.phase = 'search';
      r.endsAt = start + r.searchMs;
      this.queuedEntries = this.letPlayersIn(start);
    } else if (r.phase === 'search') {
      r.phase = 'chase';
      r.endsAt = boundary + r.chaseMs;
      this.queuedEntries = this.letPhantomsIn(boundary);
    } else {
      r.phase = 'ended';
      r.result = 'phantom-wins';
      r.reason = 'time';
      r.endsAt = boundary;
    }
    this.phaseDirty = true;
  }

  /** Chase: Phantoms are let in at the entrance. They do not walk there themselves. */
  private letPhantomsIn(at: number): RoundEntry[] {
    return this.placeRoleAtEntrance('phantom', at);
  }

  /** Search: waiting players are released into the house at the entrance. */
  private letPlayersIn(at: number): RoundEntry[] {
    return this.placeRoleAtEntrance('player', at);
  }

  private placeRoleAtEntrance(role: RoundRole, at: number): RoundEntry[] {
    const ids = [...this.roles.entries()].filter(([, r]) => r === role).map(([id]) => id);
    if (!ids.length) return [];
    const slots = onlineSpawnSlots({ x: 300, y: 430 }, Math.max(ids.length, 1));
    const entries: RoundEntry[] = [];
    ids.forEach((id, i) => {
      const s = slots[i % slots.length]!;
      const pose = { x: s.x, y: s.y, d: 0, m: 0, f: FLOOR_GROUND };
      const prev = this.poses.get(id);
      if (prev) {
        prev.pose = pose;
        prev.at = at;
        prev.dirty = true;
        prev.creditMs = 0;
        prev.jitterPx = SPEED_JITTER_PX;
      } else {
        this.poses.set(id, { pose: { ...pose }, at, dirty: true, creditMs: 0, jitterPx: SPEED_JITTER_PX });
      }
      entries.push({ id, x: s.x, y: s.y, f: FLOOR_GROUND });
    });
    return entries;
  }

  /** Current phase. Does not move the clock (call `advance` first). */
  roundView(now = this.clockNow): RoundView | null {
    if (!this.round) return null;
    return this.packView(now, null);
  }

  /** Phase message for every phone, or null when nothing new happened. */
  takePhaseEvent(now: number): RoundView | null {
    if (this.advance(now)) this.phaseDirty = true;
    if (!this.phaseDirty || !this.round) return null;
    this.phaseDirty = false;
    const entries = this.queuedEntries;
    this.queuedEntries = null;
    return this.packView(now, entries);
  }

  private packView(now: number, entries: RoundEntry[] | null): RoundView {
    const r = this.round!;
    const roles: RoundRoleRow[] = [];
    for (const p of this.lobby?.state.players ?? []) {
      const role = this.roles.get(p.id);
      if (role) roles.push({ id: p.id, role });
    }
    const view: RoundView = { phase: r.phase, endsAt: r.endsAt, serverNow: now, roles };
    if (r.result) view.result = r.result;
    if (r.reason) view.reason = r.reason;
    if (this.out.size) view.out = [...this.out];
    const stunned = [...this.stunUntil].filter(([, until]) => until > now).map(([id, until]) => ({ id, until }));
    if (stunned.length) view.stunned = stunned;
    if (this.gunReadyAt > now) view.gunReadyAt = this.gunReadyAt;
    if (r.winnerId) {
      view.winnerId = r.winnerId;
      view.winnerName = r.winnerName;
    }
    view.puzzle = this.puzzleView();
    if (entries && entries.length) view.entries = entries;
    if (r.phase === 'hiding') {
      if (this.items?.codeSetByPhantom) view.codeSet = true;
    }
    if (this.bedroomUnlocked) view.bedroomUnlocked = true;
    if (this.items?.codeIsPublic()) {
      view.codePublic = true;
      const code = this.items.codeFor('__public__');
      if (code) view.code = code;
    }
    return view;
  }

  /**
   * Exact pose of `subject` may be sent to `viewer`. Same floor, same role, and
   * inside the viewer's light. Own pose is always included. Players never see a
   * Phantom. Phantoms never see a player. No wall ray: a doorway does not hide
   * a teammate who is still in the light.
   */
  canSeeActor(viewerId: string, subjectId: string): boolean {
    const actors = this.interestActors();
    const viewer = actors.find((a) => a.id === viewerId);
    const subject = actors.find((a) => a.id === subjectId);
    if (!viewer || !subject) return false;
    return mayShareExactPose(viewer, subject, this.round?.phase ?? 'ended', SERVER_LOS);
  }

  /** Poses this phone may hold, including its own. Hidden bodies are absent. */
  posesFor(viewerId: string): WirePose[] {
    const actors = this.interestActors();
    const viewer = actors.find((a) => a.id === viewerId);
    if (!viewer) return [];
    return posesForViewer(viewer, actors, this.round?.phase ?? 'ended', SERVER_LOS);
  }

  /** Bearing sectors toward other players on this floor. Empty for a Phantom. No coordinates. */
  bearingsFor(viewerId: string): [string, number][] {
    const actors = this.interestActors();
    const viewer = actors.find((a) => a.id === viewerId);
    if (!viewer) return [];
    return teammateBearings(viewer, actors, this.round?.phase ?? 'ended');
  }

  /** Phase message for one phone. Entrance x,y of anyone else is removed. */
  phaseFor(viewerId: string, view: RoundView): RoundView {
    return phaseEntriesFor(viewerId, view);
  }

  /** Forget what was last sent so the next delivery is a full snapshot. */
  invalidateInterest(): void {
    this.interestSig.clear();
    this.interestIds.clear();
  }

  /** Record a snapshot already handed to this phone (reconnect), so the next tick does not repeat it. */
  noteDelivered(viewerId: string, poses: readonly WirePose[]): void {
    this.interestSig.set(viewerId, interestSignature(poses));
    this.interestIds.set(viewerId, new Set(poses.map((row) => row[0])));
  }

  /**
   * Full snapshot for this phone when it changed, plus ids that left the set.
   * `drop` never carries coordinates. Null when nothing changed.
   */
  takePoseDelivery(viewerId: string): { p: WirePose[]; drop: string[] } | null {
    const next = this.posesFor(viewerId);
    const sig = interestSignature(next);
    if (this.interestSig.get(viewerId) === sig) return null;
    const prev = this.interestIds.get(viewerId) ?? new Set<string>();
    const nextIds = new Set(next.map((row) => row[0]));
    const drop = [...prev].filter((id) => !nextIds.has(id));
    this.noteDelivered(viewerId, next);
    return { p: next, drop };
  }

  private interestActors(): InterestActor[] {
    const out: InterestActor[] = [];
    for (const [id, t] of this.poses) {
      if (this.out.has(id)) continue;
      out.push({
        id,
        role: this.roles.get(id) ?? 'player',
        x: t.pose.x,
        y: t.pose.y,
        f: t.pose.f ?? FLOOR_GROUND,
        d: t.pose.d,
        m: t.pose.m,
        l: t.pose.l,
        a: t.pose.a,
      });
    }
    return out;
  }

  canSeeHouse(playerId: string): boolean {
    // Caught players spectate: they can still see the house, but cannot act.
    if (this.out.has(playerId)) return this.round?.phase === 'chase' || this.round?.phase === 'ended';
    const role = this.roles.get(playerId) ?? 'player';
    return canSeeInside(role, this.round?.phase ?? 'hiding');
  }

  /** Public round (game choice + seed). Items are omitted — send itemListFor per player (R15-3). */
  roundPublic(): RoundPublic | null {
    if (!this.items) return null;
    return { minigame: this.items.minigame, gameSeed: this.items.gameSeed, items: [] };
  }

  /**
   * Items this player may see (R15-3): always their held item; contents of a closed
   * spot never; contents of an open spot only if they opened it or have line of
   * sight to it; floor / held-by-other items only with line of sight.
   */
  itemListFor(playerId: string): PublicItem[] {
    if (!this.items) return [];
    const role = this.roles.get(playerId) ?? 'player';
    const phase = this.round?.phase;
    // During hiding the Phantom gets its full kit (open or closed spots, floor, held)
    // so the hide menu, bedroom count, and End hiding stay accurate. Never sent to players.
    if (role === 'phantom' && phase === 'hiding') {
      if (!this.canSeeHouse(playerId)) return [];
      return this.items.items.map((i) => ({ ...i }));
    }
    if (!this.canSeeHouse(playerId)) return [];
    const pose = this.poseOf(playerId);
    if (!pose) return [];
    const open = new Set(this.viewableSpots());
    const pf = pose.f ?? FLOOR_GROUND;
    const blockers = losBlockers(false, pf);
    const out: PublicItem[] = [];
    for (const item of this.items.items) {
      // A held item must stay in the holder's list after a floor change, even if
      // item.f has not been updated yet (otherwise the client replaces the kit
      // and it looks like the item was dropped).
      if (item.heldBy === playerId) { out.push({ ...item }); continue; }
      if ((item.f ?? 0) !== pf) continue;
      if (item.spotId) {
        if (spotFloor(item.spotId) !== pf) continue;
        if (!open.has(item.spotId)) continue;
        if (phase === 'hiding' && role === 'phantom') {
          out.push({ ...item });
          continue;
        }
        const spot = spotById(item.spotId);
        if (!spot) continue;
        const opener = this.spotOpener.get(item.spotId);
        const canSee = opener === playerId || hasLineOfSight(pose.x, pose.y, spot.x + spot.width / 2, spot.y + spot.height / 2, blockers);
        if (!canSee) continue;
        out.push({ ...item });
        continue;
      }
      const holder = item.heldBy ? this.poseOf(item.heldBy) : null;
      const target = holder ?? { x: item.x, y: item.y };
      if (holder && (holder.f ?? 0) !== pf) continue;
      if (!hasLineOfSight(pose.x, pose.y, target.x, target.y, blockers)) continue;
      out.push({ ...item });
    }
    return out;
  }

  private poseOf(playerId: string): Pose | null {
    const t = this.poses.get(playerId);
    return t ? { ...t.pose } : null;
  }

  pickup(session: string, msg: unknown): { ok: boolean; error?: string } {
    const id = this.bySession.get(session);
    if (!id || !this.started || !this.items) return { ok: false, error: 'not-started' };
    if (this.out.has(id)) return { ok: false, error: 'not-allowed' };
    if (!this.canSeeHouse(id)) return { ok: false, error: 'outside' };
    const itemId = isObj(msg) && typeof msg.id === 'string' && msg.id.length <= 48 ? msg.id : null;
    if (!itemId) return { ok: false, error: 'no-item' };
    const pose = this.poseOf(id) ?? { x: 0, y: 0, d: 0, m: 0, f: FLOOR_GROUND };
    const target = this.items.items.find((i) => i.id === itemId);
    const role = this.roles.get(id) ?? 'player';
    const phase = this.round?.phase;
    if (target && role === 'phantom' && phase !== 'hiding' && (target.kind === 'stun_gun' || target.kind === 'bullet')) {
      return { ok: false, error: 'not-allowed' };
    }
    const held = this.items.heldBy(id);
    if (held && target && role === 'player' && isGunBulletPair(held, target)) return this.loadGun(id, held, target, pose);
    return this.items.pickup(id, itemId, pose, this.viewableSpots(), ITEM_SERVER_REACH);
  }

  /** Stage 6: the one two-item exception. Holding the gun or the bullet, pick up the other to load. */
  private loadGun(id: string, held: WorldItem, target: WorldItem, pose: Pose): { ok: boolean; error?: string } {
    const gun = held.kind === 'stun_gun' ? held : target;
    const bullet = gun === held ? target : held;
    if (gun.loaded) return { ok: false, error: 'hands-full' };
    held.heldBy = null; // free the hand only for the reach / spot checks
    const r = this.items!.pickup(id, target.id, pose, this.viewableSpots(), ITEM_SERVER_REACH);
    if (!r.ok) { held.heldBy = id; return r; }
    gun.heldBy = id; gun.spotId = null; gun.x = pose.x; gun.y = pose.y; gun.f = pose.f ?? FLOOR_GROUND;
    gun.loaded = true;
    bullet.heldBy = null; bullet.spotId = `gun:${gun.id}`; bullet.x = pose.x; bullet.y = pose.y; bullet.f = gun.f;
    return { ok: true };
  }

  /** Stage 5/6: a caught player, the Phantom while stunned, or a caught player's hand cannot act. */
  isOut(playerId: string): boolean { return this.out.has(playerId); }

  isStunned(playerId: string, now = this.clockNow): boolean {
    return (this.stunUntil.get(playerId) ?? 0) > now;
  }

  /** Uncaught players with a pose, as bodies for Catch. */
  private catchBodies(): Body[] {
    const out: Body[] = [];
    for (const [pid, role] of this.roles) {
      if (role !== 'player' || this.out.has(pid)) continue;
      const t = this.poses.get(pid);
      if (t) out.push({ id: pid, x: t.pose.x, y: t.pose.y, f: normaliseFloor(t.pose.f) });
    }
    return out;
  }

  /** Who Catch would take right now for this Phantom, or null (also null in the wrong phase or stunned). */
  catchTargetFor(phantomId: string, now = this.clockNow): string | null {
    if (this.round?.phase !== 'chase' || this.roles.get(phantomId) !== 'phantom') return null;
    if (this.isStunned(phantomId, now)) return null;
    const t = this.poses.get(phantomId);
    if (!t) return null;
    return catchTarget({ id: phantomId, x: t.pose.x, y: t.pose.y, f: normaliseFloor(t.pose.f) }, this.catchBodies(), CATCH_LOS, CATCH_SERVER_RANGE);
  }

  /**
   * Stage 5 Catch. Server-checked at tap time: chase, a Phantom who is not stunned, and an
   * uncaught player on her floor inside CATCH_SERVER_RANGE with nothing in between. `id` is optional;
   * when sent it must be that player.
   */
  catchPlayer(session: string, msg: unknown, now = Date.now()): { ok: boolean; error?: string; caught?: string } {
    const id = this.bySession.get(session);
    if (!id || !this.started || !this.round) return { ok: false, error: 'not-started' };
    this.advance(now);
    if (this.roles.get(id) !== 'phantom') return { ok: false, error: 'not-allowed' };
    if (this.round.phase !== 'chase') return { ok: false, error: 'not-allowed' };
    if (this.isStunned(id, now)) return { ok: false, error: 'stunned' };
    const t = this.poses.get(id);
    if (!t) { this.logCatchTooFar(id, null, null); return { ok: false, error: 'too-far' }; }
    const want = isObj(msg) && typeof msg.id === 'string' ? msg.id : null;
    let target: string | null;
    if (want) {
      if (this.out.has(want)) return { ok: false, error: 'already-out' };
      const body = this.catchBodies().find((b) => b.id === want);
      if (!body) return { ok: false, error: 'no-target' };
      if (body.f !== normaliseFloor(t.pose.f)) return { ok: false, error: 'wrong-floor' };
      target = catchTarget({ id, x: t.pose.x, y: t.pose.y, f: normaliseFloor(t.pose.f) }, [body], CATCH_LOS, CATCH_SERVER_RANGE);
      if (!target) { this.logCatchTooFar(id, t.pose, body); return { ok: false, error: 'too-far' }; }
    } else {
      target = this.catchTargetFor(id, now);
      if (!target) { this.logCatchTooFar(id, t.pose, null); return { ok: false, error: 'too-far' }; }
    }
    this.markCaught(target);
    return { ok: true, caught: target };
  }

  /**
   * Dev/debug only (PE_DEBUG): the server pose, the phone's last report, the
   * target, and the two distances, so a "too-far" Catch can be diagnosed. No secrets.
   */
  private logCatchTooFar(phantomId: string, server: Pose | null, body: Body | null): void {
    if (!debugOn()) return;
    const intent = this.lastIntent.get(phantomId);
    const others = body ? [body] : this.catchBodies().filter((b) => b.f === normaliseFloor(server?.f));
    const near = server && others.length
      ? others.reduce((a, b) => Math.hypot(b.x - server.x, b.y - server.y) < Math.hypot(a.x - server.x, a.y - server.y) ? b : a)
      : null;
    const t = near ?? body;
    const sxy = server ? `${server.x.toFixed(1)},${server.y.toFixed(1)},f${normaliseFloor(server.f)}` : 'none';
    const cxy = intent ? `${intent.x.toFixed(1)},${intent.y.toFixed(1)},f${intent.f}` : 'none';
    const txy = t ? `${t.id}@${t.x.toFixed(1)},${t.y.toFixed(1)},f${t.f}` : 'none';
    const serverDist = server && t ? Math.hypot(t.x - server.x, t.y - server.y).toFixed(1) : '-';
    const clientDist = intent && t ? Math.hypot(t.x - intent.x, t.y - intent.y).toFixed(1) : '-';
    const drift = server && intent ? Math.hypot(server.x - intent.x, server.y - intent.y).toFixed(1) : '-';
    console.log(`[phantom-escape] catch too-far phantom=${phantomId} server=${sxy} client=${cxy} drift=${drift} target=${txy} serverDist=${serverDist} clientDist=${clientDist}`);
  }

  private markCaught(playerId: string): void {
    const t = this.poses.get(playerId);
    const held = this.items?.heldBy(playerId);
    if (held && t) {
      held.heldBy = null;
      held.spotId = null;
      held.x = t.pose.x;
      held.y = t.pose.y;
      held.f = normaliseFloor(t.pose.f);
    }
    this.items?.cancelMinigame(playerId);
    this.out.add(playerId);
    if (t) { t.pose = { ...WAITING_ROOM_POSE }; t.dirty = true; }
    this.phaseDirty = true;
    this.endIfAllCaught();
  }

  /** Every player is caught: the Phantom wins at once, even with chase time left. */
  private endIfAllCaught(): void {
    if (!this.round || (this.round.phase !== 'search' && this.round.phase !== 'chase')) return;
    const players = [...this.roles.entries()].filter(([, r]) => r === 'player').map(([pid]) => pid);
    if (!players.length || !players.every((pid) => this.out.has(pid))) return;
    this.round.phase = 'ended';
    this.round.result = 'phantom-wins';
    this.round.reason = 'caught';
    this.round.endsAt = this.clockNow;
    this.phaseDirty = true;
  }

  /**
   * Stage 5 throw: the held item flies along the aim until THROW_RANGE or something solid,
   * and lands there. Phantoms on that floor within earshot get a big ripple. No actor id.
   */
  throwItem(session: string, msg: unknown, now = Date.now()): { ok: boolean; error?: string } {
    const id = this.bySession.get(session);
    if (!id || !this.started || !this.items || !this.round) return { ok: false, error: 'not-started' };
    this.advance(now);
    if ((this.roles.get(id) ?? 'player') !== 'player' || this.out.has(id)) return { ok: false, error: 'not-allowed' };
    if (this.round.phase !== 'search' && this.round.phase !== 'chase') return { ok: false, error: 'not-allowed' };
    const item = this.items.heldBy(id);
    if (!item) return { ok: false, error: 'empty-hands' };
    const dir = isObj(msg) ? unitAim(msg.dx, msg.dy) : null;
    if (!dir) return { ok: false, error: 'bad-aim' };
    const pose = this.poseOf(id)!;
    const floor = normaliseFloor(pose.f);
    const land = castRay(pose, dir, THROW_RANGE, movementBlockersForFloor(floor), 6);
    const others = this.items.items.filter((i) => i !== item);
    if (bedroomHideError(item.kind, null, others, { x: land.x, y: land.y })) return { ok: false, error: 'bedroom' };
    item.heldBy = null;
    item.spotId = null;
    item.x = land.x;
    item.y = land.y;
    item.f = floor;
    const hearers: string[] = [];
    for (const [pid, role] of this.roles) {
      if (role !== 'phantom') continue;
      const p = this.poses.get(pid)?.pose;
      if (this.round.phase === 'search') { hearers.push(pid); continue; } // she is outside, listening to the whole house
      if (!p || normaliseFloor(p.f) !== floor) continue;
      if (!hearsFootstep(p.x - land.x, p.y - land.y, 'throw')) continue;
      hearers.push(pid);
    }
    if (hearers.length) {
      const at = jitterFootstep(land.x, land.y, this.rng);
      this.pendingFootsteps.push({ x: at.x, y: at.y, floor, kind: 'throw', to: hearers });
    }
    return { ok: true };
  }

  /**
   * Stage 6 shot. A loaded gun, search or chase, reload over. The ray stops at walls and locked
   * doors; the first non-stunned Phantom near it in chase is stunned. Every shot starts the reload,
   * empties the gun, and drops the bullet where the shot ended.
   */
  shoot(session: string, msg: unknown, now = Date.now()): {
    ok: boolean; error?: string; hit?: string; x?: number; y?: number; f?: number; until?: number;
  } {
    const id = this.bySession.get(session);
    if (!id || !this.started || !this.items || !this.round) return { ok: false, error: 'not-started' };
    this.advance(now);
    if ((this.roles.get(id) ?? 'player') !== 'player' || this.out.has(id)) return { ok: false, error: 'not-allowed' };
    if (this.round.phase !== 'search' && this.round.phase !== 'chase') return { ok: false, error: 'not-allowed' };
    const gun = this.items.heldBy(id);
    if (!gun || gun.kind !== 'stun_gun') return { ok: false, error: 'no-gun' };
    if (!gun.loaded) return { ok: false, error: 'empty' };
    if (now < this.gunReadyAt) return { ok: false, error: 'reloading' };
    const dir = isObj(msg) ? unitAim(msg.dx, msg.dy) : null;
    if (!dir) return { ok: false, error: 'bad-aim' };
    const pose = this.poseOf(id)!;
    const floor = normaliseFloor(pose.f);
    const end = castRay(pose, dir, STUN_RANGE, losBlockersForFloor(floor), 2);
    const targets: Body[] = [];
    if (this.round.phase === 'chase') {
      for (const [pid, role] of this.roles) {
        if (role !== 'phantom' || this.isStunned(pid, now)) continue;
        const p = this.poses.get(pid)?.pose;
        if (p && normaliseFloor(p.f) === floor) targets.push({ id: pid, x: p.x, y: p.y, f: floor });
      }
    }
    const hit = firstHit(pose, end, targets);
    const stopAt = hit ?? end;
    // The bullet lands on a walkable point on the shot line, so anyone can pick it up.
    const reach = Math.hypot(stopAt.x - pose.x, stopAt.y - pose.y);
    const land = castRay(pose, dir, reach, movementBlockersForFloor(floor), 6);
    const bullet = this.items.items.find((i) => i.kind === 'bullet' && i.spotId === `gun:${gun.id}`);
    gun.loaded = false;
    if (bullet) { bullet.spotId = null; bullet.heldBy = null; bullet.x = land.x; bullet.y = land.y; bullet.f = floor; }
    this.gunReadyAt = now + this.reloadMs;
    let until: number | undefined;
    if (hit) {
      until = now + this.stunMs;
      this.stunUntil.set(hit.id, until);
    }
    this.phaseDirty = true;
    return { ok: true, hit: hit?.id, x: stopAt.x, y: stopAt.y, f: floor, until };
  }

  dropItem(session: string, msg: unknown): { ok: boolean; error?: string } {
    const id = this.bySession.get(session);
    if (!id || !this.started || !this.items) return { ok: false, error: 'not-started' };
    if (!this.canSeeHouse(id)) return { ok: false, error: 'outside' };
    if (!isObj(msg) || !finite(msg.x) || !finite(msg.y)) return { ok: false, error: 'bad-pos' };
    const spot = typeof msg.spotId === 'string' && SPOT_ID.test(msg.spotId) ? msg.spotId : null;
    const pose = this.poseOf(id) ?? { x: 0, y: 0, d: 0, m: 0, f: FLOOR_GROUND };
    return this.items.drop(id, msg.x, msg.y, spot, pose, this.viewableSpots());
  }

  startMinigame(session: string, now = Date.now()): { ok: boolean; error?: string; minigame?: string; gameSeed?: number; puzzle?: PlayView } {
    const id = this.bySession.get(session);
    if (!id || !this.started || !this.items) return { ok: false, error: 'not-started' };
    if (!this.canSeeHouse(id)) return { ok: false, error: 'outside' };
    const pose = this.poseOf(id);
    if (!pose) return { ok: false, error: 'no-pose' };
    return this.items.startMinigame(id, pose, now);
  }

  /** Memory: reveal one card face to the player who flipped it (R15-2). */
  inputMinigame(session: string, msg: unknown): { ok: boolean; error?: string; index?: number; face?: number } {
    const id = this.bySession.get(session);
    if (!id || !this.started || !this.items) return { ok: false, error: 'not-started' };
    if (!this.canSeeHouse(id)) return { ok: false, error: 'outside' };
    if (!this.items.isPlaying(id)) return { ok: false, error: 'no-start' };
    const index = isObj(msg) && finite(msg.index) ? Math.trunc(msg.index) : NaN;
    const face = this.items.memoryFace(index);
    if (face == null) return { ok: false, error: 'no-reveal' };
    return { ok: true, index, face };
  }

  cancelMinigame(session: string): { ok: boolean; error?: string } {
    const id = this.bySession.get(session);
    if (!id || !this.started || !this.items) return { ok: false, error: 'not-started' };
    this.items.cancelMinigame(id);
    return { ok: true };
  }

  winMinigame(session: string, now = Date.now(), log?: unknown): { ok: boolean; error?: string; code?: EscapeCode } {
    const id = this.bySession.get(session);
    if (!id || !this.started || !this.items) return { ok: false, error: 'not-started' };
    if (!this.canSeeHouse(id)) return { ok: false, error: 'outside' };
    const r = this.items.winMinigame(id, now, log, true);
    if (r.ok) this.phaseDirty = true; // so every phone also gets codePublic on the phase stream
    return r;
  }

  /** Test-only: place a player at a walkable pose. Not a network message. */
  setPoseForTest(session: string, pose: Pose, now = Date.now()): void {
    const id = this.bySession.get(session);
    if (!id) return;
    this.poses.set(id, { pose: { ...pose }, at: now, dirty: true, creditMs: 0, jitterPx: SPEED_JITTER_PX });
  }

  /** Unique hide-* id; never collides with an existing world item. */
  allocHideItemId(kind: ItemKind): string {
    for (let guard = 0; guard < 10_000; guard++) {
      const id = `hide-${kind}-${this.nextItemSeq++}`;
      if (!this.items?.items.some((i) => i.id === id)) return id;
    }
    return `hide-${kind}-${Date.now()}-${this.nextItemSeq++}`;
  }

  poseForTest(session: string): Pose | null {
    const id = this.bySession.get(session);
    if (!id) return null;
    return this.poses.get(id)?.pose ?? null;
  }


  private paceTuning() {
    const s = this.lobby?.state.settings ?? DEFAULT_SETTINGS;
    return {
      sneakSeconds: s.sneakSeconds,
      sneakCooldownSeconds: s.sneakCooldownSeconds,
      sprintSeconds: s.sprintSeconds,
      sprintCooldownSeconds: s.sprintCooldownSeconds,
    };
  }

  private settledPace(id: string, now: number): PaceClock {
    const next = paceViewAt(this.paces.get(id) ?? freshPace(), now);
    this.paces.set(id, next);
    return next;
  }

  /**
   * Start sprint. Sneak has been removed. Rejected for the Phantom, while sprint is on,
   * during that mode's cooldown, and whenever this phase does not let them walk.
   * The returned clock is what the phone should show.
   */
  requestPace(session: string, msg: unknown, now = Date.now()): { ok: true; view: PaceView; error?: undefined } | { ok: false; error: PaceError; view?: PaceView } {
    const id = this.bySession.get(session);
    const mode = parse.pace(msg);
    if (!id || !mode) return { ok: false, error: 'bad-mode' };
    if (!this.started) return { ok: false, error: 'not-allowed' };
    this.advance(now);
    const role = this.roles.get(id) ?? 'player';
    const canWalk = canMove(role, this.round?.phase ?? 'ended');
    const decided = decidePace(this.paces.get(id) ?? freshPace(), mode, now, this.paceTuning(), { role, canMove: canWalk });
    this.paces.set(id, decided.clock);
    const view: PaceView = { ...decided.clock, serverNow: now };
    if (!decided.ok) return { ok: false, error: decided.error, view };
    return { ok: true, view };
  }

  /** Current pace after expiry, for tests. */
  paceForTest(session: string, now = Date.now()): PaceClock | null {
    const id = this.bySession.get(session);
    if (!id) return null;
    return this.settledPace(id, now);
  }

  /**
   * In-game movement. Official spawns are set at start(). Later poses are speed-clamped
   * and then slid against the same walls, furniture, hiding spots and locked doors the
   * phone uses. A straight stop would stick the broadcast pose on the car table while
   * the sprite walks along it. A chord that only clips a doorway is taken as the short
   * walk through that doorway, so a catch-up does not wedge on the foyer sideboard.
   * Facing (`d`) and walking (`m`) are the stick the phone is showing, echoed unchanged
   * so the other screen plays the same row.
   *
   * Several `pos` messages in one millisecond used to each see dt ≈ 0 and shrink to the
   * 24px jitter, so a burst crept along the wall. The unused part of the last real
   * interval is kept for that burst and spent by the distance actually moved. The next
   * real interval replaces it, so leftover credit cannot pile into a later jump.
   *
   * Position jitter is a capped token bucket (SPEED_JITTER_PX, refills that many px/s),
   * not a flat +24 on every message — otherwise a 12–20 Hz cheat client outruns walk speed.
   */
  move(session: string, msg: unknown, now: number): Pose | null {
    const id = this.bySession.get(session);
    if (!id || !this.started) return null;
    const p = parse.pos(msg); if (!p) return null;
    const prev = this.poses.get(id);
    if (!prev) return null; // no free first-pose teleport; start() assigns a spawn
    this.advance(now);
    const role = this.roles.get(id) ?? 'player';
    if (role === 'phantom' || !flashlightModeOn(this.lobby?.state.settings)) p.l = 0;
    if (!canMove(role, this.round?.phase ?? 'ended') || this.out.has(id) || this.isStunned(id, now)) {
      this.held.add(session);
      return null;
    }
    this.held.delete(session);
    // One pose after a reconnect: the phone kept walking (or reloaded onto the stored
    // point). Accept that free point once. Every later pose is speed-capped and slid.
    const intentX = p.x;
    const intentY = p.y;
    const intentF = normaliseFloor(p.f);
    if (this.placeOnReturn.delete(id)) {
      const floor = normaliseFloor(p.f);
      p.f = floor;
      if (poseOnFloor(p, PLAYER_BODY_RADIUS) && !pointBlocked(p.x, p.y, movementBlockersForFloor(floor), PLAYER_BODY_RADIUS)) {
        this.poses.set(id, { pose: p, at: now, dirty: true, creditMs: 0, jitterPx: SPEED_JITTER_PX });
        this.noteAccepted(session, id, intentX, intentY, intentF, p);
        return this.finishMove(id, role, prev.pose, p);
      }
    }
    const elapsed = Math.max(0, now - prev.at);
    const wall = Math.min(MAX_ELAPSED_MS, elapsed);
    const budgetMs = wall > 0 ? wall : Math.min(MAX_ELAPSED_MS, prev.creditMs);
    const pace = this.settledPace(id, now);
    const speed = moveSpeed(role, this.round?.phase ?? 'ended', pace.mode, slowerPhantomOn(this.lobby?.state.settings));
    // Jitter is a capped burst bucket (same-ms bursts share it). Refill from wall time
    // only after a short pause (≥100 ms) so a 12–20 Hz stream cannot farm extra speed,
    // while a laggy client that sends ~5–10 Hz still recovers allowance.
    const JITTER_REFILL_GAP_MS = 100;
    const prevJitter = prev.jitterPx ?? SPEED_JITTER_PX;
    const jitterPx = wall >= JITTER_REFILL_GAP_MS
      ? Math.min(SPEED_JITTER_PX, prevJitter + (wall / 1000) * SPEED_JITTER_PX)
      : Math.min(SPEED_JITTER_PX, prevJitter);
    const speedBudget = (speed * budgetMs / 1000) * SPEED_SLACK;
    const max = speedBudget + jitterPx;
    const jump = resolveStairAfterMove(
      { x: prev.pose.x, y: prev.pose.y, f: prev.pose.f as 0 | 1 },
      intentX,
      intentY,
    );
    // The stairs only count from the pad's reach this tick: a long step that merely crosses the
    // pad line from far away (or a forged far point) must not skip the walk to the stairs.
    if (jump.f !== prev.pose.f && distanceToRect(prev.pose.x, prev.pose.y, normaliseFloor(prev.pose.f) === FLOOR_GROUND ? STAIR_PAD_GROUND : STAIR_PAD_UPPER) > max + STAIR_NEAR_PAD) {
      jump.f = prev.pose.f as 0 | 1;
      this.corrections++;
    }
    if (jump.f !== prev.pose.f) {
      p.x = jump.x;
      p.y = jump.y;
      p.f = jump.f;
      if (!poseOnFloor(p, PLAYER_BODY_RADIUS)) {
        p.x = prev.pose.x;
        p.y = prev.pose.y;
        p.f = prev.pose.f;
        this.corrections++;
      }
      this.poses.set(id, { pose: p, at: now, dirty: true, creditMs: 0, jitterPx });
      this.noteFootstep(id, prev.pose, p, this.settledPace(id, now).mode, now);
      this.noteAccepted(session, id, intentX, intentY, intentF, p);
      return this.finishMove(id, role, prev.pose, p);
    }
    const dx = p.x - prev.pose.x, dy = p.y - prev.pose.y;
    const dist = Math.hypot(dx, dy);
    if (dist > max) {
      const k = max / dist;
      p.x = Math.round((prev.pose.x + dx * k) * 10) / 10;
      p.y = Math.round((prev.pose.y + dy * k) * 10) / 10;
      this.corrections++;
    }
    p.f = prev.pose.f;
    p.d = p.d ?? prev.pose.d;
    p.m = p.m ?? prev.pose.m;
    const passBedroom = canPassBedroomDoor(role, this.bedroomUnlocked, false);
    const passMain = this.doorOpen;
    const blockers = movementBlockersForFloor(prev.pose.f, false, passBedroom, passMain);
    const slid = resolveMove(prev.pose, p, blockers, max, PLAYER_BODY_RADIUS);
    if (slid.x !== p.x || slid.y !== p.y) this.corrections++;
    p.x = slid.x;
    p.y = slid.y;
    const stair = resolveStairAfterMove(
      { x: prev.pose.x, y: prev.pose.y, f: prev.pose.f as 0 | 1 },
      p.x,
      p.y,
    );
    p.x = stair.x;
    p.y = stair.y;
    p.f = stair.f;
    if (stair.f === prev.pose.f && normaliseFloor((msg as { f?: unknown })?.f) !== prev.pose.f) {
      this.corrections++;
    }
    if (!poseOnFloor(p, PLAYER_BODY_RADIUS)) {
      p.x = prev.pose.x;
      p.y = prev.pose.y;
      p.f = prev.pose.f;
      this.corrections++;
    }
    const moved = Math.hypot(p.x - prev.pose.x, p.y - prev.pose.y);
    const pxPerMs = (speed * SPEED_SLACK) / 1000;
    const spentMs = pxPerMs > 0 ? moved / pxPerMs : budgetMs;
    const creditMs = Math.max(0, budgetMs - spentMs);
    // Spend jitter only for distance beyond the speed budget.
    const spentJitter = Math.max(0, moved - speedBudget);
    const nextJitter = Math.max(0, jitterPx - spentJitter);
    this.poses.set(id, { pose: p, at: now, dirty: true, creditMs, jitterPx: nextJitter });
    this.noteFootstep(id, prev.pose, p, pace.mode, now);
    this.noteAccepted(session, id, intentX, intentY, intentF, p);
    return this.finishMove(id, role, prev.pose, p);
  }

  /** Remember the phone's report and, if it drifted, queue a correction to snap the phone back. */
  private noteAccepted(session: string, id: string, intentX: number, intentY: number, intentF: number, accepted: Pose): void {
    this.lastIntent.set(id, { x: intentX, y: intentY, f: intentF });
    const drifted = Math.hypot(accepted.x - intentX, accepted.y - intentY) > CORRECT_PX
      || normaliseFloor(accepted.f) !== intentF;
    if (drifted) this.pendingCorrect.set(session, { x: accepted.x, y: accepted.y, f: normaliseFloor(accepted.f) });
    else this.pendingCorrect.delete(session);
  }

  /** Correction to send this phone, if the last accepted pose drifted from its report. */
  takeCorrection(session: string): { x: number; y: number; f: number } | null {
    const c = this.pendingCorrect.get(session);
    if (!c) return null;
    this.pendingCorrect.delete(session);
    return c;
  }

  /** Last pose this phone reported (pre-clamp). Tests / debug logs. */
  lastIntentForTest(session: string): { x: number; y: number; f: number } | null {
    const id = this.bySession.get(session);
    return id ? this.lastIntent.get(id) ?? null : null;
  }

  /**
   * A player who is actually walking or sprinting plants a pulse on a timer.
   * Sneak, standing still, and the Phantom plant nothing. Hearing uses the true
   * point; the coordinates queued for phones are jittered and carry no player id.
   */
  private noteFootstep(id: string, from: Pose, to: Pose, mode: PaceMode, now: number): void {
    if ((this.roles.get(id) ?? 'player') !== 'player') return;
    const moving = to.m === 1 && Math.hypot(to.x - from.x, to.y - from.y) > 0.5;
    const kind: FootstepKind | null = footstepKind(mode, moving);
    if (!kind) return;
    const last = this.lastFootstepAt.get(id);
    if (last != null && now - last < footstepInterval(kind)) return;
    this.lastFootstepAt.set(id, now);
    const floor = normaliseFloor(to.f);
    const hearers: string[] = [];
    for (const [pid, role] of this.roles) {
      if (role !== 'phantom') continue;
      const pose = this.poses.get(pid)?.pose;
      if (!pose || normaliseFloor(pose.f) !== floor) continue;
      if (!hearsFootstep(pose.x - to.x, pose.y - to.y, kind)) continue;
      hearers.push(pid);
    }
    if (!hearers.length) return;
    const at = jitterFootstep(to.x, to.y, this.rng);
    this.pendingFootsteps.push({ x: at.x, y: at.y, floor, kind, to: hearers });
  }

  /**
   * Poses that changed since the last drain. The room does not broadcast this
   * list: each phone gets `posesFor` / `takePoseDelivery` instead.
   */
  takeDirtyPoses(): [string, number, number, number, number, number][] {
    const out: [string, number, number, number, number, number][] = [];
    for (const [id, t] of this.poses) {
      if (t.dirty) {
        t.dirty = false;
        out.push([id, t.pose.x, t.pose.y, t.pose.d, t.pose.m, t.pose.f ?? FLOOR_GROUND]);
      }
    }
    return out;
  }
  allPoses(): [string, number, number, number, number, number][] {
    return [...this.poses].map(([id, t]) => [id, t.pose.x, t.pose.y, t.pose.d, t.pose.m, t.pose.f ?? FLOOR_GROUND]);
  }

  /** Pose to snap a phone back to when this phase does not let them walk. */
  takeHold(session: string): Pose | null {
    if (!this.held.delete(session)) return null;
    return this.poseForTest(session);
  }

  /** Drawer-noise event from the last accepted open, if Phantoms should hear it. */
  takeNoise(): DrawerNoiseEvent | null {
    const n = this.pendingNoise;
    this.pendingNoise = null;
    return n;
  }

  /** Footstep pulses since the last take. Each `to` list is Phantom ids on that floor, inside range. */
  takeFootsteps(): FootstepEvent[] {
    const out = this.pendingFootsteps;
    this.pendingFootsteps = [];
    return out;
  }

  hasRoomKey(playerId: string): boolean {
    return !!this.items?.items.some((i) => i.heldBy === playerId && i.kind === 'room_key');
  }


  private endHidingIfNoPhantomLeft(): void {
    if (!this.round || this.round.phase !== 'hiding') return;
    const seated = new Set(this.bySession.values());
    const phantomsLeft = [...this.roles.entries()].some(([id, role]) => role === 'phantom' && seated.has(id));
    if (!phantomsLeft) this.forceSearch(this.clockNow);
  }

  /**
   * Hiding timer expired or last Phantom left: V13 auto-hide the full kit, set the
   * paper code if still unset, then enter search (same path as endHiding's transition).
   */
  private finishHidingEarly(): void {
    this.autoPlaceUnplaced();
    if (this.items && !this.items.codeSetByPhantom) this.items.setCode(this.items.code);
    this.enterNext();
    this.phaseDirty = true;
  }

  /** Last Phantom gone or test helper: auto-hide the full kit and start search. */
  forceSearch(now = this.clockNow): { ok: boolean; error?: string } {
    if (!this.round || this.round.phase !== 'hiding') return { ok: false, error: 'not-allowed' };
    this.clockNow = Math.max(this.clockNow, now);
    this.finishHidingEarly();
    return { ok: true };
  }

  /** Phantom: end hiding only when every hide-menu item is placed and the paper code is set. */
  endHiding(session: string, now = Date.now()): { ok: boolean; error?: string } {
    const by = this.bySession.get(session);
    if (!by || !this.started || !this.round) return { ok: false, error: 'not-started' };
    if (this.round.phase !== 'hiding' || (this.roles.get(by) ?? 'player') !== 'phantom') {
      return { ok: false, error: 'not-allowed' };
    }
    if (!this.items?.codeSetByPhantom) return { ok: false, error: 'code-not-set' };
    if (!hidingComplete(this.items.items)) return { ok: false, error: 'items-unplaced' };
    this.clockNow = Math.max(this.clockNow, now);
    this.enterNext();
    this.phaseDirty = true;
    return { ok: true };
  }

  setPaperCode(session: string, msg: unknown): { ok: boolean; error?: string } {
    const by = this.bySession.get(session);
    if (!by || !this.started || !this.items) return { ok: false, error: 'not-started' };
    if (this.round?.phase !== 'hiding' || (this.roles.get(by) ?? 'player') !== 'phantom') {
      return { ok: false, error: 'not-allowed' };
    }
    const raw = (msg && typeof msg === 'object' && 'code' in (msg as object))
      ? (msg as { code: unknown }).code
      : msg;
    if (!Array.isArray(raw) || raw.length !== 4) return { ok: false, error: 'bad-code' };
    const code = raw.map(String) as EscapeCode;
    if (new Set(code).size !== 4 || code.some((c) => !(TOY_CAR_COLOURS as readonly string[]).includes(c))) {
      return { ok: false, error: 'bad-code' };
    }
    this.items.setCode(code);
    this.phaseDirty = true;
    return { ok: true };
  }

  puzzleView(): PuzzleSnapshot {
    return {
      wireCut: this.wireCut,
      batteries: [...this.batterySlots],
      cars: [...this.carSlots],
      doorOpen: this.doorOpen,
    };
  }

  isDoorOpen(): boolean { return this.doorOpen; }

  private resetPuzzle(): void {
    const blank = emptyPuzzle();
    this.wireCut = false;
    this.batterySlots = blank.batteries;
    this.carSlots = blank.cars;
    this.carItems = blank.cars.map(() => null);
    this.doorOpen = false;
  }

  /** First pose through the open main door during chase wins. Search and the Phantom do not. */
  private finishMove(id: string, role: RoundRole, prev: Pose, next: Pose): Pose {
    if (this.doorOpen && this.round?.phase === 'chase' && role === 'player' && crossedMainDoor(prev, next)) {
      this.awardEscape(id);
    }
    if (next.f !== prev.f) {
      const held = this.items?.heldBy(id);
      if (held) {
        held.f = normaliseFloor(next.f);
        held.x = next.x;
        held.y = next.y;
      }
    }
    return next;
  }

  private awardEscape(playerId: string): void {
    if (!this.round || this.round.phase === 'ended' || this.round.winnerId) return;
    const name = this.lobby?.state.players.find((p) => p.id === playerId)?.nickname ?? 'A player';
    this.round.phase = 'ended';
    this.round.result = 'escaped';
    this.round.winnerId = playerId;
    this.round.winnerName = name;
    this.round.endsAt = this.clockNow;
    this.phaseDirty = true;
  }

  private refreshDoor(): void {
    if (!this.doorOpen && puzzleReady(this.puzzleView(), this.items?.code)) this.doorOpen = true;
    this.phaseDirty = true;
  }

  /** A player in search or chase. The Phantom, and hiding, are refused. */
  private puzzlePlayer(session: string): { ok: true; id: string; pose: Pose } | { ok: false; error: string } {
    const id = this.bySession.get(session);
    if (!id || !this.started || !this.items || !this.round) return { ok: false, error: 'not-started' };
    if ((this.roles.get(id) ?? 'player') !== 'player' || this.out.has(id)) return { ok: false, error: 'not-allowed' };
    const phase = this.round.phase;
    if (phase !== 'search' && phase !== 'chase') return { ok: false, error: 'not-allowed' };
    const pose = this.poseOf(id);
    if (!pose) return { ok: false, error: 'too-far' };
    return { ok: true, id, pose };
  }

  private atStation(pose: Pose, stationId: PuzzleStation['id']): { ok: true; station: PuzzleStation } | { ok: false; error: string } {
    const station = puzzleStation(stationId);
    if (!station) return { ok: false, error: 'no-station' };
    const error = stationRangeError(pose, station);
    if (error) return { ok: false, error };
    return { ok: true, station };
  }

  private park(item: WorldItem, station: PuzzleStation, slot: number): void {
    item.heldBy = null;
    item.spotId = `station:${station.id}:${slot}`;
    item.x = station.x;
    item.y = station.y;
    item.f = station.floor;
  }

  private toHand(item: WorldItem, playerId: string, pose: Pose): void {
    item.heldBy = playerId;
    item.spotId = null;
    item.x = pose.x;
    item.y = pose.y;
    item.f = pose.f ?? 0;
  }

  private readSlot(msg: unknown, kind: 'battery' | 'car', limit: number): { op: 'insert' | 'remove' | 'place'; slot?: number } | null {
    if (!isObj(msg) || typeof msg.op !== 'string') return null;
    const allowed = kind === 'battery' ? ['insert', 'remove'] : ['place', 'remove'];
    if (!allowed.includes(msg.op)) return null;
    if (msg.slot === undefined) return { op: msg.op as 'insert' | 'remove' | 'place' };
    if (!finite(msg.slot) || !Number.isInteger(msg.slot) || msg.slot < 0 || msg.slot >= limit) return null;
    return { op: msg.op as 'insert' | 'remove' | 'place', slot: msg.slot };
  }

  cutWire(session: string): { ok: boolean; error?: string } {
    const actor = this.puzzlePlayer(session);
    if (!actor.ok) return actor;
    const at = this.atStation(actor.pose, 'main_door_wire');
    if (!at.ok) return at;
    if (this.wireCut) return { ok: true };
    const held = this.items!.heldBy(actor.id);
    if (!held || held.kind !== 'wire_cutter') return { ok: false, error: 'wrong-item' };
    this.wireCut = true;
    this.refreshDoor();
    return { ok: true };
  }

  battery(session: string, msg: unknown): { ok: boolean; error?: string } {
    const actor = this.puzzlePlayer(session);
    if (!actor.ok) return actor;
    const at = this.atStation(actor.pose, 'battery_station');
    if (!at.ok) return at;
    const parsed = this.readSlot(msg, 'battery', this.batterySlots.length);
    if (!parsed) return { ok: false, error: 'bad-slot' };
    if (this.doorOpen) return { ok: false, error: 'door-open' };
    if (parsed.op === 'insert') {
      const held = this.items!.heldBy(actor.id);
      if (!held || held.kind !== 'battery') return { ok: false, error: 'wrong-item' };
      const slot = parsed.slot ?? this.batterySlots.findIndex((s) => s == null);
      if (slot < 0) return { ok: false, error: 'full' };
      if (this.batterySlots[slot]) return { ok: false, error: 'slot-taken' };
      this.batterySlots[slot] = held.id;
      this.park(held, at.station, slot);
      this.refreshDoor();
      return { ok: true };
    }
    const slot = parsed.slot ?? [...this.batterySlots].reverse().findIndex((s) => s != null);
    const index = parsed.slot ?? (slot < 0 ? -1 : this.batterySlots.length - 1 - slot);
    if (index < 0 || !this.batterySlots[index]) return { ok: false, error: 'empty' };
    if (this.items!.heldBy(actor.id)) return { ok: false, error: 'hands-full' };
    const item = this.items!.items.find((i) => i.id === this.batterySlots[index]);
    if (!item) return { ok: false, error: 'empty' };
    this.batterySlots[index] = null;
    this.toHand(item, actor.id, actor.pose);
    this.refreshDoor();
    return { ok: true };
  }

  car(session: string, msg: unknown): { ok: boolean; error?: string } {
    const actor = this.puzzlePlayer(session);
    if (!actor.ok) return actor;
    const at = this.atStation(actor.pose, 'car_table');
    if (!at.ok) return at;
    const parsed = this.readSlot(msg, 'car', this.carSlots.length);
    if (!parsed) return { ok: false, error: 'bad-slot' };
    if (this.doorOpen) return { ok: false, error: 'door-open' };
    if (parsed.op === 'place') {
      const held = this.items!.heldBy(actor.id);
      if (!held || held.kind !== 'toy_car' || !isToyColour(held.variant)) return { ok: false, error: 'wrong-item' };
      if (this.carSlots.includes(held.variant)) return { ok: false, error: 'already-placed' };
      const slot = parsed.slot ?? this.carSlots.findIndex((s) => s == null);
      if (slot < 0) return { ok: false, error: 'full' };
      if (this.carSlots[slot]) return { ok: false, error: 'slot-taken' };
      this.carSlots[slot] = held.variant;
      this.carItems[slot] = held.id;
      this.park(held, at.station, slot);
      this.refreshDoor();
      return { ok: true };
    }
    const fallback = [...this.carSlots].reverse().findIndex((s) => s != null);
    const index = parsed.slot ?? (fallback < 0 ? -1 : this.carSlots.length - 1 - fallback);
    if (index < 0 || !this.carItems[index]) return { ok: false, error: 'empty' };
    if (this.items!.heldBy(actor.id)) return { ok: false, error: 'hands-full' };
    const item = this.items!.items.find((i) => i.id === this.carItems[index]);
    if (!item) return { ok: false, error: 'empty' };
    this.carSlots[index] = null;
    this.carItems[index] = null;
    this.toHand(item, actor.id, actor.pose);
    this.refreshDoor();
    return { ok: true };
  }

  /**
   * Explicit walk-out. Chase only, and only once the door is open. A pose that
   * crosses the threshold during chase wins the same way (see finishMove).
   */
  walkOut(session: string): { ok: boolean; error?: string } {
    const actor = this.puzzlePlayer(session);
    if (!actor.ok) return actor;
    if (this.round!.phase !== 'chase') return { ok: false, error: 'not-allowed' };
    if (!this.doorOpen) return { ok: false, error: 'shut' };
    if ((actor.pose.f ?? 0) !== 0) return { ok: false, error: 'wrong-floor' };
    if (!nearMainDoor(actor.pose) && !outsideMainDoor(actor.pose)) return { ok: false, error: 'too-far' };
    if (!outsideMainDoor(actor.pose)) {
      const out = exitPose(actor.pose);
      const prev = this.poses.get(actor.id);
      const pose: Pose = { ...actor.pose, x: out.x, y: out.y, f: 0, m: 1 };
      if (prev) prev.pose = pose;
      else this.poses.set(actor.id, { pose, at: this.clockNow, dirty: true, creditMs: 0, jitterPx: SPEED_JITTER_PX });
      if (prev) prev.dirty = true;
    }
    this.awardEscape(actor.id);
    return { ok: true };
  }

  unlockBedroom(session: string): { ok: boolean; error?: string } {
    const id = this.bySession.get(session);
    if (!id || !this.started || !this.items) return { ok: false, error: 'not-started' };
    if (this.bedroomUnlocked) return { ok: true };
    const role = this.roles.get(id) ?? 'player';
    if (role !== 'player') return { ok: false, error: 'not-allowed' };
    if (!this.canSeeHouse(id)) return { ok: false, error: 'outside' };
    const pose = this.poseOf(id);
    if (!pose || !nearBedroomDoor(pose.x, pose.y, BEDROOM_DOOR_REACH, pose.f ?? 0)) return { ok: false, error: 'too-far' };
    const key = this.items.items.find((i) => i.heldBy === id && i.kind === 'room_key');
    if (!key) return { ok: false, error: 'need-key' };
    this.items.items = this.items.items.filter((i) => i.id !== key.id);
    this.bedroomUnlocked = true;
    this.phaseDirty = true;
    return { ok: true };
  }

  isBedroomUnlocked(): boolean { return this.bedroomUnlocked; }

  /** During hiding, a drawer stays open while it holds the item just placed. */
  private openHideSpot(spotId: string, by: string): void {
    this.spots.set(spotId, true);
    this.spotOpener.set(spotId, by);
  }

  /** After a hide, the spot is closed so its item is not left visible. */
  private closeHideSpot(spotId: string): void {
    this.spots.set(spotId, false);
    this.spotOpener.delete(spotId);
  }

  /** All drawers close when hiding ends (open table-tops stay open). */
  private closeAllHideSpots(): void {
    for (const id of [...this.spots.keys()]) this.closeHideSpot(id);
  }

  /**
   * Hiding stage: the Phantom takes a placed item back into her kit (it is not held in
   * her hand). The hiding spot is empty again.
   */
  takeHiddenItem(session: string, spotId: string): { ok: boolean; error?: string } {
    const by = this.bySession.get(session);
    if (!by || !this.started || !this.items) return { ok: false, error: 'not-started' };
    if ((this.roles.get(by) ?? 'player') !== 'phantom' || this.round?.phase !== 'hiding') {
      return { ok: false, error: 'not-allowed' };
    }
    const item = this.items.items.find((i) => i.spotId === spotId && !i.heldBy);
    if (!item) return { ok: false, error: 'no-item' };
    const pose = this.poseOf(by);
    const spotF = spotFloor(spotId);
    if (!pose || pose.f !== spotF || !canUseSpot(pose, spotId)) return { ok: false, error: 'too-far' };
    this.items.items = this.items.items.filter((i) => i.id !== item.id);
    this.closeHideSpot(spotId);
    return { ok: true };
  }


  /** Phantom hiding: put one item in an empty spot. Rejects a 4th bedroom item and a key in the bedroom. */
  placeHiddenItem(
    session: string,
    kind: string,
    spotId: string,
    variant?: string,
  ): { ok: boolean; error?: string } {
    const by = this.bySession.get(session);
    if (!by || !this.started) return { ok: false, error: 'not-started' };
    this.advance(this.clockNow);
    const role = this.roles.get(by) ?? 'player';
    if (!this.round || this.round.phase !== 'hiding' || role !== 'phantom') {
      return { ok: false, error: 'not-allowed' };
    }
    if (!(ITEM_KINDS as readonly string[]).includes(kind)) return { ok: false, error: 'no-item' };
    if (kind === 'paper_code') return { ok: false, error: 'not-hidden' };
    const itemKind = kind as ItemKind;
    if (hideVariantRequired(itemKind) && !variant) return { ok: false, error: 'missing-variant' };
    const spot = hidingSpotList().find((s) => s.id === spotId) ?? spotById(spotId);
    if (!spot) return { ok: false, error: 'no-spot' };
    if (!this.items) return { ok: false, error: 'not-started' };
    const held = this.items.items.find((i) =>
      i.heldBy === by && i.kind === itemKind && (hideVariantRequired(itemKind) ? i.variant === variant : true),
    );
    if (!held && hideInstanceAlreadyPlaced(itemKind, variant, this.items.items)) {
      return { ok: false, error: 'already-hidden' };
    }
    const pose = this.poseOf(by);
    const spotF = spotFloor(spotId);
    if (!pose || pose.f !== spotF || !canUseSpot(pose, spotId)) {
      return { ok: false, error: 'too-far' };
    }
    if (held) {
      if (this.items.items.some((i) => i !== held && i.spotId === spotId)) return { ok: false, error: 'spot-taken' };
      const err = bedroomHideError(kind, spotId, this.items.items.filter((i) => i !== held));
      if (err) return { ok: false, error: err };
      held.spotId = spotId;
      held.heldBy = null;
      held.x = spot.x + spot.width / 2;
      held.y = spot.y + spot.height / 2;
      held.f = spotF;
      this.openHideSpot(spotId, by);
      return { ok: true };
    }
    if (this.items.items.some((i) => i.spotId === spotId)) return { ok: false, error: 'spot-taken' };
    const err = bedroomHideError(kind, spotId, this.items.items);
    if (err) return { ok: false, error: err };
    const item: WorldItem = {
      id: this.allocHideItemId(itemKind),
      kind: itemKind,
      variant,
      spotId,
      x: spot.x + spot.width / 2,
      y: spot.y + spot.height / 2,
      f: spotF,
      heldBy: null,
    };
    this.items.items.push(item);
    this.openHideSpot(spotId, by);
    return { ok: true };
  }

  /** Test helper: queue an unplaced item so auto-place at hiding end has work to do. */
  addUnplacedItem(kind: ItemKind, variant?: string): WorldItem {
    if (!this.items) throw new Error('round has no items');
    const item: WorldItem = {
      id: this.allocHideItemId(kind),
      kind,
      variant,
      spotId: null,
      x: 0,
      y: 0,
      f: FLOOR_GROUND,
      heldBy: null,
    };
    this.items.items.push(item);
    return item;
  }

  /**
   * When hiding ends early (timer / last Phantom), ensure all 13 hide-menu items exist
   * and are legally placed (V13), reusing held/origin leftovers.
   */
  autoPlaceUnplaced(rng: () => number = this.rng): void {
    if (!this.items) return;
    autoHideAllPending(this.items.items, rng, (kind) => this.allocHideItemId(kind));
  }

  /** In-game open / close of any hiding or search spot (after start, and only if this phase allows it). */
  setSpot(session: string, msg: unknown): { id: string; open: boolean; by: string } | null {
    const by = this.bySession.get(session);
    if (!by || !this.started || this.away.has(session) || this.out.has(by)) return null;
    const d = parse.spot(msg); if (!d) return null;
    const role = this.roles.get(by) ?? 'player';
    if (this.round && !canOpenSpot(role, this.round.phase)) return null;
    // Only real house spots (unknown ids such as kitchen_d1 are refused).
    if (!spotById(d.id)) return null;
    const pose = this.poseOf(by);
    // A table top is always open: nothing to open or close.
    if (isOpenSurfaceSpot(d.id)) return null;
    if (!pose || pose.f !== spotFloor(d.id) || !canUseSpot(pose, d.id)) return null;
    if (this.spots.get(d.id) === d.open) return null;
    this.spots.set(d.id, d.open);
    if (d.open) this.spotOpener.set(d.id, by);
    else this.spotOpener.delete(d.id);
    if (d.open) this.noteDrawerNoise(d.id);
    return { ...d, by };
  }

  /** Search and chase only, and only when the host left drawer noise on. Players never receive it. */
  private noteDrawerNoise(spotId: string): void {
    const level = this.drawerNoise;
    const phase = this.round?.phase;
    if (level === 'off' || (phase !== 'search' && phase !== 'chase')) return;
    const spot = spotById(spotId);
    if (!spot) return;
    const to = [...this.roles.entries()].filter(([, role]) => role === 'phantom').map(([id]) => id);
    if (!to.length) return;
    this.pendingNoise = {
      id: spotId,
      x: spot.x + spot.width / 2,
      y: spot.y + spot.height / 2,
      level,
      to,
    };
  }
  /** Every open spot (the full state a (re)joining client applies; anything else is closed). */
  openSpots(): string[] { return [...this.spots].filter(([, o]) => o).map(([id]) => id); }
  /** Open spots plus table tops, whose contents are always in view. */
  private viewableSpots(): string[] {
    const open = this.openSpots();
    for (const id of openSurfaceSpotIds()) if (!open.includes(id)) open.push(id);
    return open;
  }
  isSpotOpen(id: string): boolean { return isOpenSurfaceSpot(id) || this.spots.get(id) === true; }

  /**
   * When a toggle was not applied, the open flag the phone should draw.
   * Null when the message is nonsense or the server already matches it
   * (an accepted toggle needs no correction; a repeat of the same state neither).
   */
  spotCorrection(msg: unknown): { id: string; open: boolean } | null {
    const d = parse.spot(msg);
    if (!d || !spotById(d.id)) return null;
    const open = this.isSpotOpen(d.id);
    if (open === d.open) return null;
    return { id: d.id, open };
  }

  /** What every client sees (no session ids, no addresses: only nickname / colour / ready). */
  snapshot(): PublicLobby {
    const s = this.lobby?.state;
    if (!s) return { code: this.code, hostId: '', players: [], settings: {} as LobbySettings, started: false };
    return {
      code: s.code, hostId: s.hostId, started: s.started, settings: normalizeSettings(s.settings),
      players: s.players.map((p) => {
        const sess = this.sessionOf(p.id);
        return { id: p.id, nickname: p.nickname, colour: p.colour, isHost: p.isHost, ready: p.isHost || p.ready, away: !!sess && this.away.has(sess) };
      }),
    };
  }
}

function isGunBulletPair(a: WorldItem, b: WorldItem): boolean {
  return (a.kind === 'stun_gun' && b.kind === 'bullet') || (a.kind === 'bullet' && b.kind === 'stun_gun');
}
