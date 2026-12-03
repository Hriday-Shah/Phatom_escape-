/**
 * Colyseus room for one online house, keyed by its 6-character room code (the room id).
 * All rules live in HouseLogic; this class only wires sessions and messages to it.
 *
 * Protocol (JSON messages, no Colyseus schema state):
 *   client -> server: colour {colour} | ready {ready} | settings {patch} | kick {id} | start {}
 *                     | pos {x, y, d, m, f} | spot {id, open}   (any hiding / search spot)
 *                     | pace {mode:'sneak'|'sprint'}
 *                     | itemPickup {id} | itemDrop {x, y, spotId} | unhideItem {spotId}
 *                     | minigameStart {} | minigameWin {log} | minigameClose {} | minigameInput {index}
 *                     | cutWire {} | battery {op:'insert'|'remove', slot?} | car {op:'place'|'remove', slot?}
 *                     | walkOut {} | catch {id?} | throw {dx, dy} | shoot {dx, dy}
 *   server -> client: welcome {selfId} | lobby PublicLobby | rejected {action, error}
 *                     | rejected {action:'spot', id, open} (toggle refused: draw this open flag)
 *                     | kicked {} | poses {p: [id, x, y, d, m, f][], drop?: id[]} | spot {id, open, by}
 *                     | map {b: [id, sector][]} (bearing only; no x,y)
 *                     | spots {open: id[]} (full state: anything not listed is closed) | left {id}
 *                     | round {minigame, gameSeed, items} | items {items} (per-client, never every spot's contents)
 *                     | minigameStartOk {minigame, gameSeed, puzzle} | minigameReveal {index, face}
 *                     | codeReveal {code} (winner only)
 *                     | phase {phase, endsAt, serverNow, roles, result?, winnerId?, winnerName?, puzzle?, entries?}
 *                     | noise {id, x, y, level} drawer ripple, or {x, y, floor, kind} footstep
 *                       (Phantom phones only; footsteps carry no player id)
 *                     | held {x, y, f} (this phone may not walk in this phase; stand here)
                     | posCorrect {x, y, f} (the accepted pose, when it drifted from this phone's report)
 *                     | catchReady {on} (Phantom phones: an uncaught player is inside Catch range)
 *                     | caught {id} | shot {hit, x, y, f, until?} (the shooter and the stunned Phantom)
 *                     | pace {mode, until, sneakReadyAt, sprintReadyAt, serverNow}
 *
 * Drops: a client that disconnects without leaving keeps its seat with no
 * per-player time limit (Colyseus allowReconnection "manual"; shown as `away`).
 * A deliberate Leave removes the seat at once. When every remaining seat is
 * away, the room stays for ROOM_EMPTY_CLOSE_SECONDS (default 10 minutes) and
 * then is disposed; any rejoin cancels that timer. If no seats remain (everyone
 * explicitly left), the room auto-disposes immediately.
 */
import { Client, Room, ServerError } from '@colyseus/core';
import { makeRoomCode, MAX_PLAYERS } from '../../client/src/lobby/lobby';
import { HouseLogic, RateLimiter, RECONNECT_GRACE } from './houseLogic';
import { originAllowed } from './origins';

/** Live rooms by code (room status endpoint, unique codes). */
export const ROOMS = new Map<string, HouseLogic>();

/** Position broadcast rate (the client sends at about the same rate). */
export const TICK_HZ = 12;
/** Close codes the client maps to friendly messages. */
export const CLOSE_KICKED = 4001;
export const CLOSE_FLOOD = 4002;

export function newRoomCode(): string {
  for (let i = 0; i < 100; i++) { const c = makeRoomCode(); if (!ROOMS.has(c)) return c; }
  throw new Error('no free room code');
}

interface Limits { pos: RateLimiter; act: RateLimiter; dropped: number }

