/**
 * Online lobby + game link (stage 2): `LobbyService` on a Colyseus room of the game server
 * (server/src/HouseRoom.ts). The server is authoritative: actions are sent as messages and the
 * screen re-renders from the `lobby` snapshots the server broadcasts. Quick local checks
 * (not host, colour taken) answer at once so the screen behaves like the offline one.
 *
 * Drops: when the connection is lost without a deliberate Leave, this reconnects with the
 * room's reconnection token (the server keeps the seat ~60 s), reporting `onStatus`
 * ('reconnecting' / 'connected'); when that fails, `onEnd('lost')`. The token is also kept in
 * sessionStorage so reloading the tab rejoins the same seat (`ColyseusLobbyService.resume`).
 */
import { Client, Room } from 'colyseus.js';
import type {
  ColourId, LobbyPlayer, LobbyResult, LobbyService, LobbySettings, LobbyState,
} from '../lobby/lobby';
import {
  HEARTBEAT_MS, WAKE_MAX_MS, SILENCE_DROP_MS, CLOSE_FLOOD, CLOSE_KICKED, HeardNoise, JoinFailure, ItemPayload, MapPayload, NoisePayload, PaceView, PhasePayload, PoseTuple, RECONNECT_WINDOW_MS, RoundPayload, isFootstepNoise,
} from './protocol';
import { createNudgeableSleep, nextReconnectAction, reconnectBackoffMs, reconnectRoomGone, retryUntil, resumeWindowMs, tabIsHidden } from './resumeSeat';
import { authoritativePoseMap, phaseEntriesFor, readBearings, type WirePose } from '../logic/interest';
import type { EscapeCode } from '../logic/escapeCode';
import type { RoundPublic } from '../logic/itemRound';
import type { LogEvent, PlayView } from '../logic/minigames/replay';
import { httpBase } from './serverConfig';

/** kicked by the host; lost = could not reconnect in time; closed = the server closed the room. */
export type EndReason = 'kicked' | 'lost' | 'closed';
export type NetStatus = 'connected' | 'reconnecting';
/** A player as the server shows it: `away` while reconnecting (seat held). */
export type NetPlayer = LobbyPlayer & { away?: boolean };

