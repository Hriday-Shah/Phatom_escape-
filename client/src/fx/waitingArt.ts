/**
 * Pixel-art waiting rooms, drawn in code: the players' foyer and the Phantom's attic lair.
 * No photos, no external assets. Animation is capped and pauses when hidden or reduced-motion.
 */
export const WAIT_W = 240;
export const WAIT_H = 135;
export const WAIT_FPS = 20;

import { sting } from '../audio/director';

const C = {
  wall: '#3a322c',
  wall2: '#2e2824',
  paper: '#4a4036',
  paper2: '#3f3830',
  trim: '#1c1612',
  floor: '#2a2018',
  floor2: '#201810',
  wood: '#4a3220',
  sconce: '#f0d878',
  sconceDim: '#6a5020',
  clock: '#2a1e14',
  clockFace: '#e8dcb0',
  pendulum: '#c9a227',
  portrait: '#1a1210',
  frame: '#3a2a18',
  skin: '#c4a070',
  eye: '#1a1010',
  fog: '#c8d0d8',
  beam: '#2a2018',
  attic: '#1a1410',
  bulb: '#fff3b0',
  scratch: '#0a0808',
  phantom: '#050308',
};

function fill(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, c: string): void {
  ctx.fillStyle = c;
  ctx.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h));
}
function pixel(ctx: CanvasRenderingContext2D, x: number, y: number, c: string): void {
  fill(ctx, x, y, 1, 1, c);
}

