/**
 * End-of-round mansion animation, drawn in code (no image files).
 * Fire-and-forget; a tap or prefers-reduced-motion jumps to the final frame.
 */
import { cineEase, cineProgress } from './cinematics';
import { PLAYER_COLOURS, type ColourId } from '../lobby/lobby';

export const END_MS = 2500;
export const END_AVATAR_COUNT = 5;
export const END_W = 240;
export const END_H = 260;

/** Timing, in linear 0–1 progress of the shot. */
export const END_TIMING = {
  /** Phantom: doors finish shutting. */
  shutBy: 0.48,
  /** Escaped: doors start opening. */
  openAfter: 0.08,
  /** Escaped: doors finish opening. */
  openBy: 0.52,
  /** First avatar starts running (escaped only). Last of five finishes at u=1. */
  avatarStart: 0.24,
  avatarStagger: 0.12,
  avatarDur: 0.28,
} as const;

export type EndResult = 'escaped' | 'phantom';
export type EndAvatar = { colour: ColourId; hex: string; filler: boolean };

export function endDurationMs(reduced: boolean): number {
  return reduced ? 0 : END_MS;
}

/**
 * Door openness 0 (shut) – 1 (open outward).
 * Phantom win: start open, hinge shut. Players win: start shut, open outward.
 */
export function doorOpenAt(u: number, result: EndResult): number {
  if (result === 'phantom') {
    if (u <= 0) return 1;
    if (u >= END_TIMING.shutBy) return 0;
    return 1 - cineEase(u / END_TIMING.shutBy);
  }
  if (u <= END_TIMING.openAfter) return 0;
  if (u >= END_TIMING.openBy) return 1;
  return cineEase((u - END_TIMING.openAfter) / (END_TIMING.openBy - END_TIMING.openAfter));
}

/** 0–1 how far avatar `i` has run from the doorway to the yard. */
export function avatarRunAt(u: number, i: number): number {
  const start = END_TIMING.avatarStart + i * END_TIMING.avatarStagger;
  if (u <= start) return 0;
  if (u >= start + END_TIMING.avatarDur) return 1;
  return cineEase((u - start) / END_TIMING.avatarDur);
}

/**
 * Always five figures: real non-Phantom players first (their lobby / hoodie
 * colours), then leftover lobby colours as fillers if the roster is short.
 * If there are more than five players, the first five non-Phantoms are used.
 */
export function endAvatarRoster(
  roster: readonly { colour?: unknown; role?: string }[] = [],
): EndAvatar[] {
  const preferred = roster.filter((p) => p.role !== 'phantom');
  const out: EndAvatar[] = [];
  const used = new Set<string>();
  const pushColour = (id: unknown, filler: boolean): void => {
    if (out.length >= END_AVATAR_COUNT) return;
    const c = PLAYER_COLOURS.find((x) => x.id === id) ?? PLAYER_COLOURS[0];
    if (used.has(c.id) && filler) return;
    out.push({ colour: c.id, hex: c.hex, filler });
    used.add(c.id);
  };
  for (const p of preferred) pushColour(p.colour, false);
  for (const c of PLAYER_COLOURS) pushColour(c.id, true);
  return out.slice(0, END_AVATAR_COUNT);
}

function fill(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, c: string): void {
  ctx.fillStyle = c;
  ctx.fillRect(Math.round(x), Math.round(y), Math.max(1, Math.round(w)), Math.max(1, Math.round(h)));
}

function shade(hex: string, amt: number): string {
  const n = parseInt(hex.slice(1), 16);
  const t = (c: number) => Math.max(0, Math.min(255, Math.round(c + amt)));
  const r = t((n >> 16) & 255), g = t((n >> 8) & 255), b = t(n & 255);
  return `#${((r << 16) | (g << 8) | b).toString(16).padStart(6, '0')}`;
}