/** What the game scene needs from the network. */
export interface GameLink {
  readonly selfId: string;
  players(): NetPlayer[];
  getState(): LobbyState;
  sendPose(x: number, y: number, d: number, m: number, f?: number, l?: number, a?: number): void;
  /** Open / close of any hiding or search spot (drawer, sofa cushion, bed, fridge...). */
  sendSpot(id: string, open: boolean): void;
  /** Returns unsubscribe. `drop` is ids to forget; those rows carry no coordinates. */
  onPoses(cb: (p: PoseTuple[], drop: string[]) => void): () => void;
  /** Bearing sectors toward teammates. Empty for a Phantom. No coordinates. */
  onMap(cb: (b: [string, number][]) => void): () => void;
  bearings(): [string, number][];
  /** Drop a pose this phone must not keep (left the light, the floor, or the role). */
  forgetPose(id: string): void;
  onSpot(cb: (id: string, open: boolean, by: string) => void): () => void;
  /** The server refused this phone's toggle. `open` is the flag to draw. */
  onSpotRejected(cb: (id: string, open: boolean) => void): () => void;
  /** Full spot state (on start and after a reconnection): listed = open, anything else closed. */
  onSpots(cb: (open: string[]) => void): () => void;
  onPlayerLeft(cb: (id: string) => void): () => void;
  onChange(cb: (s: LobbyState) => void): () => void;
  onStatus(cb: (s: NetStatus) => void): () => void;
  onEnd(cb: (r: EndReason) => void): () => void;
  /** Open spots as last received (the scene applies them when it starts). */
  openSpots(): string[];
  /** This phone's pose from the last server snapshot, if one has arrived (reload / rejoin). */
  selfPose(): { x: number; y: number } | null;
  /** Poses this phone is allowed to know. Hidden bodies are not in the list. */
  knownPoses(): PoseTuple[];
  leave(): void;
  /** Round snapshot (mini-game + items) captured at start, if the server sent one. */
  round(): RoundPublic | null;
  sendItemPickup(id: string): void;
  sendItemDrop(x: number, y: number, spotId?: string | null): void;
  sendHideItem(kind: string, spotId: string, variant?: string): void;
  /** Hiding stage: take a placed item back into the hide menu. */
  sendUnhideItem(spotId: string): void;
  sendEndHiding(): void;
  /** Dev-only: end hiding now (auto-place + random code if needed). */
  sendSkipHiding(): void;
  sendSetPaperCode(code: string[]): void;
  sendUnlockBedroom(): void;
  sendCutWire(): void;
  sendBattery(op: 'insert' | 'remove', slot: number): void;
  sendCar(op: 'place' | 'remove', slot: number): void;
  sendWalkOut(): void;
  /** Stage 5: Phantom Catch (server picks the target in range). */
  sendCatch(): void;
  /** Stage 5: throw the held item along (dx, dy). */
  sendThrow(dx: number, dy: number): void;
  /** Stage 6: fire the loaded stun gun along (dx, dy). */
  sendShoot(dx: number, dy: number): void;
  /** Phantom phone: Catch has a target in range (server-checked). */
  onCatchReady(cb: (on: boolean) => void): () => void;
  /** Server refused a Catch press. */
  onCatchRejected(cb: (error: string) => void): () => void;
  /** A shot this phone fired, or one that stunned this Phantom. */
  onShot(cb: (s: ShotPayload) => void): () => void;
  /** A player was caught (everyone hears this). */
  onCaught(cb: (id: string) => void): () => void;
  sendMinigameStart(): void;
  sendMinigameWin(log: LogEvent[]): void;
  sendMinigameClose(): void;
  sendMinigameInput(index: number): void;
  onRound(cb: (r: RoundPublic) => void): () => void;
  onItems(cb: (items: ItemPayload[]) => void): () => void;
  onCodeReveal(cb: (code: EscapeCode) => void): () => void;
  onMinigameStartOk(cb: (m: { minigame: string; gameSeed: number; puzzle: PlayView }) => void): () => void;
  onMinigameReveal(cb: (m: { index: number; face: number }) => void): () => void;
  /** Phase name, roles, and the server clock. `at` is performance.now() when it arrived. */
  onPhase(cb: (view: PhasePayload, at: number) => void): () => void;
  phase(): { view: PhasePayload; at: number } | null;
  /** Drawer ripple or footstep pulse for a Phantom phone. */
  onNoise(cb: (n: HeardNoise) => void): () => void;
  /** Stand here: this phase does not allow the move the phone just sent. */
  onHeld(cb: (p: { x: number; y: number; f: number }) => void): () => void;
  /** The accepted pose, when it drifted from this phone's report. Snap or lerp to it. */
  onPosCorrect(cb: (p: { x: number; y: number; f: number }) => void): () => void;
  /** Server refused a hideItem request (bedroom rules, taken spot, …). */
  onHideRejected(cb: (error: string) => void): () => void;
  /** Ask to start sneak or sprint. The server accepts or rejects. */
  sendPace(mode: 'sneak' | 'sprint'): void;
  /** Accepted sneak or sprint (times are server epoch ms). */
  onPace(cb: (v: PaceView) => void): () => void;
}

export interface ShotPayload { hit: boolean; x: number; y: number; f: number; until?: number }

type Listener<T extends unknown[]> = (...a: T) => void;
class Emitter<T extends unknown[]> {
  private s = new Set<Listener<T>>();
  on(cb: Listener<T>): () => void { this.s.add(cb); return () => this.s.delete(cb); }
  emit(...a: T): void { this.s.forEach((cb) => cb(...a)); }
  clear(): void { this.s.clear(); }
}

export class JoinError extends Error {
  constructor(readonly reason: JoinFailure) { super(reason); }
}

/** sessionStorage: the seat to rejoin after a reload. */
export const SEAT_KEY = 'pe.seat';
interface Seat { server: string; code: string; token: string }
type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
const session = (): Store | null => { try { return sessionStorage; } catch { return null; } };
export function loadSeat(server: string, store: Store | null = session()): Seat | null {
  try {
    const s = JSON.parse(store?.getItem(SEAT_KEY) ?? 'null');
    return s && s.server === server && typeof s.token === 'string' && typeof s.code === 'string' ? s : null;
  } catch { return null; }
}
function saveSeat(seat: Seat | null, store: Store | null = session()): void {
  try { if (seat) store?.setItem(SEAT_KEY, JSON.stringify(seat)); else store?.removeItem(SEAT_KEY); } catch { /* blocked */ }
}

const ok: LobbyResult = { ok: true };
type First = { selfId: string; lobby: Omit<LobbyState, 'selfId'> };
/** Spots and poses that arrived with welcome/lobby, before the room is attached. */
type EarlyRoom = {
  open: string[] | null;
  poses: PoseTuple[];
  drop: string[];
  phase: { view: PhasePayload; at: number } | null;
  map: [string, number][] | null;
};