export class HouseRoom extends Room {
  maxClients = MAX_PLAYERS;
  private logic!: HouseLogic;
  private limits = new Map<string, Limits>();
  /** Sessions the server disconnected on purpose (flooding): no reconnection. */
  private noReturn = new Set<string>();
  /**
   * Newest `pos` that the rate limit refused. Applied on the next tick that has a
   * token, so a backlog cannot freeze the broadcast on an older foyer pose.
   */
  private pendingPos = new Map<string, unknown>();
  /** Last minimap bearing list sent to each player id. */
  private lastMap = new Map<string, string>();
  /** Last Catch hint sent to each Phantom player id. */
  private lastCatch = new Map<string, boolean>();
  /** Closes the room after every remaining seat has been away for ROOM_EMPTY_CLOSE_SECONDS. */
  private emptyCloseTimer: ReturnType<typeof setTimeout> | null = null;

  onCreate(): void {
    const code = newRoomCode();
    this.roomId = code;
    this.logic = new HouseLogic(code);
    ROOMS.set(code, this.logic);
    this.autoDispose = true;

    const lobbyAction = (type: string, f: (c: Client, m: unknown) => { ok: boolean; error?: string }) => {
      this.onMessage(type, (client, msg) => {
        if (!this.allow(client, 'act')) return;
        const r = f(client, msg);
        if (r.ok) this.broadcastLobby();
        else client.send('rejected', { action: type, error: r.error });
      });
    };
    lobbyAction('colour', (c, m) => this.logic.setColour(c.sessionId, m));
    lobbyAction('ready', (c, m) => this.logic.setReady(c.sessionId, m));
    lobbyAction('settings', (c, m) => this.logic.updateSettings(c.sessionId, m));
    lobbyAction('kick', (c, m) => {
      const r = this.logic.kick(c.sessionId, m);
      if (r.ok && r.session) {
        const target = this.clients.getById(r.session);
        target?.send('kicked', {});
        target?.leave(CLOSE_KICKED);
      }
      return r;
    });
    lobbyAction('start', (c) => {
      const r = this.logic.start(c.sessionId);
      if (r.ok) {
        void this.lock();
        // House state goes only to clients who can see inside (Phantoms, during hiding).
        this.resyncHouse();
        this.pushPhase();
        this.sendInterest();
      }
      return r;
    });

    this.onMessage('pace', (client, msg) => {
      if (!this.allow(client, 'act')) return;
      const r = this.logic.requestPace(client.sessionId, msg, Date.now());
      if (r.ok) client.send('pace', r.view);
      else client.send('rejected', { action: 'pace', error: r.error, ...(r.view ?? {}) });
    });
    this.onMessage('pos', (client, msg) => {
      if (!this.allow(client, 'pos')) {
        this.pendingPos.set(client.sessionId, msg);
        return;
      }
      this.pendingPos.delete(client.sessionId);
      this.applyPos(client, msg, Date.now());
    });
    this.onMessage('spot', (client, msg) => {
      if (!this.allow(client, 'act')) { this.rejectSpot(client, msg); return; }
      const d = this.logic.setSpot(client.sessionId, msg);
      if (d) {
        const noise = this.logic.takeNoise();
        for (const other of this.clients) {
          const id = this.logic.playerId(other.sessionId);
          if (!id) continue;
          if (this.logic.canSeeHouse(id)) other.send('spot', { id: d.id, open: d.open, by: d.by });
          if (noise && noise.to.includes(id)) other.send('noise', { id: noise.id, x: noise.x, y: noise.y, level: noise.level });
        }
        this.sendItemsToAll();
      } else this.rejectSpot(client, msg);
      this.pushPhase();
    });
    // Heartbeat: the client's dead-connection check (and, on hosts that sleep when no inbound
    // traffic arrives, e.g. Render free, what keeps the service awake while anyone is connected).
    this.onMessage('hb', (client) => { if (this.allow(client, 'act')) client.send('hb', {}); });
    this.onMessage('itemPickup', (client, msg) => {
      if (!this.allow(client, 'act')) return;
      const r = this.logic.pickup(client.sessionId, msg);
      if (r.ok) this.sendItemsToAll();
      else client.send('rejected', { action: 'itemPickup', error: r.error });
    });
    this.onMessage('itemDrop', (client, msg) => {
      if (!this.allow(client, 'act')) return;
      const r = this.logic.dropItem(client.sessionId, msg);
      if (r.ok) this.sendItemsToAll();
      else client.send('rejected', { action: 'itemDrop', error: r.error });
    });
    this.onMessage('hideItem', (client, msg) => {
      if (!this.allow(client, 'act')) return;
      const body = msg && typeof msg === 'object' ? msg as { kind?: unknown; spotId?: unknown; variant?: unknown } : {};
      const kind = typeof body.kind === 'string' ? body.kind : '';
      const spotId = typeof body.spotId === 'string' ? body.spotId : '';
      const variant = typeof body.variant === 'string' && body.variant.length > 0 ? body.variant : undefined;
      const r = this.logic.placeHiddenItem(client.sessionId, kind, spotId, variant);
      if (r.ok) {
        this.sendItemsToAll();
        this.broadcastSpots();
      } else client.send('rejected', { action: 'hideItem', error: r.error });
    });
    this.onMessage('unhideItem', (client, msg) => {
      if (!this.allow(client, 'act')) return;
      const spotId = msg && typeof msg === 'object' && typeof (msg as { spotId?: unknown }).spotId === 'string'
        ? (msg as { spotId: string }).spotId : '';
      const r = this.logic.takeHiddenItem(client.sessionId, spotId);
      if (r.ok) {
        this.sendItemsToAll();
        this.broadcastSpots();
      } else client.send('rejected', { action: 'unhideItem', error: r.error });
    });
    this.onMessage('endHiding', (client) => {
      if (!this.allow(client, 'act')) return;
      const r = this.logic.endHiding(client.sessionId, Date.now());
      if (r.ok) this.pushPhase();
      else client.send('rejected', { action: 'endHiding', error: r.error });
    });
    this.onMessage('skipHiding', (client) => {
      if (!this.allow(client, 'act')) return;
      const r = this.logic.skipHiding(client.sessionId, Date.now());
      if (r.ok) {
        this.sendItemsToAll();
        this.pushPhase();
      } else client.send('rejected', { action: 'skipHiding', error: r.error });
    });
    this.onMessage('setPaperCode', (client, msg) => {
      if (!this.allow(client, 'act')) return;
      const r = this.logic.setPaperCode(client.sessionId, msg);
      if (!r.ok) client.send('rejected', { action: 'setPaperCode', error: r.error });
    });
    this.onMessage('unlockBedroom', (client) => {
      if (!this.allow(client, 'act')) return;
      const r = this.logic.unlockBedroom(client.sessionId);
      if (r.ok) {
        this.sendItemsToAll();
        this.pushPhase();
      } else client.send('rejected', { action: 'unlockBedroom', error: r.error });
    });
    const puzzleAction = (type: string, run: (client: Client, msg: unknown) => { ok: boolean; error?: string }) => {
      this.onMessage(type, (client, msg) => {
        if (!this.allow(client, 'act')) return;
        const r = run(client, msg);
        if (r.ok) {
          this.sendItemsToAll();
          this.pushPhase();
        } else client.send('rejected', { action: type, error: r.error });
      });
    };
    puzzleAction('cutWire', (c) => this.logic.cutWire(c.sessionId));
    puzzleAction('battery', (c, m) => this.logic.battery(c.sessionId, m));
    puzzleAction('car', (c, m) => this.logic.car(c.sessionId, m));
    puzzleAction('walkOut', (c) => this.logic.walkOut(c.sessionId));
    this.onMessage('catch', (client, msg) => {
      if (!this.allow(client, 'act')) return;
      const r = this.logic.catchPlayer(client.sessionId, msg, Date.now());
      if (!r.ok) { client.send('rejected', { action: 'catch', error: r.error }); return; }
      this.broadcast('caught', { id: r.caught });
      this.sendItemsToAll();
      this.pushPhase();
      this.sendInterest();
    });
    this.onMessage('throw', (client, msg) => {
      if (!this.allow(client, 'act')) return;
      const r = this.logic.throwItem(client.sessionId, msg, Date.now());
      if (!r.ok) { client.send('rejected', { action: 'throw', error: r.error }); return; }
      this.sendFootsteps();
      this.sendItemsToAll();
    });
    this.onMessage('shoot', (client, msg) => {
      if (!this.allow(client, 'act')) return;
      const r = this.logic.shoot(client.sessionId, msg, Date.now());
      if (!r.ok) { client.send('rejected', { action: 'shoot', error: r.error }); return; }
      const body = { hit: !!r.hit, x: r.x, y: r.y, f: r.f, until: r.until };
      client.send('shot', body);
      if (r.hit) {
        const sid = this.logic.sessionOf(r.hit);
        const target = sid ? this.clients.getById(sid) : undefined;
        target?.send('shot', body);
      }
      this.sendItemsToAll();
      this.pushPhase();
    });
    this.onMessage('minigameStart', (client) => {
      if (!this.allow(client, 'act')) return;
      const r = this.logic.startMinigame(client.sessionId);
      if (r.ok) client.send('minigameStartOk', { minigame: r.minigame, gameSeed: r.gameSeed, puzzle: r.puzzle });
      else client.send('rejected', { action: 'minigameStart', error: r.error });
    });
    this.onMessage('minigameInput', (client, msg) => {
      if (!this.allow(client, 'act')) return;
      const r = this.logic.inputMinigame(client.sessionId, msg);
      if (r.ok && r.face != null && r.index != null) client.send('minigameReveal', { index: r.index, face: r.face });
    });
    this.onMessage('minigameWin', (client, msg) => {
      if (!this.allow(client, 'act')) return;
      const log = msg && typeof msg === 'object' && 'log' in (msg as object) ? (msg as { log: unknown }).log : msg;
      const r = this.logic.winMinigame(client.sessionId, Date.now(), log);
      // A mini-game win publishes the paper code to every player.
      if (r.ok && r.code) this.broadcast('codeReveal', { code: r.code });
      else if (!r.ok) client.send('rejected', { action: 'minigameWin', error: r.error });
    });
    this.onMessage('minigameClose', (client) => {
      if (!this.allow(client, 'act')) return;
      this.logic.cancelMinigame(client.sessionId);
    });
    // Anything else is ignored.
    this.onMessage('*', () => {});

    this.clock.setInterval(() => {
      this.pushPhase();
      this.flushPendingPoses();
      const dirty = this.logic.takeDirtyPoses();
      this.sendInterest();
      this.sendCatchHints();
      // A player who just moved may have gained line of sight on an open spot.
      if (dirty.length) this.sendItemsToAll();
    }, 1000 / TICK_HZ);
  }

