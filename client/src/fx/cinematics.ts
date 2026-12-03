/**
 * Skippable 2.5 s mansion cinematics in the designer's anim-v1 pixel art (public/assets/anim).
 * Never block a server-authoritative timer: callers fire-and-forget around phase changes.
 * A tap cuts to the end state (120 ms alpha cut); reduced motion is a 300 ms crossfade.
 * All kinds paint into the z-80 #pe-cine overlay except `login-lobby`, which plays inside the
 * login art layer (z 0) BELOW the menu (zorder.md) and is delegated to the home backdrop.
 */
import { setClockHush } from '../audio/sfx';
import type { SfxName } from '../audio/sfx';
import { setAudioMode, sting } from '../audio/director';
import { animImg, drawFrame, drawImg, ease, hash01, pingPong, preloadAnim, sceneBuffer, span, type AnimGroup } from './animAssets';
import { ATTIC, FOYER, atticFocusY, coverBlit, drawPhantom, foyerFocusY, paintAttic, paintFoyer, sconceLitFrame } from './waitingArt';

export const CINE_MS = 2500;
export const CINE_REDUCED_MS = 300;
export const CINE_SKIP_MS = 120;
export const CINE_KINDS = ['door-foyer', 'door-game', 'attic-in', 'attic-out', 'search-start', 'login-lobby'] as const;
export type CineKind = (typeof CINE_KINDS)[number];

export function cineDurationMs(reduced: boolean, kind: CineKind = 'door-foyer'): number {
  if (!CINE_KINDS.includes(kind)) return CINE_MS;
  return reduced ? CINE_REDUCED_MS : CINE_MS;
}

export function cineProgress(elapsedMs: number, durationMs: number): number {
  if (durationMs <= 0) return 1;
  const u = elapsedMs / durationMs;
  return u <= 0 ? 0 : u >= 1 ? 1 : u;
}

/** Ease in-out cube. */
export function cineEase(u: number): number {
  return ease.cubicInOut(u);
}

/**
 * search-start timing (transition-6), as linear progress 0–1 of the 2.5 s shot: 2 sconces
 * (left, then right) start dimming at 300 + i x 700 ms, 160 ms per step lit→dim1→dim2→off.
 */
export const SEARCH_START = {
  sconceCount: 2,
  sconceStagger: 700 / CINE_MS,
  sconceDimDur: (3 * 160) / CINE_MS,
  sconceStart: 300 / CINE_MS,
  riseAt: 1700 / CINE_MS,
} as const;

/** 0–1 how far sconce `id` (0 = left, 1 = right) has dimmed at progress `u` (stepped: 0, 1/3, 2/3, 1). */
export function sconceDimProgress(u: number, id: number): number {
  const start = SEARCH_START.sconceStart + id * SEARCH_START.sconceStagger;
  if (u < start) return 0;
  const steps = Math.floor((u - start) / (160 / CINE_MS)) + 1;
  return Math.min(1, steps / 3);
}

/** foyer_sconce frame for sconce i at `ms` into search-start (null = still lit/flickering). */
export function searchSconceFrame(ms: number, i: number): number | null {
  const d = sconceDimProgress(ms / CINE_MS, i);
  if (d <= 0) return null;
  return d < 0.5 ? 3 : d < 0.9 ? 4 : 5;
}

/**
 * Spec-timed one-shot audio per kind (transition-*.md): the ONLY place these cues fire, so
 * each lands on its beat (GameScene no longer stings `phase` / `door-open` at the cut).
 * Dropped on skip; with reduced motion only `chime` / `phase` play, at the start.
 */