export class ColyseusLobbyService implements LobbyService, GameLink {
  private state: LobbyState;
  private room!: Room;
  private changes = new Emitter<[LobbyState]>();
  private ends = new Emitter<[EndReason]>();
  private statuses = new Emitter<[NetStatus]>();
  private poses = new Emitter<[PoseTuple[], string[]]>();
  private mapEv = new Emitter<[[string, number][]]>();
  private bearingsNow: [string, number][] = [];
  private spot = new Emitter<[string, boolean, string]>();
  private spotRejected = new Emitter<[string, boolean]>();
  private spots = new Emitter<[string[]]>();
  /** Latest pose per player, including this phone (a reload spawns there). */
  private poseById = new Map<string, WirePose>();
  private leftEv = new Emitter<[string]>();
  private open: string[] = [];
  private left = false;
  private kicked = false;
  private ended = false;
  status: NetStatus = 'connected';
  /** Set by main.ts once the house is running (the lobby screen is gone by then). */
  inGame = false;
  private roundState: RoundPublic | null = null;
  private roundEv = new Emitter<[RoundPublic]>();
  private itemsEv = new Emitter<[ItemPayload[]]>();
  private codeEv = new Emitter<[EscapeCode]>();
  private startOkEv = new Emitter<[{ minigame: string; gameSeed: number; puzzle: PlayView }]>();
  private revealEv = new Emitter<[{ index: number; face: number }]>();
  private phaseEv = new Emitter<[PhasePayload, number]>();
  private noiseEv = new Emitter<[HeardNoise]>();
  private heldEv = new Emitter<[{ x: number; y: number; f: number }]>();
  private correctEv = new Emitter<[{ x: number; y: number; f: number }]>();
  private catchEv = new Emitter<[boolean]>();
  private lastCatchReady = false;
  private shotEv = new Emitter<[ShotPayload]>();
  private caughtEv = new Emitter<[string]>();
  private hideRejectedEv = new Emitter<[string]>();
  private catchRejectedEv = new Emitter<[string]>();
  private paceEv = new Emitter<[PaceView]>();
  private phaseState: { view: PhasePayload; at: number } | null = null;

  private constructor(room: Room, readonly server: string, first: First, early: EarlyRoom, stopEarly: () => void) {
    this.state = { ...first.lobby, selfId: first.selfId };
    // Copied, then the burst handlers are removed, before attach() adds the live ones.
    if (early.open) this.open = early.open;
    if (early.phase) this.phaseState = { view: phaseEntriesFor(first.selfId, early.phase.view), at: early.phase.at };
    if (early.map) this.bearingsNow = early.map;
    this.ingestPoses({ p: early.poses, drop: early.drop }, false);
    stopEarly();
    this.attach(room);
    this.listenWake();
  }

