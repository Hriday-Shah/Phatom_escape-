/**
 * Item 23: bot reconnect against a live Colyseus room (in-process server).
 * Stores the reconnection token the way the client keeps it in sessionStorage, then
 * closes without consent and calls Client.reconnect — the same path a tab reload uses.
 */
import assert from 'node:assert/strict';
import http from 'node:http';
import { Server } from '@colyseus/core';
import { WebSocketTransport } from '@colyseus/ws-transport';
import { Client, Room } from 'colyseus.js';
import { HouseRoom } from '../HouseRoom';

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

function last<T = any>(room: Room, type: string): { get: () => T | undefined } {
  let v: T | undefined;
  room.onMessage(type, (m: T) => { v = m; });
  return { get: () => v };
}

function ignore(room: Room, types: string[]): void {
  types.forEach((t) => room.onMessage(t, () => {}));
}

const EXTRA = ['rejected', 'spots', 'spot', 'left', 'kicked', 'hb', 'noise', 'held', 'items', 'poses', 'map', 'catchReady', 'round'];

async function until<T>(read: () => T | undefined, pred: (v: T) => boolean, ms = 3000): Promise<T> {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const v = read();
    if (v !== undefined && pred(v)) return v;
    await wait(40);
  }
  throw new Error('timeout waiting for a room message');
}

async function listen(): Promise<{ url: string; close: () => Promise<void> }> {
  const httpServer = http.createServer();
  const gameServer = new Server({
    gracefullyShutdown: false,
    transport: new WebSocketTransport({ server: httpServer } as any),
  });
  gameServer.define('house', HouseRoom);
  await gameServer.listen(0);
  const addr = httpServer.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  if (!port) throw new Error('server did not bind a port');
  return {
    url: `http://127.0.0.1:${port}`,
    close: async () => {
      try { await gameServer.gracefullyShutdown(false); } catch { /* already closing */ }
      if (httpServer.listening) await new Promise<void>((res) => httpServer.close(() => res()));
    },
  };
}

async function main(): Promise<void> {
  const { url, close } = await listen();
  try {
    const host = await new Client(url).create('house', { nickname: 'Host', colour: 'violet' });
    const hostLobby = last(host, 'lobby');
    const hostWelcome = last(host, 'welcome');
    const hostPhase = last(host, 'phase');
    ignore(host, EXTRA);
    const code = host.roomId;

    const p1 = await new Client(url).joinById(code, { nickname: 'Bee' });
    const p1Welcome = last(p1, 'welcome');
    const p1Lobby = last(p1, 'lobby');
    const p1Phase = last(p1, 'phase');
    ignore(p1, EXTRA);

    const p2 = await new Client(url).joinById(code, { nickname: 'Cee' });
    const p2Welcome = last(p2, 'welcome');
    const p2Lobby = last(p2, 'lobby');
    const p2Phase = last(p2, 'phase');
    ignore(p2, EXTRA);

    await until(() => hostLobby.get(), (s) => s.players.length === 3);
    host.send('start', {});
    const phase = await until(() => hostPhase.get() ?? p1Phase.get() ?? p2Phase.get(), (p) => p.phase === 'hiding');
    const endsAt = phase.endsAt;
    const hostId = (hostLobby.get() ?? p1Lobby.get()).hostId;
    const roles = Object.fromEntries(phase.roles.map((r: { id: string; role: string }) => [r.id, r.role]));

    const welcomeOf = (r: Room) => (r === host ? hostWelcome : r === p1 ? p1Welcome : p2Welcome).get();
    const lobbyOf = (r: Room) => (r === host ? hostLobby : r === p1 ? p1Lobby : p2Lobby);
    const phaseOf = (r: Room) => (r === host ? hostPhase : r === p1 ? p1Phase : p2Phase);

    const phantomRoom = [host, p1, p2].find((r) => roles[welcomeOf(r)!.selfId] === 'phantom')!;
    const playerRoom = [host, p1, p2].find((r) => r !== phantomRoom && roles[welcomeOf(r)!.selfId] === 'player')!;
    const stayRoom = [host, p1, p2].find((r) => r !== phantomRoom && r !== playerRoom)!;

    // Player "reload": keep the token (sessionStorage stand-in), drop, reconnect.
    const playerId = welcomeOf(playerRoom)!.selfId;
    const playerSession = playerRoom.sessionId;
    const playerToken = playerRoom.reconnectionToken;
    playerRoom.connection.close(3999, 'reload');
    await wait(400);
    assert.equal(lobbyOf(stayRoom).get().players.find((p: { id: string }) => p.id === playerId)?.away, true);
    assert.equal(lobbyOf(stayRoom).get().hostId, hostId, 'host is unchanged while a player is away');
    const playerBack = await new Client(url).reconnect(playerToken);
    const backWelcome = last(playerBack, 'welcome');
    const backPhase = last(playerBack, 'phase');
    const backLobby = last(playerBack, 'lobby');
    ignore(playerBack, EXTRA);
    await until(() => backWelcome.get(), (w) => w.selfId === playerId);
    assert.equal(playerBack.sessionId, playerSession);
    assert.equal(backPhase.get()?.phase, 'hiding');
    assert.equal(backPhase.get()?.endsAt, endsAt);
    assert.equal(backPhase.get()?.roles.find((r: { id: string }) => r.id === playerId)?.role, 'player');
    assert.equal(backLobby.get().players.find((p: { id: string }) => p.id === playerId)?.away, false);

    // Phantom "reload": must not start search or move the host / Phantom role.
    const phantomId = welcomeOf(phantomRoom)!.selfId;
    const phantomSession = phantomRoom.sessionId;
    const phantomToken = phantomRoom.reconnectionToken;
    phantomRoom.connection.close(3999, 'reload');
    await wait(400);
    const mid = lobbyOf(stayRoom).get();
    assert.equal(mid.players.find((p: { id: string }) => p.id === phantomId)?.away, true);
    assert.equal(mid.hostId, hostId, 'host is not migrated during the grace period');
    assert.equal((phaseOf(stayRoom).get() ?? backPhase.get())?.phase, 'hiding', 'the round stays in hiding');
    assert.equal((phaseOf(stayRoom).get() ?? backPhase.get())?.roles.find((r: { id: string }) => r.id === phantomId)?.role, 'phantom');
    const phantomBack = await new Client(url).reconnect(phantomToken);
    const phWelcome = last(phantomBack, 'welcome');
    const phPhase = last(phantomBack, 'phase');
    ignore(phantomBack, [...EXTRA, 'lobby']);
    await until(() => phWelcome.get(), (w) => w.selfId === phantomId);
    assert.equal(phantomBack.sessionId, phantomSession);
    assert.equal(phPhase.get()?.phase, 'hiding');
    assert.equal(phPhase.get()?.endsAt, endsAt);
    assert.equal(phPhase.get()?.roles.find((r: { id: string }) => r.id === phantomId)?.role, 'phantom');

    // Room gone: reconnect fails (the client falls back to Home).
    const leftoverToken = stayRoom.reconnectionToken;
    await playerBack.leave(true);
    await phantomBack.leave(true);
    await stayRoom.leave(true);
    await wait(300);
    await assert.rejects(
      new Client(url).reconnect(leftoverToken),
      (e: unknown) => /not found|disposed|expired|invalid/i.test(String((e as { message?: string })?.message ?? e)),
    );

    console.log('✅ item 23 bot reconnect ok', code);
  } finally {
    await close();
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
