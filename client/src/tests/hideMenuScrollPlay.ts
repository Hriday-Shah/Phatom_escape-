/**
 * The Phantom choose-item menu must scroll under a real phone touch, then a
 * tap (not a drag) must select the last item. 390×844 and 844×390, hasTouch.
 * Skips if Chromium is not installed.
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import { createServer, type ViteDevServer } from 'vite';

const here = path.dirname(fileURLToPath(import.meta.url));
const clientRoot = path.resolve(here, '../..');
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const SIZES: Array<[string, number, number]> = [
  ['phone portrait', 390, 844],
  ['phone landscape', 844, 390],
];
const SLOT_COUNT = 24;

function isMissingBrowser(err: unknown): boolean {
  const msg = String((err as Error)?.message ?? err);
  return /Executable doesn't exist|browserType\.launch/i.test(msg);
}

async function listenVite(): Promise<{ url: string; close: () => Promise<void> }> {
  const vite: ViteDevServer = await createServer({
    root: clientRoot,
    configFile: path.join(clientRoot, 'vite.config.ts'),
    server: { host: '127.0.0.1', port: 4193, strictPort: false, open: false },
  });
  await vite.listen();
  const addr = vite.httpServer?.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  if (!port) throw new Error('vite did not bind a port for the hide-menu scroll check');
  return { url: `http://127.0.0.1:${port}`, close: async () => { await vite.close(); } };
}

async function swipe(page: Page, from: { x: number; y: number }, to: { x: number; y: number }, steps = 16): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  const point = (x: number, y: number) => ({ x, y, radiusX: 2, radiusY: 2, force: 1, id: 1 });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point(from.x, from.y)] });
  for (let i = 1; i <= steps; i++) {
    const x = from.x + ((to.x - from.x) * i) / steps;
    const y = from.y + ((to.y - from.y) * i) / steps;
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [point(x, y)] });
    await wait(16);
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await cdp.detach();
}

async function kindsBox(page: Page): Promise<{ x: number; y: number; w: number; h: number; scrollTop: number; scrollHeight: number; clientHeight: number }> {
  return page.locator('#pe-hide-kinds').evaluate((el) => {
    const r = el.getBoundingClientRect();
    return {
      x: r.x, y: r.y, w: r.width, h: r.height,
      scrollTop: el.scrollTop, scrollHeight: el.scrollHeight, clientHeight: el.clientHeight,
    };
  });
}

async function selectedId(page: Page): Promise<string | null> {
  return page.evaluate(() => {
    const hook = (window as unknown as { __PE_HIDE_MENU__?: { selectedId: () => string | null } }).__PE_HIDE_MENU__;
    return hook?.selectedId() ?? null;
  });
}

async function lastItemVisible(page: Page): Promise<boolean> {
  return page.locator('#pe-hide-kinds button[data-slot-id]').last().evaluate((btn, kindsSel) => {
    const kinds = document.querySelector(kindsSel as string);
    if (!kinds) return false;
    const b = btn.getBoundingClientRect();
    const k = kinds.getBoundingClientRect();
    return b.top >= k.top - 1 && b.bottom <= k.bottom + 1;
  }, '#pe-hide-kinds');
}

async function checkViewport(browser: Browser, url: string, label: string, width: number, height: number): Promise<void> {
  let ctx: BrowserContext | undefined;
  try {
    ctx = await browser.newContext({
      viewport: { width, height },
      deviceScaleFactor: 2,
      hasTouch: true,
      isMobile: true,
    });
    const page = await ctx.newPage();
    await page.goto(`${url}/?qa=1`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => !!(window as unknown as { __PE_HIDE_MENU__?: unknown }).__PE_HIDE_MENU__, null, { timeout: 15_000 });

    await page.evaluate((n) => {
      (window as unknown as { __PE_HIDE_MENU__: { openWithSlots: (c: number) => void } }).__PE_HIDE_MENU__.openWithSlots(n);
    }, SLOT_COUNT);

    const menu = page.locator('#pe-hide-menu');
    await menu.waitFor({ state: 'visible' });

    const styles = await page.locator('#pe-hide-kinds').evaluate((el) => {
      const s = getComputedStyle(el);
      return { overflowY: s.overflowY, touchAction: s.touchAction };
    });
    assert.equal(styles.overflowY, 'auto', `${label}: #pe-hide-kinds overflow-y should be auto (got ${styles.overflowY})`);
    assert.match(styles.touchAction, /pan-y/, `${label}: #pe-hide-kinds touch-action should include pan-y (got ${styles.touchAction})`);

    let box = await kindsBox(page);
    assert.ok(box.scrollHeight > box.clientHeight + 8, `${label}: list should overflow (scrollHeight ${box.scrollHeight} vs client ${box.clientHeight})`);
    assert.equal(await selectedId(page), null, `${label}: nothing selected before a gesture`);

    const lastBefore = page.locator('#pe-hide-kinds button[data-slot-id]').last();
    const lastStart = await lastBefore.evaluate((el) => el.getBoundingClientRect().top);
    assert.ok(lastStart > box.y + box.h - 1, `${label}: last item should start below the visible list`);

    const midX = box.x + box.w / 2;
    const inset = Math.max(4, Math.min(12, box.h / 4));
    const fromY = box.y + box.h - inset;
    const toY = box.y + inset;
    assert.ok(fromY > toY + 8, `${label}: list is too short to pan (${box.h}px)`);
    await swipe(page, { x: midX, y: fromY }, { x: midX, y: toY });
    await wait(80);

    box = await kindsBox(page);
    assert.ok(box.scrollTop > 8, `${label}: a touch pan should scroll the list (scrollTop ${box.scrollTop})`);
    assert.equal(await selectedId(page), null, `${label}: a drag scroll must not select an item`);

    let stuck = 0;
    let prevTop = -1;
    for (let i = 0; i < 30 && !(await lastItemVisible(page)); i++) {
      box = await kindsBox(page);
      if (box.scrollTop === prevTop) stuck++;
      else stuck = 0;
      prevTop = box.scrollTop;
      if (stuck >= 2 && box.scrollTop + box.clientHeight >= box.scrollHeight - 2) break;
      const x = box.x + box.w / 2;
      const a = Math.max(4, Math.min(12, box.h / 4));
      await swipe(page, { x, y: box.y + box.h - a }, { x, y: box.y + a });
      await wait(50);
    }
    box = await kindsBox(page);
    assert.equal(
      await lastItemVisible(page),
      true,
      `${label}: last item should be in view after scrolling (scrollTop ${box.scrollTop}, ${box.clientHeight}/${box.scrollHeight})`,
    );
    assert.equal(await selectedId(page), null, `${label}: further pans still must not select`);

    const last = page.locator('#pe-hide-kinds button[data-slot-id]').last();
    const hit = await last.evaluate((el) => {
      const r = el.getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2, id: (el as HTMLButtonElement).dataset.slotId ?? '' };
    });
    await page.touchscreen.tap(hit.x, hit.y);
    await wait(50);
    assert.equal(await selectedId(page), hit.id, `${label}: a tap must select the last item (got ${await selectedId(page)})`);
    const pressed = await last.getAttribute('aria-pressed');
    assert.equal(pressed, 'true', `${label}: last item should be aria-pressed after the tap`);
    console.log(`  ✓ ${label} ${width}x${height}: scrolled, drag did not select, tap selected ${hit.id}`);
  } finally {
    await ctx?.close();
  }
}

export async function runHideMenuScrollPlay(): Promise<void> {
  console.log('\n=== HIDE MENU SCROLL (PLAYWRIGHT TOUCH) ===');
  let vite: { url: string; close: () => Promise<void> } | undefined;
  let browser: Browser | undefined;
  try {
    vite = await listenVite();
    try {
      browser = await chromium.launch({ args: ['--no-sandbox', '--disable-dev-shm-usage'] });
    } catch (err) {
      if (isMissingBrowser(err)) {
        console.log('  hide-menu scroll Playwright: skipped (Chromium not installed)');
        return;
      }
      throw err;
    }
    for (const [label, w, h] of SIZES) {
      await checkViewport(browser, vite.url, label, w, h);
    }
    console.log('✅ HIDE MENU SCROLL PLAY PASSED');
  } finally {
    await browser?.close();
    await vite?.close();
  }
}
