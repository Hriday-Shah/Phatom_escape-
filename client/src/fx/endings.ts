/**
 * End-of-round mansion shot in the designer's anim-v1 pixel art (public/assets/anim/endings +
 * characters), 240x260 art px, contain-fit. Fire-and-forget; a tap jumps to the final frame;
 * reduced motion is a 300 ms crossfade to it. The result card always shows after (phantomHud).
 * Players win: the doors swing outward and ONE runner, tinted with the escaper's colour, rushes
 * past the camera. Phantom wins: the doors slam on a red glow and her shadow closes in.
 */
import { cineProgress } from './cinematics';
import { PLAYER_COLOURS, type ColourId } from '../lobby/lobby';
import { animImg, avatarSheet, drawFrame, drawImg, ease, hash01, preloadAnim, span } from './animAssets';
import { playEndJingle, setAudioMode, sting } from '../audio/director';

/**
 * The result jingle lands on the doors (endings.md: Phantom slam 760 ms, escape doors 180 ms),
 * not when the result arrives. The game queues it; the end shot fires it on its door cue, or
 * at once on skip / end / reduced motion, or after a fallback delay if no end shot runs.
 */
export const END_JINGLE_FALLBACK_MS = 1800;
let pendingJingle: string | null = null;
let jingleTimer: ReturnType<typeof setTimeout> | null = null;
export function queueEndJingle(result: string | undefined): void {
  setAudioMode('ended'); // the game music stops now; the jingle waits for the doors
  pendingJingle = result ?? 'ended';
  if (jingleTimer != null) clearTimeout(jingleTimer);
  jingleTimer = setTimeout(flushEndJingle, END_JINGLE_FALLBACK_MS);
}
export function flushEndJingle(): void {
  if (jingleTimer != null) { clearTimeout(jingleTimer); jingleTimer = null; }
  if (pendingJingle == null) return;
  const r = pendingJingle;
  pendingJingle = null;
  playEndJingle(r);
}
export function hasPendingEndJingle(): boolean { return pendingJingle != null; }

export const END_MS = 2500;
export const END_REDUCED_MS = 300;
export const END_AVATAR_COUNT = 1;
export const END_W = 240;
export const END_H = 260;

/** Timing in linear 0–1 progress of the 2.5 s shot (endings.md). */
export const END_TIMING = {
  /** Phantom: doors slam shut on f3 at 760 ms. */
  shutBy: 760 / END_MS,
  /** Escaped: doors start opening at once ... */
  openAfter: 0,
  /** ... and are fully out on f3 at 620 ms. */
  openBy: 620 / END_MS,
  /** The runner leaves the doorway at 380 ms ... */
  avatarStart: 380 / END_MS,
  avatarStagger: 0,
  /** ... and is past the camera at 1500 ms. */
  avatarDur: 1120 / END_MS,
} as const;

/** end_scene_bg.lanterns (endings.md): glow centres; mansion_lantern_glow hotspot (32,34). */
export const END_LANTERNS = [[22, 126], [218, 126]] as const;
/** After the Phantom-win slam (760 ms) the flames dip (glow f1) for 200 ms. */
export const END_LANTERN_DIP = { from: 760, ms: 200 } as const;

/** Lantern glow frame at `ms`: f1 during the Phantom-win dip, else a 140 ms flicker (f0/f2 mix). */
export function endLanternFrame(ms: number, t: number, i: number, result: EndResult): number {
  if (result === 'phantom' && ms >= END_LANTERN_DIP.from && ms < END_LANTERN_DIP.from + END_LANTERN_DIP.ms) return 1;
  return Math.floor(hash01(Math.floor(t / 140), i) * 3);
}

/** Door opening in the 240x260 art (end_scene_bg manifest). */
export const END_DOOR = { x: 60, y: 62, w: 120, h: 150 } as const;
/** Runner path, cubic Bézier in art px (endings.md). */
export const END_RUN_PATH = [[120, 208], [128, 222], [150, 240], [176, 268]] as const;

export type EndResult = 'escaped' | 'phantom';
export type EndAvatar = { colour: ColourId; hex: string; filler: boolean };

/** How long before the result card shows (reduced motion: at once; the art still crossfades). */
export function endDurationMs(reduced: boolean): number {
  return reduced ? 0 : END_MS;
}