  /** Phase clock. Each phone hears only its own entrance coordinates. */
  private pushPhase(): void {
    const view = this.logic.takePhaseEvent(Date.now());
    if (!view) return;
    this.logic.invalidateInterest();
    this.lastMap.clear();
    for (const c of this.clients) {
      const id = this.logic.playerId(c.sessionId);
      c.send('phase', this.logic.phaseFor(id ?? '', view));
    }
    if (view.phase === 'search' || view.phase === 'chase') this.resyncHouse();
  }

  /**
   * Exact poses this phone may know, and ids to forget. The minimap message is
   * sectors only. A hidden body's x,y is not in either payload.
   */
  private sendInterest(): void {
    for (const c of this.clients) {
      const id = this.logic.playerId(c.sessionId);
      if (!id) continue;
      const delivery = this.logic.takePoseDelivery(id);
      if (delivery && (delivery.p.length || delivery.drop.length)) {
        c.send('poses', delivery.drop.length ? { p: delivery.p, drop: delivery.drop } : { p: delivery.p });
      }
      const b = this.logic.bearingsFor(id);
      const sig = JSON.stringify(b);
      if (this.lastMap.get(id) !== sig) {
        this.lastMap.set(id, sig);
        c.send('map', { b });
      }
    }
  }

  /** Catch shows on a Phantom phone only while the server has a target in range. */
  private sendCatchHints(): void {
    const now = Date.now();
    for (const c of this.clients) {
      const id = this.logic.playerId(c.sessionId);
      if (!id || this.logic.roleOf(id) !== 'phantom') continue;
      const on = !!this.logic.catchTargetFor(id, now);
      // Always re-send while in range so a late subscriber or a dropped packet
      // cannot leave the Catch button dark for the rest of the chase.
      if (!on && this.lastCatch.get(id) === on) continue;
      this.lastCatch.set(id, on);
      c.send('catchReady', { on });
    }
  }

