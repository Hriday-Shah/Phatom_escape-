/**
 * Night-time haunted-house backdrop for the Home screens, painted in code (gradients, soft
 * light, fog and particles; no photos or external assets). Home adds a stalking Phantom; the
 * other views show the house without it. Static layers are cached offscreen; animation is
 * capped, pauses when the tab or homepage is hidden, freezes for prefers-reduced-motion and
 * thins out on low-power devices.
 */
export type HauntScene = 'login' | 'home' | 'still';

export const HAUNT_W = 240;
export const HAUNT_H = 135;
export const HAUNT_FPS = 30;
export const HAUNT_LOOP_S = 16;
/** Fraction of a contain-fit. Login is a wide establishing shot of the whole mansion. */
export const LOGIN_ZOOM = 0.70;
/** Home stays pulled back enough that the whole house is still visible around the menu. */
export const HOME_ZOOM = 0.84;
/** End of the join-room zoom (toward the front door). */
export const JOIN_ZOOM = 1.38;
export const JOIN_ZOOM_MS = 2500;
/** Front door, in scene pixels (the join zoom and later door transitions aim here). */
export const DOOR = { x: 122, y: 96 };
export const SCENE_CENTER = { x: HAUNT_W / 2, y: HAUNT_H / 2 };

export interface HauntCamera {
  zoom: number;
  cx: number;
  cy: number;
}

function clamp01(n: number): number {
  return n < 0 ? 0 : n > 1 ? 1 : n;
}
function smooth(u: number): number {
  const t = clamp01(u);
  return t * t * (3 - 2 * t);
}

/** Camera for login, Home, or a 0–1 join-room zoom toward the door. */
export function hauntCamera(scene: HauntScene, joinU = 0): HauntCamera {
  if (scene === 'login' || scene === 'still') {
    return { zoom: LOGIN_ZOOM, cx: SCENE_CENTER.x, cy: SCENE_CENTER.y };
  }
  const u = smooth(joinU);
  return {
    zoom: HOME_ZOOM + (JOIN_ZOOM - HOME_ZOOM) * u,
    cx: SCENE_CENTER.x + (DOOR.x - SCENE_CENTER.x) * u,
    cy: SCENE_CENTER.y + (DOOR.y - SCENE_CENTER.y) * u,
  };
}


/** 0–1 window brightness with a unique phase and occasional flicker. */
export function windowGlow(timeSec: number, id: number): number {
  const pulse = 0.58 + 0.42 * Math.sin(timeSec * (1.35 + id * 0.31) + id * 1.7);
  const flicker = ((Math.sin(timeSec * 19 + id * 4.2) * Math.sin(timeSec * 7.3 + id)) > 0.88) ? 0.28 : 1;
  const v = pulse * flicker;
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

export type PhantomLayer = 'back' | 'front';

/** Looping stalk around the house. t is seconds into the loop. */
export function phantomPose(t: number): { x: number; y: number; facing: 1 | -1; layer: PhantomLayer; frame: number } {
  const u = ((t % HAUNT_LOOP_S) + HAUNT_LOOP_S) % HAUNT_LOOP_S / HAUNT_LOOP_S;
  let x: number;
  let y = 116;
  let facing: 1 | -1 = 1;
  let layer: PhantomLayer = 'front';
  if (u < 0.22) {
    const k = u / 0.22;
    x = -12 + k * 70;
    facing = 1;
    layer = 'front';
  } else if (u < 0.48) {
    const k = (u - 0.22) / 0.26;
    x = 58 + k * 132;
    facing = 1;
    layer = 'front';
  } else if (u < 0.58) {
    const k = (u - 0.48) / 0.10;
    x = 190 + k * 18;
    y = 116 - k * 6;
    facing = 1;
    layer = 'front';
  } else if (u < 0.86) {
    const k = (u - 0.58) / 0.28;
    x = 208 - k * 168;
    y = 104;
    facing = -1;
    layer = 'back';
  } else {
    const k = (u - 0.86) / 0.14;
    x = 40 - k * 52;
    y = 104 + k * 12;
    facing = -1;
    layer = k < 0.45 ? 'back' : 'front';
  }
  const frame = Math.floor(t * 6) % 4;
  return { x: Math.round(x), y: Math.round(y), facing, layer, frame };
}


// ---------------------------------------------------------------------------------------------
// Painted scene. World units are the 240x135 scene the cameras and DOOR use, extended on every
// side so wide / tall screens never see an edge. Static art is painted once into two offscreen
// layers (sky + hills behind, house + lawn in front); each frame only blits them and adds the
// moving bits (clouds, bats, window light, fog, fireflies, the Phantom) from cached sprites.
// ---------------------------------------------------------------------------------------------

const WX0 = -240, WY0 = -70, WW = 720, WH = 260;
/** House bounds (spire to steps) used to place it beside or above the menu card. */
const HOUSE_BOX = { x0: 48, x1: 192, y0: 2, y1: 110 };
const HOUSE_C = { x: (HOUSE_BOX.x0 + HOUSE_BOX.x1) / 2, y: (HOUSE_BOX.y0 + HOUSE_BOX.y1) / 2 };
const MOON = { x: 183, y: 13, r: 10.5 };
const SKY_TOP = '#04030a';
const GROUND_BOTTOM = '#060608';

type Ctx = CanvasRenderingContext2D;

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeCanvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return c;
}

function lin(ctx: Ctx, x0: number, y0: number, x1: number, y1: number, stops: Array<[number, string]>): CanvasGradient {
  const g = ctx.createLinearGradient(x0, y0, x1, y1);
  for (const [o, c] of stops) g.addColorStop(o, c);
  return g;
}
function rad(ctx: Ctx, x: number, y: number, r0: number, r1: number, stops: Array<[number, string]>): CanvasGradient {
  const g = ctx.createRadialGradient(x, y, r0, x, y, r1);
  for (const [o, c] of stops) g.addColorStop(o, c);
  return g;
}
function poly(ctx: Ctx, pts: number[]): void {
  ctx.beginPath();
  ctx.moveTo(pts[0], pts[1]);
  for (let i = 2; i < pts.length; i += 2) ctx.lineTo(pts[i], pts[i + 1]);
  ctx.closePath();
}

// ---- windows: drawn in the front layer; lit ones get a flickering glow every frame ----
interface Win { x: number; y: number; w: number; h: number; lit: boolean; arch?: boolean; round?: boolean }
const WINDOWS: Win[] = [
  // left wing
  { x: 65, y: 84, w: 7, h: 10, lit: true, arch: true },
  { x: 76, y: 84, w: 7, h: 10, lit: false, arch: true },
  { x: 68.5, y: 69, w: 11, h: 9, lit: true, arch: true },
  { x: 74, y: 56.5, w: 2.6, h: 2.6, lit: true, round: true },
  // main block
  { x: 89, y: 85, w: 8, h: 11, lit: true, arch: true },
  { x: 147, y: 85, w: 8, h: 11, lit: false, arch: true },
  { x: 88, y: 61, w: 7, h: 11, lit: false, arch: true },
  { x: 99, y: 61, w: 7, h: 11, lit: true, arch: true },
  { x: 138, y: 61, w: 7, h: 11, lit: true, arch: true },
  { x: 149, y: 61, w: 7, h: 11, lit: false, arch: true },
  // dormers
  { x: 93, y: 44, w: 5, h: 6, lit: false, arch: true },
  { x: 146, y: 44, w: 5, h: 6, lit: true, arch: true },
  // tower (attic) and its rose window
  { x: 117, y: 39, w: 10, h: 13, lit: true, arch: true },
  { x: 122, y: 63, w: 4, h: 4, lit: true, round: true },
  // turret
  { x: 165, y: 57, w: 6, h: 10, lit: true, arch: true },
  { x: 165, y: 76, w: 6, h: 10, lit: false, arch: true },
];
/** Warm lamps: two porch sconces and the gate lanterns. */
const LAMPS = [
  { x: 113.5, y: 88.5, r: 9 }, { x: 130.5, y: 88.5, r: 9 },
  { x: 101, y: 100.5, r: 12 }, { x: 143, y: 100.5, r: 12 },
];

function windowShape(ctx: Ctx, w: Win, inset = 0): void {
  const x = w.x + inset, y = w.y + inset, ww = w.w - inset * 2, hh = w.h - inset * 2;
  ctx.beginPath();
  if (w.round) { ctx.arc(w.x, w.y, Math.max(0.2, w.w - inset), 0, Math.PI * 2); return; }
  if (w.arch) {
    const r = ww / 2;
    ctx.moveTo(x, y + hh);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y - r * 0.25, x + r, y - r * 0.55);
    ctx.quadraticCurveTo(x + ww, y - r * 0.25, x + ww, y + r);
    ctx.lineTo(x + ww, y + hh);
    ctx.closePath();
  } else ctx.rect(x, y, ww, hh);
}