  /** Wire a (new or reconnected) room to this service. */
  private attach(room: Room): void {
    this.room = room;
    const token = room.reconnectionToken;
    if (token) saveSeat({ server: this.server, code: this.state.code, token });
    room.onMessage('lobby', (l: Omit<LobbyState, 'selfId'>) => { this.state = { ...l, selfId: this.state.selfId }; this.changes.emit(this.getState()); });
    room.onMessage('welcome', (m: { selfId: string }) => { if (m?.selfId) this.state = { ...this.state, selfId: m.selfId }; });
    room.onMessage('rejected', (m: { action?: string; id?: string; open?: boolean; error?: string } & Partial<PaceView>) => {
      this.changes.emit(this.getState()); // re-render (e.g. a colour lost in a race)
      if (m?.action === 'pace' && (m.mode === 'walk' || m.mode === 'sneak' || m.mode === 'sprint')) {
        const until = m.until, serverNow = m.serverNow, sneakReadyAt = m.sneakReadyAt, sprintReadyAt = m.sprintReadyAt;
        if (typeof until === 'number' && typeof serverNow === 'number' && typeof sneakReadyAt === 'number' && typeof sprintReadyAt === 'number'
          && Number.isFinite(until) && Number.isFinite(serverNow) && Number.isFinite(sneakReadyAt) && Number.isFinite(sprintReadyAt)) {
          this.paceEv.emit({ mode: m.mode, until, sneakReadyAt, sprintReadyAt, serverNow });
        }
      }
      if (m?.action === 'spot' && typeof m.id === 'string' && typeof m.open === 'boolean') {
        this.open = m.open ? [...new Set([...this.open, m.id])] : this.open.filter((x) => x !== m.id);
        this.spotRejected.emit(m.id, m.open);
      }
      if (m?.action === 'hideItem' && typeof m.error === 'string') {
        this.hideRejectedEv.emit(m.error);
      }
      if (m?.action === 'catch') {
        this.catchRejectedEv.emit(typeof m.error === 'string' ? m.error : 'unknown');
      }
    });
    room.onMessage('kicked', () => { this.kicked = true; });
    room.onMessage('poses', (m: { p?: PoseTuple[]; drop?: string[] }) => {
      this.ingestPoses(m, true);
    });
    room.onMessage('map', (m: MapPayload) => {
      const b = readBearings(m);
      this.bearingsNow = b;
      this.mapEv.emit(b);
    });
    room.onMessage('spot', (m: { id: string; open: boolean; by: string }) => {
      this.open = m.open ? [...new Set([...this.open, m.id])] : this.open.filter((x) => x !== m.id);
      this.spot.emit(m.id, m.open, m.by);
    });
    room.onMessage('spots', (m: { open: string[] }) => { this.open = Array.isArray(m?.open) ? m.open : []; this.spots.emit(this.open); });
    room.onMessage('left', (m: { id: string }) => {
      if (m?.id) this.poseById.delete(m.id);
      this.leftEv.emit(m.id);
    });
    room.onMessage('round', (m: RoundPayload) => {
      if (!m || !m.minigame || !Array.isArray(m.items)) return;
      this.roundState = m as RoundPublic;
      this.roundEv.emit(this.roundState);
    });
    room.onMessage('items', (m: { items: ItemPayload[] }) => {
      if (Array.isArray(m?.items)) {
        if (this.roundState) this.roundState = { ...this.roundState, items: m.items as RoundPublic['items'] };
        this.itemsEv.emit(m.items);
      }
    });
    room.onMessage('codeReveal', (m: { code: EscapeCode }) => { if (m?.code) this.codeEv.emit(m.code); });
    room.onMessage('minigameStartOk', (m: { minigame: string; gameSeed: number; puzzle: PlayView }) => {
      if (m?.puzzle) this.startOkEv.emit(m);
    });
    room.onMessage('minigameReveal', (m: { index: number; face: number }) => {
      if (m && Number.isFinite(m.index) && Number.isFinite(m.face)) this.revealEv.emit(m);
    });
    room.onMessage('hb', () => {});
    room.onMessage('phase', (m: PhasePayload) => this.rememberPhase(m));
    room.onMessage('noise', (m: HeardNoise) => {
      if (!m || !Number.isFinite(m.x) || !Number.isFinite(m.y)) return;
      if (isFootstepNoise(m)) {
        this.noiseEv.emit(m);
        return;
      }
      if (typeof (m as NoisePayload).id === 'string' && typeof (m as NoisePayload).level === 'string') this.noiseEv.emit(m);
    });
    room.onMessage('catchReady', (m: { on?: unknown }) => { this.lastCatchReady = m?.on === true; this.catchEv.emit(this.lastCatchReady); });
    room.onMessage('shot', (m: ShotPayload) => {
      if (m && Number.isFinite(m.x) && Number.isFinite(m.y)) this.shotEv.emit(m);
    });
    room.onMessage('caught', (m: { id?: unknown }) => { if (typeof m?.id === 'string') this.caughtEv.emit(m.id); });
    room.onMessage('held', (m: { x: number; y: number; f: number }) => {
      if (m && Number.isFinite(m.x) && Number.isFinite(m.y)) this.heldEv.emit(m);
    });
    room.onMessage('posCorrect', (m: { x: number; y: number; f: number }) => {
      if (m && Number.isFinite(m.x) && Number.isFinite(m.y)) this.correctEv.emit(m);
    });
    room.onMessage('pace', (m: PaceView) => {
      if (!m || (m.mode !== 'walk' && m.mode !== 'sneak' && m.mode !== 'sprint')) return;
      if (!Number.isFinite(m.until) || !Number.isFinite(m.serverNow)) return;
      this.paceEv.emit(m);
    });
    this.watch(room);
    room.onLeave((code) => {
      if (room !== this.room || this.left || this.ended || this.status === 'reconnecting') return;
      if (this.kicked || code === CLOSE_KICKED) return this.end('kicked');
      if (code === CLOSE_FLOOD) return this.end('lost');
      // 4000 (CLOSE_CONSENTED) and 1000/1001/1006 are treated as a drop: a deliberate
      // Leave already set this.left, and a real room shutdown fails the rejoin quickly.
      void this.reconnectLoop();
    });
  }

  private hbTimer: ReturnType<typeof setInterval> | null = null;

  /**
   * Dead-connection check: a heartbeat every HEARTBEAT_MS; any message from the server counts
   * as life. A socket that goes silent (network gone: no close event for a long time) is
   * treated as dropped after SILENCE_DROP_MS and the reconnection starts.
   */
  private watch(room: Room): void {
    if (this.hbTimer) clearInterval(this.hbTimer);
    let last = Date.now();
    room.onMessage('*', () => { last = Date.now(); });
    for (const t of ['lobby', 'poses', 'map', 'spot', 'spots', 'hb', 'left', 'welcome', 'phase']) room.onMessage(t, () => { last = Date.now(); });
    this.hbTimer = setInterval(() => {
      if (room !== this.room || this.left || this.ended) { clearInterval(this.hbTimer!); this.hbTimer = null; return; }
      if (this.status !== 'connected') return;
      if (Date.now() - last > SILENCE_DROP_MS) {
        clearInterval(this.hbTimer!); this.hbTimer = null;
        this.room = room; // keep its token for the reconnection
        try { room.connection.close(); } catch { /* already closing */ }
        void this.reconnectLoop();
        return;
      }
      if (room.connection.isOpen) room.send('hb', {});
    }, HEARTBEAT_MS);
  }

