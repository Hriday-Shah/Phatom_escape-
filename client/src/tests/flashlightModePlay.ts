/**
 * Visual check: lobby Flashlight mode / Slower Phantom / Original settings
 * (host vs non-host), and survivor lighting with Flashlight mode off and on.
 * 390×844 and 844×390. Skips if Chromium is not installed. Screenshots are
 * written to /workspace/pe-shots/lighting-flashlight/ (not committed).
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright';
import { createServer, type ViteDevServer } from 'vite';

const here = path.dirname(fileURLToPath(import.meta.url));
const clientRoot = path.resolve(here, '../..');
const SHOT_DIR = '/workspace/pe-shots/lighting-flashlight';
const VIEWPORTS = [
  { width: 390, height: 844, name: '390x844' },
  { width: 844, height: 390, name: '844x390' },
] as const;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

function isMissingBrowser(err: unknown): boolean {
  const msg = String((err as Error)?.message ?? err);
  return /Executable doesn't exist|browserType\.launch/i.test(msg);
}

async function listenVite(): Promise<{ url: string; close: () => Promise<void> }> {
  const vite: ViteDevServer = await createServer({
    root: clientRoot,
    configFile: path.join(clientRoot, 'vite.config.ts'),
    server: { host: '127.0.0.1', port: 4196, strictPort: false, open: false },
  });
  await vite.listen();
  const addr = vite.httpServer?.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  if (!port) throw new Error('vite did not bind a port for the flashlight-mode check');
  return { url: `http://127.0.0.1:${port}`, close: async () => { await vite.close(); } };
}

async function openLobbySettings(page: Page, base: string, role: 'host' | 'player'): Promise<void> {
  await page.goto(`${base}/?lobby=${role}`, { waitUntil: 'domcontentloaded' });
  await page.locator('#pe-lobby').waitFor({ state: 'visible', timeout: 15_000 });
  const btn = page.locator('#pe-lobby-settings-btn');
  await btn.click();
  await page.locator('#pe-lobby-settings').waitFor({ state: 'visible', timeout: 5_000 });
}

async function shot(page: Page, name: string): Promise<void> {
  fs.mkdirSync(SHOT_DIR, { recursive: true });
  const file = path.join(SHOT_DIR, name);
  await page.screenshot({ path: file, fullPage: true });
  console.log(`  screenshot ${file}`);
}

type LightInfo = { overlay: boolean | null; lightShow: boolean | null; btnHidden: boolean | null };

async function lightInfo(page: Page): Promise<LightInfo> {
  return page.evaluate(() => {
    const g = (window as unknown as { __PE_GAME__?: { scene: { getScene: (k: string) => any } } }).__PE_GAME__;
    const sc = g?.scene?.getScene('GameScene');
    const layer = sc?.lightLayer;
    const rt = layer?.rt;
    const overlay = typeof rt?.visible === 'boolean' ? rt.visible : (typeof layer?.visible === 'boolean' ? layer.visible : null);
    const ui = sc?.uiScene ?? sc?.scene?.get?.('UIScene');
    const lightShow = typeof ui?.lightShow === 'boolean' ? ui.lightShow : null;
    const btn = document.getElementById('pe-flashlight') as HTMLButtonElement | null;
    const btnHidden = btn ? btn.hidden || getComputedStyle(btn).display === 'none' : null;
    return { overlay, lightShow, btnHidden };
  });
}

async function checkLobby(browser: Browser, base: string, width: number, height: number, name: string): Promise<void> {
  const context = await browser.newContext({ viewport: { width, height } });
  const page = await context.newPage();
  try {
    await openLobbySettings(page, base, 'host');
    const flash = page.locator('#pe-set-flashlight');
    const slower = page.locator('#pe-set-slower-phantom');
    const original = page.locator('#pe-set-original');
    await flash.waitFor({ state: 'visible' });
    await slower.waitFor({ state: 'visible' });
    await original.waitFor({ state: 'visible' });
    assert.equal(await flash.inputValue(), 'false', `${name} host: Flashlight mode defaults to Off`);
    assert.equal(await slower.inputValue(), 'true', `${name} host: Slower Phantom defaults to On`);
    await page.evaluate(() => {
      const flashEl = document.getElementById('pe-set-flashlight');
      const scroller = document.querySelector('#pe-home > #pe-lobby') as HTMLElement | null;
      const actions = document.getElementById('pe-lobby-actions');
      if (!flashEl || !scroller) return;
      const label = flashEl.closest('label') ?? flashEl;
      const r = label.getBoundingClientRect();
      const box = scroller.getBoundingClientRect();
      const actionsH = actions?.getBoundingClientRect().height ?? 0;
      // Place the new host toggles in the visible band above the sticky Start/Leave bar.
      scroller.scrollTop += r.top - box.top - 8;
      const original = document.getElementById('pe-set-original');
      if (original) {
        const o = original.getBoundingClientRect();
        const overflow = o.bottom - (box.bottom - actionsH - 8);
        if (overflow > 0) scroller.scrollTop += overflow;
      }
    });
    await wait(100);
    await shot(page, `lobby-host-${name}.png`);
    // Short landscape: scroll the inner settings panel (overflow:auto) so the
    // Original settings button is not clipped, then keep it above sticky Start/Leave.
    await page.evaluate(() => {
      const original = document.getElementById('pe-set-original');
      const panel = document.getElementById('pe-lobby-settings');
      const scroller = document.querySelector('#pe-home > #pe-lobby') as HTMLElement | null;
      const actions = document.getElementById('pe-lobby-actions');
      if (!original) return;
      if (panel) {
        const wrap = document.getElementById('pe-set-original-wrap') ?? original;
        panel.scrollTop += wrap.getBoundingClientRect().top - panel.getBoundingClientRect().top - 6;
      }
      original.scrollIntoView({ block: 'center', inline: 'nearest' });
      if (scroller) {
        const box = scroller.getBoundingClientRect();
        const actionsH = actions?.getBoundingClientRect().height ?? 0;
        const o = original.getBoundingClientRect();
        const overflow = o.bottom - (box.bottom - actionsH - 8);
        if (overflow > 0) scroller.scrollTop += overflow;
      }
    });
    await wait(100);
    await shot(page, `lobby-host-original-${name}.png`);

    await openLobbySettings(page, base, 'player');
    const hostPanel = page.locator('#pe-lobby-host-settings');
    const readonly = page.locator('#pe-lobby-settings-readonly');
    await readonly.waitFor({ state: 'visible' });
    assert.equal(await hostPanel.isVisible(), false, `${name} non-host: host settings hidden`);
    assert.equal(await page.locator('#pe-set-original').isVisible(), false, `${name} non-host: Original settings hidden`);
    const text = (await readonly.innerText()).replace(/\s+/g, ' ');
    assert.match(text, /Flashlight mode\s+Off/i, `${name} non-host: Flashlight mode Off in readonly`);
    assert.match(text, /Slower Phantom \(catching\)\s+On/i, `${name} non-host: Slower Phantom On in readonly`);
    await readonly.scrollIntoViewIfNeeded();
    await shot(page, `lobby-player-${name}.png`);
  } finally {
    await context.close();
  }
}

async function waitForGame(page: Page): Promise<void> {
  await page.waitForFunction(() => !!(window as unknown as { __PE_GAME__?: unknown }).__PE_GAME__, null, { timeout: 20_000 });
  await page.locator('canvas').first().waitFor({ state: 'visible', timeout: 20_000 });
  await wait(500);
}

async function setFlashlightMode(page: Page, on: boolean): Promise<void> {
  await page.evaluate((value) => {
    const g = (window as unknown as { __PE_GAME__?: { registry: { get: (k: string) => unknown; set: (k: string, v: unknown) => void } } }).__PE_GAME__;
    if (!g) throw new Error('__PE_GAME__ missing');
    const cur = (g.registry.get('lobbySettings') as Record<string, unknown> | null) ?? {};
    g.registry.set('lobbySettings', { ...cur, flashlightMode: value });
  }, on);
  await wait(400);
}

async function checkSurvivorView(browser: Browser, base: string, width: number, height: number, name: string): Promise<void> {
  const context = await browser.newContext({ viewport: { width, height } });
  const page = await context.newPage();
  try {
    await page.goto(`${base}/?play`, { waitUntil: 'domcontentloaded' });
    await waitForGame(page);
    const off = await lightInfo(page);
    assert.equal(off.overlay, false, `${name} mode off: darkness overlay hidden`);
    if (off.lightShow !== null) assert.equal(off.lightShow, false, `${name} mode off: Light button hidden`);
    if (off.btnHidden !== null) assert.equal(off.btnHidden, true, `${name} mode off: #pe-flashlight hidden`);
    await shot(page, `survivor-mode-off-${name}.png`);

    await setFlashlightMode(page, true);
    const on = await lightInfo(page);
    assert.equal(on.overlay, true, `${name} mode on: darkness overlay shown (restores old lighting)`);
    if (on.lightShow !== null) assert.equal(on.lightShow, true, `${name} mode on: Light button shown`);
    if (on.btnHidden !== null) assert.equal(on.btnHidden, false, `${name} mode on: #pe-flashlight visible`);
    await shot(page, `survivor-mode-on-${name}.png`);
  } finally {
    await context.close();
  }
}

export async function runFlashlightModePlay(): Promise<void> {
  console.log('\n=== FLASHLIGHT MODE (PLAYWRIGHT) ===');
  let vite: { url: string; close: () => Promise<void> } | undefined;
  let browser: Browser | undefined;
  try {
    vite = await listenVite();
    try {
      browser = await chromium.launch({ args: ['--no-sandbox', '--disable-dev-shm-usage'] });
    } catch (err) {
      if (isMissingBrowser(err)) {
        console.log('  flashlight-mode Playwright: skipped (Chromium not installed)');
        return;
      }
      throw err;
    }
    fs.mkdirSync(SHOT_DIR, { recursive: true });
    for (const vp of VIEWPORTS) {
      await checkLobby(browser, vite.url, vp.width, vp.height, vp.name);
      await checkSurvivorView(browser, vite.url, vp.width, vp.height, vp.name);
    }
    console.log('✅ FLASHLIGHT MODE PLAY PASSED');
  } finally {
    await browser?.close();
    await vite?.close();
  }
}