  private resyncHouse(): void {
    const open = this.logic.openSpots();
    for (const c of this.clients) {
      const id = this.logic.playerId(c.sessionId);
      if (!id || !this.logic.canSeeHouse(id)) continue;
      c.send('spots', { open });
      c.send('items', { items: this.logic.itemListFor(id) });
    }
  }

  private applyPos(client: Client, msg: unknown, now: number): void {
    this.logic.move(client.sessionId, msg, now);
    this.sendFootsteps();
    const held = this.logic.takeHold(client.sessionId);
    if (held) client.send('held', { x: held.x, y: held.y, f: held.f });
    const corr = this.logic.takeCorrection(client.sessionId);
    if (corr) client.send('posCorrect', { x: corr.x, y: corr.y, f: corr.f });
    this.pushPhase();
  }

  /** Footstep pulses for Phantoms close enough, on the same floor. No player id on the wire. */
  private sendFootsteps(): void {
    for (const step of this.logic.takeFootsteps()) {
      const body = { x: step.x, y: step.y, floor: step.floor, kind: step.kind };
      for (const other of this.clients) {
        const id = this.logic.playerId(other.sessionId);
        if (id && step.to.includes(id)) other.send('noise', body);
      }
    }
  }

  /** The phone already flipped the art. Tell it the flag the room actually has. */
  private rejectSpot(client: Client, msg: unknown): void {
    const c = this.logic.spotCorrection(msg);
    if (c) client.send('rejected', { action: 'spot', id: c.id, open: c.open });
  }

