/**
 * The designer's approved cinematic / scene pixel art (anim-v1), served from
 * public/assets/anim/<group>/<key>.png. Groups load lazily; drawing code asks for an image
 * synchronously and simply skips it until it has loaded (never blocks a timer or a frame).
 * Nearest-neighbour everywhere; tinted avatar sheets are cached once per colour.
 */
export type AnimGroup = 'login' | 'mansion' | 'door' | 'foyer' | 'attic' | 'endings' | 'characters';

export const ANIM_GROUPS: Record<AnimGroup, readonly string[]> = {
  login: [
    'login_sky_wide', 'login_sky_tall', 'login_clouds', 'login_mansion', 'login_mansion_windows',
    'login_mansion_far', 'login_mansion_far_windows', 'login_tree_a', 'login_tree_b', 'login_ground_wide',
    'login_ground_tall', 'login_hill_far', 'login_mist', 'login_bat', 'fx_firefly', 'fx_ember', 'fx_dust',
    'login_vignette_wide', 'login_vignette_tall', 'login_panel_frame',
  ],
  mansion: [
    'mansion_facade_wide', 'mansion_facade_tall', 'mansion_lantern_glow', 'mansion_phantom_window',
    'fx_flashlight_beam_soft', 'fx_flashlight_beam_narrow',
  ],
  door: ['door_closed', 'door_swing', 'door_open', 'door_creak', 'door_lightbar', 'door_light_spill', 'door_glow', 'door_reveal_foyer'],
  foyer: [
    'foyer_backdrop_wide', 'foyer_backdrop_tall', 'foyer_wall_tile', 'foyer_floor_tile', 'foyer_wallpaper_shapes',
    'foyer_sconce', 'foyer_clock', 'foyer_clock_pendulum', 'foyer_clock_hand_hour', 'foyer_clock_hand_minute', 'foyer_clock_digits',
    'foyer_portrait', 'fx_avatar_shadow', 'foyer_overhead_wide', 'foyer_overhead_tall',
  ],
  attic: ['attic_backdrop_wide', 'attic_backdrop_tall', 'attic_bulb', 'attic_bulb_light', 'attic_dust', 'attic_claw_scratch', 'attic_fog'],
  endings: [
    'end_scene_bg', 'end_interior_phantom', 'end_interior_escape', 'end_doors_shut', 'end_doors_open_out',
    'end_red_glow', 'end_red_seam', 'end_shadow', 'end_bright_glow', 'end_banner_eerie', 'end_banner_cheer', 'fx_sparkle',
  ],
  characters: ['phantom_cine', 'avatar_cine', 'avatar_cine_tint'],
};

const GROUP_OF = new Map<string, AnimGroup>();
for (const [g, keys] of Object.entries(ANIM_GROUPS) as [AnimGroup, readonly string[]][]) for (const k of keys) GROUP_OF.set(k, g);

/** Public URL of one asset (respects the Pages base path). */
export function animUrl(key: string): string {
  const g = GROUP_OF.get(key);
  if (!g) throw new Error(`unknown anim asset ${key}`);
  const base = (typeof import.meta !== 'undefined' && (import.meta as ImportMeta & { env?: { BASE_URL?: string } }).env?.BASE_URL) || '/';
  return `${base.endsWith('/') ? base : base + '/'}assets/anim/${g}/${key}.png`;
}

const imgs = new Map<string, HTMLImageElement>();
const ready = new Set<string>();
const pending = new Map<AnimGroup, Promise<void>>();

function load(key: string): Promise<void> {
  if (ready.has(key)) return Promise.resolve();
  if (typeof Image === 'undefined') return Promise.resolve();
  let im = imgs.get(key);
  if (!im) {
    im = new Image();
    im.decoding = 'async';
    imgs.set(key, im);
    im.src = animUrl(key);
  }
  const el = im;
  return new Promise<void>((resolve) => {
    if (el.complete && el.naturalWidth > 0) { ready.add(key); resolve(); return; }
    el.addEventListener('load', () => { ready.add(key); resolve(); }, { once: true });
    el.addEventListener('error', () => resolve(), { once: true }); // missing art: draw nothing, never throw
  });
}

/** Start (or join) loading the groups; resolves once every image is loaded or failed. */
export function preloadAnim(...groups: AnimGroup[]): Promise<void> {
  return Promise.all(groups.map((g) => {
    let p = pending.get(g);
    if (!p) { p = Promise.all(ANIM_GROUPS[g].map(load)).then(() => undefined); pending.set(g, p); }
    return p;
  })).then(() => undefined);
}

/** True when every image in the groups is decoded. */
export function animReady(...groups: AnimGroup[]): boolean {
  return groups.every((g) => ANIM_GROUPS[g].every((k) => ready.has(k)));
}

/** A loaded image, or null (not requested yet / still loading / missing). */
export function animImg(key: string): HTMLImageElement | null {
  return ready.has(key) ? imgs.get(key)! : null;
}

type Src = HTMLImageElement | HTMLCanvasElement;