/** Door openness 0 (shut) – 1 (open). Phantom: starts open, slams shut. Escaped: opens outward. */
export function doorOpenAt(u: number, result: EndResult): number {
  if (result === 'phantom') {
    if (u <= 0) return 1;
    if (u >= END_TIMING.shutBy) return 0;
    return 1 - ease.cubicIn(u / END_TIMING.shutBy);
  }
  if (u <= END_TIMING.openAfter) return 0;
  if (u >= END_TIMING.openBy) return 1;
  return ease.sineOut((u - END_TIMING.openAfter) / (END_TIMING.openBy - END_TIMING.openAfter));
}

/** 0–1 how far the runner (only index 0) has gone along the path (Quad.easeIn). */
export function avatarRunAt(u: number, i: number): number {
  const start = END_TIMING.avatarStart + i * END_TIMING.avatarStagger;
  if (u <= start) return 0;
  if (u >= start + END_TIMING.avatarDur) return 1;
  return ease.quadIn((u - start) / END_TIMING.avatarDur);
}

/** Point on the runner path at t (0–1). */
export function runPathAt(t: number): { x: number; y: number } {
  const [p0, p1, p2, p3] = END_RUN_PATH;
  const m = 1 - t;
  const a = m * m * m, b = 3 * m * m * t, c = 3 * m * t * t, d = t * t * t;
  return { x: a * p0[0] + b * p1[0] + c * p2[0] + d * p3[0], y: a * p0[1] + b * p1[1] + c * p2[1] + d * p3[1] };
}

/** Frame of a 4-frame door sheet at `ms` for the result. */
export function endDoorFrame(ms: number, result: EndResult): number {
  const at = result === 'phantom' ? [0, 260, 520, 760] : [0, 180, 380, 620];
  let f = 0;
  for (let i = 0; i < 4; i++) if (ms >= at[i]) f = i;
  return f;
}

export type EndRosterEntry = { id?: string; colour?: unknown; role?: string };

/**
 * The one figure for the players-win rush-out: the player who walked out (view.winnerId),
 * else the local player when not the Phantom, else the first real non-Phantom player,
 * else a lobby-colour filler (used by ?debug=end=escaped).
 */
export function endAvatarRoster(
  roster: readonly EndRosterEntry[] = [],
  selfId?: string | null,
  escaperId?: string | null,
): EndAvatar[] {
  const players = roster.filter((p) => p.role !== 'phantom');
  const escaper = escaperId ? players.find((p) => p.id === escaperId) : undefined;
  const self = selfId ? players.find((p) => p.id === selfId) : undefined;
  const pick = escaper ?? self ?? players[0];
  if (pick) {
    const c = PLAYER_COLOURS.find((x) => x.id === pick.colour) ?? PLAYER_COLOURS[0];
    return [{ colour: c.id, hex: c.hex, filler: false }];
  }
  const c = PLAYER_COLOURS[0];
  return [{ colour: c.id, hex: c.hex, filler: true }];
}

const BANNER = {
  phantom: { key: 'end_banner_eerie', x: 20, y: 18, text: { x: 22, y: 12, w: 156, h: 18 }, ink: '#E9E2CF', shadow: '#07060D' },
  escaped: { key: 'end_banner_cheer', x: 20, y: 12, text: { x: 16, y: 10, w: 168, h: 21 }, ink: '#E8B85A', shadow: '#07060D' },
} as const;

/** Banner placement at `ms`: offset y, alpha and scale. */
export function bannerAt(ms: number, result: EndResult): { dy: number; alpha: number; scale: number } {
  if (result === 'phantom') {
    const k = ease.sineOut(span(ms, 1200, 2100));
    return { dy: 24 * (1 - k), alpha: k, scale: 1 };
  }
  if (ms < 900) return { dy: 0, alpha: 0, scale: 0.6 };
  const t = span(ms, 900, 1220);
  const scale = t < 0.6 ? 0.6 + 0.48 * ease.backOut(t / 0.6) : 1.08 - 0.08 * ease.sineOut((t - 0.6) / 0.4);
  return { dy: 0, alpha: 1, scale };
}

const SPARKS = [[30, 40], [200, 52], [120, 6], [60, 8]] as const;

/**
 * Paint the shot at linear progress `u` into a 240x260 context. Returns the camera shake
 * offset (px) for the slam.
 */