  /** Apply one saved pose per session once a movement token exists. */
  private flushPendingPoses(): void {
    if (this.pendingPos.size === 0) return;
    const now = Date.now();
    for (const [sid, msg] of [...this.pendingPos]) {
      const limits = this.limits.get(sid);
      if (!limits || !limits.pos.take(now)) continue;
      this.pendingPos.delete(sid);
      const client = this.clients.getById(sid);
      if (client) this.applyPos(client, msg, now);
      else this.logic.move(sid, msg, now);
    }
  }

  /** Per-client rate limits; a client that keeps flooding is disconnected. */
  private allow(client: Client, kind: 'pos' | 'act'): boolean {
    const l = this.limits.get(client.sessionId);
    if (!l) return false;
    if (l[kind].take(Date.now())) return true;
    if (++l.dropped > 300) { this.noReturn.add(client.sessionId); client.leave(CLOSE_FLOOD); }
    return false;
  }

  onAuth(_client: Client, _options: unknown, context: { headers?: Record<string, unknown> }): boolean {
    const origin = context?.headers?.origin;
    if (!originAllowed(typeof origin === 'string' ? origin : undefined)) throw new ServerError(4403, 'origin');
    const why = this.logic.canJoin();
    if (why) throw new ServerError(why === 'full' ? 4409 : 4410, why);
    return true;
  }

  onJoin(client: Client, options: unknown): void {
    const r = this.logic.join(client.sessionId, options);
    if (!r.ok) throw new ServerError(r.error === 'full' ? 4409 : 4410, r.error);
    const now = Date.now();
    // Movement: 20/s sustained (the client sends ~12/s), small burst; lobby / drawer: 8/s.
    this.limits.set(client.sessionId, { pos: new RateLimiter(20, 30, now), act: new RateLimiter(8, 16, now), dropped: 0 });
    client.send('welcome', { selfId: r.playerId });
    this.broadcastLobby();
    this.syncEmptyClose();
  }

