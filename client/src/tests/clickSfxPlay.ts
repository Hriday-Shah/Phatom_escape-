/**
 * Offline Playwright: one click/ui sting per button press on login, home and
 * lobby, and once on end-card (in-game HTML) buttons. Skips if Chromium is missing.
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright';
import { createServer, type ViteDevServer } from 'vite';

const here = path.dirname(fileURLToPath(import.meta.url));
const clientRoot = path.resolve(here, '../..');
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function listenVite(): Promise<{ url: string; close: () => Promise<void> }> {
  const vite: ViteDevServer = await createServer({
    root: clientRoot,
    configFile: path.join(clientRoot, 'vite.config.ts'),
    server: { host: '127.0.0.1', port: 4187, strictPort: false, open: false },
  });
  await vite.listen();
  const addr = vite.httpServer?.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  if (!port) throw new Error('vite did not bind a port for the click-sfx check');
  return { url: `http://127.0.0.1:${port}`, close: async () => { await vite.close(); } };
}

function isMissingBrowser(err: unknown): boolean {
  const msg = String((err as Error)?.message ?? err);
  return /Executable doesn't exist|browserType\.launch/i.test(msg);
}

async function hookSfx(page: Page): Promise<void> {
  await page.evaluate(`(async () => {
    window.__sfx = [];
    window.__onSfxPlayed = (name) => { window.__sfx.push({ name, at: performance.now() }); };
    const { unlockAudio, bindAudioDirector } = await import('/src/audio/director.ts');
    bindAudioDirector();
    await unlockAudio();
  })()`);
}

async function clickTones(page: Page, label: string, click: () => Promise<void>): Promise<void> {
  await page.evaluate(() => { (window as unknown as { __sfx: unknown[] }).__sfx = []; });
  await click();
  await wait(40);
  const plays = await page.evaluate(() => (window as unknown as { __sfx: { name: string; at: number }[] }).__sfx || []);
  const clicks = plays.filter((p) => p.name === 'click' || p.name === 'ui');
  assert.equal(clicks.length, 1, `${label}: expected 1 click/ui sting, got ${clicks.length} (${JSON.stringify(plays)})`);
  await wait(100); // past the 90ms shared gap before the next press
}

export async function runClickSfxPlay(): Promise<void> {
  let vite: { url: string; close: () => Promise<void> } | undefined;
  let browser: Browser | undefined;
  try {
    vite = await listenVite();
    try {
      browser = await chromium.launch({ args: ['--no-sandbox', '--disable-dev-shm-usage'] });
    } catch (err) {
      if (isMissingBrowser(err)) {
        console.log('  click-sfx Playwright: skipped (Chromium not installed)');
        return;
      }
      throw err;
    }

    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    await page.goto(`${vite.url}/`, { waitUntil: 'domcontentloaded' });
    await page.locator('#pe-enter-home').waitFor({ state: 'visible', timeout: 15_000 });
    await hookSfx(page);

    // Login
    await clickTones(page, 'login Enter the house', () => page.locator('#pe-enter-home').click());

    // Home
    await page.locator('#pe-create-room').waitFor({ state: 'visible' });
    await clickTones(page, 'home How to play', () => page.locator('#pe-how-to-play').click());
    await page.locator('#pe-howto-back').waitFor({ state: 'visible' });
    await clickTones(page, 'home How-to Back', () => page.locator('#pe-howto-back').click());
    await clickTones(page, 'home Story', () => page.locator('#pe-story').click());
    await clickTones(page, 'home Story Back', () => page.locator('#pe-story-back').click());

    // Lobby (Create room also lives on home, then lobby buttons)
    await clickTones(page, 'home Create room', () => page.locator('#pe-create-room').click());
    await page.locator('#pe-lobby').waitFor({ state: 'visible', timeout: 10_000 });
    await hookSfx(page); // lobby may have reloaded audio modules? same page, hook still set
    await clickTones(page, 'lobby Settings', () => page.locator('#pe-lobby-settings-btn').click());
    await clickTones(page, 'lobby Settings again', () => page.locator('#pe-lobby-settings-btn').click());
    await clickTones(page, 'lobby Leave', () => page.locator('#pe-lobby-leave').click());

    // End-card / in-game HTML buttons: not inside #pe-home, only the director hook.
    await page.goto(`${vite.url}/?debug=end=escaped`, { waitUntil: 'domcontentloaded' });
    await page.locator('#pe-escape').waitFor({ state: 'visible', timeout: 15_000 });
    await hookSfx(page);
    await wait(200);
    await clickTones(page, 'end-card Play again', () => page.locator('#pe-escape-again').click());

    await page.goto(`${vite.url}/?debug=end=phantom`, { waitUntil: 'domcontentloaded' });
    await page.locator('#pe-escape').waitFor({ state: 'visible', timeout: 15_000 });
    await hookSfx(page);
    await wait(200);
    await clickTones(page, 'end-card Back to Home', () => page.locator('#pe-escape-home').click());

    // A leftover in-game HTML control (Quit confirm is not under #pe-home).
    await page.goto(`${vite.url}/`, { waitUntil: 'domcontentloaded' });
    await page.locator('#pe-enter-home').waitFor({ state: 'visible', timeout: 15_000 });
    await hookSfx(page);
    await page.evaluate(() => {
      const btn = document.getElementById('pe-quit-ok');
      if (!btn) throw new Error('pe-quit-ok missing');
      const dlg = document.getElementById('pe-quit-confirm') as HTMLDialogElement | null;
      dlg?.showModal();
    });
    await clickTones(page, 'in-game Leave (quit confirm)', () => page.locator('#pe-quit-ok').click());

    await page.close();
    console.log('  click-sfx Playwright: login, home, lobby and in-game buttons play once');
  } finally {
    await browser?.close();
    await vite?.close();
  }
}
