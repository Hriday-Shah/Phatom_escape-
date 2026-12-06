/**
 * The waiting rooms, in the designer's anim-v1 pixel art (public/assets/anim/foyer, attic,
 * characters): the players' foyer and the Phantom's attic lair. Scenes are painted into an art
 * buffer (480x270 wide / 270x480 tall, chosen by aspect) and cover-blitted, nearest-neighbour.
 * The painters are shared with the cinematics so the transitions land on the same frame.
 * Animation is capped, pauses when hidden, and reduced motion holds a still frame.
 */
import { sting } from '../audio/director';
import { animImg, avatarSheet, drawFrame, drawImg, hash01, pingPong, preloadAnim, sceneBuffer, tileX } from './animAssets';

export const WAIT_FPS = 20;

/** Pendulum angle (-1..1) and hand angles in radians, from remaining ms or wall time. */
export function clockMotion(timeSec: number, remainingMs: number | null, hush = false): { pend: number; min: number; hour: number } {
  const pend = hush ? 0 : Math.sin(timeSec * Math.PI * 2);
  if (remainingMs != null && Number.isFinite(remainingMs)) {
    const s = Math.max(0, remainingMs) / 1000;
    // the minute hand sweeps as a countdown (one turn a minute); the hour hand moves 30 deg an hour
    const min = -Math.PI / 2 - (s / 60) * Math.PI * 2;
    const hour = -Math.PI / 2 - (s / 3600) * (Math.PI / 6) * 12;
    return { pend, min, hour };
  }
  const d = timeSec % 43200;
  return { pend, min: -Math.PI / 2 + (d / 60) * Math.PI * 2, hour: -Math.PI / 2 + (d / 3600) * Math.PI * 2 };
}

/** Countdown rects on foyer_clock (lobbies.md): SS in the face, M:SS across the case. */
export const COUNTDOWN_RECT_FACE = { x: 14, y: 20, w: 12, h: 8 } as const;
export const COUNTDOWN_RECT_HMS = { x: 8, y: 20, w: 24, h: 8 } as const;

/**
 * foyer_clock_digits frames for the remaining time: up to 99 s as two digits (SS, face rect),
 * longer as M:SS (colon = frame 10, case rect; capped at 9:59). Null when there is no countdown.
 */
export function countdownGlyphs(remainingMs: number | null | undefined): { frames: number[]; rect: typeof COUNTDOWN_RECT_FACE | typeof COUNTDOWN_RECT_HMS } | null {
  if (remainingMs == null || !Number.isFinite(remainingMs)) return null;
  const s = Math.ceil(Math.max(0, remainingMs) / 1000);
  if (s <= 99) return { frames: [Math.floor(s / 10), s % 10], rect: COUNTDOWN_RECT_FACE };
  const c = Math.min(599, s);
  const ss = c % 60;
  return { frames: [Math.floor(c / 60), 10, Math.floor(ss / 10), ss % 10], rect: COUNTDOWN_RECT_HMS };
}

/** Pendulum frame 0..4 (-14..+14 deg) from the swing (-1..1). */
export function pendulumFrame(pend: number): number {
  return Math.max(0, Math.min(4, Math.round((pend + 1) * 2)));
}

/** Portrait frame: 0 eyes_centre, 1 eyes_left, 2 eyes_right, from the target x in a scene `w` wide. */
export function portraitFrame(targetX: number, w: number): number {
  if (targetX < w / 3) return 1;
  if (targetX > (2 * w) / 3) return 2;
  return 0;
}

/** Lit sconce flicker frame (0-2: lit_a/b/c), a random pick every 80-160 ms, desynced per sconce. */
export function sconceLitFrame(ms: number, i: number): number {
  const step = Math.floor((ms + i * 53) / (80 + Math.floor(hash01(i, 7) * 80)));
  return Math.floor(hash01(step, i) * 3) % 3;
}

