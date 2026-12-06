/**
 * Offline Playwright check that lobby Start and Leave stay reachable.
 * Uses ?lobby=host|player. Starts a short-lived Vite dev server; does not touch :2568.
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright';
import { createServer, type ViteDevServer } from 'vite';

const here = path.dirname(fileURLToPath(import.meta.url));
const clientRoot = path.resolve(here, '../..');

const VIEWPORTS = [
  { width: 390, height: 844, name: '390x844' },
  { width: 844, height: 390, name: '844x390' },
  { width: 768, height: 1024, name: '768x1024' },
  { width: 1024, height: 768, name: '1024x768' },
  { width: 1366, height: 768, name: '1366x768' },
] as const;

async function listenVite(): Promise<{ url: string; close: () => Promise<void> }> {
  const vite: ViteDevServer = await createServer({
    root: clientRoot,
    configFile: path.join(clientRoot, 'vite.config.ts'),
    server: { host: '127.0.0.1', port: 4182, strictPort: false, open: false },
  });
  await vite.listen();
  const addr = vite.httpServer?.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  if (!port) throw new Error('vite did not bind a port for the lobby layout check');
  return { url: `http://127.0.0.1:${port}`, close: async () => { await vite.close(); } };
}

function isMissingBrowser(err: unknown): boolean {
  const msg = String((err as Error)?.message ?? err);
  return /Executable doesn't exist|browserType\.launch/i.test(msg);
}

async function openLobby(page: Page, base: string, role: 'host' | 'player'): Promise<void> {
  await page.goto(`${base}/?lobby=${role}`, { waitUntil: 'domcontentloaded' });
  await page.locator('#pe-lobby').waitFor({ state: 'visible', timeout: 15_000 });
  // Stress long nicknames and the 8-colour picker without covering the footer.
  await page.evaluate(() => {
    for (const el of document.querySelectorAll('.pe-lobby-name')) {
      el.textContent = 'WwWwWwWwWwWwWwWwWwWwWwWw a very long display name that must ellipsis';
    }
  });
}

type ActionHit = { id: string; hidden: boolean; inVp: boolean; covered: boolean; mid: string };

async function actionHits(page: Page): Promise<ActionHit[]> {
  return page.evaluate(() => {
    const vp = { w: window.innerWidth, h: window.innerHeight };
    return ['pe-lobby-start', 'pe-lobby-leave', 'pe-lobby-ready'].map((id) => {
      const el = document.getElementById(id);
      if (!el) return { id, hidden: true, inVp: false, covered: false, mid: '' };
      const st = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      const hidden = el.hidden || st.display === 'none' || st.visibility === 'hidden' || r.width < 1 || r.height < 1;
      if (hidden) return { id, hidden: true, inVp: false, covered: false, mid: '' };
      const inVp = r.x >= -1 && r.y >= -1 && r.right <= vp.w + 1 && r.bottom <= vp.h + 1;
      const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      const covered = !!top && !el.contains(top) && top !== el;
      return { id, hidden: false, inVp, covered, mid: top?.id || top?.tagName || '' };
    });
  });
}

async function assertActionsReachable(page: Page, role: 'host' | 'player', label: string): Promise<void> {
  const hits = await actionHits(page);
  const start = hits.find((h) => h.id === 'pe-lobby-start')!;
  const leave = hits.find((h) => h.id === 'pe-lobby-leave')!;
  const ready = hits.find((h) => h.id === 'pe-lobby-ready')!;
  if (role === 'host') {
    assert.equal(start.hidden, false, `${label}: Start is hidden for the host`);
    assert.equal(start.inVp, true, `${label}: Start is outside the viewport ${JSON.stringify(start)}`);
    assert.equal(start.covered, false, `${label}: Start is covered by ${start.mid}`);
  }
  assert.equal(leave.hidden, false, `${label}: Leave is hidden`);
  assert.equal(leave.inVp, true, `${label}: Leave is outside the viewport ${JSON.stringify(leave)}`);
  assert.equal(leave.covered, false, `${label}: Leave is covered by ${leave.mid}`);
  if (role === 'player') {
    assert.equal(ready.hidden, false, `${label}: Ready is hidden for a non-host`);
    assert.equal(ready.inVp, true, `${label}: Ready is outside the viewport ${JSON.stringify(ready)}`);
    assert.equal(ready.covered, false, `${label}: Ready is covered by ${ready.mid}`);
  }
}

export async function runLobbyLayoutPlay(): Promise<void> {
  let vite: { url: string; close: () => Promise<void> } | undefined;
  let browser: Browser | undefined;
  try {
    vite = await listenVite();
    try {
      browser = await chromium.launch({ args: ['--no-sandbox', '--disable-dev-shm-usage'] });
    } catch (err) {
      if (isMissingBrowser(err)) {
        console.log('  lobby-layout Playwright: skipped (Chromium not installed)');
        return;
      }
      throw err;
    }

    for (const role of ['host', 'player'] as const) {
      for (const vp of VIEWPORTS) {
        const page = await browser.newPage({ viewport: { width: vp.width, height: vp.height } });
        await openLobby(page, vite.url, role);
        await assertActionsReachable(page, role, `${role} ${vp.name} settings closed`);
        await page.locator('#pe-lobby-settings-btn').click();
        await page.locator('#pe-lobby-settings').waitFor({ state: 'visible', timeout: 3000 });
        await assertActionsReachable(page, role, `${role} ${vp.name} settings open`);
        await page.locator('#pe-lobby-settings').evaluate((el) => el.scrollIntoView({ block: 'nearest', inline: 'nearest' }));
        await assertActionsReachable(page, role, `${role} ${vp.name} settings scrolled`);
        const colours = await page.locator('#pe-lobby-colour-grid .pe-colour').count();
        assert.equal(colours, 15, `${role} ${vp.name}: expected 15 colour buttons, got ${colours}`);
        // No dev Skip hiding control and no Hiding time field anywhere; Phantom pick is there.
        assert.equal(await page.locator('#pe-skip-hiding').count(), 0, 'no Skip hiding button in the DOM');
        assert.equal(await page.locator('#pe-set-hiding').count(), 0, 'no Hiding time field');
        assert.equal(await page.getByText('Hiding time').count(), 0, 'no Hiding time label / read-only row');
        if (role === 'host') {
          const opts = await page.locator('#pe-set-phantom-pick option').allTextContents();
          assert.equal(opts[0], 'Random', 'Phantom pick defaults to Random');
          assert.ok(opts.length >= 3, `Phantom pick lists the players (${opts.join(', ')})`);
          assert.equal(await page.locator('#pe-set-phantom-pick').inputValue(), 'random');
        } else {
          const ro = await page.locator('#pe-lobby-settings-readonly').innerText();
          assert.match(ro, /Phantom\s+Random/, 'players see the Phantom pick read-only');
        }
        await page.close();
      }
    }

    // 15-player lobby: list scrolls, Start/Leave stay reachable, Phantom pick lists everyone.
    for (const role of ['host', 'player'] as const) {
      for (const vp of VIEWPORTS.filter((v) => v.name === '390x844' || v.name === '844x390')) {
        const page = await browser.newPage({ viewport: { width: vp.width, height: vp.height } });
        await page.goto(`${vite.url}/?lobby=${role}&seats=15`, { waitUntil: 'domcontentloaded' });
        await page.locator('#pe-lobby').waitFor({ state: 'visible', timeout: 15_000 });
        const n = await page.locator('#pe-lobby-player-list .pe-lobby-player').count();
        assert.equal(n, 15, `${role} ${vp.name} 15-seat lobby has ${n} players`);
        await assertActionsReachable(page, role, `${role} ${vp.name} 15 players settings closed`);
        await page.locator('#pe-lobby-settings-btn').click();
        await page.locator('#pe-lobby-settings').waitFor({ state: 'visible', timeout: 3000 });
        await assertActionsReachable(page, role, `${role} ${vp.name} 15 players settings open`);
        if (role === 'host') {
          const opts = await page.locator('#pe-set-phantom-pick option').allTextContents();
          assert.equal(opts[0], 'Random');
          assert.equal(opts.length, 16, `Phantom pick lists Random + 15 players, got ${opts.length}: ${opts.join(', ')}`);
        }
        const colours = await page.locator('#pe-lobby-colour-grid .pe-colour').count();
        assert.equal(colours, 15, `${role} ${vp.name} 15-seat: colour buttons`);
        await page.close();
      }
    }

    console.log('  lobby-layout Playwright: Start/Leave reachable, settings open/closed, host/player, 5 viewports ok; no Skip hiding / Hiding time, Phantom pick shown; 15-player lobby at 390x844 and 844x390');
  } finally {
    await browser?.close();
    await vite?.close();
  }
}