  private end(r: EndReason): void {
    if (this.ended) return;
    this.ended = true;
    this.unlistenWake();
    saveSeat(null);
    this.ends.emit(r);
  }

  private droppedAt = 0;
  private wakeSleep = createNudgeableSleep();
  private wakeUnsub: (() => void) | null = null;

  /** visibilitychange / pageshow / online: never Leave; retry if the socket died or we were mid-retry. */
  private listenWake(): void {
    this.unlistenWake();
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    const onWake = () => this.onWake();
    document.addEventListener('visibilitychange', onWake);
    window.addEventListener('pageshow', onWake);
    window.addEventListener('online', onWake);
    this.wakeUnsub = () => {
      document.removeEventListener('visibilitychange', onWake);
      window.removeEventListener('pageshow', onWake);
      window.removeEventListener('online', onWake);
    };
  }

  private unlistenWake(): void {
    this.wakeUnsub?.();
    this.wakeUnsub = null;
  }

  private socketOpen(): boolean {
    return !!this.room?.connection?.isOpen;
  }

  /** Foreground or back online: cut the backoff and start/continue a rejoin. Do not Leave. */
  private onWake(): void {
    if (this.left || this.ended) return;
    if (tabIsHidden()) return;
    if (this.status === 'connected' && this.socketOpen()) {
      try { this.room.send('hb', {}); } catch { /* socket raced closed */ }
      return;
    }
    this.wakeSleep.nudge();
    void this.reconnectLoop();
  }

  /**
   * Dropped: retry with the reconnection token until the server's seat window runs out.
   * A hidden / frozen phone does not give up or clear the token; becoming visible always
   * gets one last attempt, even if the clock ran out while the tab was asleep.
   */
  private async reconnectLoop(): Promise<void> {
    if (this.status === 'reconnecting') return; // already retrying (watchdog + late close event)
    this.status = 'reconnecting';
    this.statuses.emit('reconnecting');
    if (!this.droppedAt) this.droppedAt = Date.now();
    const until = this.droppedAt + RECONNECT_WINDOW_MS;
    const token = this.room.reconnectionToken || loadSeat(this.server)?.token;
    if (!token) {
      while (!this.left && !this.ended && tabIsHidden()) await this.wakeSleep.sleep(1000);
      if (!this.left && !this.ended) this.end('lost');
      return;
    }
    let attempt = 0;
    let lastChanceTried = false;
    while (!this.left && !this.ended) {
      const hidden = tabIsHidden();
      const action = nextReconnectAction({ now: Date.now(), until, hidden, lastChanceTried });
      if (action === 'give-up') break;
      if (action === 'wait') {
        await this.wakeSleep.sleep(1000);
        continue;
      }
      if (Date.now() >= until) lastChanceTried = true;
      try {
        const room = await new Client(this.server).reconnect(token);
        if (this.left) { void room.leave(true); return; }
        this.droppedAt = 0;
        this.attach(room);
        this.status = 'connected';
        this.statuses.emit('connected');
        return;
      } catch (e) {
        // "Invalid or expired" can mean the server hasn't noticed the drop yet — keep retrying.
        // A disposed room, once the tab is visible, is hopeless (the seat is gone).
        if (reconnectRoomGone(e) && !hidden) break;
        await this.wakeSleep.sleep(reconnectBackoffMs(attempt));
        attempt += 1;
      }
    }
    if (!this.left && !this.ended) this.end('lost');
  }

  /** Host a new room on `server`. */
  static create(server: string, nickname: string, colour?: ColourId): Promise<ColyseusLobbyService> {
    return ColyseusLobbyService.connect(server, (c) => c.create('house', { nickname, colour }));
  }

  /** Join room `code` on `server` (rejects with a JoinError). */
  static join(server: string, code: string, nickname: string): Promise<ColyseusLobbyService> {
    return ColyseusLobbyService.connect(server, (c) => c.joinById(code, { nickname }), code);
  }