/** Draw frame `f` (frames laid out left to right, `fw` wide; or a grid when `fh` < height). */
export function drawFrame(
  ctx: CanvasRenderingContext2D, key: string | Src | null, f: number, fw: number, fh: number,
  dx: number, dy: number, scale = 1,
): void {
  const im = typeof key === 'string' ? animImg(key) : key;
  if (!im) return;
  const cols = Math.max(1, Math.floor(im.width / fw));
  const i = Math.max(0, Math.floor(f));
  const sx = (i % cols) * fw, sy = Math.floor(i / cols) * fh;
  ctx.drawImage(im, sx, sy, fw, fh, Math.round(dx), Math.round(dy), fw * scale, fh * scale);
}

/** Draw a whole image at (dx,dy). */
export function drawImg(ctx: CanvasRenderingContext2D, key: string, dx: number, dy: number): void {
  const im = animImg(key);
  if (im) ctx.drawImage(im, Math.round(dx), Math.round(dy));
}

/** Tile an image horizontally across [0,w) starting at offset `ox` (wraps). */
export function tileX(ctx: CanvasRenderingContext2D, key: string, ox: number, y: number, w: number, frameW?: number, frame = 0, scale = 1): void {
  const im = animImg(key);
  if (!im) return;
  const fw = frameW ?? im.width;
  const step = fw * scale;
  const start = -(((Math.floor(ox) % step) + step) % step);
  for (let x = start; x < w; x += step) drawFrame(ctx, im, frame, fw, im.height, x, y, scale);
}

const tinted = new Map<string, HTMLCanvasElement>();

/**
 * The avatar sheet with its greyscale hoodie mask multiplied by `hex` (the lobby colour),
 * merged with the fixed-colour sheet. Built once per colour, then reused every frame.
 */
export function avatarSheet(hex: string): HTMLCanvasElement | null {
  const key = hex.toLowerCase();
  const hit = tinted.get(key);
  if (hit) return hit;
  const base = animImg('avatar_cine'), mask = animImg('avatar_cine_tint');
  if (!base || !mask || typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = mask.width; c.height = mask.height;
  const g = c.getContext('2d');
  if (!g) return null;
  g.imageSmoothingEnabled = false;
  g.drawImage(mask, 0, 0);
  g.globalCompositeOperation = 'multiply';
  g.fillStyle = hex;
  g.fillRect(0, 0, c.width, c.height);
  g.globalCompositeOperation = 'destination-in';
  g.drawImage(mask, 0, 0);
  g.globalCompositeOperation = 'source-over';
  g.drawImage(base, 0, 0);
  tinted.set(key, c);
  return c;
}

/** Art-space scene buffer (480x270 or 270x480), reused. */
const bufs = new Map<string, CanvasRenderingContext2D>();
export function sceneBuffer(name: string, w: number, h: number): CanvasRenderingContext2D | null {
  if (typeof document === 'undefined') return null;
  const id = `${name}:${w}x${h}`;
  let ctx = bufs.get(id);
  if (!ctx) {
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const g = c.getContext('2d');
    if (!g) return null;
    g.imageSmoothingEnabled = false;
    ctx = g;
    bufs.set(id, ctx);
  }
  return ctx;
}

/** Phaser-style eases used by the specs. */
export const ease = {
  linear: (t: number) => clamp01(t),
  cubicInOut: (t: number) => { t = clamp01(t); return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; },
  cubicIn: (t: number) => { t = clamp01(t); return t * t * t; },
  cubicOut: (t: number) => { t = clamp01(t); return 1 - Math.pow(1 - t, 3); },
  sineInOut: (t: number) => -(Math.cos(Math.PI * clamp01(t)) - 1) / 2,
  sineOut: (t: number) => Math.sin((clamp01(t) * Math.PI) / 2),
  quadIn: (t: number) => { t = clamp01(t); return t * t; },
  quadOut: (t: number) => { t = clamp01(t); return 1 - (1 - t) * (1 - t); },
  backOut: (t: number, s = 1.70158) => { t = clamp01(t); const c3 = s + 1; return 1 + c3 * Math.pow(t - 1, 3) + s * Math.pow(t - 1, 2); },
};

export function clamp01(n: number): number {
  return n < 0 ? 0 : n > 1 ? 1 : n;
}
/** 0–1 progress of `ms` through [a,b]. */
export function span(ms: number, a: number, b: number): number {
  return b <= a ? (ms >= b ? 1 : 0) : clamp01((ms - a) / (b - a));
}
/** Ping-pong frame index 0..n-1..0 over `periodMs`, sine-eased. */
export function pingPong(ms: number, n: number, periodMs: number): number {
  const ph = (ms % periodMs) / periodMs;
  const v = (1 - Math.cos(ph * Math.PI * 2)) / 2; // 0→1→0
  return Math.min(n - 1, Math.round(v * (n - 1)));
}
/** Deterministic pseudo-random 0–1 for (a,b) (no allocations, stable flicker). */
export function hash01(a: number, b = 0): number {
  const x = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
  return x - Math.floor(x);
}