function paintWindow(ctx: Ctx, w: Win, r: () => number): void {
  // stone surround + sill shadow
  ctx.fillStyle = '#4a4252';
  windowShape(ctx, w, -0.7);
  ctx.fill();
  ctx.fillStyle = 'rgba(0,0,0,0.55)';
  windowShape(ctx, w, -0.25);
  ctx.fill();
  const cx = w.round ? w.x : w.x + w.w / 2, cy = w.round ? w.y : w.y + w.h / 2;
  const span = w.round ? w.w : Math.max(w.w, w.h);
  ctx.fillStyle = w.lit
    ? rad(ctx, cx, cy + span * 0.15, 0, span * 0.75, [[0, '#fff1c2'], [0.35, '#f6c063'], [0.75, '#b8622a'], [1, '#4a1f12']])
    : lin(ctx, cx - span, cy - span, cx + span, cy + span, [[0, '#1d2134'], [0.45, '#0b0b14'], [0.55, '#1a1c2c'], [1, '#07070c']]);
  windowShape(ctx, w, 0.25);
  ctx.fill();
  if (w.lit && !w.round) {
    // curtains, drawn soft at the sides
    ctx.fillStyle = 'rgba(90,24,34,0.75)';
    ctx.beginPath();
    ctx.moveTo(w.x + 0.3, w.y); ctx.quadraticCurveTo(w.x + w.w * 0.32, w.y + w.h * 0.5, w.x + 0.3, w.y + w.h); ctx.closePath(); ctx.fill();
    ctx.beginPath();
    ctx.moveTo(w.x + w.w - 0.3, w.y); ctx.quadraticCurveTo(w.x + w.w * 0.68, w.y + w.h * 0.5, w.x + w.w - 0.3, w.y + w.h); ctx.closePath(); ctx.fill();
    if (r() < 0.3) {
      // a watcher's silhouette in a few windows: head and shoulders against the candlelight
      ctx.fillStyle = 'rgba(26,8,6,0.7)';
      ctx.beginPath(); ctx.arc(cx, cy + w.h * 0.05, w.w * 0.13, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath();
      ctx.moveTo(cx - w.w * 0.3, w.y + w.h); ctx.quadraticCurveTo(cx - w.w * 0.28, cy + w.h * 0.2, cx, cy + w.h * 0.18);
      ctx.quadraticCurveTo(cx + w.w * 0.28, cy + w.h * 0.2, cx + w.w * 0.3, w.y + w.h); ctx.closePath(); ctx.fill();
    }
  }
  if (!w.lit) {
    // moon reflection streak
    ctx.strokeStyle = 'rgba(170,175,220,0.22)';
    ctx.lineWidth = 0.35;
    ctx.beginPath(); ctx.moveTo(w.x + w.w * 0.7, w.y + 1); ctx.lineTo(w.x + w.w * 0.3, w.y + w.h - 1); ctx.stroke();
  }
  // mullions
  ctx.strokeStyle = w.lit ? 'rgba(40,16,10,0.9)' : 'rgba(40,36,52,0.95)';
  ctx.lineWidth = 0.45;
  ctx.beginPath();
  if (w.round) {
    ctx.moveTo(w.x - w.w, w.y); ctx.lineTo(w.x + w.w, w.y); ctx.moveTo(w.x, w.y - w.w); ctx.lineTo(w.x, w.y + w.w);
  } else {
    ctx.moveTo(w.x + w.w / 2, w.y - w.w * 0.2); ctx.lineTo(w.x + w.w / 2, w.y + w.h);
    ctx.moveTo(w.x, w.y + w.h * 0.45); ctx.lineTo(w.x + w.w, w.y + w.h * 0.45);
  }
  ctx.stroke();
  if (!w.round) {
    // sill with a moonlit top edge
    ctx.fillStyle = '#2a2431';
    ctx.fillRect(w.x - 1, w.y + w.h, w.w + 2, 1.1);
    ctx.fillStyle = 'rgba(190,180,230,0.28)';
    ctx.fillRect(w.x - 1, w.y + w.h, w.w + 2, 0.3);
  }
}

// ---- walls and roofs ----
function wall(ctx: Ctx, x: number, y: number, w: number, h: number, r: () => number, cyl = false): void {
  ctx.fillStyle = cyl
    ? lin(ctx, x, 0, x + w, 0, [[0, '#0f0d15'], [0.35, '#221d2b'], [0.75, '#3b3448'], [0.92, '#4b4359'], [1, '#2a2433']])
    : lin(ctx, x, 0, x + w, 0, [[0, '#17131e'], [0.55, '#272130'], [1, '#383144']]);
  ctx.fillRect(x, y, w, h);
  // clapboard siding
  ctx.strokeStyle = 'rgba(0,0,0,0.28)';
  ctx.lineWidth = 0.22;
  ctx.beginPath();
  for (let yy = y + 1.6; yy < y + h; yy += 1.6) { ctx.moveTo(x, yy); ctx.lineTo(x + w, yy); }
  ctx.stroke();
  ctx.strokeStyle = 'rgba(200,190,235,0.05)';
  ctx.beginPath();
  for (let yy = y + 1.85; yy < y + h; yy += 1.6) { ctx.moveTo(x, yy); ctx.lineTo(x + w, yy); }
  ctx.stroke();
  // weathering streaks from the eaves
  for (let i = 0; i < w / 3; i++) {
    const sx = x + r() * w, len = h * (0.2 + r() * 0.5);
    ctx.fillStyle = lin(ctx, 0, y, 0, y + len, [[0, 'rgba(0,0,0,0.35)'], [1, 'rgba(0,0,0,0)']]);
    ctx.fillRect(sx, y, 0.4 + r() * 1.2, len);
  }
  // eave shadow and ground occlusion
  ctx.fillStyle = lin(ctx, 0, y, 0, y + 4, [[0, 'rgba(0,0,0,0.6)'], [1, 'rgba(0,0,0,0)']]);
  ctx.fillRect(x, y, w, 4);
  ctx.fillStyle = lin(ctx, 0, y + h - 6, 0, y + h, [[0, 'rgba(0,0,0,0)'], [1, 'rgba(0,0,0,0.55)']]);
  ctx.fillRect(x, y + h - 6, w, 6);
  // corner boards with a moon rim on the right edge
  ctx.fillStyle = '#100d16';
  ctx.fillRect(x, y, 0.8, h);
  ctx.fillStyle = 'rgba(200,190,240,0.32)';
  ctx.fillRect(x + w - 0.5, y, 0.5, h);
}

function roof(ctx: Ctx, pts: number[], top: number, bottom: number, r: () => number): void {
  let minX = Infinity, maxX = -Infinity;
  for (let i = 0; i < pts.length; i += 2) { minX = Math.min(minX, pts[i]); maxX = Math.max(maxX, pts[i]); }
  ctx.save();
  poly(ctx, pts);
  ctx.fillStyle = lin(ctx, minX, top, maxX, bottom, [[0, '#0d0b12'], [0.55, '#1a1622'], [1, '#2c2638']]);
  ctx.fill();
  ctx.clip();
  // slate rows, slightly irregular
  ctx.strokeStyle = 'rgba(0,0,0,0.45)';
  ctx.lineWidth = 0.25;
  ctx.beginPath();
  for (let yy = top + 1.2; yy < bottom; yy += 1.3) { ctx.moveTo(minX, yy); ctx.lineTo(maxX, yy + (r() - 0.5) * 0.3); }
  ctx.stroke();
  ctx.strokeStyle = 'rgba(0,0,0,0.3)';
  ctx.beginPath();
  for (let yy = top + 1.2, row = 0; yy < bottom; yy += 1.3, row++) {
    for (let xx = minX + (row % 2) * 0.9; xx < maxX; xx += 1.8) { ctx.moveTo(xx, yy); ctx.lineTo(xx, yy + 1.3); }
  }
  ctx.stroke();
  // moonlight from the upper right
  ctx.fillStyle = lin(ctx, maxX, top, minX, bottom, [[0, 'rgba(170,160,220,0.22)'], [0.5, 'rgba(170,160,220,0.04)'], [1, 'rgba(0,0,0,0.25)']]);
  ctx.fillRect(minX, top, maxX - minX, bottom - top);
  ctx.restore();
  ctx.strokeStyle = 'rgba(120,110,150,0.55)';
  ctx.lineWidth = 0.35;
  poly(ctx, pts);
  ctx.stroke();
}

function finial(ctx: Ctx, x: number, y: number, h: number): void {
  ctx.strokeStyle = '#0a090e';
  ctx.lineWidth = 0.5;
  ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x, y - h); ctx.stroke();
  ctx.fillStyle = '#0a090e';
  ctx.beginPath(); ctx.arc(x, y - h * 0.45, 0.6, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.moveTo(x - 0.7, y - h + 0.8); ctx.lineTo(x, y - h - 0.8); ctx.lineTo(x + 0.7, y - h + 0.8); ctx.fill();
}

function cresting(ctx: Ctx, x0: number, x1: number, y: number): void {
  ctx.strokeStyle = '#08070b';
  ctx.lineWidth = 0.3;
  ctx.beginPath();
  ctx.moveTo(x0, y); ctx.lineTo(x1, y);
  for (let x = x0; x <= x1; x += 1.5) { ctx.moveTo(x, y); ctx.lineTo(x, y - 1.4); }
  ctx.stroke();
}

function chimney(ctx: Ctx, x: number, y: number, w: number, h: number): void {
  ctx.fillStyle = lin(ctx, x, 0, x + w, 0, [[0, '#140f14'], [0.6, '#2b1f24'], [1, '#43323a']]);
  ctx.fillRect(x, y, w, h);
  ctx.strokeStyle = 'rgba(0,0,0,0.4)';
  ctx.lineWidth = 0.2;
  ctx.beginPath();
  for (let yy = y + 1; yy < y + h; yy += 1) { ctx.moveTo(x, yy); ctx.lineTo(x + w, yy); }
  ctx.stroke();
  ctx.fillStyle = '#100c12';
  ctx.fillRect(x - 0.8, y - 1.2, w + 1.6, 1.4);
  ctx.fillStyle = 'rgba(200,190,240,0.3)';
  ctx.fillRect(x - 0.8, y - 1.2, w + 1.6, 0.3);
}

function deadTree(ctx: Ctx, x: number, y: number, len: number, width: number, ang: number, depth: number, r: () => number, color: string): void {
  const ex = x + Math.cos(ang) * len, ey = y + Math.sin(ang) * len;
  const bend = (r() - 0.5) * len * 0.35;
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.quadraticCurveTo((x + ex) / 2 + Math.cos(ang + Math.PI / 2) * bend, (y + ey) / 2 + Math.sin(ang + Math.PI / 2) * bend, ex, ey);
  ctx.stroke();
  if (depth <= 0 || width < 0.18) return;
  const n = depth > 3 ? 2 : 2 + (r() < 0.5 ? 1 : 0);
  for (let i = 0; i < n; i++) {
    const a = ang + (i - (n - 1) / 2) * (0.5 + r() * 0.35) + (r() - 0.5) * 0.3;
    deadTree(ctx, ex, ey, len * (0.62 + r() * 0.18), width * 0.62, a, depth - 1, r, color);
  }
}

function gravestone(ctx: Ctx, x: number, y: number, w: number, h: number, tilt: number, cross = false): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(tilt);
  ctx.fillStyle = 'rgba(0,0,0,0.45)';
  ctx.beginPath(); ctx.ellipse(-w * 0.6, 0.2, w * 1.1, 0.7, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = lin(ctx, -w / 2, 0, w / 2, 0, [[0, '#1c1a22'], [0.7, '#3d3a46'], [1, '#55515f']]);
  if (cross) {
    ctx.fillRect(-w * 0.15, -h, w * 0.3, h);
    ctx.fillRect(-w / 2, -h * 0.75, w, w * 0.3);
  } else {
    ctx.beginPath();
    ctx.moveTo(-w / 2, 0); ctx.lineTo(-w / 2, -h + w / 2);
    ctx.arc(0, -h + w / 2, w / 2, Math.PI, 0);
    ctx.lineTo(w / 2, 0); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = 'rgba(0,0,0,0.5)'; ctx.lineWidth = 0.2;
    ctx.beginPath(); ctx.moveTo(-w * 0.25, -h * 0.55); ctx.lineTo(w * 0.25, -h * 0.55); ctx.moveTo(-w * 0.2, -h * 0.4); ctx.lineTo(w * 0.2, -h * 0.4); ctx.stroke();
  }
  ctx.restore();
}

/** Sky, stars, moon, far hills and the treeline (behind everything that moves). */
function paintBack(ctx: Ctx): void {
  const r = rng(7);
  ctx.fillStyle = lin(ctx, 0, WY0, 0, 104, [[0, SKY_TOP], [0.3, '#0a0918'], [0.62, '#16132c'], [0.86, '#271f3c'], [1, '#3a2b46']]);
  ctx.fillRect(WX0, WY0, WW, 104 - WY0);
  // moon haze and a faint violet nebula band
  ctx.fillStyle = rad(ctx, MOON.x, MOON.y, 0, 110, [[0, 'rgba(210,200,255,0.20)'], [0.25, 'rgba(160,150,230,0.10)'], [1, 'rgba(120,110,200,0)']]);
  ctx.fillRect(WX0, WY0, WW, 180);
  ctx.save();
  ctx.translate(40, 10); ctx.rotate(-0.25); ctx.scale(1, 0.18);
  ctx.fillStyle = rad(ctx, 0, 0, 0, 160, [[0, 'rgba(120,80,160,0.12)'], [1, 'rgba(120,80,160,0)']]);
  ctx.fillRect(-160, -160, 320, 320);
  ctx.restore();
  // stars
  for (let i = 0; i < 420; i++) {
    const x = WX0 + r() * WW, y = WY0 + r() * (165);
    const fade = Math.max(0, 1 - (y + 70) / 170);
    const s = 0.08 + r() * r() * 0.38;
    ctx.globalAlpha = (0.25 + r() * 0.75) * fade;
    ctx.fillStyle = r() < 0.2 ? '#cfd8ff' : r() < 0.3 ? '#ffe7c4' : '#f2eee6';
    ctx.beginPath(); ctx.arc(x, y, s, 0, Math.PI * 2); ctx.fill();
  }
  ctx.globalAlpha = 1;
  // moon: soft corona, lit disc, maria, terminator
  ctx.fillStyle = rad(ctx, MOON.x, MOON.y, MOON.r * 0.9, MOON.r * 3.2, [[0, 'rgba(255,248,220,0.45)'], [0.3, 'rgba(230,220,255,0.12)'], [1, 'rgba(200,190,255,0)']]);
  ctx.beginPath(); ctx.arc(MOON.x, MOON.y, MOON.r * 3.2, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = rad(ctx, MOON.x - 3, MOON.y - 3, 1, MOON.r * 1.3, [[0, '#fffdf2'], [0.55, '#efe6c9'], [1, '#bdb08a']]);
  ctx.beginPath(); ctx.arc(MOON.x, MOON.y, MOON.r, 0, Math.PI * 2); ctx.fill();
  ctx.save();
  ctx.beginPath(); ctx.arc(MOON.x, MOON.y, MOON.r, 0, Math.PI * 2); ctx.clip();
  const maria: Array<[number, number, number]> = [[-3, -2, 3.2], [2.5, 1.5, 2.4], [-1, 4, 1.8], [4, -4, 1.4], [-5, 3, 1.2]];
  for (const [dx, dy, mr] of maria) {
    ctx.fillStyle = rad(ctx, MOON.x + dx, MOON.y + dy, 0, mr, [[0, 'rgba(140,128,100,0.45)'], [1, 'rgba(140,128,100,0)']]);
    ctx.beginPath(); ctx.arc(MOON.x + dx, MOON.y + dy, mr, 0, Math.PI * 2); ctx.fill();
  }
  ctx.fillStyle = lin(ctx, MOON.x + MOON.r, MOON.y - MOON.r, MOON.x - MOON.r, MOON.y + MOON.r, [[0, 'rgba(0,0,0,0)'], [0.6, 'rgba(40,30,60,0.05)'], [1, 'rgba(40,30,60,0.5)']]);
  ctx.fillRect(MOON.x - MOON.r, MOON.y - MOON.r, MOON.r * 2, MOON.r * 2);
  ctx.restore();
  // far ridge, near hills (atmospheric perspective: lighter, bluer far away)
  const ridge = (base: number, amp: number, freq: number, phase: number, top: string, bottom: string, rough: number) => {
    ctx.beginPath();
    ctx.moveTo(WX0, 110);
    for (let x = WX0; x <= WX0 + WW; x += 2) {
      const y = base - amp * (0.5 + 0.5 * Math.sin(x * freq + phase)) - amp * 0.4 * Math.sin(x * freq * 2.7 + phase * 2) - (r() - 0.5) * rough;
      ctx.lineTo(x, y);
    }
    ctx.lineTo(WX0 + WW, 110);
    ctx.closePath();
    ctx.fillStyle = lin(ctx, 0, base - amp * 1.5, 0, 104, [[0, top], [1, bottom]]);
    ctx.fill();
  };
  ridge(90, 14, 0.018, 1.3, '#2a2340', '#1d1830', 0.4);
  ridge(96, 8, 0.03, 4.1, '#1b1729', '#141120', 0.6);
  // pine / dead-tree treeline on the horizon
  ctx.fillStyle = '#0e0c16';
  for (let x = WX0; x < WX0 + WW; x += 1.3 + r() * 2.2) {
    if (x > 60 && x < 182) continue; // keep the house silhouette clean
    const h = 3 + r() * 7;
    ctx.beginPath(); ctx.moveTo(x - 1.4 - r(), 101); ctx.lineTo(x, 101 - h); ctx.lineTo(x + 1.4 + r(), 101); ctx.closePath(); ctx.fill();
  }
  ctx.fillRect(WX0, 99.5, WW, 6);
  // horizon mist
  ctx.fillStyle = lin(ctx, 0, 86, 0, 104, [[0, 'rgba(140,125,180,0)'], [0.7, 'rgba(140,125,180,0.16)'], [1, 'rgba(140,125,180,0.05)']]);
  ctx.fillRect(WX0, 86, WW, 18);
}

/** The mansion, lawn, path, fence, graves, lanterns and foreground trees. */
function paintFront(ctx: Ctx): void {
  const r = rng(11);
  // lawn with a moonlit haze at the horizon and a warm pool from the porch
  ctx.fillStyle = lin(ctx, 0, 99, 0, WY0 + WH, [[0, '#1b1a24'], [0.1, '#13151a'], [0.4, '#0c0e10'], [1, GROUND_BOTTOM]]);
  ctx.fillRect(WX0, 99, WW, WY0 + WH - 99);
  ctx.save();
  ctx.translate(122, 106); ctx.scale(1, 0.32);
  ctx.fillStyle = rad(ctx, 0, 0, 0, 60, [[0, 'rgba(255,170,80,0.30)'], [0.4, 'rgba(255,150,70,0.10)'], [1, 'rgba(255,150,70,0)']]);
  ctx.fillRect(-60, -60, 120, 120);
  ctx.restore();
  // house shadow cast down-left by the moon
  ctx.fillStyle = 'rgba(0,0,0,0.38)';
  poly(ctx, [60, 100, 180, 100, 150, 108, 20, 110]);
  ctx.fill();
  // grass blades
  for (let i = 0; i < 2600; i++) {
    const x = WX0 + r() * WW, y = 100 + Math.pow(r(), 1.4) * (WY0 + WH - 100);
    const near = (y - 100) / 80;
    const h = 0.5 + near * 2.2 + r() * 0.8;
    ctx.strokeStyle = r() < 0.5 ? 'rgba(40,52,44,0.55)' : 'rgba(10,12,12,0.7)';
    ctx.lineWidth = 0.12 + near * 0.25;
    ctx.beginPath(); ctx.moveTo(x, y); ctx.quadraticCurveTo(x + 0.3, y - h * 0.6, x + (r() - 0.5) * 1.5, y - h); ctx.stroke();
  }
  // path: flagstones widening toward the viewer
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(110, 107); ctx.bezierCurveTo(108, 130, 96, 150, 84, 190);
  ctx.lineTo(160, 190); ctx.bezierCurveTo(148, 150, 136, 130, 134, 107); ctx.closePath();
  ctx.fillStyle = lin(ctx, 0, 107, 0, 190, [[0, '#4a3c34'], [0.3, '#2a2428'], [1, '#121014']]);
  ctx.fill();
  ctx.clip();
  ctx.strokeStyle = 'rgba(0,0,0,0.5)';
  ctx.lineWidth = 0.35;
  for (let y = 108, row = 0; y < 190; y += 2 + (y - 107) * 0.08, row++) {
    ctx.beginPath(); ctx.moveTo(60, y); ctx.lineTo(180, y); ctx.stroke();
    const step = 4 + (y - 107) * 0.18;
    ctx.beginPath();
    for (let x = 80 + (row % 2) * step / 2; x < 170; x += step) { ctx.moveTo(x, y); ctx.lineTo(x + 0.4, y + 2 + (y - 107) * 0.08); }
    ctx.stroke();
  }
  ctx.fillStyle = rad(ctx, 122, 108, 0, 30, [[0, 'rgba(255,190,110,0.25)'], [1, 'rgba(255,190,110,0)']]);
  ctx.fillRect(80, 107, 90, 40);
  ctx.restore();

  // distant dead trees beside the house
  deadTree(ctx, 40, 101, 9, 0.9, -Math.PI / 2 - 0.1, 5, r, '#0b0a10');
  deadTree(ctx, 200, 101, 10, 1.0, -Math.PI / 2 + 0.1, 5, r, '#0b0a10');

  // ---- the mansion ----
  // chimneys behind the roofline
  chimney(ctx, 95, 30, 5, 12);
  chimney(ctx, 145, 28, 5, 14);
  // main block + mansard roof with dormers
  wall(ctx, 84, 55, 76, 45, r);
  roof(ctx, [81, 56, 88, 39, 156, 39, 163, 56], 39, 56, r);
  cresting(ctx, 88, 156, 39);
  for (const dx of [91, 144]) {
    wall(ctx, dx, 44, 9, 9, r);
    roof(ctx, [dx - 1.2, 45, dx + 4.5, 38.5, dx + 10.2, 45], 38.5, 45, r);
  }
  // left wing with a steep gable and fretwork
  wall(ctx, 62, 65, 25, 35, r);
  roof(ctx, [58.5, 66.5, 74.5, 45, 90.5, 66.5], 45, 66.5, r);
  ctx.strokeStyle = '#5a5066'; ctx.lineWidth = 0.4;
  ctx.beginPath(); ctx.moveTo(60.5, 65.5); ctx.lineTo(74.5, 47); ctx.lineTo(88.5, 65.5); ctx.stroke();
  ctx.strokeStyle = 'rgba(90,80,102,0.6)'; ctx.lineWidth = 0.25;
  ctx.beginPath();
  for (let i = 0; i < 7; i++) { const t = i / 6; ctx.moveTo(62 + t * 12.5, 63.5 - t * 16.5); ctx.lineTo(74.5, 63.5); ctx.moveTo(87 - t * 12.5, 63.5 - t * 16.5); ctx.lineTo(74.5, 63.5); }
  ctx.stroke();
  finial(ctx, 74.5, 45, 4);
  // right turret: a cylinder with a conical roof
  wall(ctx, 157, 49, 21, 51, r, true);
  ctx.fillStyle = '#100d16';
  ctx.fillRect(156, 48, 23, 1.6);
  roof(ctx, [155, 50, 167.5, 18, 180, 50], 18, 50, r);
  ctx.strokeStyle = 'rgba(0,0,0,0.35)'; ctx.lineWidth = 0.25;
  ctx.beginPath();
  for (let i = 1; i < 6; i++) { ctx.moveTo(167.5, 18); ctx.lineTo(155 + i * 25 / 6, 50); }
  ctx.stroke();
  finial(ctx, 167.5, 18, 6);
  // center tower (projects forward) with a tall spire and a weathervane
  wall(ctx, 109, 33, 26, 67, r);
  roof(ctx, [106, 34.5, 122, 4, 138, 34.5], 4, 34.5, r);
  finial(ctx, 122, 4, 6);
  ctx.strokeStyle = '#0a090e'; ctx.lineWidth = 0.35;
  ctx.beginPath(); ctx.moveTo(119.5, -0.5); ctx.lineTo(124.8, -0.5); ctx.moveTo(124.8, -0.5); ctx.lineTo(123.6, -1.4); ctx.moveTo(124.8, -0.5); ctx.lineTo(123.6, 0.4); ctx.stroke();
  // tower clock face below the attic window
  ctx.fillStyle = rad(ctx, 122, 63, 0, 4.2, [[0, '#e9dcb4'], [0.8, '#a8916a'], [1, '#2a2018']]);
  ctx.beginPath(); ctx.arc(122, 63, 4.2, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = '#3a2c20'; ctx.lineWidth = 0.4; ctx.stroke();

  // windows
  for (const w of WINDOWS) {
    if (w.round && w.x === 122) continue; // the clock face
    paintWindow(ctx, w, r);
  }
  // clock hands (stopped at a quarter to midnight) and ticks
  ctx.strokeStyle = '#1a120c'; ctx.lineWidth = 0.35;
  ctx.beginPath();
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    ctx.moveTo(122 + Math.cos(a) * 3.4, 63 + Math.sin(a) * 3.4); ctx.lineTo(122 + Math.cos(a) * 3.9, 63 + Math.sin(a) * 3.9);
  }
  ctx.moveTo(122, 63); ctx.lineTo(122, 60.2);
  ctx.moveTo(122, 63); ctx.lineTo(119.6, 63.2);
  ctx.stroke();
  // shutters, one hanging loose
  ctx.fillStyle = '#16121a';
  ctx.fillRect(86.6, 61, 1.3, 11); ctx.fillRect(95.2, 61, 1.3, 11);
  ctx.save(); ctx.translate(156.4, 61); ctx.rotate(0.22); ctx.fillRect(0, 0, 1.3, 11); ctx.restore();
  // ivy climbing the left wing
  for (let i = 0; i < 260; i++) {
    const t = r();
    const x = 62 + r() * 12 * (1 - t * 0.4), y = 100 - t * 34 - r() * 2;
    ctx.fillStyle = r() < 0.7 ? 'rgba(14,26,20,0.92)' : 'rgba(40,62,46,0.75)';
    ctx.beginPath(); ctx.ellipse(x, y, 0.5 + r() * 0.5, 0.35 + r() * 0.3, r() * 3, 0, Math.PI * 2); ctx.fill();
  }

  // porch: roof, pediment, columns, steps and the front door
  ctx.fillStyle = 'rgba(0,0,0,0.45)';
  ctx.fillRect(103, 84, 38, 16);
  // door surround + fanlight
  const door = { x: 116.5, y: 86, w: 11, h: 14 };
  ctx.fillStyle = '#4a4050';
  ctx.beginPath(); ctx.moveTo(door.x - 1.2, 100); ctx.lineTo(door.x - 1.2, door.y + 2); ctx.arc(122, door.y + 2, door.w / 2 + 1.2, Math.PI, 0); ctx.lineTo(door.x + door.w + 1.2, 100); ctx.closePath(); ctx.fill();
  ctx.fillStyle = rad(ctx, 122, door.y + 2, 0, 6, [[0, '#ffe7a8'], [0.6, '#e09040'], [1, '#6a2a14']]);
  ctx.beginPath(); ctx.arc(122, door.y + 2, door.w / 2, Math.PI, 0); ctx.closePath(); ctx.fill();
  ctx.strokeStyle = 'rgba(40,16,8,0.9)'; ctx.lineWidth = 0.35;
  ctx.beginPath();
  for (let i = 1; i < 6; i++) { const a = Math.PI + (i / 6) * Math.PI; ctx.moveTo(122, door.y + 2); ctx.lineTo(122 + Math.cos(a) * door.w / 2, door.y + 2 + Math.sin(a) * door.w / 2); }
  ctx.stroke();
  ctx.fillStyle = lin(ctx, door.x, 0, door.x + door.w, 0, [[0, '#1c100b'], [0.45, '#3d2416'], [0.55, '#2a170e'], [1, '#4a2c1a']]);
  ctx.fillRect(door.x, door.y + 2, door.w, door.h - 2);
  ctx.strokeStyle = 'rgba(0,0,0,0.6)'; ctx.lineWidth = 0.3;
  ctx.strokeRect(door.x + 1, door.y + 3, door.w / 2 - 1.6, 4.5); ctx.strokeRect(door.x + door.w / 2 + 0.6, door.y + 3, door.w / 2 - 1.6, 4.5);
  ctx.strokeRect(door.x + 1, door.y + 8.6, door.w / 2 - 1.6, 4.6); ctx.strokeRect(door.x + door.w / 2 + 0.6, door.y + 8.6, door.w / 2 - 1.6, 4.6);
  ctx.beginPath(); ctx.moveTo(122, door.y + 2); ctx.lineTo(122, 100); ctx.stroke();
  ctx.fillStyle = '#c9a25a';
  ctx.beginPath(); ctx.arc(120.6, 93.4, 0.45, 0, Math.PI * 2); ctx.arc(123.4, 93.4, 0.45, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = '#c9a25a'; ctx.lineWidth = 0.25;
  ctx.beginPath(); ctx.arc(122, door.y + 6.5, 0.8, 0, Math.PI * 2); ctx.stroke();
  // porch roof + pediment
  ctx.fillStyle = lin(ctx, 0, 80, 0, 84.5, [[0, '#2e2836'], [1, '#110e15']]);
  ctx.fillRect(101, 80.5, 42, 3.6);
  ctx.fillStyle = 'rgba(200,190,240,0.3)'; ctx.fillRect(101, 80.5, 42, 0.3);
  roof(ctx, [112, 80.6, 122, 73.5, 132, 80.6], 73.5, 80.6, r);
  ctx.fillStyle = 'rgba(0,0,0,0.5)'; ctx.fillRect(101, 84.1, 42, 1.2);
  // columns with capitals and moon rims
  for (const cx of [103.5, 111, 133, 140.5]) {
    ctx.fillStyle = lin(ctx, cx - 0.9, 0, cx + 0.9, 0, [[0, '#2a2430'], [0.6, '#6a6074'], [1, '#3a3442']]);
    ctx.fillRect(cx - 0.8, 85, 1.6, 15);
    ctx.fillStyle = '#4c4456';
    ctx.fillRect(cx - 1.3, 84.6, 2.6, 0.9); ctx.fillRect(cx - 1.2, 99.2, 2.4, 0.8);
  }
  // railings between columns
  ctx.strokeStyle = '#0c0a10'; ctx.lineWidth = 0.3;
  ctx.beginPath();
  for (const [a, b] of [[104.3, 110.2], [133.8, 139.7]] as const) {
    ctx.moveTo(a, 95); ctx.lineTo(b, 95);
    for (let x = a + 0.8; x < b; x += 1) { ctx.moveTo(x, 95); ctx.lineTo(x, 100); }
  }
  ctx.stroke();
  // steps
  const steps: Array<[number, number, number]> = [[100, 110, 134], [102, 108, 136], [104, 106, 138], [106, 104.5, 139.5]];
  for (const [y, x0, x1] of steps) {
    ctx.fillStyle = lin(ctx, 0, y, 0, y + 2, [[0, '#544850'], [0.25, '#3a3036'], [1, '#1c171c']]);
    ctx.fillRect(x0, y, x1 - x0, 2);
  }
  // porch sconce fixtures (glow is drawn live)
  for (const l of LAMPS.slice(0, 2)) {
    ctx.fillStyle = '#0d0b10'; ctx.fillRect(l.x - 0.7, l.y - 1.8, 1.4, 0.6);
    ctx.fillStyle = rad(ctx, l.x, l.y, 0, 1.2, [[0, '#fff3c8'], [1, '#d08a3a']]);
    ctx.beginPath(); ctx.ellipse(l.x, l.y, 0.8, 1.1, 0, 0, Math.PI * 2); ctx.fill();
  }

  // gravestones on either side, behind the fence
  gravestone(ctx, 30, 106, 3.2, 4.6, -0.08);
  gravestone(ctx, 40, 105, 2.6, 4, 0.06, true);
  gravestone(ctx, 52, 107, 3, 4, 0.12);
  gravestone(ctx, 190, 106, 3.4, 5, 0.05);
  gravestone(ctx, 203, 107.5, 2.8, 4.6, -0.14, true);
  gravestone(ctx, -30, 106, 3.2, 4.8, 0.04);
  gravestone(ctx, 262, 106, 3, 4.2, -0.06);

  // gate lanterns on posts
  for (const l of LAMPS.slice(2)) {
    ctx.fillStyle = lin(ctx, l.x - 0.8, 0, l.x + 0.8, 0, [[0, '#0b0a0e'], [1, '#2e2a34']]);
    ctx.fillRect(l.x - 0.55, l.y, 1.1, 18);
    ctx.fillStyle = '#0b0a0e';
    ctx.fillRect(l.x - 1.6, l.y - 2.6, 3.2, 0.7);
    ctx.beginPath(); ctx.moveTo(l.x - 1.8, l.y - 2.6); ctx.lineTo(l.x, l.y - 4.4); ctx.lineTo(l.x + 1.8, l.y - 2.6); ctx.fill();
    ctx.fillStyle = rad(ctx, l.x, l.y - 1, 0, 1.6, [[0, '#fff1c0'], [0.6, '#f0a850'], [1, '#7a3a18']]);
    ctx.fillRect(l.x - 1.2, l.y - 2, 2.4, 2.4);
    ctx.fillStyle = '#0b0a0e';
    ctx.fillRect(l.x - 1.4, l.y + 0.3, 2.8, 0.6);
  }

  // wrought-iron fence with spear tips, a gap for the path
  const fenceY = 110, fenceH = 8;
  ctx.strokeStyle = '#07060a';
  ctx.lineWidth = 0.42;
  ctx.beginPath();
  for (const [a, b] of [[WX0, 99], [145, WX0 + WW]] as const) {
    ctx.moveTo(a, fenceY + 1.5); ctx.lineTo(b, fenceY + 1.5);
    ctx.moveTo(a, fenceY + fenceH - 1); ctx.lineTo(b, fenceY + fenceH - 1);
    for (let x = a + 0.8; x < b; x += 1.7) { ctx.moveTo(x, fenceY + fenceH); ctx.lineTo(x, fenceY); }
  }
  ctx.stroke();
  ctx.fillStyle = '#07060a';
  for (const [a, b] of [[WX0, 99], [145, WX0 + WW]] as const) {
    for (let x = a + 0.8; x < b; x += 1.7) { ctx.beginPath(); ctx.moveTo(x - 0.45, fenceY + 0.2); ctx.lineTo(x, fenceY - 1.2); ctx.lineTo(x + 0.45, fenceY + 0.2); ctx.fill(); }
  }
  ctx.strokeStyle = 'rgba(170,160,210,0.16)'; ctx.lineWidth = 0.14;
  ctx.beginPath();
  for (const [a, b] of [[WX0, 99], [145, WX0 + WW]] as const) {
    for (let x = a + 1.0; x < b; x += 1.7) { ctx.moveTo(x, fenceY + fenceH); ctx.lineTo(x, fenceY); }
  }
  ctx.stroke();

  // foreground gnarled trees framing the scene, and dark bushes along the bottom
  deadTree(ctx, 8, 150, 26, 4.2, -Math.PI / 2 + 0.12, 7, r, '#050408');
  deadTree(ctx, 236, 148, 28, 4.6, -Math.PI / 2 - 0.1, 7, r, '#050408');
  deadTree(ctx, -90, 140, 22, 3.4, -Math.PI / 2 + 0.05, 6, r, '#06050a');
  deadTree(ctx, 330, 142, 24, 3.6, -Math.PI / 2 - 0.05, 6, r, '#06050a');
  for (let i = 0; i < 90; i++) {
    const x = WX0 + r() * WW, y = 168 + r() * 24;
    ctx.fillStyle = r() < 0.5 ? '#040405' : '#08090b';
    ctx.beginPath(); ctx.ellipse(x, y, 4 + r() * 8, 2.5 + r() * 4, 0, 0, Math.PI * 2); ctx.fill();
  }
}

// ---- sprites (built once) ----
function glowSprite(inner: string, mid: string, size = 64): HTMLCanvasElement {
  const c = makeCanvas(size, size);
  const g = c.getContext('2d')!;
  const h = size / 2;
  g.fillStyle = rad(g, h, h, 0, h, [[0, inner], [0.25, mid], [1, 'rgba(0,0,0,0)']]);
  g.fillRect(0, 0, size, size);
  return c;
}

function fogSprite(seed: number, alpha: number): HTMLCanvasElement {
  const w = 768, h = 96;
  const c = makeCanvas(w, h);
  const g = c.getContext('2d')!;
  const r = rng(seed);
  for (let i = 0; i < 70; i++) {
    const x = r() * w, y = h * (0.42 + r() * 0.16), rx = 30 + r() * 80;
    const sy = Math.min(0.32, (h * 0.34) / rx); // keep every blob inside the strip: no hard edge
    for (const ox of [-w, 0, w]) {
      g.save();
      g.translate(x + ox, y); g.scale(1, sy);
      g.fillStyle = rad(g, 0, 0, 0, rx, [[0, `rgba(160,152,196,${alpha * (0.5 + r() * 0.5)})`], [1, 'rgba(160,152,196,0)']]);
      g.fillRect(-rx, -rx, rx * 2, rx * 2);
      g.restore();
    }
  }
  return c;
}

function cloudSprite(seed: number): HTMLCanvasElement {
  const w = 320, h = 90;
  const c = makeCanvas(w, h);
  const g = c.getContext('2d')!;
  const r = rng(seed);
  for (let i = 0; i < 26; i++) {
    const x = 50 + r() * (w - 100), y = 40 + (r() - 0.5) * 24, rr = 14 + r() * 26;
    g.fillStyle = rad(g, x, y, 0, rr, [[0, 'rgba(46,40,66,0.55)'], [1, 'rgba(46,40,66,0)']]);
    g.fillRect(x - rr, y - rr, rr * 2, rr * 2);
    g.fillStyle = rad(g, x + 4, y - rr * 0.4, 0, rr * 0.7, [[0, 'rgba(170,160,215,0.12)'], [1, 'rgba(170,160,215,0)']]);
    g.fillRect(x - rr, y - rr * 1.2, rr * 2, rr * 2);
  }
  return c;
}

// ---- the Phantom: a reaper-hooded cloak, tattered hem, a drooping sleeve, ember eyes ----
let phantomFill: CanvasGradient | null = null;
let phantomCtx: Ctx | null = null;
function drawPhantom(ctx: Ctx, t: number, x: number, y: number, facing: 1 | -1, scale: number, alpha: number, eye: HTMLCanvasElement, smoke: HTMLCanvasElement, shadow: boolean): void {
  // local units: feet at 0, hood tip near -20; drawn through a transform so the gradient is built once
  if (!phantomFill || phantomCtx !== ctx) {
    phantomCtx = ctx;
    phantomFill = lin(ctx, 6, -20, -4, 0, [[0, '#2a2236'], [0.18, '#120d19'], [0.6, '#08060c'], [1, '#030205']]);
  }
  const bob = Math.sin(t * 2.2) * 0.45;
  const lean = 0.06 + Math.sin(t * 1.1) * 0.035;
  ctx.save();
  ctx.globalAlpha = alpha;
  if (shadow) {
    ctx.fillStyle = 'rgba(0,0,0,0.42)';
    ctx.beginPath(); ctx.ellipse(x, y + 0.2, 5.2 * scale * (1 - bob * 0.08), 0.9 * scale, 0, 0, Math.PI * 2); ctx.fill();
  }
  ctx.translate(x, y - 1.3 * scale + bob * scale);
  ctx.scale(facing * scale, scale);
  ctx.rotate(lean);
  // smoke trailing off the hem (secondary motion)
  for (let i = 0; i < 4; i++) {
    const k = ((t * 0.6 + i * 0.25) % 1);
    ctx.globalAlpha = alpha * (1 - k) * 0.55;
    const sz = 3 + k * 5;
    ctx.drawImage(smoke, -3 - k * 9 - sz / 2, -1.5 - k * 3 - sz / 2, sz, sz);
  }
  ctx.globalAlpha = alpha;
  // cloak body with a tattered, rippling hem
  ctx.fillStyle = phantomFill;
  ctx.beginPath();
  ctx.moveTo(-1.6, -20.4);                                   // hood tip, swept back
  ctx.bezierCurveTo(1.8, -21, 4.4, -19.2, 4.3, -16.2);       // hood front
  ctx.bezierCurveTo(4.2, -14.6, 3.4, -13.6, 3.6, -12.6);     // under the face
  ctx.bezierCurveTo(5.2, -10.4, 5.6, -5.5, 5.1, -0.6);       // chest falling to the hem
  const tat = [5.1, 3.6, 2.4, 0.9, -0.6, -2.1, -3.6, -4.9];
  for (let i = 0; i < tat.length; i++) {
    const wave = Math.sin(t * 5.4 + i * 1.1) * 0.7;
    const deep = i % 2 === 0 ? 1.4 : -0.4;
    ctx.lineTo(tat[i] - 0.6 + wave * 0.4, deep + wave);
  }
  ctx.bezierCurveTo(-5.8, -4, -5.2, -10, -4.2, -13.5);       // back
  ctx.bezierCurveTo(-3.8, -16.5, -3.4, -19, -1.6, -20.4);
  ctx.closePath();
  ctx.fill();
  // cloak folds, moving with the hem
  ctx.strokeStyle = 'rgba(70,58,92,0.38)';
  ctx.lineWidth = 0.3;
  ctx.beginPath();
  const fw = Math.sin(t * 5.4) * 0.35;
  ctx.moveTo(1.2, -11.5); ctx.quadraticCurveTo(1.8, -6, 1.2 + fw, -0.4);
  ctx.moveTo(-1.6, -13); ctx.quadraticCurveTo(-1.2, -6.5, -2.2 - fw, -0.2);
  ctx.moveTo(3.6, -9); ctx.quadraticCurveTo(3.9, -4.5, 3.4 + fw, -0.6);
  ctx.stroke();
  // sleeve reaching forward, its cuff swaying a beat behind the body
  const sway = Math.sin(t * 2.2 - 0.6) * 0.6;
  ctx.fillStyle = '#07050b';
  ctx.beginPath();
  ctx.moveTo(2.2, -12.4);
  ctx.bezierCurveTo(5.4, -11.6, 7.4, -9.6, 8 + sway * 0.4, -7.4 + sway);
  ctx.lineTo(7.1 + sway * 0.3, -6.2 + sway);
  ctx.lineTo(6.3, -7.6 + sway * 0.6);
  ctx.bezierCurveTo(5, -8.6, 3.6, -9.2, 2.2, -9.4);
  ctx.closePath();
  ctx.fill();
  // bony fingers
  ctx.strokeStyle = 'rgba(170,160,190,0.55)';
  ctx.lineWidth = 0.22;
  ctx.beginPath();
  ctx.moveTo(7.6 + sway * 0.4, -6.7 + sway); ctx.lineTo(8.4 + sway * 0.4, -5.6 + sway);
  ctx.moveTo(7.2 + sway * 0.4, -6.4 + sway); ctx.lineTo(7.7 + sway * 0.4, -5.2 + sway);
  ctx.stroke();
  // moon rim light along the hood and shoulder
  ctx.strokeStyle = 'rgba(175,165,225,0.45)';
  ctx.lineWidth = 0.28;
  ctx.beginPath();
  ctx.moveTo(-1.4, -20.3); ctx.bezierCurveTo(1.8, -20.9, 4.3, -19.1, 4.25, -16.3);
  ctx.moveTo(3.7, -12.4); ctx.bezierCurveTo(5.1, -10.4, 5.5, -6, 5.05, -1.5);
  ctx.stroke();
  // the void inside the hood, then the eyes
  ctx.fillStyle = '#000000';
  ctx.beginPath(); ctx.ellipse(2.4, -15.6, 1.75, 2.3, 0.15, 0, Math.PI * 2); ctx.fill();
  const blink = Math.sin(t * 0.9) > 0.985 ? 0.12 : 1;
  ctx.globalCompositeOperation = 'lighter';
  ctx.globalAlpha = alpha * (0.8 + 0.2 * Math.sin(t * 4)) * blink;
  ctx.drawImage(eye, 1.9 - 2.2, -15.9 - 2.2, 4.4, 4.4);
  ctx.drawImage(eye, 3.3 - 2.2, -15.7 - 2.2, 4.4, 4.4);
  ctx.globalAlpha = alpha * blink;
  ctx.fillStyle = '#ffd0d8';
  ctx.fillRect(1.65, -16.05, 0.5, 0.3);
  ctx.fillRect(3.05, -15.85, 0.5, 0.3);
  ctx.restore();
}

interface Layout { s: number; ax: number; ay: number }

/** Where the house goes: beside or above the menu card when there's room, else centred. */
export function hauntLayout(w: number, h: number, card: { left: number; top: number; right: number; bottom: number } | null): Layout {
  const bw = HOUSE_BOX.x1 - HOUSE_BOX.x0, bh = HOUSE_BOX.y1 - HOUSE_BOX.y0;
  const fit = (rw: number, rh: number) => Math.min((rw * 0.9) / bw, (rh * 0.84) / bh);
  const full = fit(w, h);
  let best: Layout = { s: full * 0.92, ax: w / 2, ay: h * 0.5 };
  if (card && card.right - card.left > 0) {
    const regions = [
      { x: 0, y: 0, w, h: card.top, above: true },
      { x: card.right, y: 0, w: w - card.right, h, above: false },
      { x: 0, y: 0, w: card.left, h, above: false },
    ];
    let bestS = 0;
    for (const r of regions) {
      if (r.w < 40 || r.h < 40) continue;
      const s = fit(r.w, r.h);
      if (s > bestS) { bestS = s; best = { s, ax: r.x + r.w / 2, ay: r.above ? r.y + r.h * 0.55 : r.y + r.h * 0.47 }; }
    }
    if (bestS < full * 0.42) best = { s: full * 0.92, ax: w / 2, ay: h * 0.5 };
  }
  return best;
}

export interface HauntHandle {
  setScene(scene: HauntScene): void;
  playJoinZoom(): Promise<void>;
  destroy(): void;
}

/** Low-power devices (few cores / little memory / Save-Data) get fewer particles and frames. */
function detectLowPower(): boolean {
  const nav = (typeof navigator !== 'undefined' ? navigator : {}) as Navigator & { deviceMemory?: number; connection?: { saveData?: boolean } };
  if (nav.connection?.saveData) return true;
  const cores = nav.hardwareConcurrency ?? 8;
  const mem = nav.deviceMemory ?? 8;
  return cores <= 2 || mem <= 2 || (cores <= 4 && mem <= 3);
}

const FIREFLIES_MAX = 26;
const FIREFLIES_LOW = 10;
const BATS = 3;

export function mountHauntBackdrop(root: HTMLElement): HauntHandle {
  let canvas = root.querySelector<HTMLCanvasElement>('#pe-haunt');
  if (!canvas) {
    canvas = document.createElement('canvas');
    canvas.id = 'pe-haunt';
    canvas.setAttribute('aria-hidden', 'true');
    root.prepend(canvas);
  }
  const dest = canvas.getContext('2d', { alpha: false }) ?? canvas.getContext('2d');
  let lowPower = detectLowPower();
  let scene: HauntScene = 'login';
  let joinU = 0;
  let raf = 0;
  let last = 0;
  let acc = 0;
  const start = performance.now();
  let alive = true;
  let joinTimer: number | null = null;

  // caches
  let back: HTMLCanvasElement | null = null;
  let front: HTMLCanvasElement | null = null;
  let cacheK = 0;
  let vignette: HTMLCanvasElement | null = null;
  let layout: Layout = { s: 1, ax: 0, ay: 0 };
  let dpr = 1;
  const warm = glowSprite('rgba(255,226,160,0.95)', 'rgba(255,160,70,0.32)');
  const eye = glowSprite('rgba(255,120,140,1)', 'rgba(230,30,70,0.45)', 32);
  const smokeS = glowSprite('rgba(10,8,16,0.8)', 'rgba(20,16,30,0.35)', 32);
  const star = glowSprite('rgba(255,255,255,1)', 'rgba(200,210,255,0.3)', 32);
  const firefly = glowSprite('rgba(255,250,190,1)', 'rgba(200,255,120,0.35)', 32);
  const fogA = fogSprite(3, 0.30), fogB = fogSprite(5, 0.24), fogC = fogSprite(9, 0.30);
  const cloudA = cloudSprite(21), cloudB = cloudSprite(33);
  let cone: HTMLCanvasElement | null = null;

  // preallocated particles: x, y, phase, speed
  const ff = new Float32Array(FIREFLIES_MAX * 4);
  {
    const r = rng(99);
    for (let i = 0; i < FIREFLIES_MAX; i++) {
      ff[i * 4] = -60 + r() * 360;
      ff[i * 4 + 1] = 102 + r() * 50;
      ff[i * 4 + 2] = r() * Math.PI * 2;
      ff[i * 4 + 3] = 0.25 + r() * 0.45;
    }
  }
  const twinkle = new Float32Array(10 * 3);
  {
    const r = rng(42);
    for (let i = 0; i < 10; i++) { twinkle[i * 3] = -100 + r() * 440; twinkle[i * 3 + 1] = -40 + r() * 100; twinkle[i * 3 + 2] = r() * 6; }
  }

  const reducedQuery = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;
  const reduced = () => !!reducedQuery?.matches;
  const visible = () => !root.hidden && typeof document !== 'undefined' && !document.hidden && scene !== 'still';

  const cardRect = () => {
    const el = root.querySelector<HTMLElement>('.pe-screen:not([hidden])');
    if (!el) return null;
    const r = el.getBoundingClientRect(), o = root.getBoundingClientRect();
    return { left: r.left - o.left, top: r.top - o.top, right: r.right - o.left, bottom: r.bottom - o.top };
  };

  const buildCaches = (): void => {
    // cache resolution: device px per world unit at the Home zoom (a little over for the join zoom)
    const want = layout.s * dpr * 1.2;
    const cap = Math.min(4096 / WW, Math.sqrt((lowPower ? 3.5e6 : 6e6) / (WW * WH)));
    const k = Math.max(1, Math.min(want, cap));
    if (back && front && Math.abs(k - cacheK) / cacheK < 0.12) return;
    cacheK = k;
    const mk = (kk: number, paint: (c: Ctx) => void) => {
      const c = makeCanvas(WW * kk, WH * kk);
      const g = c.getContext('2d')!;
      g.setTransform(kk, 0, 0, kk, -WX0 * kk, -WY0 * kk);
      paint(g);
      return c;
    };
    back = mk(k * 0.6, paintBack); // soft sky: lower resolution is invisible
    front = mk(k, paintFront);
  };

  const resize = (): void => {
    dpr = Math.min(window.devicePixelRatio || 1, lowPower ? 1.5 : 2);
    const w = Math.max(1, root.clientWidth || window.innerWidth);
    const h = Math.max(1, root.clientHeight || window.innerHeight);
    canvas!.width = Math.round(w * dpr);
    canvas!.height = Math.round(h * dpr);
    layout = hauntLayout(w, h, cardRect());
    buildCaches();
    vignette = makeCanvas(canvas!.width, canvas!.height);
    const g = vignette.getContext('2d')!;
    const cw = vignette.width, ch = vignette.height;
    g.fillStyle = rad(g, cw / 2, ch * 0.45, Math.min(cw, ch) * 0.25, Math.hypot(cw, ch) * 0.62, [[0, 'rgba(0,0,0,0)'], [0.7, 'rgba(4,2,10,0.35)'], [1, 'rgba(2,1,6,0.78)']]);
    g.fillRect(0, 0, cw, ch);
    paint(performance.now());
  };

  let slowFrames = 0;
  const paint = (now: number): void => {
    if (!dest || !canvas || !back || !front) return;
    const t0 = performance.now();
    const still = reduced();
    const t = still ? 4.2 : (now - start) / 1000;
    const w = canvas.width, h = canvas.height;
    const cam = hauntCamera(scene === 'still' ? 'login' : scene, joinU);
    const S = layout.s * (cam.zoom / HOME_ZOOM) * dpr;
    const wx = HOUSE_C.x + (cam.cx - SCENE_CENTER.x), wy = HOUSE_C.y + (cam.cy - SCENE_CENTER.y);
    const ox = layout.ax * dpr - wx * S, oy = layout.ay * dpr - wy * S;
    dest.setTransform(1, 0, 0, 1, 0, 0);
    dest.globalAlpha = 1;
    dest.globalCompositeOperation = 'source-over';
    dest.fillStyle = SKY_TOP;
    dest.fillRect(0, 0, w, h);
    const groundY = oy + (WY0 + WH) * S;
    if (groundY < h) { dest.fillStyle = GROUND_BOTTOM; dest.fillRect(0, groundY - 1, w, h - groundY + 1); }
    dest.imageSmoothingEnabled = true;
    dest.setTransform(S, 0, 0, S, ox, oy);
    dest.drawImage(back, WX0, WY0, WW, WH);

    // twinkling stars and drifting clouds
    dest.globalCompositeOperation = 'lighter';
    for (let i = 0; i < 10; i++) {
      const a = 0.5 + 0.5 * Math.sin(t * (1.3 + i * 0.27) + twinkle[i * 3 + 2]);
      dest.globalAlpha = a * a * 0.9;
      dest.drawImage(star, twinkle[i * 3] - 1.2, twinkle[i * 3 + 1] - 1.2, 2.4, 2.4);
    }
    dest.globalCompositeOperation = 'source-over';
    dest.globalAlpha = 0.85;
    const cxA = ((t * 1.6 + 80) % 560) - 200, cxB = ((t * 1.0 + 330) % 600) - 220;
    dest.drawImage(cloudA, cxA, 4, 110, 31);
    dest.drawImage(cloudB, cxB, 26, 130, 36);
    dest.globalAlpha = 1;

    // bats crossing the moon now and then (wing flap is secondary motion)
    if (!still) {
      dest.fillStyle = '#050307';
      for (let i = 0; i < BATS; i++) {
        const period = 11 + i * 3.7;
        const u = ((t + i * 4.3) % period) / period;
        if (u > 0.4) continue;
        const k = u / 0.4;
        const bx = 300 - k * 260 + i * 12, by = 8 + i * 7 + Math.sin(k * 9 + i) * 4;
        const flap = Math.sin(t * 16 + i * 2);
        const sz = 1.1 + i * 0.25;
        dest.beginPath();
        dest.moveTo(bx, by);
        dest.quadraticCurveTo(bx - sz * 0.9, by - sz * (0.2 + flap * 0.9), bx - sz * 1.8, by + sz * flap * 0.3);
        dest.quadraticCurveTo(bx - sz * 0.9, by + sz * 0.2, bx, by + sz * 0.3);
        dest.quadraticCurveTo(bx + sz * 0.9, by + sz * 0.2, bx + sz * 1.8, by + sz * flap * 0.3);
        dest.quadraticCurveTo(bx + sz * 0.9, by - sz * (0.2 + flap * 0.9), bx, by);
        dest.fill();
      }
    }

    const showPhantom = scene === 'home';
    const pose = phantomPose(still ? HAUNT_LOOP_S * 0.3 : t);
    // behind the house: smaller and hazier, feet hidden by the horizon
    if (showPhantom && pose.layer === 'back') drawPhantom(dest, t, pose.x, 101.5, pose.facing, 0.55, 0.85, eye, smokeS, false);
    // back fog at the house's feet
    if (!lowPower || still) drawFog(dest, fogA, t * 2.2, 84, 30, 0.9);
    dest.drawImage(front, WX0, WY0, WW, WH);

    // live light: windows breathe and flicker; lamps throw a warm halo
    dest.globalCompositeOperation = 'lighter';
    for (let i = 0; i < WINDOWS.length; i++) {
      const wn = WINDOWS[i];
      if (!wn.lit) continue;
      const g = still ? 0.8 : windowGlow(t, i);
      const cx = wn.round ? wn.x : wn.x + wn.w / 2, cy = wn.round ? wn.y : wn.y + wn.h / 2;
      const rr = (wn.round ? wn.w * 3 : Math.max(wn.w, wn.h)) * 1.25;
      dest.globalAlpha = 0.22 + 0.4 * g;
      dest.drawImage(warm, cx - rr, cy - rr, rr * 2, rr * 2);
    }
    for (let i = 0; i < LAMPS.length; i++) {
      const l = LAMPS[i];
      const f = still ? 0.85 : 0.78 + 0.14 * Math.sin(t * 7.3 + i * 2.1) + 0.08 * Math.sin(t * 17 + i);
      dest.globalAlpha = 0.55 * f;
      dest.drawImage(warm, l.x - l.r, l.y - l.r, l.r * 2, l.r * 2);
    }
    dest.globalCompositeOperation = 'source-over';
    dest.globalAlpha = 1;

    // mid fog drifting across the lawn, the Phantom in front, then a low foreground bank
    drawFog(dest, fogB, -t * 3.1, 94, 34, 0.7);
    if (showPhantom && pose.layer === 'front') drawPhantom(dest, t, pose.x, pose.y, pose.facing, 0.92, 1, eye, smokeS, true);
    if (!lowPower) drawFog(dest, fogC, t * 4.4, 136, 54, 0.5);

    dest.globalCompositeOperation = 'lighter';
    const n = lowPower ? FIREFLIES_LOW : FIREFLIES_MAX;
    for (let i = 0; i < n; i++) {
      const ph = ff[i * 4 + 2], sp = ff[i * 4 + 3];
      const x = ff[i * 4] + Math.sin(t * sp + ph) * 7;
      const y = ff[i * 4 + 1] + Math.cos(t * sp * 0.7 + ph * 1.3) * 3;
      const a = 0.5 + 0.5 * Math.sin(t * 2.4 + ph * 3);
      dest.globalAlpha = a * a * 0.9;
      dest.drawImage(firefly, x - 1.3, y - 1.3, 2.6, 2.6);
    }
    dest.globalCompositeOperation = 'source-over';
    dest.globalAlpha = 1;

    dest.setTransform(1, 0, 0, 1, 0, 0);
    if (vignette) dest.drawImage(vignette, 0, 0);
    if (joinU > 0) drawFlashlight(dest, w, h, joinU, ox + DOOR.x * S, oy + DOOR.y * S, S);

    // runtime low-power fallback: consistently slow frames drop the extra layers
    if (!lowPower && !still) {
      slowFrames = performance.now() - t0 > 18 ? slowFrames + 1 : Math.max(0, slowFrames - 1);
      if (slowFrames > 20) { lowPower = true; resize(); }
    }
  };

  const drawFog = (ctx: Ctx, sprite: HTMLCanvasElement, offset: number, y: number, hh: number, alpha: number): void => {
    const span = WW;
    let x = WX0 + (((offset % span) + span) % span) - span;
    ctx.globalAlpha = alpha;
    for (; x < WX0 + WW; x += span) ctx.drawImage(sprite, x, y, span, hh);
    ctx.globalAlpha = 1;
  };

  const drawFlashlight = (ctx: Ctx, w: number, h: number, ju: number, doorX: number, doorY: number, S: number): void => {
    const u = smooth(ju);
    if (!cone) {
      cone = makeCanvas(256, 256);
      const g = cone.getContext('2d')!;
      g.fillStyle = rad(g, 0, 128, 6, 256, [[0, 'rgba(255,232,170,0.5)'], [0.35, 'rgba(255,214,130,0.2)'], [1, 'rgba(255,200,110,0)']]);
      g.beginPath(); g.moveTo(0, 128); g.arc(0, 128, 256, -0.42, 0.42); g.closePath(); g.fill();
    }
    ctx.globalAlpha = 0.2 + 0.34 * u;
    ctx.fillStyle = '#04060e';
    ctx.fillRect(0, 0, w, h);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'lighter';
    const lx = doorX - (82 * (1 - u) + 12) * S, ly = doorY - 26 * S;
    const ang = Math.atan2(doorY - ly, doorX - lx) + (1 - u) * -0.5 + Math.sin(u * 6) * 0.06;
    const len = (110 + 50 * u) * S;
    ctx.setTransform(Math.cos(ang) * len / 256, Math.sin(ang) * len / 256, -Math.sin(ang) * len / 256, Math.cos(ang) * len / 256, lx, ly);
    ctx.drawImage(cone, 0, -128);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
  };

  const tick = (now: number): void => {
    if (!alive) return;
    raf = requestAnimationFrame(tick);
    if (!visible() || reduced()) {
      if (last === 0) paint(now);
      last = now;
      return;
    }
    if (!last) last = now;
    acc += now - last;
    last = now;
    const min = 1000 / (lowPower ? 20 : HAUNT_FPS);
    if (acc < min) return;
    acc %= min;
    paint(now);
  };

  const onVis = () => {
    last = 0;
    if (visible()) raf = requestAnimationFrame(tick);
  };
  const onMotion = () => { last = 0; paint(performance.now()); };

  // the card's size changes (messages, view switches) move the house beside it
  let relayoutPending = false;
  const relayout = () => {
    if (relayoutPending) return;
    relayoutPending = true;
    requestAnimationFrame(() => {
      relayoutPending = false;
      if (!alive) return;
      const w = Math.max(1, root.clientWidth || window.innerWidth), h = Math.max(1, root.clientHeight || window.innerHeight);
      layout = hauntLayout(w, h, cardRect());
      buildCaches();
      paint(performance.now());
    });
  };
  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(relayout) : null;
  root.querySelectorAll('.pe-screen').forEach((el) => ro?.observe(el));

  window.addEventListener('resize', resize);
  document.addEventListener('visibilitychange', onVis);
  reducedQuery?.addEventListener?.('change', onMotion);
  resize();
  raf = requestAnimationFrame(tick);

  return {
    setScene(next: HauntScene) {
      scene = next;
      if (next !== 'home') joinU = 0;
      last = 0;
      relayout();
      paint(performance.now());
    },
    /**
     * Join-room beat: ease toward the front door, sweep a lantern beam and bring the Phantom
     * into it. The Home menu stays up; a tap skips. Resolves without holding any server timer.
     */
    playJoinZoom(): Promise<void> {
      if (reduced()) {
        joinU = 1;
        scene = 'home';
        paint(performance.now());
        return Promise.resolve();
      }
      return new Promise((resolve) => {
        if (joinTimer != null) {
          window.clearInterval(joinTimer);
          joinTimer = null;
        }
        scene = 'home';
        const t0 = performance.now();
        let settled = false;
        const done = () => {
          if (settled) return;
          settled = true;
          if (joinTimer != null) window.clearInterval(joinTimer);
          joinTimer = null;
          root.removeEventListener('pointerdown', skip, true);
          joinU = 1;
          paint(performance.now());
          resolve();
        };
        const skip = () => done();
        root.addEventListener('pointerdown', skip, { capture: true, once: true });
        joinTimer = window.setInterval(() => {
          const u = (performance.now() - t0) / JOIN_ZOOM_MS;
          joinU = clamp01(u);
          paint(performance.now());
          if (u >= 1) done();
        }, 1000 / HAUNT_FPS);
      });
    },
    destroy() {
      alive = false;
      if (joinTimer != null) window.clearInterval(joinTimer);
      cancelAnimationFrame(raf);
      ro?.disconnect();
      window.removeEventListener('resize', resize);
      document.removeEventListener('visibilitychange', onVis);
      reducedQuery?.removeEventListener?.('change', onMotion);
      back = front = vignette = cone = null;
    },
  };
}
