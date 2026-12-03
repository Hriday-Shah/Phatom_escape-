/**
 * Short synthesized SFX. All names are fire-and-forget one-shots. No audio files.
 */
import { engine, midiToHz, noiseBurst, tone } from './engine';

export const SFX_NAMES = [
  'ui', 'click', 'footstep', 'flashlight-on', 'flashlight-off',
  'drawer-open', 'drawer-close', 'door-open', 'door-close',
  'item-take', 'item-drop', 'puzzle', 'code',
  'catch', 'stun', 'countdown', 'phase', 'chime', 'claw',
] as const;
export type SfxName = (typeof SFX_NAMES)[number];

/** Minimum gap in ms between two plays of the same name. Longer for bells. */
export const SFX_GAP_MS: Record<SfxName, number> = {
  ui: 90,
  click: 90,
  footstep: 80,
  'flashlight-on': 80,
  'flashlight-off': 80,
  'drawer-open': 120,
  'drawer-close': 120,
  'door-open': 250,
  'door-close': 250,
  'item-take': 120,
  'item-drop': 120,
  puzzle: 180,
  code: 400,
  catch: 300,
  stun: 250,
  countdown: 700,
  phase: 400,
  chime: 8000,
  claw: 600,
};

const lastPlayedAt = new Map<string, number>();

/** Aliases of the same synthesizer share one gap so two hooks cannot stack. */
export function sfxGapGroup(name: SfxName): string {
  return name === 'click' || name === 'ui' ? 'ui' : name;
}

/** @internal test helper — clears the gap clock. */
export function resetSfxGaps(): void {
  lastPlayedAt.clear();
}

/** True and records the play if `name` is past its gap (shared with aliases). */
export function takeSfxGap(name: SfxName, now: number = typeof performance !== 'undefined' ? performance.now() : Date.now()): boolean {
  const key = sfxGapGroup(name);
  const last = lastPlayedAt.get(key);
  if (last !== undefined && now - last < SFX_GAP_MS[name]) return false;
  lastPlayedAt.set(key, now);
  return true;
}

/** Test hook: fired with the name after a play is accepted. */
export let onSfxPlayed: ((name: SfxName) => void) | null = null;

/** Names the grandfather-clock hush suppresses (chime, and a tick if one is added). */
export const CLOCK_HUSH_NAMES: readonly SfxName[] = ['chime'];

const hushed = new Set<SfxName>();

export function setClockHush(on: boolean): void {
  for (const name of CLOCK_HUSH_NAMES) {
    if (on) hushed.add(name);
    else hushed.delete(name);
  }
}

export function isClockHushed(): boolean {
  return CLOCK_HUSH_NAMES.some((n) => hushed.has(n));
}

export function playSfx(name: SfxName, opts: { rate?: number } = {}): void {
  engine.ensure();
  const ctx = engine.ctx;
  const dest = engine.sfx;
  if (!ctx || !dest || !engine.prefs.sfx || engine.hidden) return;
  if (hushed.has(name)) return;
  const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
  if (!takeSfxGap(name, now)) return;
  onSfxPlayed?.(name);
  if (typeof window !== 'undefined') {
    (window as Window & { __onSfxPlayed?: (n: SfxName) => void }).__onSfxPlayed?.(name);
  }
  const t = ctx.currentTime;
  const rate = opts.rate ?? 1;
  switch (name) {
    case 'ui':
    case 'click':
      tone({ dest, type: 'square', freq: 880 * rate, t, dur: 0.05, vol: 0.08 });
      break;
    case 'footstep':
      noiseBurst(dest, t, 0.06, 0.07 * rate, 200, 900);
      break;
    case 'flashlight-on':
      tone({ dest, type: 'sine', freq: 420, t, dur: 0.12, vol: 0.07, slide: 720 });
      break;
    case 'flashlight-off':
      tone({ dest, type: 'sine', freq: 720, t, dur: 0.1, vol: 0.05, slide: 280 });
      break;
    case 'drawer-open':
      noiseBurst(dest, t, 0.14, 0.1, 400, 1800);
      tone({ dest, type: 'triangle', freq: 180, t, dur: 0.12, vol: 0.05 });
      break;
    case 'drawer-close':
      noiseBurst(dest, t, 0.1, 0.12, 200, 800);
      break;
    case 'door-open':
      tone({ dest, type: 'triangle', freq: 140, t, dur: 0.35, vol: 0.1, slide: 90 });
      noiseBurst(dest, t, 0.3, 0.06, 100, 600);
      break;
    case 'door-close':
      noiseBurst(dest, t, 0.16, 0.14, 80, 400);
      tone({ dest, type: 'sine', freq: 70, t, dur: 0.18, vol: 0.08 });
      break;
    case 'item-take':
      tone({ dest, type: 'square', freq: midiToHz(76), t, dur: 0.08, vol: 0.1 });
      tone({ dest, type: 'square', freq: midiToHz(83), t: t + 0.06, dur: 0.1, vol: 0.08 });
      break;
    case 'item-drop':
      tone({ dest, type: 'triangle', freq: 220, t, dur: 0.12, vol: 0.08, slide: 140 });
      break;
    case 'puzzle':
    case 'code':
      tone({ dest, type: 'square', freq: midiToHz(64), t, dur: 0.07, vol: 0.08 });
      tone({ dest, type: 'square', freq: midiToHz(71), t: t + 0.07, dur: 0.08, vol: 0.08 });
      break;
    case 'catch':
      tone({ dest, type: 'sawtooth', freq: 180, t, dur: 0.4, vol: 0.16, slide: 70 });
      noiseBurst(dest, t, 0.3, 0.12, 80, 500);
      break;
    case 'stun':
      tone({ dest, type: 'square', freq: 90, t, dur: 0.25, vol: 0.14, slide: 40 });
      tone({ dest, type: 'square', freq: 400, t, dur: 0.08, vol: 0.08 });
      break;
    case 'countdown':
      tone({ dest, type: 'square', freq: midiToHz(79), t, dur: 0.08, vol: 0.1 });
      break;
    case 'phase':
      tone({ dest, type: 'triangle', freq: midiToHz(55), t, dur: 0.22, vol: 0.1 });
      tone({ dest, type: 'triangle', freq: midiToHz(62), t: t + 0.1, dur: 0.22, vol: 0.08 });
      break;
    case 'chime':
      tone({ dest, type: 'sine', freq: midiToHz(79), t, dur: 0.6, vol: 0.1 });
      tone({ dest, type: 'sine', freq: midiToHz(84), t: t + 0.05, dur: 0.7, vol: 0.08 });
      break;
    case 'claw':
      // three nails raking down the attic wall: bright hiss bursts with a falling scrape
      for (let i = 0; i < 3; i++) {
        noiseBurst(dest, t + i * 0.045, 0.22, 0.07, 1800 + i * 400, 6500);
      }
      tone({ dest, type: 'sawtooth', freq: 1400, t, dur: 0.28, vol: 0.025, slide: 700 });
      break;
  }
}
