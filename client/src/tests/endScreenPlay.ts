/**
 * Offline Playwright check of the real end card via ?debug=end=escaped|phantom.
 * Starts a short-lived Vite dev server; does not touch the QA :2568 process.
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright';
import { createServer, type ViteDevServer } from 'vite';

const here = path.dirname(fileURLToPath(import.meta.url));
const clientRoot = path.resolve(here, '../..');
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

const VIEWPORTS = [
  { width: 390, height: 844, name: '390x844' },
  { width: 844, height: 390, name: '844x390' },
  { width: 768, height: 1024, name: '768x1024' },
  { width: 1024, height: 768, name: '1024x768' },
  { width: 1366, height: 768, name: '1366x768' },
  { width: 1440, height: 900, name: '1440x900' },
] as const;

async function listenVite(): Promise<{ url: string; close: () => Promise<void> }> {
  const vite: ViteDevServer = await createServer({
    root: clientRoot,
    configFile: path.join(clientRoot, 'vite.config.ts'),
    server: { host: '127.0.0.1', port: 4179, strictPort: false, open: false },
  });
  await vite.listen();
  const addr = vite.httpServer?.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  if (!port) throw new Error('vite did not bind a port for the end-card check');
  return { url: `http://127.0.0.1:${port}`, close: async () => { await vite.close(); } };
}

async function assertNoOverflow(page: Page, label: string): Promise<void> {
  const box = await page.evaluate(() => {
    const root = document.getElementById('pe-escape');
    const r = root?.getBoundingClientRect();
    return {
      innerW: window.innerWidth,
      innerH: window.innerHeight,
      scrollW: document.documentElement.scrollWidth,
      scrollH: document.documentElement.scrollHeight,
      rootW: r?.width ?? 0,
      rootH: r?.height ?? 0,
      overflow: root ? getComputedStyle(root).overflow : '',
    };
  });
  assert.ok(box.scrollW <= box.innerW + 1, `${label} horizontal overflow: scroll ${box.scrollW} > ${box.innerW}`);
  assert.ok(box.scrollH <= box.innerH + 1, `${label} vertical overflow: scroll ${box.scrollH} > ${box.innerH}`);
  assert.ok(box.rootW <= box.innerW + 1, `${label} end root wider than viewport`);
  assert.ok(box.rootH <= box.innerH + 1, `${label} end root taller than viewport`);
}

async function assertButtonsReachable(page: Page, label: string): Promise<void> {
  for (const id of ['pe-escape-again', 'pe-escape-home']) {
    const btn = page.locator(`#${id}`);
    await assert.doesNotReject(btn.waitFor({ state: 'visible', timeout: 3000 }), `${label} ${id} not visible`);
    const box = await btn.boundingBox();
    assert.ok(box, `${label} ${id} has no box`);
    const vp = page.viewportSize()!;
    assert.ok(box!.x >= -1 && box!.y >= -1, `${label} ${id} starts off-screen ${JSON.stringify(box)}`);
    assert.ok(box!.x + box!.width <= vp.width + 1, `${label} ${id} overflows x`);
    assert.ok(box!.y + box!.height <= vp.height + 1, `${label} ${id} overflows y`);
    assert.equal(await btn.isEnabled(), true, `${label} ${id} disabled`);
  }
}

async function openEnd(page: Page, base: string, result: 'escaped' | 'phantom'): Promise<void> {
  await page.goto(`${base}/?debug=end=${result}`, { waitUntil: 'domcontentloaded' });
  const root = page.locator('#pe-escape');
  await root.waitFor({ state: 'visible', timeout: 15_000 });
  assert.equal(await root.getAttribute('data-result'), result);
  assert.equal(await root.getAttribute('data-avatars'), '1');
  const title = (await page.locator('#pe-escape-title').textContent())?.trim() ?? '';
  assert.ok(title.length > 0, 'end title is empty');
  if (result === 'escaped') assert.match(title, /escap/i);
  else assert.match(title, /Phantom|Time is up/i);
  const canvas = page.locator('#pe-escape-stage');
  await canvas.waitFor({ state: 'attached' });
}

async function skipEnd(page: Page): Promise<void> {
  const box = await page.locator('#pe-escape-stage').boundingBox();
  if (box && box.width > 8 && box.height > 8) {
    await page.mouse.click(box.x + box.width / 2, box.y + Math.min(12, box.height / 4));
    return;
  }
  await skipEnd(page);
}

async function assertEndCardGone(page: Page, label: string): Promise<void> {
  const d = await page.evaluate(() => {
    const root = document.getElementById('pe-escape');
    const mid = document.elementFromPoint(Math.floor(window.innerWidth / 2), Math.floor(window.innerHeight / 2));
    return {
      hidden: root?.hidden ?? true,
      display: root ? getComputedStyle(root).display : 'none',
      result: root?.dataset.result ?? '',
      anim: !!root?.classList.contains('pe-escape-anim'),
      mid: mid && mid.closest('#pe-escape') ? 'pe-escape' : (mid?.id || mid?.tagName || ''),
    };
  });
  assert.equal(d.hidden, true, `${label}: #pe-escape is not hidden`);
  assert.equal(d.display, 'none', `${label}: #pe-escape display is ${d.display}`);
  assert.equal(d.result, '', `${label}: leftover data-result=${d.result}`);
  assert.equal(d.anim, false, `${label}: pe-escape-anim still on`);
  assert.notEqual(d.mid, 'pe-escape', `${label}: elementFromPoint is still the end card`);
}

async function assertNoDoorOverlap(page: Page, label: string): Promise<void> {
  const hit = await page.evaluate(() => {
    const canvas = document.getElementById('pe-escape-stage') as HTMLCanvasElement | null;
    const panel = document.getElementById('pe-escape-panel');
    const p = panel?.getBoundingClientRect();
    if (!canvas || !p) return { ok: false as const, reason: 'missing-rect' as const };
    return {
      cw: canvas.clientWidth,
      ch: canvas.clientHeight,
      box: { left: canvas.getBoundingClientRect().left, top: canvas.getBoundingClientRect().top },
      panel: { left: p.left, top: p.top, right: p.right, bottom: p.bottom, w: p.width, h: p.height },
    };
  });
  if (!hit || !('cw' in hit)) {
    assert.fail(`${label}: result card or stage missing`);
  }
  const measured = hit as {
    cw: number; ch: number; box: { left: number; top: number };
    panel: { left: number; top: number; right: number; bottom: number; w: number; h: number };
  };
  const { endDoorPageRectFromBox } = await import('../fx/endings.ts');
  const door = endDoorPageRectFromBox(measured.cw, measured.ch, measured.box);
  assert.ok(door, `${label}: door rect is null`);
  const panel = measured.panel;
  const overlap = !(panel.right <= door!.x + 0.5 || panel.left >= door!.x + door!.w - 0.5
    || panel.bottom <= door!.y + 0.5 || panel.top >= door!.y + door!.h - 0.5);
  assert.ok(!overlap, `${label}: result card overlaps the mansion doors ${JSON.stringify({
    door: { x: Math.round(door!.x), y: Math.round(door!.y), w: Math.round(door!.w), h: Math.round(door!.h) },
    panel: { x: Math.round(panel.left), y: Math.round(panel.top), w: Math.round(panel.w), h: Math.round(panel.h) },
  })}`);
}

function isMissingBrowser(err: unknown): boolean {
  const msg = String((err as Error)?.message ?? err);
  return /Executable doesn't exist|browserType\.launch/i.test(msg);
}

export async function runEndScreenPlay(): Promise<void> {
  let vite: { url: string; close: () => Promise<void> } | undefined;
  let browser: Browser | undefined;
  try {
    vite = await listenVite();
    try {
      browser = await chromium.launch({ args: ['--no-sandbox', '--disable-dev-shm-usage'] });
    } catch (err) {
      // Pages / CI images may not have Playwright browsers. Unit tests still ran.
      if (isMissingBrowser(err)) {
        console.log('  end-card Playwright: skipped (Chromium not installed)');
        return;
      }
      throw err;
    }

    // Mid-animation: doors / avatars are in flight; a tap jumps to the final state.
    {
      const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
      await openEnd(page, vite.url, 'escaped');
      await wait(700);
      const midFinal = await page.locator('#pe-escape').evaluate((el) => el.classList.contains('is-final'));
      assert.equal(midFinal, false, 'escaped card should still be animating at 700ms');
      await skipEnd(page);
      await page.waitForFunction(() => document.getElementById('pe-escape')?.classList.contains('is-final'), null, { timeout: 3000 });
      await assertButtonsReachable(page, 'escaped skip 390x844');
      await assertNoOverflow(page, 'escaped skip 390x844');
      await page.close();
    }
    {
      const page = await browser.newPage({ viewport: { width: 1366, height: 768 } });
      await openEnd(page, vite.url, 'phantom');
      await wait(800);
      const midFinal = await page.locator('#pe-escape').evaluate((el) => el.classList.contains('is-final'));
      assert.equal(midFinal, false, 'phantom card should still be animating at 800ms');
      await skipEnd(page);
      await page.waitForFunction(() => document.getElementById('pe-escape')?.classList.contains('is-final'), null, { timeout: 3000 });
      await assertButtonsReachable(page, 'phantom skip 1366x768');
      await assertNoOverflow(page, 'phantom skip 1366x768');
      const titleVisible = await page.locator('#pe-escape-title').evaluate((el) => {
        const s = getComputedStyle(el);
        return s.opacity === '1' && s.visibility !== 'hidden';
      });
      assert.equal(titleVisible, true, 'skipped phantom title should be fully visible');
      await page.close();
    }

    // prefers-reduced-motion: static final state, buttons already reachable.
    {
      const page = await browser.newPage({ viewport: { width: 844, height: 390 }, reducedMotion: 'reduce' });
      await openEnd(page, vite.url, 'escaped');
      await page.waitForFunction(() => document.getElementById('pe-escape')?.classList.contains('is-final'), null, { timeout: 3000 });
      await assertButtonsReachable(page, 'reduced 844x390');
      await assertNoOverflow(page, 'reduced 844x390');
      await page.close();
    }

    // Every required viewport, both results, after skip: no overflow, one escaped runner, buttons on screen.
    for (const vp of VIEWPORTS) {
      for (const result of ['escaped', 'phantom'] as const) {
        const page = await browser.newPage({ viewport: { width: vp.width, height: vp.height } });
        await openEnd(page, vite.url, result);
        await skipEnd(page);
        await page.waitForFunction(() => document.getElementById('pe-escape')?.classList.contains('is-final'), null, { timeout: 3000 });
        await assertButtonsReachable(page, `${result} ${vp.name}`);
        await assertNoOverflow(page, `${result} ${vp.name}`);
        assert.equal(await page.locator('#pe-escape').getAttribute('data-avatars'), '1');
        await page.close();
      }
    }

    // Bug 1: Play again and Back to Home must fully remove the end card (DOM clean).
    for (const id of ['pe-escape-again', 'pe-escape-home'] as const) {
      const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
      await openEnd(page, vite.url, 'phantom');
      await skipEnd(page);
      await page.waitForFunction(() => document.getElementById('pe-escape')?.classList.contains('is-final'), null, { timeout: 3000 });
      await page.locator(`#${id}`).click();
      await wait(200);
      await assertEndCardGone(page, id);
      await page.close();
    }
    {
      const page = await browser.newPage({ viewport: { width: 844, height: 390 }, reducedMotion: 'reduce' });
      await openEnd(page, vite.url, 'escaped');
      await page.locator('#pe-escape-again').click();
      await wait(200);
      await assertEndCardGone(page, 'reduced Play again');
      await page.close();
    }
    // Reconnect / rejoin: the same hideEscapeResult that startGame and quitGame call leaves no stale card.
    {
      const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
      await openEnd(page, vite.url, 'escaped');
      await page.evaluate(`(async () => {
        const { hideEscapeResult } = await import('/src/ui/phantomHud.ts');
        hideEscapeResult();
      })()`);
      await assertEndCardGone(page, 'hide as startGame/rejoin');
      await page.evaluate(`(async () => {
        const { showEscapeResult } = await import('/src/ui/phantomHud.ts');
        showEscapeResult('The Phantom wins', 'rejoined an ended room', 'phantom');
      })()`);
      await page.locator('#pe-escape').waitFor({ state: 'visible', timeout: 3000 });
      await page.evaluate(`(async () => {
        const { hideEscapeResult } = await import('/src/ui/phantomHud.ts');
        hideEscapeResult();
      })()`);
      await assertEndCardGone(page, 'leave after rejoin-to-ended');
      await page.close();
    }

    // Bug 6: the result card must not cover the doors (or the rush-out stage) at any listed size.
    for (const vp of VIEWPORTS) {
      const page = await browser.newPage({ viewport: { width: vp.width, height: vp.height } });
      await openEnd(page, vite.url, 'escaped');
      await wait(1200);
      await assertNoDoorOverlap(page, `mid ${vp.name}`);
      await assertButtonsReachable(page, `mid ${vp.name}`);
      await skipEnd(page);
      await page.waitForFunction(() => document.getElementById('pe-escape')?.classList.contains('is-final'), null, { timeout: 3000 });
      await assertNoDoorOverlap(page, `final ${vp.name}`);
      await assertButtonsReachable(page, `final ${vp.name}`);
      await assertNoOverflow(page, `final ${vp.name}`);
      await page.close();
    }

    console.log('  end-card Playwright: skip, cleanup, door clearance, reduced motion, one runner, no overflow ok');
  } finally {
    await browser?.close();
    await vite?.close();
  }
}