/** Closer-camera foyer (lobbies.md, rework 2): two sconces, 2x portrait, 2x avatars in staggered rows (up to 15). */
export const FOYER = {
  wide: {
    w: 480, h: 270, bg: 'foyer_backdrop_wide', overhead: 'foyer_overhead_wide', shapesY: 16,
    clock: [432, 104] as const, portrait: [196, 14] as const,
    sconces: [[28, 68], [356, 68]] as const,
    /** Avatar feet (origin (32,60) at 2x), in fill order: centre first, alternating rows. */
    slots: [[220, 244], [180, 224], [300, 244], [260, 224], [140, 244], [340, 224], [380, 244], [100, 224], [60, 204], [160, 204], [240, 204], [320, 204], [400, 204], [80, 184], [200, 184]] as const,
  },
  tall: {
    w: 270, h: 480, bg: 'foyer_backdrop_tall', overhead: 'foyer_overhead_tall', shapesY: 24,
    clock: [200, 286] as const, portrait: [91, 40] as const,
    sconces: [[8, 148], [154, 148]] as const,
    slots: [[112, 470], [84, 444], [140, 444], [56, 470], [168, 470], [112, 418], [56, 418], [168, 418], [84, 392], [140, 392], [196, 392], [56, 392], [168, 366], [112, 366], [84, 366]] as const,
  },
} as const;

/**
 * Foyer cover-crop focus (art y at the screen centre, zoom 1): screens that cut height keep the
 * front row's feet and shadows (wide 248, tall 476) on screen and crop the ceiling instead.
 */
export function foyerFocusY(tall: boolean, w: number, h: number): number {
  const F = tall ? FOYER.tall : FOYER.wide;
  return floorFocusY(F.h, (tall ? 476 : 248) + 6, F.w, w, h);
}
/** Attic: keep the 2x Phantom's feet (baseline + 6) on screen. */
export function atticFocusY(tall: boolean, w: number, h: number): number {
  const A = tall ? ATTIC.tall : ATTIC.wide;
  return floorFocusY(A.h, A.base + 6, A.w, w, h);
}
function floorFocusY(artH: number, keep: number, artW: number, w: number, h: number): number {
  const s = Math.max(w / artW, h / artH);
  const visH = h / s;
  const bottom = Math.min(artH, Math.max(visH, keep));
  return bottom - visH / 2;
}

/** Where `n` lobby avatars stand (feet, art px), drawn back row first. */
const spotCache = new Map<string, Array<{ x: number; y: number; slot: number }>>();
export function foyerAvatarSpots(n: number, tall: boolean): Array<{ x: number; y: number; slot: number }> {
  const id = `${tall ? 't' : 'w'}${n}`;
  const hit = spotCache.get(id);
  if (hit) return hit;
  const F = tall ? FOYER.tall : FOYER.wide;
  const out: Array<{ x: number; y: number; slot: number }> = [];
  for (let i = 0; i < Math.min(n, F.slots.length); i++) out.push({ x: F.slots[i][0], y: F.slots[i][1], slot: i });
  out.sort((p, q) => p.y - q.y);
  spotCache.set(id, out);
  return out;
}

export interface FoyerOpts {
  remainingMs?: number | null;
  hush?: boolean;
  /** Per-sconce frame override (0-5); null/undefined = the lit flicker. */
  sconceFrame?: (i: number) => number | null;
  /** Pendulum frame override (search-start slows it, then holds f2). */
  pendulum?: number | null;
  /** Fixed clock time (s) for the hands (frozen when the search starts). */
  handsAt?: number | null;
  portrait?: number | null;
  avatars?: readonly string[];
  /** Avatar shadow alpha (they follow the light). */
  shadowAlpha?: number;
  /** Wallpaper drift, art px/s (6; search-start speeds it up). */
  shapeSpeed?: number;
  lookX?: number | null;
  still?: boolean;
}