export function paintEndFrame(
  ctx: CanvasRenderingContext2D, u: number, result: EndResult, avatars: readonly EndAvatar[], tsec = 0,
): { shake: number } {
  const ms = u * END_MS;
  const t = tsec * 1000;
  ctx.imageSmoothingEnabled = false;
  ctx.clearRect(0, 0, END_W, END_H);
  drawImg(ctx, 'end_scene_bg', 0, 0);
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  END_LANTERNS.forEach(([gx, gy], i) => drawFrame(ctx, 'mansion_lantern_glow', endLanternFrame(ms, t, i, result), 64, 64, gx - 32, gy - 34));
  ctx.restore();
  let shake = 0;
  if (result === 'phantom') {
    drawImg(ctx, 'end_interior_phantom', 0, 0);
    const pulse = Math.floor(t / 700) % 2;
    ctx.globalAlpha = 1 - 0.65 * ease.cubicIn(span(ms, 0, 760));
    drawFrame(ctx, 'end_red_glow', pulse, 240, 260, 0, 0);
    ctx.globalAlpha = 1;
    drawFrame(ctx, 'end_doors_shut', endDoorFrame(ms, 'phantom'), 240, 260, 0, 0);
    const seam = span(ms, 520, 900);
    if (seam > 0) {
      ctx.save(); ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = seam;
      drawFrame(ctx, 'end_red_seam', pulse, 240, 260, 0, 0);
      ctx.restore();
    }
    if (ms >= 760 && ms < 820) shake = 2 * (Math.floor(ms / 20) % 2 ? 1 : -1);
    // 5 embers drift up from the threshold glow after the slam
    if (ms >= 760) {
      for (let i = 0; i < 5; i++) {
        const k = ((ms - 760 - i * 200) % 1000) / 1000;
        if (ms - 760 < i * 200) continue;
        const ex = 96 + hash01(i, 4) * 48 + Math.sin(k * 6 + i) * 4;
        ctx.globalAlpha = 1 - k;
        drawFrame(ctx, 'fx_ember', Math.floor(t / 125) + i, 9, 9, ex, 206 - k * 60);
      }
      ctx.globalAlpha = 1;
    }
    if (ms >= 1100) drawFrame(ctx, 'end_shadow', ms < 1400 ? 0 : ms < 1700 ? 1 : 2, 240, 260, 0, 0);
  } else {
    drawImg(ctx, 'end_interior_escape', 0, 0);
    ctx.globalAlpha = 0.15 + 0.85 * ease.sineOut(span(ms, 0, 620));
    drawFrame(ctx, 'end_bright_glow', Math.floor(t / 250) % 2, 240, 260, 0, 0);
    ctx.globalAlpha = 1;
    drawFrame(ctx, 'end_doors_open_out', endDoorFrame(ms, 'escaped'), 240, 260, 0, 0);
    const av = avatars[0];
    const run = avatarRunAt(u, 0);
    if (av && ms >= 380 && ms < 1500) {
      const sheet = avatarSheet(av.hex);
      const p = runPathAt(run);
      const back = runPathAt(avatarRunAt(Math.max(0, u - 40 / END_MS), 0));
      const s = p.y >= 232 ? 2 : 1;
      // trailing shadow (40 ms behind, 0.6 alpha) and dust puffs at the feet
      ctx.globalAlpha = 0.6;
      ctx.fillStyle = '#07060D';
      ctx.fillRect(Math.round(back.x - 7 * s), Math.round(back.y - s), 14 * s, 2 * s);
      ctx.globalAlpha = 1;
      for (let i = 0; i < 3; i++) {
        const age = ((ms - 380 + i * 120) % 360) / 360;
        const q = runPathAt(Math.max(0, run - 0.08 * (i + 1)));
        ctx.globalAlpha = 0.7 * (1 - age);
        drawFrame(ctx, 'fx_dust', Math.floor(age * 4), 9, 9, q.x - 4, q.y - 6);
      }
      ctx.globalAlpha = 1;
      if (sheet) drawFrame(ctx, sheet, Math.floor(((ms - 380) / 1000) * 12) % 6, 32, 32, p.x - 16 * s, p.y - 30 * s, s);
    }
    if (ms >= 400) {
      for (let i = 0; i < SPARKS.length; i++) {
        const [sx, sy] = SPARKS[i];
        const f = ms < 1220 ? Math.floor((ms - 400) / 100) + i : Math.floor((ms - 1220) / 300) + i;
        if (ms < 800 || ms >= 1220) drawFrame(ctx, 'fx_sparkle', f % 4, 9, 9, sx, sy);
      }
    }
  }
  const B = result === 'phantom' ? BANNER.phantom : BANNER.escaped;
  const b = bannerAt(ms, result);
  const im = animImg(B.key);
  if (im && b.alpha > 0) {
    ctx.save();
    ctx.globalAlpha = b.alpha;
    const cx = B.x + im.width / 2, cy = B.y + im.height / 2 + b.dy;
    ctx.translate(Math.round(cx), Math.round(cy));
    ctx.scale(b.scale, b.scale);
    ctx.drawImage(im, -im.width / 2, -im.height / 2);
    ctx.restore();
  }
  return { shake };
}

