/**
 * Skippable 2–3s mansion cinematics. Never block a server-authoritative timer:
 * callers should fire-and-forget around phase changes. A tap or reduced-motion
 * preference skips or shortens the shot.
 */
import { drawAttic, drawFoyer, WAIT_H, WAIT_W } from './waitingArt';
import { setClockHush } from '../audio/sfx';

export const CINE_MS = 2500;
export const CINE_KINDS = ['door-foyer', 'door-game', 'attic-in', 'attic-out', 'search-start'] as const;
export type CineKind = (typeof CINE_KINDS)[number];

export function cineDurationMs(reduced: boolean, kind: CineKind = 'door-foyer'): number {
  if (!CINE_KINDS.includes(kind)) return CINE_MS;
  return reduced ? 180 : CINE_MS;
}

export function cineProgress(elapsedMs: number, durationMs: number): number {
  if (durationMs <= 0) return 1;
  const u = elapsedMs / durationMs;
  return u <= 0 ? 0 : u >= 1 ? 1 : u;
}

/** Ease in-out cube. */
export function cineEase(u: number): number {
  const t = u <= 0 ? 0 : u >= 1 ? 1 : u;
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

/**
 * search-start timing, in linear progress 0–1 of the shot.
 * Sconces dim one by one (left, then right) before the overhead rise.
 */
export const SEARCH_START = {
  sconceCount: 2,
  /** Delay between the start of each sconce's dim. */
  sconceStagger: 0.36,
  /** How long one sconce takes to go dark. */
  sconceDimDur: 0.18,
  /** Overhead rise begins after both lamps have dimmed. */
  riseAt: 0.58,
} as const;

/** 0–1 how far sconce `id` (0 = left, 1 = right) has dimmed at progress `u`. */
export function sconceDimProgress(u: number, id: number): number {
  const start = id * SEARCH_START.sconceStagger;
  const end = start + SEARCH_START.sconceDimDur;
  if (u <= start) return 0;
  if (u >= end) return 1;
  return cineEase((u - start) / (end - start));
}

let running: { skip: () => void; done: Promise<void> } | null = null;

function prefersReduced(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function ensureOverlay(): HTMLCanvasElement {
  let el = document.getElementById('pe-cine') as HTMLCanvasElement | null;
  if (!el) {
    el = document.createElement('canvas');
    el.id = 'pe-cine';
    el.setAttribute('aria-hidden', 'true');
    document.body.appendChild(el);
  }
  return el;
}

function size(el: HTMLCanvasElement): void {
  el.width = Math.max(1, window.innerWidth);
  el.height = Math.max(1, window.innerHeight);
}

/** Tiny in-code front-door facade used by the door cinematics. */
function drawDoorScene(ctx: CanvasRenderingContext2D, w: number, h: number, t: number, open: number, phantomIn: number): void {
  ctx.fillStyle = '#07080e';
  ctx.fillRect(0, 0, w, h);
  // night sky band
  ctx.fillStyle = '#1a1e38';
  ctx.fillRect(0, h * 0.18, w, h * 0.42);
  ctx.fillStyle = '#f2e6b0';
  ctx.beginPath(); ctx.arc(w * 0.82, h * 0.22, Math.min(w, h) * 0.05, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#163018';
  ctx.fillRect(0, h * 0.58, w, h * 0.42);
  // house
  const hw = Math.min(w * 0.62, h * 0.9);
  const hh = hw * 0.72;
  const hx = (w - hw) / 2;
  const hy = h * 0.28;
  ctx.fillStyle = '#2a2430';
  ctx.fillRect(hx, hy + hh * 0.22, hw, hh * 0.78);
  ctx.fillStyle = '#1a1420';
  ctx.beginPath();
  ctx.moveTo(hx - hw * 0.04, hy + hh * 0.24);
  ctx.lineTo(hx + hw / 2, hy);
  ctx.lineTo(hx + hw + hw * 0.04, hy + hh * 0.24);
  ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#f0d878';
  ctx.fillRect(hx + hw * 0.16, hy + hh * 0.4, hw * 0.12, hw * 0.1);
  ctx.fillRect(hx + hw * 0.72, hy + hh * 0.4, hw * 0.12, hw * 0.1);
  // door frame
  const dw = hw * 0.16, dh = hh * 0.36;
  const dx = hx + hw * 0.42, dy = hy + hh - dh;
  ctx.fillStyle = '#1a120e';
  ctx.fillRect(dx - 3, dy - 3, dw + 6, dh + 3);
  // swinging door (hinged left)
  const ang = open * 1.15;
  ctx.save();
  ctx.translate(dx, dy + dh);
  ctx.transform(Math.cos(ang), 0, 0, 1, 0, 0);
  ctx.fillStyle = '#4a2e18';
  ctx.fillRect(0, -dh, dw, dh);
  ctx.fillStyle = '#c9a227';
  ctx.fillRect(dw * 0.7, -dh * 0.5, 3, 3);
  ctx.restore();
  // dark interior as the door opens
  if (open > 0.05) {
    ctx.fillStyle = `rgba(8,6,6,${0.4 + open * 0.6})`;
    ctx.fillRect(dx, dy, dw * (0.3 + open * 0.7), dh);
  }
  if (phantomIn > 0) {
    const px = dx + dw * 0.35 + phantomIn * dw * 0.2;
    const py = dy + dh * 0.35;
    ctx.fillStyle = '#050308';
    ctx.fillRect(px, py, dw * 0.28, dh * 0.62);
    ctx.fillRect(px + dw * 0.06, py - dh * 0.12, dw * 0.16, dh * 0.16);
  }
  void t;
}

function paintKind(ctx: CanvasRenderingContext2D, kind: CineKind, u: number, w: number, h: number, tsec: number): void {
  const e = cineEase(u);
  ctx.imageSmoothingEnabled = false;
  if (kind === 'door-foyer' || kind === 'door-game') {
    const zoom = 1 + e * 1.6;
    const open = e < 0.35 ? 0 : cineEase((e - 0.35) / 0.35);
    const phantomIn = kind === 'door-game' ? (e < 0.55 ? 0 : cineEase((e - 0.55) / 0.45)) : 0;
    ctx.save();
    ctx.translate(w / 2, h * 0.62);
    ctx.scale(zoom, zoom);
    ctx.translate(-w / 2, -h * 0.62);
    drawDoorScene(ctx, w, h, tsec, Math.min(1, open), phantomIn);
    ctx.restore();
    if (e > 0.7) {
      const fade = cineEase((e - 0.7) / 0.3);
      if (kind === 'door-foyer') {
        const buf = offscreen();
        drawFoyer(buf, tsec, { dim: 0, reduced: false });
        ctx.globalAlpha = fade;
        blitContain(ctx, buf.canvas, w, h);
        ctx.globalAlpha = 1;
      } else {
        ctx.fillStyle = `rgba(8,6,8,${fade})`;
        ctx.fillRect(0, 0, w, h);
      }
    }
    return;
  }
  if (kind === 'attic-in') {
    const buf = offscreen();
    if (e < 0.4) {
      drawFoyer(buf, tsec, {});
      blitContain(ctx, buf.canvas, w, h);
      ctx.fillStyle = `rgba(8,6,6,${e / 0.4})`;
      ctx.fillRect(0, 0, w, h);
    } else {
      drawAttic(buf, tsec, { fog: Math.min(1, (e - 0.4) / 0.4), scratches: 5 });
      const z = 1.4 - cineEase((e - 0.4) / 0.6) * 0.4;
      ctx.save();
      ctx.translate(w / 2, h / 2);
      ctx.scale(z, z);
      ctx.translate(-w / 2, -h / 2);
      blitContain(ctx, buf.canvas, w, h);
      ctx.restore();
    }
    return;
  }
  if (kind === 'attic-out') {
    const buf = offscreen();
    const fog = 1 - e;
    drawAttic(buf, tsec, { fog, scratches: 6 });
    const z = 1 - e * 0.35;
    ctx.save();
    ctx.translate(w / 2, h * (0.5 + e * 0.2));
    ctx.scale(z, z);
    ctx.translate(-w / 2, -h * 0.5);
    blitContain(ctx, buf.canvas, w, h);
    ctx.restore();
    if (e > 0.55) {
      ctx.fillStyle = `rgba(16,12,10,${cineEase((e - 0.55) / 0.45)})`;
      ctx.fillRect(0, 0, w, h);
      // faint main-floor silhouette
      ctx.strokeStyle = `rgba(200,180,140,${(e - 0.55) * 1.2})`;
      ctx.strokeRect(w * 0.18, h * 0.3, w * 0.64, h * 0.4);
    }
    return;
  }
  // search-start: sconces dim one by one, clock hushes, then a slow overhead rise
  const buf = offscreen();
  const d0 = sconceDimProgress(u, 0);
  const d1 = sconceDimProgress(u, 1);
  drawFoyer(buf, tsec, { sconceDims: [d0, d1], hush: true });
  if (u < SEARCH_START.riseAt) {
    blitLetterbox(ctx, buf.canvas, w, h);
  } else {
    const lift = cineEase((u - SEARCH_START.riseAt) / (1 - SEARCH_START.riseAt));
    ctx.fillStyle = '#100c0a';
    ctx.fillRect(0, 0, w, h);
    ctx.save();
    ctx.translate(w / 2, h * (0.55 - lift * 0.25));
    ctx.scale(1 + lift * 0.5, 1 + lift * 0.5);
    ctx.rotate(-lift * 0.18);
    ctx.translate(-w / 2, -h * 0.55);
    blitLetterbox(ctx, buf.canvas, w, h);
    ctx.restore();
    ctx.fillStyle = `rgba(6,4,8,${lift * 0.45})`;
    ctx.fillRect(0, 0, w, h);
  }
}

let off: CanvasRenderingContext2D | null = null;
function offscreen(): CanvasRenderingContext2D {
  if (!off) {
    const c = document.createElement('canvas');
    c.width = WAIT_W; c.height = WAIT_H;
    off = c.getContext('2d')!;
  }
  return off;
}

function blitContain(ctx: CanvasRenderingContext2D, src: HTMLCanvasElement, w: number, h: number): void {
  const scale = Math.max(w / WAIT_W, h / WAIT_H);
  const dw = WAIT_W * scale, dh = WAIT_H * scale;
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(src, 0, 0, WAIT_W, WAIT_H, Math.floor((w - dw) / 2), Math.floor((h - dh) / 2), dw, dh);
}

/** Fit the whole foyer in view so staggered sconces stay visible on a tall phone. */
function blitLetterbox(ctx: CanvasRenderingContext2D, src: HTMLCanvasElement, w: number, h: number): void {
  ctx.fillStyle = '#100c0a';
  ctx.fillRect(0, 0, w, h);
  const scale = Math.min(w / WAIT_W, h / WAIT_H);
  const dw = WAIT_W * scale, dh = WAIT_H * scale;
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(src, 0, 0, WAIT_W, WAIT_H, Math.floor((w - dw) / 2), Math.floor((h - dh) / 2), dw, dh);
}

export function isCinematicPlaying(): boolean {
  return running != null;
}

export function skipCinematic(): void {
  running?.skip();
}

/**
 * Play a skippable cinematic. Resolves when it ends or is skipped. Do not await
 * this around a phase change that starts a server timer.
 */
export function playCinematic(kind: CineKind): Promise<void> {
  if (typeof document === 'undefined') return Promise.resolve();
  if (running) running.skip();
  const canvas = ensureOverlay();
  size(canvas);
  canvas.hidden = false;
  canvas.classList.add('is-on');
  const reduced = prefersReduced();
  const duration = cineDurationMs(reduced, kind);
  const start = performance.now();
  let raf = 0, settled = false;
  let resolve!: () => void;
  const done = new Promise<void>((r) => { resolve = r; });

  const finish = (): void => {
    if (settled) return;
    settled = true;
    if (kind === 'search-start') setClockHush(false);
    cancelAnimationFrame(raf);
    canvas.removeEventListener('pointerdown', onSkip);
    window.removeEventListener('resize', onResize);
    canvas.classList.remove('is-on');
    canvas.hidden = true;
    if (running?.done === done) running = null;
    resolve();
  };
  const onSkip = (e: Event): void => { e.preventDefault(); finish(); };
  const onResize = (): void => size(canvas);
  const ctx = canvas.getContext('2d');
  const tick = (now: number): void => {
    if (settled) return;
    const u = cineProgress(now - start, duration);
    if (ctx) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      paintKind(ctx, kind, u, canvas.width, canvas.height, (now - start) / 1000);
    }
    if (u >= 1) finish();
    else raf = requestAnimationFrame(tick);
  };
  canvas.addEventListener('pointerdown', onSkip);
  window.addEventListener('resize', onResize);
  if (kind === 'search-start') setClockHush(true);
  running = { skip: finish, done };
  raf = requestAnimationFrame(tick);
  return done;
}

/** Which cinematic to fire when a phase changes. Null means none (and never hold a timer). */
export function cinematicForTransition(
  prev: string | null,
  next: string,
  role: 'player' | 'phantom',
): CineKind | null {
  // Round start: a door creaks open, then a zoom into the game, for both views.
  if (next === 'hiding' && prev !== 'hiding') return 'door-game';
  // Players: sconces, clock hush, overhead rise. The Phantom's attic-in is the hide click, not search.
  if (next === 'search' && prev !== 'search') return role === 'phantom' ? null : 'search-start';
  if (next === 'chase' && prev !== 'chase' && role === 'phantom') return 'attic-out';
  return null;
}

/**
 * Attic-in plays when the Phantom commits hiding (End hiding, or Skip hiding when
 * DEV_SKIP_HIDING is on), not when search starts. Fire-and-forget on that click.
 */
export function cinematicForHideClick(
  role: 'player' | 'phantom',
  phase: string,
): CineKind | null {
  if (role === 'phantom' && phase === 'hiding') return 'attic-in';
  return null;
}

/**
 * If search begins for a Phantom who never clicked End/Skip (e.g. forceSearch),
 * still play attic-in once. Pass true when the hide-click already started it.
 */
export function cinematicForPhantomSearchEntry(alreadyPlayed: boolean): CineKind | null {
  return alreadyPlayed ? null : 'attic-in';
}