function drawHand(ctx: CanvasRenderingContext2D, key: string, ang: number, pivotY: number, cx: number, cy: number): void {
  const hand = animImg(key);
  if (!hand) return;
  ctx.save();
  ctx.translate(cx + 20, cy + 24);
  ctx.rotate(ang + Math.PI / 2);
  ctx.drawImage(hand, -2, -pivotY);
  ctx.restore();
}

/** Paint the foyer lobby into an art buffer (FOYER.wide / FOYER.tall size). */
export function paintFoyer(ctx: CanvasRenderingContext2D, tall: boolean, ms: number, o: FoyerOpts = {}): void {
  const F = tall ? FOYER.tall : FOYER.wide;
  const t = o.still ? 0 : ms;
  ctx.clearRect(0, 0, F.w, F.h);
  drawImg(ctx, F.bg, 0, 0);
  // living wallpaper: slides right, breathing 0.5-1 over 4 s
  ctx.globalAlpha = 0.75 + 0.25 * Math.sin((t / 4000) * Math.PI * 2);
  tileX(ctx, 'foyer_wallpaper_shapes', -((t / 1000) * (o.shapeSpeed ?? 6)), F.shapesY, F.w, undefined, 0, 2);
  ctx.globalAlpha = 1;
  for (let i = 0; i < F.sconces.length; i++) {
    const [x, y] = F.sconces[i];
    const f = o.sconceFrame?.(i) ?? (o.still ? 0 : sconceLitFrame(t, i));
    drawFrame(ctx, 'foyer_sconce', f, 96, 96, x, y);
  }
  const [cx, cy] = F.clock;
  drawImg(ctx, 'foyer_clock', cx, cy);
  const cm = clockMotion(o.handsAt ?? t / 1000, o.handsAt != null ? null : o.remainingMs ?? null, !!o.hush);
  drawFrame(ctx, 'foyer_clock_pendulum', o.pendulum ?? (o.still || o.hush ? 2 : pingPong(t, 5, 1000)), 18, 48, cx + 11, cy + 44);
  // A running countdown shows digits (1x, 6 px stride) and hides the hands + their pivot.
  const digits = o.handsAt == null && animImg('foyer_clock_digits') ? countdownGlyphs(o.remainingMs) : null;
  if (digits) {
    digits.frames.forEach((f, i) => drawFrame(ctx, 'foyer_clock_digits', f, 6, 8, cx + digits.rect.x + i * 6, cy + digits.rect.y));
  } else {
    drawHand(ctx, 'foyer_clock_hand_hour', cm.hour, 9, cx, cy);
    drawHand(ctx, 'foyer_clock_hand_minute', cm.min, 12, cx, cy);
  }
  const spots = foyerAvatarSpots(o.avatars?.length ?? 0, tall);
  let look = o.portrait;
  if (look == null) {
    const px = F.portrait[0] + 44;
    let target = o.lookX ?? null;
    if (target == null && spots.length) target = spots.reduce((b, s) => (Math.abs(s.x - px) < Math.abs(b - px) ? s.x : b), spots[0].x);
    look = target == null ? 0 : portraitFrame(target, F.w);
  }
  drawFrame(ctx, 'foyer_portrait', look, 44, 56, F.portrait[0], F.portrait[1], 2);
  if (o.avatars) {
    for (const sp of spots) {
      const i = sp.slot;
      ctx.globalAlpha = o.shadowAlpha ?? 1;
      drawFrame(ctx, 'fx_avatar_shadow', o.still ? 0 : Math.floor(hash01(Math.floor(t / 170), i) * 3), 28, 10, sp.x - 28, sp.y - 8, 2);
      ctx.globalAlpha = 1;
      const sheet = avatarSheet(o.avatars[i]);
      if (sheet) drawFrame(ctx, sheet, 12 + ((o.still ? 0 : Math.floor(t / 166)) + i) % 6, 32, 32, sp.x - 32, sp.y - 60, 2);
    }
  }
}

