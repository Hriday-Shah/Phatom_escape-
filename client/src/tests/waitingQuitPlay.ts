/**
 * Offline Playwright: Quit stays clickable above the waiting screen, and
 * Quit then Leave returns to Home. Skips if Chromium is missing.
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright';
import { createServer, type ViteDevServer } from 'vite';

const here = path.dirname(fileURLToPath(import.meta.url));
const clientRoot = path.resolve(here, '../..');

async function listenVite(): Promise<{ url: string; close: () => Promise<void> }> {
  const vite: ViteDevServer = await createServer({
    root: clientRoot,
    configFile: path.join(clientRoot, 'vite.config.ts'),
    server: { host: '127.0.0.1', port: 4188, strictPort: false, open: false },
  });
  await vite.listen();
  const addr = vite.httpServer?.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  if (!port) throw new Error('vite did not bind a port for the waiting-quit check');
  return { url: `http://127.0.0.1:${port}`, close: async () => { await vite.close(); } };
}

function isMissingBrowser(err: unknown): boolean {
  const msg = String((err as Error)?.message ?? err);
  return /Executable doesn't exist|browserType\.launch/i.test(msg);
}

async function assertQuitOnTop(page: Page, label: string): Promise<void> {
  const hit = await page.evaluate(() => {
    const quit = document.getElementById('pe-quit');
    const waiting = document.getElementById('pe-waiting');
    if (!quit || quit.hidden) return { ok: false, reason: 'quit hidden' };
    if (!waiting || waiting.hidden) return { ok: false, reason: 'waiting hidden' };
    const qz = Number.parseInt(getComputedStyle(quit).zIndex, 10);
    const wz = Number.parseInt(getComputedStyle(waiting).zIndex, 10);
    const ez = Number.parseInt(getComputedStyle(document.getElementById('pe-escape')!).zIndex, 10);
    const cz = Number.parseInt(getComputedStyle(document.getElementById('pe-cine')!).zIndex, 10);
    const r = quit.getBoundingClientRect();
    const inView = r.width >= 48 && r.height >= 48
      && r.left >= 0 && r.top >= 0
      && r.right <= window.innerWidth + 0.5 && r.bottom <= window.innerHeight + 0.5;
    const el = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    const onQuit = !!el && !!el.closest('#pe-quit');
    return {
      ok: onQuit && qz > wz && qz < ez && qz < cz && inView,
      qz, wz, ez, cz, inView, onQuit, hit: el ? (el.id || el.tagName) : null,
    };
  });
  assert.equal(hit.ok, true, `${label}: Quit should sit above waiting and under the end card/cine, and elementFromPoint at its centre should be Quit (${JSON.stringify(hit)})`);
}

export async function runWaitingQuitPlay(): Promise<void> {
  let vite: { url: string; close: () => Promise<void> } | undefined;
  let browser: Browser | undefined;
  try {
    vite = await listenVite();
    try {
      browser = await chromium.launch({ args: ['--no-sandbox', '--disable-dev-shm-usage'] });
    } catch (err) {
      if (isMissingBrowser(err)) {
        console.log('  waiting-quit Playwright: skipped (Chromium not installed)');
        return;
      }
      throw err;
    }

    for (const vp of [
      { name: '390x844', width: 390, height: 844 },
      { name: '844x390', width: 844, height: 390 },
    ] as const) {
      const page = await browser.newPage({ viewport: { width: vp.width, height: vp.height } });
      await page.goto(`${vite.url}/?debug=waiting`, { waitUntil: 'domcontentloaded' });
      await page.locator('#pe-waiting').waitFor({ state: 'visible', timeout: 15_000 });
      await page.locator('#pe-quit').waitFor({ state: 'visible', timeout: 15_000 });
      await assertQuitOnTop(page, vp.name);
      await page.close();
    }

    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    await page.goto(`${vite.url}/?debug=waiting`, { waitUntil: 'domcontentloaded' });
    await page.locator('#pe-waiting').waitFor({ state: 'visible', timeout: 15_000 });
    await page.locator('#pe-quit').waitFor({ state: 'visible', timeout: 15_000 });
    await assertQuitOnTop(page, 'leave path');
    await page.locator('#pe-quit').click();
    await page.locator('#pe-quit-confirm').waitFor({ state: 'visible', timeout: 5_000 });
    const confirmOpen = await page.evaluate(() => {
      const d = document.getElementById('pe-quit-confirm') as HTMLDialogElement | null;
      return !!d?.open;
    });
    assert.equal(confirmOpen, true, 'Leave confirm should open as a modal dialog above Quit');
    await page.locator('#pe-quit-ok').click();
    await page.locator('#pe-home').waitFor({ state: 'visible', timeout: 10_000 });
    await page.locator('#pe-view-main').waitFor({ state: 'visible', timeout: 10_000 });
    const after = await page.evaluate(() => ({
      waitingHidden: !!document.getElementById('pe-waiting')?.hidden,
      quitHidden: !!document.getElementById('pe-quit')?.hidden,
      homeShown: !document.getElementById('pe-home')?.hidden,
    }));
    assert.equal(after.waitingHidden, true, 'waiting should hide after Leave');
    assert.equal(after.quitHidden, true, 'Quit should hide after Leave');
    assert.equal(after.homeShown, true, 'Home should show after Leave');
    await page.close();

    console.log('  waiting-quit Playwright: Quit above waiting, Leave returns Home ok');
  } finally {
    await browser?.close();
    await vite?.close();
  }
}