function drawAvatar(
  ctx: CanvasRenderingContext2D,
  x: number, y: number, scale: number, hex: string, run: number,
): void {
  const s = Math.max(1, scale);
  const stride = Math.sin(run * Math.PI * 6) * s;
  // legs
  fill(ctx, x - 3 * s + stride, y - 4 * s, 2 * s, 5 * s, '#1a1410');
  fill(ctx, x + s - stride, y - 4 * s, 2 * s, 5 * s, '#1a1410');
  // hoodie body
  fill(ctx, x - 4 * s, y - 12 * s, 8 * s, 8 * s, hex);
  fill(ctx, x - 3 * s, y - 11 * s, 6 * s, 6 * s, shade(hex, 24));
  // hood
  fill(ctx, x - 4 * s, y - 16 * s, 8 * s, 6 * s, '#0c0a10');
  fill(ctx, x - 3 * s, y - 15 * s, 6 * s, 4 * s, shade(hex, -40));
  // face slit
  fill(ctx, x - 2 * s, y - 14 * s, 4 * s, 3 * s, '#c4a070');
  fill(ctx, x - s, y - 13 * s, 1 * s, 1 * s, '#1a1010');
  fill(ctx, x + s, y - 13 * s, 1 * s, 1 * s, '#1a1010');
}

function drawDoors(
  ctx: CanvasRenderingContext2D,
  dx: number, dy: number, dw: number, dh: number,
  open: number, glow: string, shadow: string,
): void {
  const leaf = dw / 2;
  // doorway interior + glow (visible as the leaves swing outward)
  fill(ctx, dx, dy, dw, dh, '#0a0606');
  if (open > 0.02) {
    const g = ctx.createLinearGradient(dx, dy, dx, dy + dh);
    g.addColorStop(0, glow);
    g.addColorStop(0.45, glow);
    g.addColorStop(1, 'rgba(0,0,0,0.35)');
    ctx.fillStyle = g;
    ctx.fillRect(dx, dy, dw, dh);
  }
  // ground shadow under the swing
  ctx.fillStyle = shadow;
  ctx.beginPath();
  ctx.ellipse(dx + dw / 2, dy + dh + 4, leaf * (0.45 + open * 1.1), 4 + open * 7, 0, 0, Math.PI * 2);
  ctx.fill();
  // Almost 90° so a fully open leaf is seen edge-on and the doorway reads clearly.
  const ang = open * 1.5;
  const cx = Math.cos(ang);
  const thick = Math.max(1, Math.round(3 + open * 3));
  // left leaf, hinge at left
  ctx.save();
  ctx.translate(dx, dy + dh);
  ctx.transform(cx, 0, 0, 1, 0, 0);
  fill(ctx, 0, -dh, leaf, dh, '#5a3820');
  fill(ctx, 2, -dh + 3, leaf - 5, dh * 0.4, '#3a2414');
  fill(ctx, 2, -dh * 0.5 + 2, leaf - 5, dh * 0.38, '#3a2414');
  fill(ctx, leaf - 4, -dh * 0.5, 2, 3, '#c9a227');
  if (open > 0.08) fill(ctx, leaf, -dh, thick, dh, '#1a1008');
  ctx.restore();
  // right leaf, hinge at right
  ctx.save();
  ctx.translate(dx + dw, dy + dh);
  ctx.transform(cx, 0, 0, 1, 0, 0);
  fill(ctx, -leaf, -dh, leaf, dh, '#4a2e18');
  fill(ctx, -leaf + 3, -dh + 3, leaf - 5, dh * 0.4, '#2e1c10');
  fill(ctx, -leaf + 3, -dh * 0.5 + 2, leaf - 5, dh * 0.38, '#2e1c10');
  fill(ctx, -leaf + 2, -dh * 0.5, 2, 3, '#c9a227');
  if (open > 0.08) fill(ctx, -leaf - thick, -dh, thick, dh, '#140c08');
  ctx.restore();
  // frame
  fill(ctx, dx - 3, dy - 3, dw + 6, 3, '#1a120e');
  fill(ctx, dx - 3, dy - 3, 3, dh + 6, '#1a120e');
  fill(ctx, dx + dw, dy - 3, 3, dh + 6, '#1a120e');
}