/** Closer-camera attic (lobbies.md / manifest, rework 2). The Phantom is drawn at 2x. */
export const ATTIC = {
  wide: { w: 480, h: 270, bg: 'attic_backdrop_wide', hook: [240, 47] as const, base: 256, scratch: [384, 70] as const, fogY: [208, 220] as const, pace: [90, 390] as const },
  tall: { w: 270, h: 480, bg: 'attic_backdrop_tall', hook: [135, 67] as const, base: 452, scratch: [174, 100] as const, fogY: [404, 416] as const, pace: [48, 222] as const },
} as const;

/** Bulb swing frame (0-4, ping-pong over 2.4 s) and the light on the walls (0.2-1). */
export function bulbSwing(ms: number): { frame: number; light: number } {
  const ph = (ms % 2400) / 2400;
  return { frame: pingPong(ms, 5, 2400), light: 0.6 + 0.4 * Math.cos(ph * Math.PI * 2) };
}

export type PhantomRow = 'walk_right' | 'walk_left' | 'idle_front' | 'claw_drag';
const ROW: Record<PhantomRow, number> = { walk_right: 0, walk_left: 1, idle_front: 2, claw_drag: 3 };
export const PHANTOM_FPS: Record<PhantomRow, number> = { walk_right: 8, walk_left: 8, idle_front: 6, claw_drag: 8 };

/**
 * The Phantom's attic pacing: x pace[0]<->pace[1] on the floor, a 0.8 s idle at each end, and on
 * every 3rd lap a claw_drag at the right end. Pure; `x` is the sprite origin (feet).
 */
export function atticPace(ms: number, tall: boolean): { x: number; row: PhantomRow; frame: number; claws: number } {
  const [a, b] = (tall ? ATTIC.tall : ATTIC.wide).pace;
  const walk = ((b - a) / 64) * 1000; // 64 art px/s (2x sprite)
  const idle = 800, claw = 1500;
  const lap = (n: number) => walk * 2 + idle * 2 + (n % 3 === 2 ? claw : 0);
  let t = ms, n = 0;
  const three = lap(0) + lap(1) + lap(2);
  const cycles = Math.floor(t / three);
  t -= cycles * three;
  while (t >= lap(n)) { t -= lap(n); n++; }
  const claws = cycles + (n > 2 ? 1 : 0);
  const fr = (row: PhantomRow, local: number) => Math.floor((local / 1000) * PHANTOM_FPS[row]) % 6;
  if (t < walk) return { x: a + (b - a) * (t / walk), row: 'walk_right', frame: fr('walk_right', t), claws };
  t -= walk;
  if (n % 3 === 2) {
    if (t < claw) return { x: b, row: 'claw_drag', frame: fr('claw_drag', t), claws };
    t -= claw;
  }
  if (t < idle) return { x: b, row: 'idle_front', frame: fr('idle_front', t), claws: claws + (n % 3 === 2 ? 1 : 0) };
  t -= idle;
  const c2 = claws + (n % 3 === 2 ? 1 : 0);
  if (t < walk) return { x: b - (b - a) * (t / walk), row: 'walk_left', frame: fr('walk_left', t), claws: c2 };
  t -= walk;
  return { x: a, row: 'idle_front', frame: fr('idle_front', t), claws: c2 };
}

/** Draw the Phantom (origin (24,46) x scale = feet) from the phantom_cine sheet. */
export function drawPhantom(ctx: CanvasRenderingContext2D, row: PhantomRow, frame: number, x: number, y: number, alpha = 1, scale = 1): void {
  if (alpha <= 0) return;
  ctx.globalAlpha = alpha;
  drawFrame(ctx, 'phantom_cine', ROW[row] * 6 + (frame % 6), 48, 48, x - 24 * scale, y - 46 * scale, scale);
  ctx.globalAlpha = 1;
}

