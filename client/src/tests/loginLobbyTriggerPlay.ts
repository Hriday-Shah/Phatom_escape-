/**
 * Offline Playwright (phone portrait): the login-lobby transition is tied to entering a room.
 * Landing on Home (first visit, name + Enter / Tab, How to play and back, Quit back to Home
 * from a game) never starts it; a real Create room tap does, then the lobby opens. The Join / Play
 * again rules are checked through `playsLoginLobby` in the page. Regression for login-lobby
 * playing on login -> Home. Skips if Chromium is missing.
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright';
import { createServer, type ViteDevServer } from 'vite';

const here = path.dirname(fileURLToPath(import.meta.url));
const clientRoot = path.resolve(here, '../..');

function isMissingBrowser(err: unknown): boolean {
  const msg = String((err as Error)?.message ?? err);
  return /Executable doesn't exist|browserType\.launch/i.test(msg);
}

/** Records, in order, every login-lobby (#pe-haunt[data-transition]) and overlay cinematic (#pe-cine[data-kind]). */
const RECORD = () => {
  const w = window as unknown as { __peTransitions: string[] };
  w.__peTransitions = [];
  new MutationObserver((list) => {
    for (const m of list) {
      const t = m.target as HTMLElement;
      if (t.id !== 'pe-haunt' && t.id !== 'pe-cine') continue;
      const v = m.attributeName === 'data-kind' ? t.dataset?.kind : t.dataset?.transition;
      if (v) w.__peTransitions.push(v);
    }
  }).observe(document, { subtree: true, attributes: true, attributeFilter: ['data-transition', 'data-kind'] });
};
const transitions = (page: Page): Promise<string[]> => page.evaluate(() => (window as unknown as { __peTransitions: string[] }).__peTransitions);
const cineShown = (page: Page): Promise<boolean> => page.evaluate(() => { const c = document.getElementById('pe-cine'); return !!c && !c.hidden; });

export async function runLoginLobbyTriggerPlay(): Promise<void> {
  let vite: ViteDevServer | undefined;
  let browser: Browser | undefined;
  try {
    vite = await createServer({
      root: clientRoot,
      configFile: path.join(clientRoot, 'vite.config.ts'),
      server: { host: '127.0.0.1', port: 4191, strictPort: false, open: false },
    });
    await vite.listen();
    const addr = vite.httpServer?.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;
    const base = `http://127.0.0.1:${port}/`;
    try {
      browser = await chromium.launch({ args: ['--no-sandbox', '--disable-dev-shm-usage'] });
    } catch (err) {
      if (isMissingBrowser(err)) { console.log('  login-lobby trigger Playwright: skipped (Chromium not installed)'); return; }
      throw err;
    }
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    await ctx.addInitScript(RECORD);
    const page = await ctx.newPage();

    // 1. login -> Home: name, Enter, Tab, a tap on the card, How to play and back. No transition.
    await page.goto(base, { waitUntil: 'domcontentloaded' });
    await page.locator('#pe-view-main').waitFor({ state: 'visible', timeout: 15_000 });
    await page.fill('#pe-nickname', 'Tester');
    await page.press('#pe-nickname', 'Enter');
    await page.focus('#pe-nickname');
    await page.keyboard.press('Tab');
    await page.click('#pe-title');
    await page.click('#pe-how-to-play');
    await page.locator('#pe-view-howto').waitFor({ state: 'visible' });
    await page.click('#pe-howto-back');
    await page.locator('#pe-view-main').waitFor({ state: 'visible' });
    await page.waitForTimeout(3000); // longer than the 2500 ms transition
    assert.deepEqual(await transitions(page), [], 'login -> Home started the login-lobby transition');
    assert.equal(await cineShown(page), false, 'login -> Home showed a cinematic');
    assert.equal(await page.locator('#pe-lobby').isVisible(), false, 'login -> Home opened a lobby');

    // 2. Join / Play again rules (Join needs a server offline, so check the rule itself).
    const rules = await page.evaluate(async () => {
      const url = '/src/home/HomeScreen.ts';
      const m = await import(/* @vite-ignore */ url);
      return [
        m.playsLoginLobby('create', true, true), m.playsLoginLobby('join', true, true), m.playsLoginLobby('again', false, true),
        m.playsLoginLobby('quiet', true, true), m.playsLoginLobby('create', false, true), m.playsLoginLobby('join', true, false),
        m.playsLoginLobby('again', false, false),
      ];
    });
    assert.deepEqual(rules, [true, true, true, false, false, false, false], 'login-lobby rule: a user Create / Join, or Play again, from Home');

    // 3. Create room -> only the zoom (no door), then the lobby; Start -> the door, then the game.
    await page.click('#pe-create-room');
    await page.waitForFunction(() => (window as unknown as { __peTransitions: string[] }).__peTransitions.includes('login-lobby'), null, { timeout: 2000 });
    await page.locator('#pe-lobby').waitFor({ state: 'visible', timeout: 12_000 });
    await page.waitForTimeout(500);
    assert.deepEqual(await transitions(page), ['login-lobby'], 'entering the lobby: the zoom once, no door scene');
    await page.click('#pe-lobby-start');
    const anyway = page.locator('#pe-lobby-confirm-ok');
    if (await anyway.isVisible({ timeout: 1500 }).catch(() => false)) await anyway.click();
    await page.waitForFunction(() => (window as unknown as { __peTransitions: string[] }).__peTransitions.includes('door-game'), null, { timeout: 15_000 });
    assert.deepEqual(await transitions(page), ['login-lobby', 'door-game'], 'game start: the door opens after the zoom, nothing else');

    await ctx.close();

    // 4. Quit a game back to Home (?debug=waiting, a fresh visit): Home again, no transition.
    const ctx2 = await browser.newContext({ viewport: { width: 390, height: 844 } });
    await ctx2.addInitScript(RECORD);
    const end = await ctx2.newPage();
    await end.goto(`${base}?debug=waiting`, { waitUntil: 'domcontentloaded' });
    await end.locator('#pe-quit').click({ timeout: 15_000 });
    await end.locator('#pe-quit-ok').click({ timeout: 5_000 });
    await end.locator('#pe-view-main').waitFor({ state: 'visible', timeout: 10_000 });
    await end.waitForTimeout(3000);
    assert.deepEqual(await transitions(end), [], 'Quit -> Home started the login-lobby transition');
    assert.equal(await end.locator('#pe-lobby').isVisible(), false, 'Quit -> Home opened a lobby');
    await ctx2.close();
    console.log('  login-lobby trigger Playwright: Home never plays it; Create room = zoom only, Start = door');
  } finally {
    await browser?.close();
    await vite?.close();
  }
}
