/**
 * Item 33: a real browser page.reload() must rejoin the same seat.
 * Starts an in-process Colyseus server and a Vite client, then reloads a player
 * in the lobby, hiding, search and chase.
 */
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Server } from '@colyseus/core';
import { WebSocketTransport } from '@colyseus/ws-transport';
import { chromium, type Browser, type Page } from 'playwright';
import { createServer, type ViteDevServer } from 'vite';
import { HouseRoom } from '../HouseRoom';

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const here = path.dirname(fileURLToPath(import.meta.url));
const clientRoot = path.resolve(here, '../../../client');

async function listenGame(): Promise<{ ws: string; close: () => Promise<void> }> {
  // Same /health JSON the homepage's wake() probe expects (production index.ts).
  const httpServer = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://x');
    if (url.pathname.startsWith('/matchmake')) return; // Colyseus handles this
    if (url.pathname === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
      res.end(JSON.stringify({ ok: true }));
      return;
    }
    res.writeHead(404).end();
  });
  const gameServer = new Server({
    gracefullyShutdown: false,
    transport: new WebSocketTransport({ server: httpServer } as any),
  });
  gameServer.define('house', HouseRoom);
  await gameServer.listen(0);
  const addr = httpServer.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  if (!port) throw new Error('game server did not bind a port');
  return {
    ws: `ws://127.0.0.1:${port}`,
    close: async () => {
      try { await gameServer.gracefullyShutdown(false); } catch { /* already closing */ }
      if (httpServer.listening) await new Promise<void>((res) => httpServer.close(() => res()));
    },
  };
}

async function listenVite(): Promise<{ url: string; close: () => Promise<void> }> {
  const vite: ViteDevServer = await createServer({
    root: clientRoot,
    configFile: path.join(clientRoot, 'vite.config.ts'),
    server: { host: '127.0.0.1', port: 4178, strictPort: false, open: false },
  });
  await vite.listen();
  const addr = vite.httpServer?.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  if (!port) throw new Error('vite did not bind a port');
  return {
    url: `http://127.0.0.1:${port}`,
    close: async () => { await vite.close(); },
  };
}

function boot(vite: string, ws: string): string {
  return `${vite}/?server=${encodeURIComponent(ws)}`;
}

async function until(fn: () => Promise<boolean>, ms = 20_000, label = 'condition'): Promise<void> {
  const t0 = Date.now();
  let last = '';
  while (Date.now() - t0 < ms) {
    try {
      if (await fn()) return;
    } catch (e) {
      last = String((e as Error).message ?? e);
    }
    await wait(150);
  }
  throw new Error(`timeout waiting for ${label}${last ? `: ${last}` : ''}`);
}

async function openHome(page: Page, vite: string, ws: string, name: string): Promise<void> {
  await page.goto(boot(vite, ws), { waitUntil: 'domcontentloaded' });
  await until(() => page.locator('#pe-home:not([hidden])').isVisible(), 15_000, 'homepage');
  const login = page.locator('#pe-view-login:not([hidden])');
  if (await login.isVisible().catch(() => false)) {
    await page.locator('#pe-nickname').fill(name);
    await page.locator('#pe-enter-home').click();
  }
  await until(() => page.locator('#pe-view-main:not([hidden])').isVisible(), 10_000, 'home screen');
}

async function lobbyCode(page: Page): Promise<string> {
  await until(() => page.locator('#pe-lobby:not([hidden])').isVisible(), 20_000, 'lobby');
  const code = (await page.locator('#pe-lobby-code').textContent())?.trim() ?? '';
  if (!/^[A-Z0-9]{6}$/.test(code)) throw new Error(`bad room code ${code}`);
  return code;
}

async function lobbyCount(page: Page): Promise<number> {
  return page.locator('#pe-lobby-player-list li').count();
}

async function inGame(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    const g = (window as any).__PE_GAME__;
    const s = g?.scene?.getScene?.('GameScene');
    const home = document.getElementById('pe-home');
    return !!s?.player && !!home?.hidden;
  });
}

async function gameInfo(page: Page): Promise<{ phase: string | null; role: string | null; selfId: string | null; nickname: string | null }> {
  return page.evaluate(() => {
    const g = (window as any).__PE_GAME__;
    const s = g?.scene?.getScene?.('GameScene');
    const net = g?.registry?.get?.('net');
    const selfId = net?.selfId ?? null;
    const me = typeof net?.players === 'function' ? net.players().find((p: { id: string }) => p.id === selfId) : null;
    return {
      phase: s?.roundPhaseName ?? null,
      role: s?.roundRole ?? null,
      selfId,
      nickname: me?.nickname ?? null,
    };
  });
}

async function reloadAndWait(page: Page, expect: 'lobby' | 'game', label: string): Promise<void> {
  await page.reload({ waitUntil: 'domcontentloaded' });
  if (expect === 'lobby') {
    await until(() => page.locator('#pe-lobby:not([hidden])').isVisible(), 25_000, `${label} lobby rejoin`);
  } else {
    await until(() => inGame(page), 25_000, `${label} game rejoin`);
  }
}