export interface AtticOpts {
  bulbFrame?: number;
  /** Light intensity multiplier 0-1 (flicker on entry, dim on exit). */
  light?: number;
  fog?: number;
  /** null hides her; undefined = the lobby pacing. */
  phantom?: { x: number; row: PhantomRow; frame: number; alpha?: number } | null;
  /** Scratch stage 0-2, -1 none. undefined = from the pacing (at least stage 2 in the lobby). */
  scratch?: number;
  still?: boolean;
}

export function paintAttic(ctx: CanvasRenderingContext2D, tall: boolean, ms: number, o: AtticOpts = {}): void {
  const A = tall ? ATTIC.tall : ATTIC.wide;
  const t = o.still ? 0 : ms;
  const sw = bulbSwing(t);
  const bulb = o.bulbFrame ?? (o.still ? 2 : sw.frame);
  const light = (o.light ?? 1) * (o.bulbFrame != null ? 1 : sw.light);
  ctx.clearRect(0, 0, A.w, A.h);
  drawImg(ctx, A.bg, 0, 0);
  const pace = o.phantom === undefined ? atticPace(t, tall) : null;
  const stage = o.scratch ?? 2;
  if (stage >= 0) {
    ctx.globalAlpha = 0.5 + 0.5 * Math.min(1, light);
    drawFrame(ctx, 'attic_claw_scratch', Math.min(2, stage), 48, 40, A.scratch[0], A.scratch[1], 2);
    ctx.globalAlpha = 1;
  }
  const [hx, hy] = A.hook;
  if (light > 0) {
    ctx.globalAlpha = Math.min(1, light);
    drawFrame(ctx, 'attic_bulb_light', bulb, 320, 320, hx - 160, hy - 110);
    ctx.globalAlpha = 1;
  }
  const ph = o.phantom ?? (pace ? { x: pace.x, row: pace.row, frame: o.still ? 0 : pace.frame, alpha: 1 } : null);
  if (ph) drawPhantom(ctx, ph.row, ph.frame, ph.x, A.base, ph.alpha ?? 1, 2);
  drawFrame(ctx, 'attic_bulb', bulb, 48, 64, hx - 24, hy);
  if (light > 0) {
    ctx.globalAlpha = Math.min(1, light);
    drawFrame(ctx, 'attic_dust', Math.floor(t / 200), 96, 96, hx - 48, hy + 40);
    ctx.globalAlpha = 1;
  }
  const fog = (o.fog ?? 1) * (o.bulbFrame != null ? 1 : sw.light);
  if (fog > 0) {
    const f = Math.floor(t / 300) % 4;
    ctx.globalAlpha = fog * 0.7;
    tileX(ctx, 'attic_fog', (t / 1000) * 6 + 128, A.fogY[1], A.w, 256, f);
    ctx.globalAlpha = fog;
    tileX(ctx, 'attic_fog', (t / 1000) * 6, A.fogY[0], A.w, 256, f);
    ctx.globalAlpha = 1;
  }
}

/** Cover-blit an art buffer (centred), nearest-neighbour, onto the screen canvas. */
export function coverBlit(dest: CanvasRenderingContext2D, src: HTMLCanvasElement, w: number, h: number, zoom = 1, fx = src.width / 2, fy = src.height / 2, alpha = 1, clampEdges = true): { s: number; ox: number; oy: number } {
  const s = Math.max(w / src.width, h / src.height) * zoom;
  let ox = w / 2 - fx * s, oy = h / 2 - fy * s;
  if (clampEdges && zoom >= 1) {
    ox = Math.min(0, Math.max(w - src.width * s, ox));
    oy = Math.min(0, Math.max(h - src.height * s, oy));
  }
  dest.imageSmoothingEnabled = false;
  dest.globalAlpha = alpha;
  dest.drawImage(src, Math.round(ox), Math.round(oy), Math.round(src.width * s), Math.round(src.height * s));
  dest.globalAlpha = 1;
  return { s, ox, oy };
}

export type WaitScene = 'foyer' | 'attic';

