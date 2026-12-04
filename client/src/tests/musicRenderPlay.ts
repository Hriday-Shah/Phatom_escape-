/**
 * Offline Playwright: renders each music context with an OfflineAudioContext (via the vite
 * dev server) and checks peaks stay under the cap, the render is audible, a muted bus is
 * silent, and the live scheduler stops on Sound Off, a hidden tab and scene end.
 * Skips if Chromium is missing.
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser } from 'playwright';
import { createServer, type ViteDevServer } from 'vite';

const here = path.dirname(fileURLToPath(import.meta.url));
const clientRoot = path.resolve(here, '../..');

function isMissingBrowser(err: unknown): boolean {
  const msg = String((err as Error)?.message ?? err);
  return /Executable doesn't exist|browserType\.launch/i.test(msg);
}

export async function runMusicRenderPlay(): Promise<void> {
  let vite: ViteDevServer | undefined;
  let browser: Browser | undefined;
  try {
    vite = await createServer({
      root: clientRoot,
      configFile: path.join(clientRoot, 'vite.config.ts'),
      server: { host: '127.0.0.1', port: 4193, strictPort: false, open: false },
    });
    await vite.listen();
    const addr = vite.httpServer?.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;
    try {
      browser = await chromium.launch({ args: ['--no-sandbox', '--disable-dev-shm-usage', '--autoplay-policy=no-user-gesture-required'] });
    } catch (err) {
      if (isMissingBrowser(err)) { console.log('  music render Playwright: skipped (Chromium not installed)'); return; }
      throw err;
    }
    const page = await browser.newPage();
    // tsx/esbuild keepNames wraps named arrows in __name(); give the page a no-op for it.
    await page.addInitScript('window.__name = (f) => f;');
    await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'domcontentloaded' });

    const stats = await page.evaluate(async () => {
      const m = await import('/src/audio/score.ts' as string);
      const measure = (b: AudioBuffer) => {
        let peak = 0, sum = 0, n = 0, bad = 0;
        for (let c = 0; c < b.numberOfChannels; c++) for (const v of b.getChannelData(c)) {
          if (!Number.isFinite(v)) bad++;
          peak = Math.max(peak, Math.abs(v)); sum += v * v; n++;
        }
        return { peak, rmsDb: 20 * Math.log10(Math.sqrt(sum / n) || 1e-12), bad };
      };
      const out: Record<string, { peak: number; rmsDb: number; bad: number }> = {};
      out.menu = measure(await m.renderScoreOffline('menu', 0, 20, { seed: 5 }));
      out.dread = measure(await m.renderScoreOffline('game', 0.3, 30, { seed: 5 }));
      out.panic = measure(await m.renderScoreOffline('game', 1, 30, { seed: 5 }));
      // Dread with the music-box melody (designer melody SPEC preview: seed 103, fear 0.25, 70 s).
      out.melody = measure(await m.renderScoreOffline('game', 0.25, 70, { seed: 103 }));
      out.muted = measure(await m.renderScoreOffline('game', 1, 10, { seed: 5, muted: true }));
      return { out, cap: m.MUSIC_OUTPUT_PEAK as number };
    });
    for (const k of ['menu', 'dread', 'panic', 'melody'] as const) {
      const s = stats.out[k];
      assert.equal(s.bad, 0, `${k}: no NaN/inf samples`);
      assert.ok(s.peak <= stats.cap + 0.005, `${k}: peak ${s.peak.toFixed(3)} <= cap ${stats.cap}`);
      assert.ok(s.rmsDb > -50, `${k}: audible (${s.rmsDb.toFixed(1)} dBFS)`);
    }
    assert.ok(stats.out.menu.rmsDb < stats.out.dread.rmsDb && stats.out.dread.rmsDb < stats.out.panic.rmsDb, 'menu < dread < panic loudness');
    assert.equal(stats.out.muted.peak, 0, 'muted bus is silent');

    const live = await page.evaluate(async () => {
      const d = await import('/src/audio/director.ts' as string);
      const { music } = await import('/src/audio/music.ts' as string);
      const { engine } = await import('/src/audio/engine.ts' as string);
      await d.unlockAudio();
      const r: Record<string, boolean> = {};
      d.updateAudioPrefs({ music: true });
      d.setAudioMode('game'); r.game = music.isRunning();
      d.setFearLevel(1);
      d.updateAudioPrefs({ music: false }); r.muted = music.isRunning();
      d.updateAudioPrefs({ music: true }); r.unmuted = music.isRunning();
      engine.hidden = true; music.refresh(); r.hidden = music.isRunning();
      engine.hidden = false; music.refresh(); r.shown = music.isRunning();
      d.setAudioMode('menu'); r.menu = music.isRunning() && music.currentBed === 'menu';
      d.setAudioMode('ended'); r.ended = music.isRunning();
      return r;
    });
    assert.deepEqual(live, { game: true, muted: false, unmuted: true, hidden: false, shown: true, menu: true, ended: false }, 'scheduler follows bed/mute/visibility');
    const f = (k: string) => `${stats.out[k].rmsDb.toFixed(0)}`;
    console.log(`  music render Playwright: peaks <= ${stats.cap} (menu ${f('menu')} / dread ${f('dread')} / dread+melody ${f('melody')} / panic ${f('panic')} dBFS rms), mute silent, scheduler stops on mute/hidden/end`);
  } finally {
    await browser?.close();
    await vite?.close();
  }
}