export function sconceGlow(timeSec: number, id: number, dim = 0): number {
  const pulse = 0.62 + 0.38 * Math.sin(timeSec * (1.4 + id * 0.33) + id);
  const flick = Math.sin(timeSec * 17 + id * 3) > 0.9 ? 0.35 : 1;
  const v = pulse * flick * (1 - 0.75 * dim);
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/** Pendulum angle (-1..1) and hand angles in radians, from remaining ms or wall time. */
export function clockMotion(timeSec: number, remainingMs: number | null, hush = false): { pend: number; min: number; hour: number } {
  const pend = hush ? 0 : Math.sin(timeSec * Math.PI * 1.15);
  if (remainingMs != null && Number.isFinite(remainingMs)) {
    const s = Math.max(0, remainingMs) / 1000;
    // Sweep the minute hand as a countdown (one revolution per 60s).
    const min = -Math.PI / 2 - (s / 60) * Math.PI * 2;
    const hour = -Math.PI / 2 - (s / 3600) * Math.PI * 2;
    return { pend, min, hour };
  }
  const d = timeSec % 43200;
  return { pend, min: -Math.PI / 2 + (d / 60) * Math.PI * 2, hour: -Math.PI / 2 + (d / 3600) * Math.PI * 2 };
}

export function portraitGaze(originX: number, originY: number, lookX: number, lookY: number): { dx: number; dy: number } {
  const ax = lookX - originX, ay = lookY - originY;
  const len = Math.hypot(ax, ay) || 1;
  return { dx: Math.max(-2, Math.min(2, (ax / len) * 2)), dy: Math.max(-2, Math.min(2, (ay / len) * 2)) };
}

function drawSconce(ctx: CanvasRenderingContext2D, x: number, y: number, glow: number): void {
  fill(ctx, x - 2, y, 5, 3, C.trim);
  fill(ctx, x - 1, y + 3, 3, 5, glow > 0.4 ? C.sconce : C.sconceDim);
  if (glow > 0.55) {
    pixel(ctx, x - 3, y + 5, C.sconce);
    pixel(ctx, x + 3, y + 5, C.sconce);
    pixel(ctx, x, y + 9, C.sconce);
  }
}

/**
 * `look` is the gaze target in scene pixels. `dim` 0–1 dims the sconces (search-start).
 * `shadows` optional avatar positions (scene x) for wobbling floor shadows.
 */
export function drawFoyer(
  ctx: CanvasRenderingContext2D,
  timeSec: number,
  opts: {
    lookX?: number; lookY?: number; remainingMs?: number | null; dim?: number;
    /** Per-sconce dim 0–1; when set, overrides the shared `dim` for each lamp. */
    sconceDims?: readonly number[];
    /** Freeze the pendulum (and, with setClockHush, the chime) — search-start hush. */
    hush?: boolean;
    reduced?: boolean; shadows?: number[];
  } = {},
): void {
  const reduced = !!opts.reduced;
  const dim = opts.dim ?? 0;
  const dims = opts.sconceDims;
  const dimOf = (id: number): number => (dims && dims[id] != null ? dims[id]! : dim);
  const t = timeSec;
  fill(ctx, 0, 0, WAIT_W, 92, C.wall);
  // wallpaper panels
  for (let x = 0; x < WAIT_W; x += 20) fill(ctx, x, 8, 18, 80, x % 40 ? C.paper : C.paper2);
  fill(ctx, 0, 88, WAIT_W, 4, C.trim);
  fill(ctx, 0, 92, WAIT_W, 43, C.floor);
  for (let y = 96; y < WAIT_H; y += 5) fill(ctx, 0, y, WAIT_W, 1, C.floor2);
  // faint sliding shapes on the wallpaper
  if (!reduced) {
    const sx = Math.round((t * 8) % (WAIT_W + 40) - 20);
    fill(ctx, sx, 24, 16, 6, '#00000018');
    fill(ctx, (sx + 80) % WAIT_W, 50, 10, 18, '#00000014');
  }
  drawSconce(ctx, 28, 22, reduced ? 0.7 * (1 - dimOf(0)) : sconceGlow(t, 0, dimOf(0)));
  drawSconce(ctx, 212, 22, reduced ? 0.7 * (1 - dimOf(1)) : sconceGlow(t, 1, dimOf(1)));
  // grandfather clock
  const ck = clockMotion(t, opts.remainingMs ?? null, !!opts.hush);
  fill(ctx, 14, 40, 22, 70, C.clock);
  fill(ctx, 16, 42, 18, 16, C.trim);
  fill(ctx, 18, 44, 14, 14, C.clockFace);
  const cx = 25, cy = 51;
  const hand = (ang: number, len: number, c: string) => {
    const x2 = cx + Math.cos(ang) * len, y2 = cy + Math.sin(ang) * len;
    ctx.strokeStyle = c; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(x2, y2); ctx.stroke();
  };
  if (ctx.strokeStyle !== undefined) {
    hand(ck.hour, 4, C.trim);
    hand(ck.min, 6, C.trim);
  }
  pixel(ctx, cx, cy, C.pendulum);
  const px = 25 + Math.round(ck.pend * 5);
  fill(ctx, 24, 62, 2, 28, C.wood);
  fill(ctx, px - 1, 88, 4, 6, C.pendulum);
  // portrait whose eyes follow
  fill(ctx, 170, 18, 28, 36, C.frame);
  fill(ctx, 173, 21, 22, 30, C.portrait);
  fill(ctx, 178, 28, 12, 10, C.skin);
  const gaze = portraitGaze(184, 32, opts.lookX ?? 184, opts.lookY ?? 32);
  fill(ctx, 180, 31, 3, 3, '#efe6d0');
  fill(ctx, 187, 31, 3, 3, '#efe6d0');
  pixel(ctx, 181 + Math.round(gaze.dx), 32 + Math.round(gaze.dy), C.eye);
  pixel(ctx, 188 + Math.round(gaze.dx), 32 + Math.round(gaze.dy), C.eye);
  fill(ctx, 176, 42, 16, 8, '#2a1820');
  // wobbling shadows of waiting avatars
  const shadows = opts.shadows ?? [80, 110, 140, 160];
  shadows.forEach((x, i) => {
    const wob = reduced ? 0 : Math.round(Math.sin(t * 1.6 + i) * 2);
    fill(ctx, x + wob, 118, 14, 5, '#0a080866');
    fill(ctx, x + 2 + wob, 100, 10, 20, '#1a1218aa');
    fill(ctx, x + 3 + wob, 94, 8, 8, '#2a2428');
  });
}

export function atticPhantomX(timeSec: number): { x: number; facing: 1 | -1 } {
  const u = ((timeSec % 8) / 8);
  const x = u < 0.5 ? 50 + u * 2 * 130 : 180 - (u - 0.5) * 2 * 130;
  return { x: Math.round(x), facing: u < 0.5 ? 1 : -1 };
}

export function drawAttic(
  ctx: CanvasRenderingContext2D,
  timeSec: number,
  opts: { reduced?: boolean; fog?: number; scratches?: number } = {},
): void {
  const reduced = !!opts.reduced;
  const fog = opts.fog ?? 1;
  const t = timeSec;
  fill(ctx, 0, 0, WAIT_W, WAIT_H, C.attic);
  // slanted roof
  for (let i = 0; i < 40; i++) fill(ctx, 0, i, 4 + i * 3, 1, C.beam);
  for (let i = 0; i < 40; i++) fill(ctx, WAIT_W - (4 + i * 3), i, 4 + i * 3, 1, C.beam);
  fill(ctx, 0, 40, WAIT_W, 4, C.beam);
  fill(ctx, 0, 100, WAIT_W, 35, '#16100c');
  // swinging bulb
  const swing = reduced ? 0 : Math.sin(t * 1.3) * 10;
  const bx = 120 + Math.round(swing);
  fill(ctx, 119, 0, 2, 18 + Math.abs(Math.round(swing * 0.3)), '#2a2420');
  fill(ctx, bx - 3, 20, 6, 6, C.bulb);
  if (!reduced) {
    // dust in the cone
    for (let i = 0; i < 12; i++) {
      const dx = ((t * 9 + i * 17) % 50) - 25;
      const dy = 28 + ((t * 11 + i * 9) % 50);
      pixel(ctx, bx + Math.round(dx * 0.4), dy, '#fff8c8aa');
    }
  }
  // light pool
  fill(ctx, bx - 24, 100, 48, 8, '#3a3020');
  // claw scratches that accumulate
  const n = Math.max(1, Math.min(8, opts.scratches ?? 4));
  for (let i = 0; i < n; i++) {
    const x = 200 + (i % 3);
    const y = 50 + i * 6;
    fill(ctx, x, y, 18 - i, 1, C.scratch);
    fill(ctx, x + 1, y + 2, 16 - i, 1, C.scratch);
  }
  // pacing Phantom under the beam
  const p = atticPhantomX(reduced ? 2 : t);
  fill(ctx, p.x, 78, 10, 22, C.phantom);
  fill(ctx, p.x + 2, 72, 6, 8, C.phantom);
  pixel(ctx, p.x + (p.facing > 0 ? 6 : 2), 76, '#3a1020');
  // breathing fog on the floor
  if (fog > 0) {
    ctx.fillStyle = `rgba(180, 190, 200, ${0.18 * fog})`;
    ctx.fillRect(0, 108, WAIT_W, 27);
    const fx = Math.round((t * 12) % WAIT_W);
    fill(ctx, fx, 112, 40, 10, `rgba(200,210,220,${0.12 * fog})`);
    fill(ctx, (fx + 90) % WAIT_W, 118, 50, 8, `rgba(200,210,220,${0.1 * fog})`);
  }
}

export type WaitScene = 'foyer' | 'attic';

export interface WaitHandle {
  setScene(s: WaitScene): void;
  setLook(x: number, y: number): void;
  setRemaining(ms: number | null): void;
  setDim(d: number): void;
  destroy(): void;
}

export function mountWaitingArt(root: HTMLElement, initial: WaitScene): WaitHandle {
  let canvas = root.querySelector<HTMLCanvasElement>('.pe-wait-art');
  if (!canvas) {
    canvas = document.createElement('canvas');
    canvas.className = 'pe-wait-art';
    canvas.setAttribute('aria-hidden', 'true');
    root.prepend(canvas);
  }
  const buf = document.createElement('canvas');
  buf.width = WAIT_W; buf.height = WAIT_H;
  const bctx = buf.getContext('2d');
  const dest = canvas.getContext('2d');
  let scene: WaitScene = initial;
  let lookX = 184, lookY = 32;
  let remaining: number | null = null;
  let prevRemain: number | null = null;
  let lastFoyerMinute = 0;
  let dim = 0;
  let raf = 0, last = 0, acc = 0, start = performance.now(), alive = true;

  const reduced = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const visible = () => !root.hidden && typeof document !== 'undefined' && !document.hidden;

  const paint = (now: number): void => {
    if (!bctx || !dest || !canvas) return;
    const t = (now - start) / 1000;
    if (scene === 'foyer') drawFoyer(bctx, t, { lookX, lookY, remainingMs: remaining, dim, reduced: reduced() });
    else drawAttic(bctx, t, { reduced: reduced(), fog: 1, scratches: 3 + Math.floor((t % 16) / 2) });
    const w = canvas.width, h = canvas.height;
    dest.fillStyle = '#100c0a';
    dest.fillRect(0, 0, w, h);
    dest.imageSmoothingEnabled = false;
    const scale = Math.max(1, Math.min(w / WAIT_W, h / WAIT_H));
    const dw = WAIT_W * scale, dh = WAIT_H * scale;
    dest.drawImage(buf, 0, 0, WAIT_W, WAIT_H, Math.floor((w - dw) / 2), Math.floor((h - dh) / 2), dw, dh);
  };

  const resize = (): void => {
    canvas!.width = Math.max(1, root.clientWidth || window.innerWidth);
    canvas!.height = Math.max(1, root.clientHeight || window.innerHeight);
    paint(performance.now());
  };
  const tick = (now: number): void => {
    if (!alive) return;
    raf = requestAnimationFrame(tick);
    if (!visible() || reduced()) { last = now; return; }
    if (!last) last = now;
    acc += now - last; last = now;
    if (acc < 1000 / WAIT_FPS) return;
    acc %= 1000 / WAIT_FPS;
    paint(now);
    // Grandfather clock: a deep chime on remaining-minute crossings, and once
    // a wall-clock minute in the foyer lobby (no remaining). The 8s SFX gap
    // stops a double fire if setRemaining and the tick both notice the same minute.
    if (visible()) {
      if (remaining != null && remaining > 0 && prevRemain != null && prevRemain > 0) {
        if (Math.floor((remaining - 1) / 60_000) < Math.floor((prevRemain - 1) / 60_000)) {
          sting('chime');
        }
      } else if (scene === 'foyer' && remaining == null) {
        const min = Math.floor((now - start) / 60_000);
        if (min > lastFoyerMinute) {
          lastFoyerMinute = min;
          sting('chime');
        }
      }
    }
  };
  const onMove = (e: PointerEvent) => {
    const r = canvas!.getBoundingClientRect();
    const scale = Math.min(r.width / WAIT_W, r.height / WAIT_H) || 1;
    const ox = r.left + (r.width - WAIT_W * scale) / 2;
    const oy = r.top + (r.height - WAIT_H * scale) / 2;
    lookX = (e.clientX - ox) / scale;
    lookY = (e.clientY - oy) / scale;
  };

  window.addEventListener('resize', resize);
  root.addEventListener('pointermove', onMove);
  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => resize()) : null;
  ro?.observe(root);
  resize();
  raf = requestAnimationFrame(tick);
  return {
    setScene(s) { scene = s; paint(performance.now()); },
    setLook(x, y) { lookX = x; lookY = y; },
    setRemaining(ms) {
      if (ms != null && ms > 0 && prevRemain != null && prevRemain > 0) {
        if (Math.floor((ms - 1) / 60_000) < Math.floor((prevRemain - 1) / 60_000)) {
          sting('chime');
        }
      }
      prevRemain = ms;
      remaining = ms;
    },
    setDim(d) { dim = d; },
    destroy() {
      alive = false;
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', resize);
      root.removeEventListener('pointermove', onMove);
      ro?.disconnect();
    },
  };
}