export interface WaitHandle {
  setScene(s: WaitScene): void;
  setLook(x: number, y: number): void;
  setRemaining(ms: number | null): void;
  setDim(d: number): void;
  /** Lobby avatars (player colours, hex) standing in the foyer. */
  setAvatars(hexes: readonly string[]): void;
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
  const dest = canvas.getContext('2d');
  let scene: WaitScene = initial;
  let lookX: number | null = null, lookAt = 0;
  let remaining: number | null = null;
  let prevRemain: number | null = null;
  let lastFoyerMinute = 0;
  let dim = 0;
  let avatars: string[] = [];
  let raf = 0, last = 0, acc = 0, alive = true;
  const start = performance.now();
  void preloadAnim(initial === 'attic' ? 'attic' : 'foyer', 'characters').then(() => paint(performance.now()));

  const reduced = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const visible = () => !root.hidden && typeof document !== 'undefined' && !document.hidden;

  const paint = (now: number): void => {
    if (!dest || !canvas) return;
    const w = canvas.width, h = canvas.height, tall = h > w;
    const S = scene === 'foyer' ? (tall ? FOYER.tall : FOYER.wide) : (tall ? ATTIC.tall : ATTIC.wide);
    const buf = sceneBuffer('wait-' + scene, S.w, S.h);
    if (!buf) return;
    const ms = now - start, still = reduced();
    if (scene === 'foyer') {
      paintFoyer(buf, tall, ms, {
        remainingMs: remaining, still, avatars,
        lookX: lookX != null && now - lookAt < 3000 ? lookX : null,
        shadowAlpha: 1 - 0.6 * dim,
      });
    } else paintAttic(buf, tall, ms, { still });
    dest.fillStyle = '#07060d';
    dest.fillRect(0, 0, w, h);
    coverBlit(dest, buf.canvas, w, h, 1, S.w / 2, scene === 'foyer' ? foyerFocusY(tall, w, h) : atticFocusY(tall, w, h));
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
    // Grandfather clock: a deep chime once a wall-clock minute in the foyer lobby (no remaining).
    // Remaining-minute crossings chime from setRemaining; the SFX gap stops a double fire.
    if (scene === 'foyer' && remaining == null) {
      const min = Math.floor((now - start) / 60_000);
      if (min > lastFoyerMinute) { lastFoyerMinute = min; sting('chime'); }
    }
  };
  const onMove = (e: PointerEvent) => {
    const r = canvas!.getBoundingClientRect();
    const tall = r.height > r.width;
    const S = tall ? FOYER.tall : FOYER.wide;
    const s = Math.max(r.width / S.w, r.height / S.h) || 1;
    lookX = (e.clientX - r.left - r.width / 2) / s + S.w / 2;
    lookAt = performance.now();
  };

  window.addEventListener('resize', resize);
  root.addEventListener('pointermove', onMove);
  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => resize()) : null;
  ro?.observe(root);
  resize();
  raf = requestAnimationFrame(tick);
  return {
    setScene(s) {
      scene = s;
      void preloadAnim(s === 'attic' ? 'attic' : 'foyer', 'characters').then(() => paint(performance.now()));
      paint(performance.now());
    },
    setLook(x) { lookX = x; lookAt = performance.now(); },
    setRemaining(ms) {
      if (ms != null && ms > 0 && prevRemain != null && prevRemain > 0) {
        if (Math.floor((ms - 1) / 60_000) < Math.floor((prevRemain - 1) / 60_000)) sting('chime');
      }
      prevRemain = ms;
      remaining = ms;
    },
    setDim(d) { dim = d; },
    setAvatars(hexes) {
      if (hexes.length === avatars.length && hexes.every((h, i) => h === avatars[i])) return;
      avatars = hexes.slice(0, FOYER.wide.slots.length);
      paint(performance.now());
    },
    destroy() {
      alive = false;
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', resize);
      root.removeEventListener('pointermove', onMove);
      ro?.disconnect();
    },
  };
}