export const CINE_CUES: Record<CineKind, ReadonlyArray<readonly [number, SfxName]>> = {
  'door-foyer': [[200, 'door-open'], [1800, 'footstep']],
  // the clock strikes, the door creaks open on door_creak f1 (900), the match begins (2200)
  'door-game': [[0, 'chime'], [900, 'door-open'], [2200, 'phase']],
  // cut to the attic (phase), two footsteps on her walk, the claw on scratch stage 0 (1600)
  'attic-in': [[0, 'phase'], [1000, 'footstep'], [1400, 'footstep'], [1600, 'claw']],
  // the camera lands back on the main floor
  'attic-out': [[2200, 'phase']],
  // the hunt begins (the clock hush is a state hook: on at 0, off at the end)
  'search-start': [[2300, 'phase']],
  'login-lobby': [],
};
/** Reduced motion keeps only the round signals, at the start (no motion beats to land on). */
export function reducedCues(kind: CineKind): Array<readonly [number, SfxName]> {
  return CINE_CUES[kind].filter((c) => c[1] === 'chime' || c[1] === 'phase').map((c) => [0, c[1]] as const);
}

const GROUPS: Record<CineKind, AnimGroup[]> = {
  'door-foyer': ['mansion', 'door', 'foyer', 'login'],
  'door-game': ['mansion', 'door', 'login', 'characters'],
  'attic-in': ['attic', 'characters'],
  'attic-out': ['attic', 'characters', 'foyer'],
  'search-start': ['foyer', 'characters', 'login'],
  'login-lobby': ['login', 'mansion'],
};

/** Warm the art for upcoming cinematics (idle-time; never awaited by game logic). */
export function preloadCinematics(kinds: readonly CineKind[] = CINE_KINDS): void {
  const gs = new Set<AnimGroup>();
  for (const k of kinds) for (const g of GROUPS[k]) gs.add(g);
  void preloadAnim(...gs);
}