function blitDest(w: number, h: number): { x: number; y: number; dw: number; dh: number; scale: number } {
  // integer scale (crisp pixels) when that keeps >= 85% of the contain size, else the exact fit
  const fit = Math.min(w / END_W, h / END_H);
  const scale = fit >= 1 && Math.floor(fit) / fit >= 0.85 ? Math.floor(fit) : fit;
  const dw = END_W * scale, dh = END_H * scale;
  return { scale, dw, dh, x: Math.floor((w - dw) / 2), y: Math.floor((h - dh) / 2) };
}

function blitContain(dest: CanvasRenderingContext2D, src: HTMLCanvasElement, w: number, h: number, shake: number, alpha: number): { x: number; y: number; scale: number } {
  const { x, y, dw, dh, scale } = blitDest(w, h);
  dest.imageSmoothingEnabled = false;
  dest.globalAlpha = alpha;
  // the letterbox is the palette's void, so the 240x260 shot reads as a framed stage
  dest.fillStyle = '#07060D';
  dest.fillRect(0, 0, w, h);
  dest.drawImage(src, 0, 0, END_W, END_H, x + Math.round(shake * scale), y, dw, dh);
  dest.globalAlpha = 1;
  return { x, y, scale };
}

/** Door rectangle in page (CSS) pixels given the stage size and page box. */
export function endDoorPageRectFromBox(
  cw: number,
  ch: number,
  box: { left: number; top: number },
): { x: number; y: number; w: number; h: number } | null {
  if (cw < 1 || ch < 1) return null;
  const { x, y, scale } = blitDest(cw, ch);
  return {
    x: box.left + x + END_DOOR.x * scale,
    y: box.top + y + END_DOOR.y * scale,
    w: END_DOOR.w * scale,
    h: END_DOOR.h * scale,
  };
}

/** Door rectangle in page (CSS) pixels, for overlap tests against the result card. */
export function endDoorPageRect(canvas: HTMLCanvasElement): { x: number; y: number; w: number; h: number } | null {
  return endDoorPageRectFromBox(canvas.clientWidth, canvas.clientHeight, canvas.getBoundingClientRect());
}

let buf: HTMLCanvasElement | null = null;
function buffer(): HTMLCanvasElement {
  if (!buf) {
    buf = document.createElement('canvas');
    buf.width = END_W;
    buf.height = END_H;
  }
  return buf;
}

export function drawEndTo(
  canvas: HTMLCanvasElement, u: number, result: EndResult, avatars: readonly EndAvatar[], tsec = 0,
  banner?: string, alpha = 1,
): void {
  const src = buffer();
  const bctx = src.getContext('2d');
  const dest = canvas.getContext('2d');
  if (!bctx || !dest) return;
  const { shake } = paintEndFrame(bctx, u, result, avatars, tsec);
  // blit in CSS px (the canvas is DPR-scaled), so the page-rect maths match
  const dpr = canvas.clientWidth > 0 ? canvas.width / canvas.clientWidth : 1;
  dest.setTransform(1, 0, 0, 1, 0, 0);
  if (alpha < 1) dest.clearRect(0, 0, canvas.width, canvas.height);
  dest.setTransform(dpr, 0, 0, dpr, 0, 0);
  const cw = canvas.clientWidth || canvas.width, ch = canvas.clientHeight || canvas.height;
  const map = blitContain(dest, src, cw, ch, shake, alpha);
  // banner text, drawn at screen resolution inside the banner's textRect so it stays readable
  const B = result === 'phantom' ? BANNER.phantom : BANNER.escaped;
  const b = bannerAt(u * END_MS, result);
  const text = banner ?? (result === 'phantom' ? 'The Phantom wins' : 'You escaped!');
  if (text && b.alpha > 0 && animImg(B.key)) {
    const im = animImg(B.key)!;
    const cx = map.x + (B.x + im.width / 2) * map.scale;
    const cy = map.y + (B.y + B.text.y + B.text.h / 2 + b.dy) * map.scale;
    const maxW = B.text.w * map.scale * b.scale;
    let size = Math.max(8, Math.floor(B.text.h * map.scale * 0.66 * b.scale));
    dest.save();
    dest.globalAlpha = b.alpha * alpha;
    dest.textAlign = 'center';
    dest.textBaseline = 'middle';
    const font = (s: number) => `700 ${s}px Georgia, 'Times New Roman', serif`;
    dest.font = font(size);
    while (size > 8 && dest.measureText(text).width > maxW) { size -= 1; dest.font = font(size); }
    dest.fillStyle = B.shadow;
    dest.fillText(text, Math.round(cx) + 1, Math.round(cy) + 1);
    dest.fillStyle = B.ink;
    dest.fillText(text, Math.round(cx), Math.round(cy));
    dest.restore();
  }
  dest.setTransform(1, 0, 0, 1, 0, 0);
}

