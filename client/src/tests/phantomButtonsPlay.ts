/**
 * Phantom hiding tools use the designer's pixel buttons (phantom-buttons SPEC):
 * three 48 CSS px faces at the spec positions under the title (390×844 and
 * 844×390), state art per button, pixel labels below, transparent group, and a
 * tap in each face's centre hits that button. Set PE_SHOTS_DIR to also save
 * screenshots (idle / ready / pressed) there. Skips if Chromium is not installed.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type BrowserContext } from 'playwright';
import { createServer, type ViteDevServer } from 'vite';

const here = path.dirname(fileURLToPath(import.meta.url));
const clientRoot = path.resolve(here, '../..');
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** label, width, height, spec face x positions, spec face y. */
const SIZES: Array<[string, number, number, number[], number]> = [
  ['phone portrait', 390, 844, [16, 76, 136], 526],
  ['phone landscape', 844, 390, [2, 50, 98], 44],
];
const BUTTONS: Array<[string, string]> = [['pe-hide-open', 'choose_item'], ['pe-code-open', 'code'], ['pe-end-hiding', 'end_hiding']];

function isMissingBrowser(err: unknown): boolean {
  const msg = String((err as Error)?.message ?? err);
  return /Executable doesn't exist|browserType\.launch/i.test(msg);
}

async function listenVite(): Promise<{ url: string; close: () => Promise<void> }> {
  const vite: ViteDevServer = await createServer({
    root: clientRoot,
    configFile: path.join(clientRoot, 'vite.config.ts'),
    server: { host: '127.0.0.1', port: 4197, strictPort: false, open: false },
  });
  await vite.listen();
  const addr = vite.httpServer?.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  if (!port) throw new Error('vite did not bind a port for the Phantom buttons check');
  return { url: `http://127.0.0.1:${port}`, close: async () => { await vite.close(); } };
}

async function checkViewport(browser: Browser, url: string, label: string, width: number, height: number, xs: number[], y: number): Promise<void> {
  let ctx: BrowserContext | undefined;
  const shots = process.env.PE_SHOTS_DIR;
  try {
    ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
    const page = await ctx.newPage();
    await page.addInitScript('window.__name = (f) => f;');
    await page.goto(`${url}/?debug=unlock`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => !!(document.getElementById('pe-hide-tools') as HTMLElement | null)?.style.left, null, { timeout: 30_000 });
    await page.evaluate(async () => {
      const hud = await import('/src/ui/phantomHud.ts' as string);
      hud.showPhantomHideControls([]);
      hud.configurePhantomHidingActions({ items: [], codeSet: false, onEnd() {}, onSetCode() {} });
      document.getElementById('pe-hide-tools')!.hidden = false;
    });
    await wait(300);
    const state = await page.evaluate((ids) => {
      const tools = document.getElementById('pe-hide-tools')!;
      const ts = getComputedStyle(tools);
      return {
        bg: ts.backgroundColor, border: ts.borderTopWidth,
        buttons: ids.map(([id]) => {
          const b = document.getElementById(id) as HTMLButtonElement;
          const r = b.getBoundingClientRect();
          const cs = getComputedStyle(b);
          const after = getComputedStyle(b, '::after');
          const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
          const ar = { top: r.bottom + 2, h: parseFloat(after.height) };
          return {
            id, x: r.x, y: r.y, w: r.width, h: r.height, bg: cs.backgroundImage, label: after.backgroundImage,
            labelTop: ar.top, labelH: ar.h, hit: hit === b, name: b.textContent?.trim() ?? '', disabled: b.disabled,
          };
        }),
      };
    }, BUTTONS);
    assert.match(state.bg, /rgba\(0, 0, 0, 0\)|transparent/, `${label}: tools group should be transparent (got ${state.bg})`);
    assert.equal(state.border, '0px', `${label}: tools group has no border card`);
    for (const [i, b] of state.buttons.entries()) {
      const art = BUTTONS[i]![1];
      assert.equal(b.w, 48, `${label} ${b.id}: face 48 wide (got ${b.w})`);
      assert.equal(b.h, 48, `${label} ${b.id}: face 48 tall (got ${b.h})`);
      assert.equal(b.x, xs[i], `${label} ${b.id}: spec x ${xs[i]} (got ${b.x})`);
      assert.equal(b.y, y, `${label} ${b.id}: spec y ${y} (got ${b.y})`);
      const state = b.disabled ? 'disabled' : 'normal';
      assert.ok(b.bg.includes(`phantom_tools/${art}_${state}.png`), `${label} ${b.id}: ${state} art (got ${b.bg})`);
      assert.ok(b.label.includes(`phantom_tools/label_${art}${b.disabled ? '_disabled' : ''}.png`), `${label} ${b.id}: label art (got ${b.label})`);
      assert.ok(b.labelTop + b.labelH <= height, `${label} ${b.id}: label on screen`);
      assert.ok(b.hit, `${label} ${b.id}: a tap in the face centre hits the button`);
      assert.ok(b.name.length > 0, `${label} ${b.id}: keeps its accessible name`);
      const res = await page.request.get(`${url}/assets/ui/phantom_tools/${art}_${state}.png`);
      assert.equal(res.status(), 200, `${label} ${b.id}: art served`);
    }
    if (shots) {
      fs.mkdirSync(shots, { recursive: true });
      await page.screenshot({ path: path.join(shots, `after-idle-${width}x${height}.png`) });
    }
    // End hiding enabled: normal art; pressing Code shows the pressed art.
    await page.evaluate(() => { (document.getElementById('pe-end-hiding') as HTMLButtonElement).disabled = false; });
    await wait(50);
    const endBg = await page.locator('#pe-end-hiding').evaluate((b) => getComputedStyle(b).backgroundImage);
    assert.ok(endBg.includes('end_hiding_normal.png'), `${label}: enabled End hiding uses normal art (got ${endBg})`);
    if (shots) await page.screenshot({ path: path.join(shots, `after-ready-${width}x${height}.png`) });
    const code = state.buttons[1]!;
    await page.mouse.move(code.x + 24, code.y + 24);
    await page.mouse.down();
    await wait(50);
    const pressedBg = await page.locator('#pe-code-open').evaluate((b) => getComputedStyle(b).backgroundImage);
    assert.ok(pressedBg.includes('code_pressed.png'), `${label}: pressed Code uses pressed art (got ${pressedBg})`);
    if (shots) await page.screenshot({ path: path.join(shots, `after-pressed-${width}x${height}.png`) });
    await page.mouse.up();
    console.log(`  ✓ ${label} ${width}x${height}: spec faces at x ${xs.join('/')} y ${y}, state art, labels, hit-tests`);
  } finally {
    await ctx?.close();
  }
}

export async function runPhantomButtonsPlay(): Promise<void> {
  console.log('\n=== PHANTOM BUTTONS (PLAYWRIGHT) ===');
  let vite: { url: string; close: () => Promise<void> } | undefined;
  let browser: Browser | undefined;
  try {
    vite = await listenVite();
    try {
      browser = await chromium.launch({ args: ['--no-sandbox', '--disable-dev-shm-usage'] });
    } catch (err) {
      if (isMissingBrowser(err)) {
        console.log('  Phantom buttons Playwright: skipped (Chromium not installed)');
        return;
      }
      throw err;
    }
    for (const [label, w, h, xs, y] of SIZES) await checkViewport(browser, vite.url, label, w, h, xs, y);
    console.log('✅ PHANTOM BUTTONS PLAY PASSED');
  } finally {
    await browser?.close();
    await vite?.close();
  }
}