  async onLeave(client: Client, consented?: boolean): Promise<void> {
    const sid = client.sessionId;
    // Dropped (not a Leave, not kicked / flooding): hold the seat while they reconnect.
    if (!consented && !this.noReturn.has(sid) && this.logic.drop(sid)) {
      this.broadcastLobby();
      this.syncEmptyClose();
      try {
        const back = await this.allowReconnection(client, RECONNECT_GRACE);
        if (!this.logic.reconnect(sid)) { back.send('kicked', {}); back.leave(CLOSE_KICKED); return; }
        this.syncEmptyClose();
        this.sendRoomState(back);
        this.broadcastLobby();
        return;
      } catch { /* room closed or the reconnection was cancelled: remove them below */ }
    }
    this.remove(sid);
    this.syncEmptyClose();
  }

  /**
   * Arm or cancel the all-away close timer. Any connected seat cancels it.
   * When the last connected player has dropped, dispose after emptyCloseAt().
   */
  private syncEmptyClose(): void {
    if (this.emptyCloseTimer) {
      clearTimeout(this.emptyCloseTimer);
      this.emptyCloseTimer = null;
    }
    if (this.logic.connectedCount() > 0) return;
    if (this.logic.size === 0) return; // autoDispose handles a fully empty room
    if (this.logic.shouldDispose()) {
      void this.disconnect();
      return;
    }
    const at = this.logic.emptyCloseAt();
    if (at === null) return;
    this.emptyCloseTimer = setTimeout(() => {
      this.emptyCloseTimer = null;
      if (this.logic.shouldDispose()) void this.disconnect();
    }, Math.max(0, at - Date.now()));
  }

  private remove(sid: string): void {
    const id = this.logic.playerId(sid);
    this.logic.leave(sid); // host migrates to the next player
    this.limits.delete(sid);
    this.pendingPos.delete(sid);
    this.noReturn.delete(sid);
    if (id) this.lastMap.delete(id);
    if (id) this.broadcast('left', { id });
    if (this.logic.started) this.sendItemsToAll();
    this.broadcastLobby();
  }

  /** Open-spot list for everyone who can see the house (others get an empty list). */
  private broadcastSpots(): void {
    const open = this.logic.openSpots();
    for (const c of this.clients) {
      const id = this.logic.playerId(c.sessionId);
      if (!id) continue;
      c.send('spots', { open: this.logic.canSeeHouse(id) ? open : [] });
    }
  }

  /** Send each client only the items they are allowed to see (R15-3). */
  private sendItemsToAll(): void {
    if (!this.logic.started) return;
    for (const c of this.clients) {
      const id = this.logic.playerId(c.sessionId);
      if (id) c.send('items', { items: this.logic.itemListFor(id) });
    }
  }

  /** Everything a returning client needs: its id, the lobby, and in-game spots + poses. */
  private sendRoomState(client: Client): void {
    client.send('welcome', { selfId: this.logic.playerId(client.sessionId) });
    client.send('lobby', this.logic.snapshot());
    if (this.logic.started) {
      this.logic.advance(Date.now());
      const view = this.logic.roundView();
      const pid = this.logic.playerId(client.sessionId);
      if (view) client.send('phase', this.logic.phaseFor(pid ?? '', view));
      const see = !pid || this.logic.canSeeHouse(pid);
      if (see) client.send('spots', { open: this.logic.openSpots() });
      const round = this.logic.roundPublic();
      if (round && see) client.send('round', round);
      if (pid && see) client.send('items', { items: this.logic.itemListFor(pid) });
      this.sendPublicCode(client);
      if (pid) {
        this.lastCatch.delete(pid);
        const p = this.logic.posesFor(pid);
        this.logic.noteDelivered(pid, p);
        if (p.length) client.send('poses', { p });
        const b = this.logic.bearingsFor(pid);
        this.lastMap.set(pid, JSON.stringify(b));
        client.send('map', { b });
      }
    }
  }

  onDispose(): void {
    if (this.emptyCloseTimer) {
      clearTimeout(this.emptyCloseTimer);
      this.emptyCloseTimer = null;
    }
    ROOMS.delete(this.logic.code);
  }

  private sendPublicCode(client?: Client): void {
    const view = this.logic.roundView();
    if (!view?.codePublic || !view.code) return;
    if (client) client.send('codeReveal', { code: view.code });
    else this.broadcast('codeReveal', { code: view.code });
  }

  private broadcastLobby(): void { this.broadcast('lobby', this.logic.snapshot()); }
}