async function skipHiding(pages: Page[]): Promise<void> {
  for (const p of pages) {
    const info = await gameInfo(p);
    if (info.role !== 'phantom' && info.phase !== 'hiding') continue;
    const visible = await p.locator('#pe-skip-hiding').isVisible().catch(() => false);
    if (visible) {
      await p.locator('#pe-skip-hiding').click();
      return;
    }
  }
  for (const p of pages) {
    const clicked = await p.evaluate(() => {
      const b = document.getElementById('pe-skip-hiding') as HTMLButtonElement | null;
      if (!b) return false;
      b.hidden = false;
      const tools = document.getElementById('pe-hide-tools');
      if (tools) (tools as HTMLElement).hidden = false;
      b.click();
      return true;
    });
    if (clicked) return;
  }
  throw new Error('could not click Skip hiding on either client');
}

async function main(): Promise<void> {
  console.log('Browser reload rejoin');
  const game = await listenGame();
  const vite = await listenVite();
  let browser: Browser | undefined;
  try {
    browser = await chromium.launch({ args: ['--no-sandbox', '--disable-dev-shm-usage'] });
    const host = await browser.newPage();
    const player = await browser.newPage();

    await openHome(host, vite.url, game.ws, 'Host');
    await host.locator('#pe-create-room').click();
    const code = await lobbyCode(host);

    await openHome(player, vite.url, game.ws, 'Bee');
    await player.locator('#pe-room-code').fill(code);
    await player.locator('#pe-join-room').click();
    await until(() => player.locator('#pe-lobby:not([hidden])').isVisible(), 20_000, 'player lobby');
    await until(async () => (await lobbyCount(host)) >= 2, 10_000, 'two lobby seats');

    await reloadAndWait(player, 'lobby', 'lobby');
    assert.ok((await lobbyCount(player)) >= 2, 'lobby reload kept both seats');
    assert.equal(await lobbyCode(player), code, 'lobby reload kept the room code');
    console.log('  ✓ lobby reload rejoins the same seat');

    await host.locator('#pe-lobby-settings-btn').click();
    await host.locator('#pe-set-search').selectOption('15');
    await host.locator('#pe-set-chase').selectOption('5');
    await host.locator('#pe-lobby-start').click();
    const anyway = host.locator('#pe-lobby-confirm-ok');
    try {
      if (await anyway.isVisible({ timeout: 1500 })) await anyway.click();
    } catch { /* no confirm */ }
    await until(() => inGame(host), 20_000, 'host in game');
    await until(() => inGame(player), 20_000, 'player in game');

    const hidingBefore = await gameInfo(player);
    assert.ok(hidingBefore.selfId, 'player has a seat in-game');
    await reloadAndWait(player, 'game', 'hiding');
    const hidingAfter = await gameInfo(player);
    assert.equal(hidingAfter.selfId, hidingBefore.selfId, 'hiding reload kept selfId');
    if (hidingAfter.nickname) assert.equal(hidingAfter.nickname, 'Bee');
    console.log(`  ✓ hiding reload rejoined as ${hidingAfter.selfId} (phase ${hidingAfter.phase})`);

    const hostInfo = await gameInfo(host);
    if (hidingAfter.phase === 'hiding' || hostInfo.phase === 'hiding') {
      await skipHiding([host, player]);
      await until(async () => {
        const info = await gameInfo(host);
        return info.phase === 'search' || info.phase === 'chase';
      }, 15_000, 'search or chase after skip');
    }

    const searchBefore = await gameInfo(player);
    if (searchBefore.phase === 'search') {
      await reloadAndWait(player, 'game', 'search');
      const searchAfter = await gameInfo(player);
      assert.equal(searchAfter.selfId, hidingBefore.selfId, 'search reload kept selfId');
      console.log(`  ✓ search reload rejoined as ${searchAfter.selfId} (phase ${searchAfter.phase})`);
    } else {
      console.log(`  · search already ${searchBefore.phase}; skipped a distinct search reload`);
    }

    await until(async () => (await gameInfo(player)).phase === 'chase', 25_000, 'chase phase');
    await reloadAndWait(player, 'game', 'chase');
    const chaseAfter = await gameInfo(player);
    assert.equal(chaseAfter.selfId, hidingBefore.selfId, 'chase reload kept selfId');
    assert.equal(chaseAfter.phase, 'chase');
    console.log(`  ✓ chase reload rejoined as ${chaseAfter.selfId}`);

    await host.close();
    await player.close();
    console.log('✅ BROWSER RELOAD REJOIN PASSED\n');
  } finally {
    await browser?.close().catch(() => {});
    await vite.close().catch(() => {});
    await game.close().catch(() => {});
  }
}

main().catch((e) => {
  console.error('\n❌ Browser reload rejoin failed:', e);
  process.exit(1);
});
