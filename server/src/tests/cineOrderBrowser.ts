/**
 * Online cinematic order (in-process Colyseus server + Vite client, two real pages):
 * entering the lobby (host Create room, joiner Join room) plays only the zoom into the castle
 * (login-lobby), no door; the host's Start plays the door (door-game) on both, after the zoom.
 * Skips if Chromium is missing.
 */
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Server } from '@colyseus/core';
import { WebSocketTransport } from '@colyseus/ws-transport';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import { createServer, type ViteDevServer } from 'vite';
import { HouseRoom } from '../HouseRoom';

const here = path.dirname(fileURLToPath(import.meta.url));
const clientRoot = path.resolve(here, '../../../client');

function isMissingBrowser(err: unknown): boolean {
  return /Executable doesn't exist|browserType\.launch/i.test(String((err as Error)?.message ?? err));
}

async function listenGame(): Promise<{ ws: string; close: () => Promise<void> }> {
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
  const gameServer = new Server({ gracefullyShutdown: false, transport: new WebSocketTransport({ server: httpServer } as any) });
  gameServer.define('house', HouseRoom);
  await gameServer.listen(0);
  const addr = httpServer.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  if (!port) throw new Error('game server did not bind a port');
  return {
    ws: `ws://127.0.0.1:${port}`,
    close: async () => {
      try { await gameServer.gracefullyShutdown(false); } catch { /* already closing */ }
      if (httpServer.listening) await new Promise<void>((r) => httpServer.close(() => r()));
    },
  };
}

/** Records, in order, the login-lobby zoom (#pe-haunt[data-transition]) and overlay cinematics (#pe-cine[data-kind]). */
const RECORD = () => {
  const w = window as unknown as { __peCines: string[] };
  w.__peCines = [];
  new MutationObserver((list) => {
    for (const m of list) {
      const t = m.target as HTMLElement;
      if (t.id !== 'pe-haunt' && t.id !== 'pe-cine') continue;
      const v = m.attributeName === 'data-kind' ? t.dataset?.kind : t.dataset?.transition;
      if (v) w.__peCines.push(v);
    }
  }).observe(document, { subtree: true, attributes: true, attributeFilter: ['data-transition', 'data-kind'] });
};
const cines = (p: Page): Promise<string[]> => p.evaluate(() => (window as unknown as { __peCines: string[] }).__peCines);
const upTo = (list: string[], kind: string): string[] => list.slice(0, list.indexOf(kind) + 1);

async function main(): Promise<void> {
  console.log('Cinematic order (online host + joiner)');
  const game = await listenGame();
  let vite: ViteDevServer | undefined;
  let browser: Browser | undefined;
  try {
    vite = await createServer({
      root: clientRoot, configFile: path.join(clientRoot, 'vite.config.ts'),
      server: { host: '127.0.0.1', port: 4193, strictPort: false, open: false },
    });
    await vite.listen();
    const addr = vite.httpServer?.address();
    const base = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}/?server=${encodeURIComponent(game.ws)}`;
    try {
      browser = await chromium.launch({ args: ['--no-sandbox', '--disable-dev-shm-usage'] });
    } catch (err) {
      if (isMissingBrowser(err)) { console.log('  cinematic order Playwright: skipped (Chromium not installed)\n'); return; }
      throw err;
    }
    const open = async (name: string, query = ''): Promise<{ ctx: BrowserContext; page: Page }> => {
      const ctx = await browser!.newContext({ viewport: { width: 390, height: 844 } });
      await ctx.addInitScript(RECORD);
      const page = await ctx.newPage();
      await page.goto(base + query, { waitUntil: 'domcontentloaded' });
      await page.locator('#pe-view-main').waitFor({ state: 'visible', timeout: 15_000 });
      await page.fill('#pe-nickname', name);
      return { ctx, page };
    };

    const host = await open('Host');
    assert.deepEqual(await cines(host.page), [], 'login -> Home: no cinematic');
    await host.page.click('#pe-create-room');
    await host.page.locator('#pe-lobby').waitFor({ state: 'visible', timeout: 20_000 });
    const code = (await host.page.locator('#pe-lobby-code').textContent())?.trim() ?? '';
    assert.match(code, /^[A-Z0-9]{6}$/, 'room code');
    await host.page.waitForTimeout(500);
    assert.deepEqual(await cines(host.page), ['login-lobby'], 'host entering the lobby: the zoom only, no door');
    console.log('  ✓ host Create room: zoom into the castle, no door');

    const joiner = await open('Joiner', `&room=${code}`);
    await joiner.page.click('#pe-join-room');
    await joiner.page.locator('#pe-lobby').waitFor({ state: 'visible', timeout: 20_000 });
    await joiner.page.waitForTimeout(500);
    assert.deepEqual(await cines(joiner.page), ['login-lobby'], 'joiner entering the lobby: the zoom only, no door');
    console.log('  ✓ joiner Join room: zoom into the castle, no door');

    await host.page.click('#pe-lobby-start');
    const anyway = host.page.locator('#pe-lobby-confirm-ok');
    if (await anyway.isVisible({ timeout: 1500 }).catch(() => false)) await anyway.click();
    for (const [label, p] of [['host', host.page], ['joiner', joiner.page]] as const) {
      await p.waitForFunction(() => (window as unknown as { __peCines: string[] }).__peCines.includes('door-game'), null, { timeout: 20_000 });
      assert.deepEqual(upTo(await cines(p), 'door-game'), ['login-lobby', 'door-game'], `${label}: the door opens on game start, after the zoom`);
      console.log(`  ✓ ${label} game start: door opens`);
    }
    await host.ctx.close();
    await joiner.ctx.close();
    console.log('✅ CINEMATIC ORDER PASSED\n');
  } finally {
    await browser?.close().catch(() => {});
    await vite?.close().catch(() => {});
    await game.close().catch(() => {});
  }
}

main().catch((e) => {
  console.error('\n❌ Cinematic order failed:', e);
  process.exit(1);
});