function sizeCanvas(el: HTMLCanvasElement): void {
  const dpr = Math.max(1, Math.min(2, typeof devicePixelRatio === 'number' ? devicePixelRatio : 1));
  const w = Math.max(1, el.clientWidth || window.innerWidth);
  const h = Math.max(1, el.clientHeight || window.innerHeight);
  const W = Math.round(w * dpr), H = Math.round(h * dpr);
  if (el.width !== W) el.width = W;
  if (el.height !== H) el.height = H;
}

let running: { skip: () => void; done: Promise<void> } | null = null;

export function isEndAnimPlaying(): boolean {
  return running != null;
}

export function skipEndAnim(): void {
  running?.skip();
}

/**
 * Play the end shot on `canvas`. Resolves when it ends or is skipped.
 * Never await this around a server timer or the end-of-round flow.
 */
export function playEndAnim(opts: {
  canvas: HTMLCanvasElement;
  result: EndResult;
  avatars?: readonly EndAvatar[];
  reduced?: boolean;
  /** Banner text (the result title). */
  banner?: string;
}): Promise<void> {
  if (typeof document === 'undefined') return Promise.resolve();
  if (running) running.skip();
  const { canvas, result, banner } = opts;
  const avatars = opts.avatars ?? endAvatarRoster();
  const reduced = opts.reduced ?? (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches);
  sizeCanvas(canvas);
  const groups = preloadAnim('endings', 'characters', 'login', 'mansion');
  const duration = reduced ? END_REDUCED_MS : END_MS;
  let start = performance.now();
  let started = false;
  let raf = 0, settled = false;
  // wait for the art (at most 400 ms) so the shot does not start on an empty frame
  void Promise.race([groups, new Promise((r) => setTimeout(r, 400))]).then(() => {
    if (!started) { started = true; start = performance.now(); }
  });
  const cues = reduced ? [] : result === 'phantom' ? [{ at: 760, name: 'door-close' as const, fired: false }] : [{ at: 180, name: 'door-open' as const, fired: false }];
  let resolve!: () => void;
  const done = new Promise<void>((r) => { resolve = r; });
  const finish = (): void => {
    if (settled) return;
    settled = true;
    cancelAnimationFrame(raf);
    window.removeEventListener('resize', onResize);
    if (running?.done === done) running = null;
    flushEndJingle(); // skipped before the doors, or reduced motion: the jingle still plays
    resolve();
    // land on the final frame (also after a tap-skip)
    void groups.then(() => { if (!running && canvas.width > 1) drawEndTo(canvas, 1, result, avatars, END_MS / 1000, banner); });
  };
  const onResize = (): void => {
    sizeCanvas(canvas);
    const u = settled ? 1 : started ? cineProgress(performance.now() - start, duration) : 0;
    drawEndTo(canvas, reduced ? 1 : u, result, avatars, (performance.now() - start) / 1000, banner);
  };
  const tick = (now: number): void => {
    if (settled) return;
    sizeCanvas(canvas);
    const el = started ? now - start : 0;
    const u = cineProgress(el, duration);
    if (reduced) { flushEndJingle(); drawEndTo(canvas, 1, result, avatars, END_MS / 1000, banner, u); }
    else {
      for (const c of cues) if (!c.fired && el >= c.at) { c.fired = true; sting(c.name); flushEndJingle(); }
      drawEndTo(canvas, u, result, avatars, el / 1000, banner);
    }
    if (started && u >= 1) finish();
    else raf = requestAnimationFrame(tick);
  };
  window.addEventListener('resize', onResize);
  running = { skip: finish, done };
  raf = requestAnimationFrame(tick);
  return done;
}

export function stopEndAnim(): void {
  if (running) running.skip();
  running = null;
}