let loginLobbyHandler: (() => Promise<void>) | null = null;
/** The home backdrop registers its z-0 login→lobby transition here. */
export function registerLoginLobby(fn: (() => Promise<void>) | null): void {
  loginLobbyHandler = fn;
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

export interface CineOpts {
  role?: 'player' | 'phantom';
  /** Lobby colours (hex) for the foyer avatars in search-start. */
  avatars?: readonly string[];
}

/* ---------------- painters (art space, then cover-blit) ---------------- */

const FAC = {
  wide: { key: 'mansion_facade_wide', w: 480, h: 270, door: [208, 142] as const, lanterns: [[160, 182], [320, 182]] as const, zoomAt: [240, 190] as const },
  tall: { key: 'mansion_facade_tall', w: 270, h: 480, door: [103, 304] as const, lanterns: [[55, 344], [215, 344]] as const, zoomAt: [135, 352] as const },
} as const;

/** door_swing frame at `ms` (door-foyer): f0-f4 at 200/380/580/800/1100, overshoot f4→f3→f4. */
export function doorSwingFrame(ms: number): number {
  if (ms < 200) return -1; // door_closed
  if (ms < 380) return 0;
  if (ms < 580) return 1;
  if (ms < 800) return 2;
  if (ms < 1100) return 3;
  if (ms >= 1180 && ms < 1260) return 3;
  return 4;
}
/** door_creak frame at `ms` (door-game): f0-f3 at 500/900/1250/1550, then door_open (4). */
export function doorCreakFrame(ms: number): number {
  // f0 0-900 (it starts creaking at 500), f1 900, f2 1250, f3 1550, door_open (4) from 1700
  if (ms < 900) return 0;
  if (ms < 1250) return 1;
  if (ms < 1550) return 2;
  if (ms < 1700) return 3;
  return 4;
}
const CREAK_GAP = [0, 2, 6, 10, 60];

function lanterns(ctx: CanvasRenderingContext2D, F: (typeof FAC)['wide' | 'tall'], ms: number, flare: boolean, dip = false): void {
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (let i = 0; i < F.lanterns.length; i++) {
    const [lx, ly] = F.lanterns[i];
    const f = flare ? 2 : dip ? 1 : Math.floor(hash01(Math.floor(ms / 140), i) * 3);
    drawFrame(ctx, 'mansion_lantern_glow', f, 64, 64, lx - 32, ly - 32 + 6);
  }
  ctx.restore();
}

function paintDoorFoyer(dest: CanvasRenderingContext2D, w: number, h: number, ms: number, tall: boolean): void {
  const F = tall ? FAC.tall : FAC.wide;
  const b = sceneBuffer('cine-facade', F.w, F.h);
  if (!b) return;
  const [dx, dy] = F.door;
  b.clearRect(0, 0, F.w, F.h);
  drawImg(b, F.key, 0, 0);
  drawImg(b, 'door_reveal_foyer', dx, dy);
  const f = doorSwingFrame(ms);
  if (f < 0) drawImg(b, 'door_closed', dx, dy);
  else drawFrame(b, 'door_swing', f, 64, 96, dx, dy);
  const glow = 0.8 * ease.sineOut(span(ms, 200, 1100));
  if (glow > 0) {
    b.save(); b.globalCompositeOperation = 'lighter'; b.globalAlpha = glow;
    drawImg(b, 'door_glow', dx + 32 - 80, dy + 48 - 80);
    b.restore();
  }
  lanterns(b, F, ms, ms >= 200 && ms < 1100);
  if (ms >= 600 && ms < 1400) {
    // 6 dust motes drift out of the doorway
    for (let i = 0; i < 6; i++) {
      const u = span(ms, 600 + i * 60, 1400);
      const mx = dx + 14 + hash01(i, 1) * 36 + (hash01(i, 2) - 0.5) * 30 * u;
      const my = dy + 30 + hash01(i, 3) * 50 + 24 * u;
      b.globalAlpha = 1 - u;
      drawFrame(b, 'fx_dust', Math.floor(ms / 200) + i, 9, 9, mx, my);
    }
    b.globalAlpha = 1;
  }
  const zoom = 1 + 2.2 * ease.cubicInOut(span(ms, 300, 1900));
  dest.fillStyle = '#07060d'; dest.fillRect(0, 0, w, h);
  coverBlit(dest, b.canvas, w, h, zoom, F.zoomAt[0], F.zoomAt[1]);
  const x = span(ms, 1700, 2100);
  if (x > 0) {
    const Fy = tall ? FOYER.tall : FOYER.wide;
    const fb = sceneBuffer('cine-foyer', Fy.w, Fy.h);
    if (fb) {
      paintFoyer(fb, tall, ms);
      coverBlit(dest, fb.canvas, w, h, 1.4 - 0.4 * ease.sineInOut(x), Fy.w / 2, foyerFocusY(tall, w, h), ease.sineInOut(x));
    }
  }
}

function paintDoorGame(dest: CanvasRenderingContext2D, w: number, h: number, ms: number, tall: boolean, role: 'player' | 'phantom'): number {
  const F = tall ? FAC.tall : FAC.wide;
  const b = sceneBuffer('cine-facade', F.w, F.h);
  if (!b) return 1;
  const [dx, dy] = F.door;
  b.clearRect(0, 0, F.w, F.h);
  drawImg(b, F.key, 0, 0);
  b.globalAlpha = 0.8;
  drawImg(b, tall ? 'login_vignette_tall' : 'login_vignette_wide', 0, 0);
  b.globalAlpha = 1;
  const cf = doorCreakFrame(ms);
  const gap = CREAK_GAP[cf];
  const la = ease.quadIn(span(ms, 900, 1550));
  const bar = animImg('door_lightbar');
  if (bar && la > 0) {
    // behind the door, scaled to the gap + 8 px so its edges bloom
    const bw = Math.min(64, gap + 8);
    b.globalAlpha = Math.max(la, cf === 4 ? 1 : 0);
    b.drawImage(bar, dx + 32 - bw / 2 + (cf < 4 ? gap / 2 : 0), dy, bw, 96);
    b.globalAlpha = 1;
  }
  if (cf < 4) drawFrame(b, 'door_creak', cf, 64, 96, dx, dy);
  else drawImg(b, 'door_open', dx, dy);
  const spill = animImg('door_light_spill');
  if (spill && la > 0) {
    const sx = Math.max(0.2, gap / 64) * 1;
    b.save(); b.globalCompositeOperation = 'lighter'; b.globalAlpha = la;
    b.drawImage(spill, dx + 32 - 64 * sx, dy + 96, 128 * sx, 48);
    b.restore();
  }
  lanterns(b, F, ms, false);
  if (role === 'phantom' && ms >= 300 && ms < 1600) {
    const u = span(ms, 300, 1500);
    const px = dx + 32 - 90 + 90 * u;
    drawPhantom(b, 'walk_right', Math.floor(((ms - 300) / 1000) * 8), px, dy + 96, 1 - span(ms, 1400, 1600));
  }
  let zoom = 1 + 0.5 * ease.cubicOut(span(ms, 0, 800));
  if (ms >= 1550) zoom = 1.5 + 3 * ease.cubicIn(span(ms, 1550, 2200));
  dest.fillStyle = '#07060d'; dest.fillRect(0, 0, w, h);
  coverBlit(dest, b.canvas, w, h, zoom, dx + 32, dy + 50);
  const g = animImg('door_glow');
  const fade = ms >= 2200 ? 1 - span(ms, 2200, 2500) : 1;
  if (g && ms >= 1550) {
    // the warm doorway floods the screen, then fades away over the game view
    const s = Math.max(w, h) / 160 * 1.4 * (1 + 3 * span(ms, 1550, 2200));
    dest.save(); dest.globalCompositeOperation = 'lighter';
    dest.globalAlpha = span(ms, 1700, 2200) * fade;
    dest.imageSmoothingEnabled = false;
    dest.drawImage(g, w / 2 - 80 * s, h / 2 - 80 * s, 160 * s, 160 * s);
    dest.restore();
  }
  return fade;
}

function atticInState(ms: number, tall: boolean) {
  const A = tall ? ATTIC.tall : ATTIC.wide;
  const light = ms < 150 ? 0.25 : ms < 225 ? 0.9 : ms < 300 ? 0.4 : 1;
  const bulbFrame = ms < 300 ? 2 : pingPong(ms - 300, 5, 2400);
  const zoom = ms < 300 ? 1.8 : 1.8 - 0.8 * ease.sineInOut(span(ms, 300, 1800));
  const fog = ease.sineOut(span(ms, 0, 1200));
  const [a, b] = A.pace;
  let phantom: { x: number; row: 'walk_right' | 'claw_drag'; frame: number } | null = null;
  if (ms >= 800 && ms < 1500) phantom = { x: a + (b - a) * span(ms, 800, 1500), row: 'walk_right', frame: Math.floor(((ms - 800) / 1000) * 8) };
  else if (ms >= 1500) phantom = { x: b, row: 'claw_drag', frame: Math.floor(((ms - 1500) / 1000) * 8) };
  const scratch = ms < 1600 ? -1 : ms < 1950 ? 0 : ms < 2300 ? 1 : 2;
  return { light, bulbFrame, zoom, fog, phantom, scratch };
}

function paintAtticIn(dest: CanvasRenderingContext2D, w: number, h: number, ms: number, tall: boolean): void {
  const A = tall ? ATTIC.tall : ATTIC.wide;
  const b = sceneBuffer('cine-attic', A.w, A.h);
  if (!b) return;
  const s = atticInState(ms, tall);
  paintAttic(b, tall, ms, { light: s.light, bulbFrame: s.bulbFrame, fog: s.fog, phantom: s.phantom, scratch: s.scratch });
  const k = ease.sineInOut(span(ms, 300, 1800));
  const fx = A.hook[0], fy = A.hook[1] + 40 + (atticFocusY(tall, w, h) - A.hook[1] - 40) * k;
  dest.fillStyle = '#07060d'; dest.fillRect(0, 0, w, h);
  coverBlit(dest, b.canvas, w, h, s.zoom, fx, fy);
}

function paintAtticOut(dest: CanvasRenderingContext2D, w: number, h: number, ms: number, tall: boolean): void {
  const A = tall ? ATTIC.tall : ATTIC.wide;
  const b = sceneBuffer('cine-attic', A.w, A.h);
  if (!b) return;
  const settle = [4, 3, 2, 1, 2];
  const bulbFrame = ms < 1200 ? settle[Math.min(4, Math.floor(ms / 240))] : 2;
  const light = 1 - 0.4 * ease.sineOut(span(ms, 0, 1200));
  const fog = 1 - ease.sineOut(span(ms, 0, 1200));
  paintAttic(b, tall, ms, {
    bulbFrame, light, fog, scratch: 2,
    phantom: { x: (A.pace[0] + A.pace[1]) / 2, row: 'idle_front', frame: Math.floor((ms / 1000) * 6), alpha: 1 - span(ms, 600, 1000) },
  });
  const m = ease.sineInOut(span(ms, 1000, 2200));
  dest.fillStyle = '#07060d'; dest.fillRect(0, 0, w, h);
  coverBlit(dest, b.canvas, w, h, 1 - 0.2 * m, A.w / 2, atticFocusY(tall, w, h) + 120 * m, 1, false);
  const x = ease.sineInOut(span(ms, 1600, 2200));
  if (x > 0) {
    const Fy = tall ? FOYER.tall : FOYER.wide;
    const ov = animImg(Fy.overhead);
    const ob = sceneBuffer('cine-overhead', Fy.w, Fy.h);
    if (ov && ob) {
      ob.clearRect(0, 0, Fy.w, Fy.h);
      ob.drawImage(ov, 0, 0);
      coverBlit(dest, ob.canvas, w, h, 1.25 - 0.25 * x, Fy.w / 2, Fy.h / 2, x);
    }
  }
}

function paintSearchStart(dest: CanvasRenderingContext2D, w: number, h: number, ms: number, tall: boolean, avatars: readonly string[]): void {
  const Fy = tall ? FOYER.tall : FOYER.wide;
  const b = sceneBuffer('cine-foyer', Fy.w, Fy.h);
  if (!b) return;
  let off = 0;
  for (let i = 0; i < Fy.sconces.length; i++) off += sconceDimProgress(ms / CINE_MS, i);
  const lightLeft = 1 - off / Fy.sconces.length;
  // pendulum: frame interval 100 → 400 ms over 0-1500 (Quad.easeOut), then hold f2
  let pend = 2;
  if (ms < 1500) {
    // integrate the slowing frame rate into a ping-pong frame index
    const T = 1500, u = ms / T;
    const steps = (T / 100) * (u - (0.75 * u * u) / 2) * (1 / 1);
    const seq = [2, 3, 4, 3, 2, 1, 0, 1];
    pend = seq[Math.floor(steps) % 8];
  }
  paintFoyer(b, tall, ms, {
    hush: true,
    sconceFrame: (i) => searchSconceFrame(ms, i) ?? sconceLitFrame(ms, i),
    pendulum: pend,
    handsAt: 0,
    portrait: ms >= 1200 ? 0 : null,
    avatars,
    shadowAlpha: 0.25 + 0.75 * lightLeft,
    shapeSpeed: 6 + 8 * (1 - lightLeft),
  });
  const r = ease.cubicIn(span(ms, 1700, 2500));
  dest.fillStyle = '#07060d'; dest.fillRect(0, 0, w, h);
  coverBlit(dest, b.canvas, w, h, 1 + 0.3 * r, Fy.w / 2, foyerFocusY(tall, w, h) - 60 * r);
  const x = ease.sineInOut(span(ms, 2000, 2500));
  if (x > 0) {
    const ob = sceneBuffer('cine-overhead', Fy.w, Fy.h);
    if (ob) {
      ob.clearRect(0, 0, Fy.w, Fy.h);
      drawImg(ob, Fy.overhead, 0, 0);
      drawImg(ob, tall ? 'login_vignette_tall' : 'login_vignette_wide', 0, 0);
      coverBlit(dest, ob.canvas, w, h, 1, Fy.w / 2, Fy.h / 2, x);
    }
  }
}

/** Paint `kind` at `ms` (0–2500). Returns the overlay alpha (door-game fades out over the game). */
export function paintCinematic(dest: CanvasRenderingContext2D, kind: CineKind, ms: number, w: number, h: number, opts: CineOpts = {}): number {
  const tall = h > w;
  dest.imageSmoothingEnabled = false;
  switch (kind) {
    case 'door-foyer': paintDoorFoyer(dest, w, h, ms, tall); return 1;
    case 'door-game': return paintDoorGame(dest, w, h, ms, tall, opts.role ?? 'player');
    case 'attic-in': paintAtticIn(dest, w, h, ms, tall); return 1;
    case 'attic-out': paintAtticOut(dest, w, h, ms, tall); return 1;
    case 'search-start': paintSearchStart(dest, w, h, ms, tall, opts.avatars ?? []); return 1;
    default: return 1;
  }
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
export function playCinematic(kind: CineKind, opts: CineOpts = {}): Promise<void> {
  if (typeof document === 'undefined') return Promise.resolve();
  if (kind === 'login-lobby') {
    if (!loginLobbyHandler) return Promise.resolve();
    if (running) running.skip();
    return loginLobbyHandler().catch(() => undefined);
  }
  if (running) running.skip();
  preloadCinematics([kind]);
  const canvas = ensureOverlay();
  size(canvas);
  canvas.hidden = false;
  canvas.dataset.kind = kind; // which cinematic is up (tests read the order)
  canvas.classList.add('is-on');
  canvas.style.opacity = '1';
  const reduced = prefersReduced();
  const duration = cineDurationMs(reduced, kind);
  const start = performance.now();
  const cues = (reduced ? reducedCues(kind) : CINE_CUES[kind]).map((c) => ({ at: c[0], name: c[1], fired: false }));
  let raf = 0, settled = false, cutAt = 0;
  let resolve!: () => void;
  const done = new Promise<void>((r) => { resolve = r; });

  const finish = (): void => {
    if (settled) return;
    settled = true;
    // end-state hooks always run (also on skip); remaining one-shot cues are dropped
    if (kind === 'search-start') setClockHush(false);
    if (kind === 'door-game') setAudioMode('game');
    cancelAnimationFrame(raf);
    canvas.removeEventListener('pointerdown', onSkip);
    window.removeEventListener('resize', onResize);
    canvas.classList.remove('is-on');
    canvas.style.opacity = '';
    canvas.hidden = true;
    if (canvas.dataset.kind === kind) delete canvas.dataset.kind;
    if (running?.done === done) running = null;
    resolve();
  };
  /** A tap jumps to the end state with a 120 ms alpha cut. */
  const cut = (): void => { if (!settled && !cutAt) cutAt = performance.now(); };
  const onSkip = (e: Event): void => { e.preventDefault(); cut(); };
  const onResize = (): void => size(canvas);
  const ctx = canvas.getContext('2d');
  const tick = (now: number): void => {
    if (settled) return;
    const el = now - start;
    let ms: number, alpha = 1;
    if (cutAt) { ms = CINE_MS; alpha = 1 - (now - cutAt) / CINE_SKIP_MS; }
    else if (reduced) {
      ms = CINE_MS; alpha = Math.min(1, el / duration);
      for (const c of cues) if (!c.fired) { c.fired = true; sting(c.name); }
    }
    else {
      ms = Math.min(CINE_MS, el);
      for (const c of cues) if (!c.fired && ms >= c.at) { c.fired = true; sting(c.name); }
    }
    if (ctx) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      const a = paintCinematic(ctx, kind, ms, canvas.width, canvas.height, opts);
      canvas.style.opacity = String(Math.max(0, Math.min(1, alpha * a)));
    }
    if ((cutAt && now - cutAt >= CINE_SKIP_MS) || (!cutAt && el >= duration)) finish();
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
