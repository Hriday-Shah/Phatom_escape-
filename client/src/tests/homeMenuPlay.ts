/**
 * Offline Playwright: on a first visit (no remembered name) the Home menu is the landing card
 * and every control is on screen and hit-testable (elementFromPoint plus real clicks) at phone
 * portrait, phone landscape, tablet and desktop. Regression for the menu hidden behind the old
 * login card, and (anim-v1) for the menu staying on top during the login-lobby transition.
 * Skips if Chromium is missing.
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser } from 'playwright';
import { createServer, type ViteDevServer } from 'vite';

const here = path.dirname(fileURLToPath(import.meta.url));
const clientRoot = path.resolve(here, '../..');

const SIZES: Array<[string, number, number]> = [
  ['phone portrait', 390, 844], ['phone landscape', 844, 390], ['tablet', 820, 1180], ['desktop', 1440, 900],
];
/**
 * Phone layouts (phone-layout NOTES.md): the castle region no UI may cover. Portrait = the top
 * 340/844 of the screen; landscape = the left column up to 500 px (the panel starts at 516).
 * Laptop / desktop (>= 1024 px) keeps the old layout, so it has no castle region.
 */
function castleRect(width: number, height: number): { x: number; y: number; w: number; h: number } | null {
  if (width >= 1024) return null;
  if (height >= width) return { x: 0, y: 0, w: width, h: Math.floor((height * 340) / 844) };
  return { x: 0, y: 0, w: width - 344, h: height };
}
const LOBBY_CONTROLS = ['pe-lobby-code', 'pe-lobby-start', 'pe-lobby-leave'];
const CONTROLS = ['pe-title', 'pe-nickname', 'pe-create-room', 'pe-room-code', 'pe-join-room', 'pe-how-to-play', 'pe-story', 'pe-sound-toggle'];

function isMissingBrowser(err: unknown): boolean {
  const msg = String((err as Error)?.message ?? err);
  return /Executable doesn't exist|browserType\.launch/i.test(msg);
}

export async function runHomeMenuPlay(): Promise<void> {
  let vite: ViteDevServer | undefined;
  let browser: Browser | undefined;
  try {
    vite = await createServer({
      root: clientRoot,
      configFile: path.join(clientRoot, 'vite.config.ts'),
      server: { host: '127.0.0.1', port: 4189, strictPort: false, open: false },
    });
    await vite.listen();
    const addr = vite.httpServer?.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;
    try {
      browser = await chromium.launch({ args: ['--no-sandbox', '--disable-dev-shm-usage'] });
    } catch (err) {
      if (isMissingBrowser(err)) { console.log('  home-menu Playwright: skipped (Chromium not installed)'); return; }
      throw err;
    }
    for (const [label, width, height] of SIZES) {
      const ctx = await browser.newContext({ viewport: { width, height } });
      const page = await ctx.newPage();
      await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'domcontentloaded' });
      await page.locator('#pe-view-main').waitFor({ state: 'visible', timeout: 15_000 });
      const hitMisses = (): Promise<string[]> => page.evaluate((ids: string[]) => ids.filter((id) => {
        const el = document.getElementById(id);
        if (!el) return true;
        const r = el.getBoundingClientRect();
        if (r.top < 0 || r.left < 0 || r.bottom > innerHeight + 0.5 || r.right > innerWidth + 0.5) return true;
        const at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return !(at && (at === el || el.contains(at)));
      }), CONTROLS);

      const castle = castleRect(width, height);
      /** Sample points in the castle region that land on UI (anything but the backdrop). */
      const castleCovered = (): Promise<string[]> => page.evaluate((r) => {
        if (!r) return [];
        const hits: string[] = [];
        for (let y = r.y + 4; y < r.y + r.h; y += 16) {
          for (let x = r.x + 4; x < r.x + r.w; x += 16) {
            const at = document.elementFromPoint(x, y) as HTMLElement | null;
            if (at && at.id !== 'pe-haunt' && at.id !== 'pe-home' && at !== document.body && at !== document.documentElement) hits.push(`${x},${y}:${at.id || at.className || at.tagName}`);
          }
        }
        return hits.slice(0, 6);
      }, castle);
      const lobbyMisses = (): Promise<string[]> => page.evaluate((ids: string[]) => ids.filter((id) => {
        const el = document.getElementById(id);
        if (!el) return true;
        const r = el.getBoundingClientRect();
        if (r.width < 1 || r.top < 0 || r.left < 0 || r.bottom > innerHeight + 0.5 || r.right > innerWidth + 0.5) return true;
        const at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return !(at && (at === el || el.contains(at)));
      }), LOBBY_CONTROLS);

      let misses: string[] = await hitMisses();
      let covered = await castleCovered();
      assert.deepEqual(covered, [], `${label}: UI covers the castle region: ${covered.join(' ')}`);
      assert.deepEqual(misses, [], `${label}: menu controls hidden or covered: ${misses.join(', ')}`);
      // Online mode adds the mode line and can show a long rejoin message: still all on screen.
      await page.evaluate(() => {
        document.getElementById('pe-home-message')!.textContent = "Couldn't rejoin the room. It may have expired, or the server hasn't been updated yet. You can try joining with the room code.";
        document.getElementById('pe-online-status')!.textContent = 'Online: Create and Join use real rooms on the game server.';
      });
      misses = await hitMisses();
      assert.deepEqual(misses, [], `${label} (online messages): menu controls hidden or covered: ${misses.join(', ')}`);
      covered = await castleCovered();
      assert.deepEqual(covered, [], `${label} (online messages): UI covers the castle region: ${covered.join(' ')}`);
      await page.evaluate(() => { document.getElementById('pe-home-message')!.textContent = ''; document.getElementById('pe-online-status')!.textContent = ''; });
      const titleClip = await page.evaluate(() => { const t = document.getElementById('pe-title')!; return t.scrollWidth - t.clientWidth; });
      assert.ok(titleClip <= 1, `${label}: title overflows its card by ${titleClip}px`);
      // real clicks: name, How to play and back, then Create room opens the lobby
      await page.locator('#pe-nickname').fill('Tester');
      await page.locator('#pe-how-to-play').click();
      await page.locator('#pe-howto-back').click();
      await page.locator('#pe-create-room').click();
      // anim-v1: login-lobby plays in the z-0 login art BELOW the menu; mid-transition the menu is
      // still on top and every control hit-tests (and the z-80 cinematic overlay is not up).
      await page.waitForTimeout(1000);
      const midCine = await page.evaluate(() => { const c = document.getElementById('pe-cine'); return !!c && !c.hidden; });
      assert.equal(midCine, false, `${label}: login-lobby must not use the z-80 cinematic layer`);
      misses = await hitMisses();
      assert.deepEqual(misses, [], `${label} (during login-lobby): menu controls hidden or covered: ${misses.join(', ')}`);
      await page.locator('#pe-lobby').waitFor({ state: 'visible', timeout: 10_000 });
      await page.waitForTimeout(300);
      misses = await lobbyMisses();
      assert.deepEqual(misses, [], `${label} (lobby): lobby controls hidden or covered: ${misses.join(', ')}`);
      covered = await castleCovered();
      assert.deepEqual(covered, [], `${label} (lobby): the lobby covers the castle region: ${covered.join(' ')}`);
      await ctx.close();
    }
    console.log('  home-menu Playwright: menu + lobby clickable at portrait, landscape, tablet and desktop; castle uncovered on phones');
  } finally {
    await browser?.close();
    await vite?.close();
  }
}