/** Paint one frame of the mansion ending into a 240×135 buffer. */
export function paintEndFrame(
  ctx: CanvasRenderingContext2D,
  u: number,
  result: EndResult,
  avatars: readonly EndAvatar[],
  tsec = 0,
): void {
  const w = END_W, h = END_H;
  const open = doorOpenAt(u, result);
  ctx.imageSmoothingEnabled = false;
  const escaped = result === 'escaped';
  // sky and ground (taller yard so figures have room below the house)
  fill(ctx, 0, 0, w, h, escaped ? '#0c120e' : '#12080a');
  fill(ctx, 0, 0, w, 118, escaped ? '#1a2430' : '#1a1e38');
  // moon
  ctx.fillStyle = escaped ? '#f6f0c8' : '#f2e6b0';
  ctx.beginPath();
  ctx.arc(w * 0.84, 28, 10, 0, Math.PI * 2);
  ctx.fill();
  fill(ctx, 0, 118, w, h - 118, escaped ? '#1a2818' : '#163018');
  // path from the doors to the yard
  ctx.fillStyle = escaped ? '#2a3220' : '#1c2818';
  ctx.beginPath();
  ctx.moveTo(w / 2 - 16, 148);
  ctx.lineTo(w / 2 + 16, 148);
  ctx.lineTo(w / 2 + 50, h);
  ctx.lineTo(w / 2 - 50, h);
  ctx.closePath();
  ctx.fill();
  // house
  const hw = 120, hh = 80;
  const hx = (w - hw) / 2, hy = 22;
  fill(ctx, hx, hy + 18, hw, hh - 18, '#2a2430');
  // siding
  ctx.fillStyle = '#322838';
  for (let y = hy + 22; y < hy + hh; y += 5) fill(ctx, hx, y, hw, 1, '#322838');
  ctx.fillStyle = '#1a1420';
  ctx.beginPath();
  ctx.moveTo(hx - 8, hy + 20);
  ctx.lineTo(hx + hw / 2, hy);
  ctx.lineTo(hx + hw + 8, hy + 20);
  ctx.closePath();
  ctx.fill();
  // chimney
  fill(ctx, hx + hw - 22, hy + 4, 10, 16, '#2a1e24');
  // windows with crossbars
  const win = escaped ? '#f8e890' : '#f0d878';
  for (const wx of [hx + 14, hx + hw - 30]) {
    fill(ctx, wx, hy + 30, 16, 14, win);
    fill(ctx, wx + 7, hy + 30, 2, 14, '#1a1420');
    fill(ctx, wx, hy + 36, 16, 2, '#1a1420');
  }
  if (!escaped) {
    const pulse = 0.4 + 0.3 * Math.sin(tsec * 6);
    ctx.fillStyle = `rgba(200,40,50,${(1 - open * 0.5) * pulse})`;
    ctx.fillRect(hx + 14, hy + 30, 16, 14);
    ctx.fillRect(hx + hw - 30, hy + 30, 16, 14);
  }
  const doorW = 32, doorH = 32;
  const doorX = hx + (hw - doorW) / 2, doorY = hy + hh - doorH;
  const glow = escaped
    ? `rgba(255, 230, 140, ${0.45 + open * 0.55})`
    : `rgba(200, 40, 70, ${0.35 + open * 0.5})`;
  const shadow = escaped ? 'rgba(0,0,0,0.4)' : 'rgba(20,0,0,0.55)';
  // halo behind the doors so the glow reads even mid-swing
  if (open > 0.04) {
    ctx.fillStyle = escaped
      ? `rgba(255, 220, 120, ${0.2 + open * 0.35})`
      : `rgba(200, 30, 55, ${0.2 + open * 0.35})`;
    ctx.beginPath();
    ctx.ellipse(doorX + doorW / 2, doorY + doorH * 0.55, 26 + open * 10, 18, 0, 0, Math.PI * 2);
    ctx.fill();
  } else if (!escaped && u >= END_TIMING.shutBy) {
    const ember = 0.16 + 0.1 * (0.5 + 0.5 * Math.sin(tsec * 3));
    ctx.fillStyle = `rgba(180, 30, 50, ${ember})`;
    ctx.beginPath();
    ctx.ellipse(doorX + doorW / 2, doorY + doorH * 0.5, 20, 14, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  drawDoors(ctx, doorX, doorY, doorW, doorH, open, glow, shadow);
  if (escaped) {
    const list = avatars.slice(0, END_AVATAR_COUNT);
    list.forEach((av, i) => {
      const run = avatarRunAt(u, i);
      if (run <= 0 && u < END_TIMING.avatarStart + i * END_TIMING.avatarStagger) return;
      const x0 = doorX + doorW / 2 + (i - 2) * 3;
      const y0 = doorY + doorH - 2;
      const x1 = 28 + i * 46;
      const y1 = h - 14;
      const x = x0 + (x1 - x0) * run;
      const y = y0 + (y1 - y0) * run;
      const sc = 0.7 + run * 1.05;
      drawAvatar(ctx, x, y, sc, av.hex, run);
    });
  }
}

/** House door in the 240×260 buffer (must match paintEndFrame). */
const END_DOOR = { x: 104, y: 70, w: 32, h: 32 } as const;

function blitDest(w: number, h: number): { x: number; y: number; dw: number; dh: number; scale: number } {
  const scale = Math.min(w / END_W, h / END_H);
  const dw = END_W * scale, dh = END_H * scale;
  return { scale, dw, dh, x: (w - dw) / 2, y: (h - dh) / 2 };
}

function blitContain(dest: CanvasRenderingContext2D, src: HTMLCanvasElement, w: number, h: number): void {
  dest.fillStyle = '#100c0a';
  dest.fillRect(0, 0, w, h);
  const { x, y, dw, dh } = blitDest(w, h);
  dest.imageSmoothingEnabled = false;
  dest.drawImage(src, 0, 0, END_W, END_H, Math.floor(x), Math.floor(y), dw, dh);
  if (y + dh < h) {
    dest.fillStyle = '#163018';
    dest.fillRect(0, Math.floor(y + dh) - 1, w, h - Math.floor(y + dh) + 1);
  }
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

export function drawEndTo(canvas: HTMLCanvasElement, u: number, result: EndResult, avatars: readonly EndAvatar[], tsec = 0): void {
  const src = buffer();
  const bctx = src.getContext('2d');
  const dest = canvas.getContext('2d');
  if (!bctx || !dest) return;
  paintEndFrame(bctx, u, result, avatars, tsec);
  blitContain(dest, src, canvas.width, canvas.height);
}

function sizeCanvas(el: HTMLCanvasElement): void {
  const dpr = Math.max(1, Math.min(2, typeof devicePixelRatio === 'number' ? devicePixelRatio : 1));
  const w = Math.max(1, el.clientWidth || window.innerWidth);
  const h = Math.max(1, el.clientHeight || window.innerHeight);
  el.width = Math.round(w * dpr);
  el.height = Math.round(h * dpr);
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
}): Promise<void> {
  if (typeof document === 'undefined') return Promise.resolve();
  if (running) running.skip();
  const { canvas, result } = opts;
  const avatars = opts.avatars ?? endAvatarRoster();
  const reduced = opts.reduced ?? (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches);
  sizeCanvas(canvas);
  if (reduced) {
    drawEndTo(canvas, 1, result, avatars, 0);
    return Promise.resolve();
  }
  const duration = END_MS;
  const start = performance.now();
  let raf = 0, settled = false;
  let resolve!: () => void;
  const done = new Promise<void>((r) => { resolve = r; });
  const finish = (): void => {
    if (settled) return;
    settled = true;
    cancelAnimationFrame(raf);
    window.removeEventListener('resize', onResize);
    drawEndTo(canvas, 1, result, avatars, duration / 1000);
    if (running?.done === done) running = null;
    resolve();
  };
  const onResize = (): void => {
    sizeCanvas(canvas);
    const u = cineProgress(performance.now() - start, duration);
    drawEndTo(canvas, settled ? 1 : u, result, avatars, (performance.now() - start) / 1000);
  };
  const tick = (now: number): void => {
    if (settled) return;
    sizeCanvas(canvas);
    const u = cineProgress(now - start, duration);
    drawEndTo(canvas, u, result, avatars, (now - start) / 1000);
    if (u >= 1) finish();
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