  /** After a reload: take back the seat kept in sessionStorage, or null (seat gone / none). */
  static async resume(server: string): Promise<ColyseusLobbyService | null> {
    const seat = loadSeat(server);
    if (!seat) return null;
    try {
      // Retry: the first reconnect often races the server noticing the drop.
      return await retryUntil(
        () => ColyseusLobbyService.connect(server, (c) => c.reconnect(seat.token)),
        { until: Date.now() + resumeWindowMs(), giveUp: reconnectRoomGone },
      );
    } catch {
      saveSeat(null);
      return null;
    }
  }

  private static async connect(server: string, open: (c: Client) => Promise<Room>, code?: string): Promise<ColyseusLobbyService> {
    let room: Room;
    try {
      room = await open(new Client(server));
    } catch (e) {
      throw new JoinError(await ColyseusLobbyService.failure(server, e, code));
    }
    // Wait for our id and the first lobby snapshot (both sent right after the join).
    const early: EarlyRoom = { open: null, poses: [], drop: [], phase: null, map: null };
    let stopSpots = () => {};
    let stopPoses = () => {};
    let stopPhase = () => {};
    let stopMap = () => {};
    const first = await new Promise<First>((resolve, reject) => {
      let selfId = ''; let lobby: Omit<LobbyState, 'selfId'> | null = null;
      const done = () => { if (selfId && lobby) { clearTimeout(t); resolve({ selfId, lobby }); } };
      const t = setTimeout(() => reject(new JoinError('unreachable')), 8000);
      room.onMessage('welcome', (m: { selfId: string }) => { selfId = m.selfId; done(); });
      room.onMessage('lobby', (m: Omit<LobbyState, 'selfId'>) => { lobby = m; done(); });
      // The rejoin burst (spots + poses) can arrive in the same turn as lobby, before attach().
      stopSpots = room.onMessage('spots', (m: { open?: string[] }) => { early.open = Array.isArray(m?.open) ? m.open : []; });
      stopPoses = room.onMessage('poses', (m: { p?: PoseTuple[]; drop?: string[] }) => {
        if (Array.isArray(m?.p)) early.poses = m.p;
        if (Array.isArray(m?.drop)) early.drop = m.drop.filter((id) => typeof id === 'string');
      });
      stopPhase = room.onMessage('phase', (m: PhasePayload) => { if (m?.phase) early.phase = { view: m, at: performance.now() }; });
      stopMap = room.onMessage('map', (m: MapPayload) => { early.map = readBearings(m); });
    }).catch((e) => { void room.leave(); throw e; });
    const svc = new ColyseusLobbyService(room, server, first, early, () => { stopSpots(); stopPoses(); stopPhase(); stopMap(); });
    return svc;
  }

  /** Map a failed create / join to a friendly reason (asks the server's room status). */
  private static async failure(server: string, e: unknown, code?: string): Promise<JoinFailure> {
    const msg = String((e as any)?.message ?? e ?? '');
    const errCode = Number((e as any)?.code);
    if (/not found/i.test(msg)) return 'not-found';
    if (errCode === 4409 || /\bfull\b/.test(msg)) return 'full';
    if (errCode === 4410 || /started/.test(msg)) return 'started';
    if (code) {
      try {
        const r = await fetch(`${httpBase(server)}/rooms/${encodeURIComponent(code)}`, { cache: 'no-store' });
        const st = (await r.json())?.status;
        if (st === 'missing') return 'not-found';
        if (st === 'full' || st === 'started') return st;
        if (st === 'open') return 'unknown';
      } catch { return 'unreachable'; }
    }
    if (/locked/i.test(msg)) return 'full';
    // Anything else: unreachable unless the server answers its health check.
    return (await ColyseusLobbyService.reachable(server)) ? 'unknown' : 'unreachable';
  }

  static async reachable(server: string): Promise<boolean> {
    try {
      const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 5000);
      const r = await fetch(`${httpBase(server)}/health`, { cache: 'no-store', signal: ctl.signal });
      clearTimeout(t);
      // A host's own "starting up" page is not the server: only its JSON health answer counts.
      return r.ok && (await r.json().catch(() => null))?.ok === true;
    } catch { return false; }
  }

  /**
   * Free hosts sleep when idle (Render free: ~1 min to wake). Poll the health check for up to
   * `maxMs`; `onWaiting` is called once if the first try fails. Resolves false if it never answers.
   */
  static async wake(server: string, onWaiting: () => void, maxMs = WAKE_MAX_MS, cancelled = () => false): Promise<boolean> {
    const until = Date.now() + maxMs;
    if (await ColyseusLobbyService.reachable(server)) return true;
    onWaiting();
    while (Date.now() < until && !cancelled()) {
      await new Promise((r) => setTimeout(r, 2500));
      if (await ColyseusLobbyService.reachable(server)) return true;
    }
    return false;
  }

  // ---- LobbyService ----

  getState(): LobbyState {
    const s = this.state;
    return { ...s, players: s.players.map((p) => ({ ...p })), settings: { ...s.settings } };
  }
  onChange(cb: (s: LobbyState) => void): () => void { return this.changes.on(cb); }
  /** Called when the room ends for this client (kicked, connection lost, room closed). */
  onEnd(cb: (r: EndReason) => void): () => void { return this.ends.on(cb); }
  onStatus(cb: (s: NetStatus) => void): () => void { return this.statuses.on(cb); }
  get code(): string { return this.state.code; }

  join(): LobbyResult { return this.left ? { ok: false, error: 'left' } : ok; } // joined in connect()
  /** Deliberate leave: the server removes this player at once (no seat kept). */
  leave(): void {
    if (this.left) return;
    this.left = true;
    this.unlistenWake();
    saveSeat(null);
    // Nothing more reaches the (torn-down) lobby / game after a deliberate leave.
    for (const e of [this.changes, this.poses, this.mapEv, this.spot, this.spotRejected, this.spots, this.leftEv, this.ends, this.statuses, this.phaseEv, this.noiseEv, this.heldEv, this.correctEv, this.paceEv, this.catchEv, this.catchRejectedEv, this.shotEv, this.caughtEv]) e.clear();
    if (this.hbTimer) { clearInterval(this.hbTimer); this.hbTimer = null; }
    if (this.room.connection.isOpen) void this.room.leave(true); // else already gone (ended / dropped)
  }
  private send(type: string, msg: unknown): LobbyResult {
    if (this.left) return { ok: false, error: 'left' };
    // Dropped (or the socket is closing): the server state comes back on reconnect.
    if (this.status !== 'connected' || !this.room.connection.isOpen) return ok;
    this.room.send(type, msg);
    return ok;
  }
  private isHost(): boolean { return this.state.selfId === this.state.hostId; }
  setColour(colour: ColourId): LobbyResult {
    if (this.state.players.some((p) => p.colour === colour && p.id !== this.state.selfId)) return { ok: false, error: 'colour-taken' };
    return this.send('colour', { colour });
  }
  setReady(ready: boolean): LobbyResult { return this.send('ready', { ready }); }
  updateSettings(patch: Partial<LobbySettings>): LobbyResult { return this.isHost() ? this.send('settings', { patch }) : { ok: false, error: 'not-host' }; }
  kick(playerId: string): LobbyResult {
    if (!this.isHost()) return { ok: false, error: 'not-host' };
    if (playerId === this.state.selfId) return { ok: false, error: 'cannot-kick-self' };
    return this.send('kick', { id: playerId });
  }
  start(): LobbyResult { return this.isHost() ? this.send('start', {}) : { ok: false, error: 'not-host' }; }
  allReady(): boolean { return this.state.players.every((p) => p.ready || p.id === this.state.hostId); }

  // ---- GameLink ----

  get selfId(): string { return this.state.selfId; }
  players(): NetPlayer[] { return this.getState().players; }
  sendPose(x: number, y: number, d: number, m: number, f = 0, l = 1, a?: number): void {
    this.send('pos', a == null ? { x, y, d, m, f, l } : { x, y, d, m, f, l, a });
  }
  sendPace(mode: 'sneak' | 'sprint'): void { this.send('pace', { mode }); }
  onPace(cb: (v: PaceView) => void): () => void { return this.paceEv.on(cb); }
  sendSpot(id: string, open: boolean): void { this.send('spot', { id, open }); }
  onPoses(cb: (p: PoseTuple[], drop: string[]) => void): () => void { return this.poses.on(cb); }
  onMap(cb: (b: [string, number][]) => void): () => void { return this.mapEv.on(cb); }
  bearings(): [string, number][] { return this.bearingsNow.map(([id, sector]) => [id, sector]); }
  forgetPose(id: string): void { if (id !== this.state.selfId) this.poseById.delete(id); }
  onSpot(cb: (id: string, open: boolean, by: string) => void): () => void { return this.spot.on(cb); }
  onSpotRejected(cb: (id: string, open: boolean) => void): () => void { return this.spotRejected.on(cb); }
  onSpots(cb: (open: string[]) => void): () => void { return this.spots.on(cb); }
  selfPose(): { x: number; y: number } | null {
    const p = this.poseById.get(this.state.selfId);
    return p ? { x: p[1], y: p[2] } : null;
  }
  knownPoses(): PoseTuple[] { return [...this.poseById.values()]; }
  onPlayerLeft(cb: (id: string) => void): () => void { return this.leftEv.on(cb); }
  openSpots(): string[] { return [...this.open]; }
  round(): RoundPublic | null { return this.roundState; }
  sendItemPickup(id: string): void { if (!this.left) this.room.send('itemPickup', { id }); }
  sendHideItem(kind: string, spotId: string, variant?: string): void {
    if (!this.left) this.room.send('hideItem', { kind, spotId, ...(variant ? { variant } : {}) });
  }
  sendUnhideItem(spotId: string): void {
    if (!this.left) this.room.send('unhideItem', { spotId });
  }
  sendEndHiding(): void { if (!this.left) this.room.send('endHiding', {}); }
  sendSkipHiding(): void { if (!this.left) this.room.send('skipHiding', {}); }
  sendSetPaperCode(code: string[]): void { if (!this.left) this.room.send('setPaperCode', { code }); }
  sendUnlockBedroom(): void { if (!this.left) this.room.send('unlockBedroom', {}); }
  sendCutWire(): void { this.send('cutWire', {}); }
  sendBattery(op: 'insert' | 'remove', slot: number): void { this.send('battery', { op, slot }); }
  sendCar(op: 'place' | 'remove', slot: number): void { this.send('car', { op, slot }); }
  sendWalkOut(): void { this.send('walkOut', {}); }
  sendCatch(): void { this.send('catch', {}); }
  sendThrow(dx: number, dy: number): void { this.send('throw', { dx, dy }); }
  sendShoot(dx: number, dy: number): void { this.send('shoot', { dx, dy }); }
  onCatchReady(cb: (on: boolean) => void): () => void { cb(this.lastCatchReady); return this.catchEv.on(cb); }
  onCatchRejected(cb: (error: string) => void): () => void { return this.catchRejectedEv.on(cb); }
  onShot(cb: (s: ShotPayload) => void): () => void { return this.shotEv.on(cb); }
  onCaught(cb: (id: string) => void): () => void { return this.caughtEv.on(cb); }
  sendItemDrop(x: number, y: number, spotId?: string | null): void { if (!this.left) this.room.send('itemDrop', { x, y, spotId: spotId ?? null }); }
  sendMinigameStart(): void { if (!this.left) this.room.send('minigameStart', {}); }
  sendMinigameWin(log: LogEvent[]): void { if (!this.left) this.room.send('minigameWin', { log }); }
  sendMinigameClose(): void { if (!this.left) this.room.send('minigameClose', {}); }
  sendMinigameInput(index: number): void { if (!this.left) this.room.send('minigameInput', { index }); }
  onRound(cb: (r: RoundPublic) => void): () => void { return this.roundEv.on(cb); }
  onItems(cb: (items: ItemPayload[]) => void): () => void { return this.itemsEv.on(cb); }
  onCodeReveal(cb: (code: EscapeCode) => void): () => void { return this.codeEv.on(cb); }
  onMinigameStartOk(cb: (m: { minigame: string; gameSeed: number; puzzle: PlayView }) => void): () => void { return this.startOkEv.on(cb); }
  onMinigameReveal(cb: (m: { index: number; face: number }) => void): () => void { return this.revealEv.on(cb); }
  onPhase(cb: (view: PhasePayload, at: number) => void): () => void { return this.phaseEv.on(cb); }
  phase(): { view: PhasePayload; at: number } | null { return this.phaseState; }
  onNoise(cb: (n: HeardNoise) => void): () => void { return this.noiseEv.on(cb); }
  onHeld(cb: (p: { x: number; y: number; f: number }) => void): () => void { return this.heldEv.on(cb); }
  onPosCorrect(cb: (p: { x: number; y: number; f: number }) => void): () => void { return this.correctEv.on(cb); }
  onHideRejected(cb: (error: string) => void): () => void { return this.hideRejectedEv.on(cb); }

  private rememberPhase(m: PhasePayload): void {
    if (!m?.phase || !Array.isArray(m.roles)) return;
    const view = phaseEntriesFor(this.state.selfId, m);
    const at = performance.now();
    this.phaseState = { view, at };
    this.phaseEv.emit(view, at);
  }

  /** Replace pose memory with what this message is allowed to contain. */
  private ingestPoses(m: { p?: PoseTuple[]; drop?: string[] } | null | undefined, emit: boolean): void {
    const drop = Array.isArray(m?.drop) ? m.drop.filter((id): id is string => typeof id === 'string' && id !== this.state.selfId) : [];
    const raw = Array.isArray(m?.p) ? m.p.filter((row) => Array.isArray(row) && typeof row[0] === 'string' && Number.isFinite(row[1]) && Number.isFinite(row[2])) : [];
    const phase = this.phaseState?.view ?? null;
    const next = authoritativePoseMap(this.poseById, { p: raw, drop }, this.state.selfId, phase);
    this.poseById = next;
    if (emit) this.poses.emit([...next.values()], drop);
  }
}
