/**
 * Night-time haunted-house backdrop for the login and Home screens.
 * Pixel art is drawn in code (no photos, no external assets). Login has no Phantom;
 * Home adds a looping stalking silhouette. Animation is capped, pauses when the
 * tab or homepage is hidden, and freezes when the user prefers reduced motion.
 */
export type HauntScene = 'login' | 'home' | 'still';

export const HAUNT_W = 240;
export const HAUNT_H = 135;
export const HAUNT_FPS = 20;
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

const C = {
  sky0: '#07080f',
  sky1: '#101428',
  sky2: '#1a1630',
  moon: '#efe6c8',
  moonShade: '#c9bc8e',
  star: '#d8d4c4',
  hill: '#10160e',
  hill2: '#0c120c',
  grass: '#141c10',
  grassTip: '#1c2814',
  path: '#2a2418',
  pathLight: '#3a3220',
  brick: '#2c2430',
  brickDark: '#1c1620',
  brickLight: '#3a3240',
  roof: '#161018',
  roofEdge: '#2a2030',
  trim: '#4a4054',
  wood: '#3a2a22',
  door: '#1a1210',
  doorLit: '#3a2418',
  winOff: '#14120c',
  winOn: '#f2d56a',
  winMid: '#c48a38',
  winHot: '#fff3b0',
  curtain: '#5a2838',
  porch: '#d8c078',
  porchDim: '#8a7038',
  tree: '#0a0e0a',
  leaf: '#152015',
  leaf2: '#1c2a18',
  phantom: '#050308',
  fog: '#1c2030',
};

function fill(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, color: string): void {
  ctx.fillStyle = color;
  ctx.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h));
}

function pixel(ctx: CanvasRenderingContext2D, x: number, y: number, color: string): void {
  fill(ctx, x, y, 1, 1, color);
}

function disk(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, color: string): void {
  const rr = r * r;
  for (let y = -r; y <= r; y++) {
    for (let x = -r; x <= r; x++) {
      if (x * x + y * y <= rr) pixel(ctx, cx + x, cy + y, color);
    }
  }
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

function mixHex(a: string, b: string, t: number): string {
  const p = (h: string) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
  const ca = p(a), cb = p(b);
  const u = t < 0 ? 0 : t > 1 ? 1 : t;
  const ch = (i: number) => Math.round(ca[i] + (cb[i] - ca[i]) * u).toString(16).padStart(2, '0');
  return `#${ch(0)}${ch(1)}${ch(2)}`;
}

function drawSky(ctx: CanvasRenderingContext2D, time: number, reduced: boolean): void {
  fill(ctx, 0, 0, HAUNT_W, 110, C.sky0);
  fill(ctx, 0, 28, HAUNT_W, 50, C.sky1);
  fill(ctx, 0, 70, HAUNT_W, 40, C.sky2);
  // moon
  disk(ctx, 204, 22, 11, C.moon);
  fill(ctx, 207, 16, 3, 2, C.moonShade);
  fill(ctx, 199, 24, 2, 2, C.moonShade);
  fill(ctx, 210, 26, 2, 1, C.moonShade);
  // soft glow (diamond of dim pixels)
  for (const [x, y] of [[193, 22], [215, 22], [204, 11], [204, 33], [194, 14], [214, 14], [194, 30], [214, 30]] as const) {
    pixel(ctx, x, y, '#3a3850');
  }
  const stars: Array<[number, number, number]> = [
    [18, 10, 0], [34, 22, 1], [52, 8, 2], [88, 16, 3], [120, 6, 1],
    [148, 14, 4], [170, 9, 2], [226, 8, 3], [16, 36, 4], [60, 40, 0],
  ];
  for (const [x, y, id] of stars) {
    const tw = reduced ? 0.7 : 0.45 + 0.55 * Math.max(0, Math.sin(time * (1.1 + id * 0.4) + id));
    if (tw > 0.35) pixel(ctx, x, y, C.star);
    if (tw > 0.85) {
      pixel(ctx, x - 1, y, C.star);
      pixel(ctx, x + 1, y, C.star);
    }
  }
}

function drawHills(ctx: CanvasRenderingContext2D): void {
  fill(ctx, 0, 98, HAUNT_W, 37, C.grass);
  // far hedge
  for (let x = 0; x < HAUNT_W; x++) {
    const h = 6 + ((x * 3 + 5) % 7);
    fill(ctx, x, 98 - h, 1, h, C.hill);
  }
  for (let x = 0; x < HAUNT_W; x++) {
    const h = 3 + ((x * 5 + 2) % 5);
    fill(ctx, x, 102 - h, 1, h + 2, C.hill2);
  }
  // path to the porch
  fill(ctx, 108, 112, 28, 23, C.path);
  fill(ctx, 104, 122, 36, 13, C.path);
  fill(ctx, 98, 128, 48, 7, C.pathLight);
  // grass blades
  for (let x = 2; x < HAUNT_W; x += 5) {
    pixel(ctx, x, 111 + (x % 3), C.grassTip);
  }
}

function drawTree(ctx: CanvasRenderingContext2D, baseX: number, baseY: number, sway: number, flip = 1): void {
  fill(ctx, baseX, baseY - 28, 3, 30, C.tree);
  fill(ctx, baseX + (flip > 0 ? 3 : -2), baseY - 22, 2, 8, C.tree);
  const cx = baseX + 1 + sway;
  const cy = baseY - 36;
  disk(ctx, cx, cy, 14, C.leaf);
  disk(ctx, cx - 8 * flip, cy + 4, 9, C.leaf2);
  disk(ctx, cx + 7 * flip, cy + 6, 8, C.leaf);
  disk(ctx, cx, cy - 8, 8, C.leaf2);
}

function drawWindow(
  ctx: CanvasRenderingContext2D,
  x: number, y: number, w: number, h: number,
  glow: number, curtainShift: number, reduced: boolean,
): void {
  fill(ctx, x - 1, y - 1, w + 2, h + 2, C.trim);
  const lit = mixHex(C.winOff, mixHex(C.winMid, glow > 0.82 ? C.winHot : C.winOn, glow), Math.max(0.15, glow));
  fill(ctx, x, y, w, h, lit);
  // muntins
  fill(ctx, x + Math.floor(w / 2), y, 1, h, C.trim);
  fill(ctx, x, y + Math.floor(h / 2), w, 1, C.trim);
  if (!reduced) {
    const s = curtainShift;
    fill(ctx, x, y, 2, h, C.curtain);
    fill(ctx, x + w - 2, y, 2, h, C.curtain);
    fill(ctx, x + 1 + s, y, 1, Math.floor(h * 0.7), C.curtain);
    fill(ctx, x + w - 3 - s, y, 1, Math.floor(h * 0.65), C.curtain);
  }
}

function drawHouse(ctx: CanvasRenderingContext2D, time: number, reduced: boolean): void {
  const glow = (id: number) => (reduced ? 0.72 : windowGlow(time, id));
  const swayC = reduced ? 0 : (Math.sin(time * 0.9) >= 0 ? 1 : 0);

  // body
  fill(ctx, 78, 52, 88, 62, C.brick);
  // brick courses
  for (let y = 54; y < 112; y += 4) {
    fill(ctx, 78, y, 88, 1, C.brickDark);
  }
  // side wings slightly darker
  fill(ctx, 78, 70, 8, 44, C.brickDark);
  fill(ctx, 158, 70, 8, 44, C.brickDark);
  // roof
  for (let i = 0; i < 28; i++) {
    const w = 100 - i * 3;
    if (w <= 8) break;
    fill(ctx, 122 - Math.floor(w / 2), 26 + i, w, 1, C.roof);
  }
  fill(ctx, 74, 52, 96, 3, C.roofEdge);
  // chimney
  fill(ctx, 150, 30, 10, 22, C.brickLight);
  fill(ctx, 148, 28, 14, 4, C.roofEdge);
  // faint smoke
  if (!reduced && Math.sin(time * 0.8) > 0) {
    pixel(ctx, 154, 24, C.fog);
    pixel(ctx, 155, 21, C.fog);
    pixel(ctx, 153, 18, C.fog);
  }
  // attic window
  drawWindow(ctx, 114, 36, 12, 10, glow(0), swayC, reduced);
  // upper windows
  drawWindow(ctx, 88, 58, 14, 14, glow(1), swayC, reduced);
  drawWindow(ctx, 142, 58, 14, 14, glow(2), 1 - swayC, reduced);
  // ground windows
  drawWindow(ctx, 88, 80, 14, 16, glow(3), 1 - swayC, reduced);
  drawWindow(ctx, 142, 80, 14, 16, glow(4), swayC, reduced);

  // porch roof
  fill(ctx, 100, 86, 44, 3, C.roofEdge);
  for (let i = 0; i < 6; i++) fill(ctx, 102 - 2 + i, 81 + i, 44 - i * 2 + 4, 1, C.roof);
  // columns
  fill(ctx, 104, 89, 3, 23, C.trim);
  fill(ctx, 137, 89, 3, 23, C.trim);
  // floor
  fill(ctx, 102, 110, 40, 4, C.wood);
  // door
  fill(ctx, 112, 92, 20, 22, C.door);
  fill(ctx, 113, 93, 18, 20, C.doorLit);
  fill(ctx, 121, 93, 1, 20, C.wood);
  pixel(ctx, 128, 104, C.porch);
  // porch lamp
  const lamp = reduced ? 0.75 : 0.62 + 0.38 * (0.5 + 0.5 * Math.sin(time * 2.1));
  fill(ctx, 120, 86, 3, 4, C.trim);
  disk(ctx, 121, 91, lamp > 0.7 ? 3 : 2, mixHex(C.porchDim, C.porch, lamp));
  if (lamp > 0.55) {
    pixel(ctx, 118, 91, C.porchDim);
    pixel(ctx, 124, 91, C.porchDim);
    pixel(ctx, 121, 94, C.porchDim);
  }
}

function drawPhantom(ctx: CanvasRenderingContext2D, pose: ReturnType<typeof phantomPose>): void {
  const { x, y, facing, frame } = pose;
  const f = facing;
  const bob = frame === 1 || frame === 3 ? 1 : 0;
  const top = y - 22 + bob;
  // cloak body
  fill(ctx, x, top + 6, 9, 16, C.phantom);
  fill(ctx, x + (f > 0 ? -1 : 1), top + 10, 11, 12, C.phantom);
  // hood
  fill(ctx, x + 1, top, 7, 7, C.phantom);
  fill(ctx, x + 2, top - 1, 5, 2, C.phantom);
  // face void
  fill(ctx, x + (f > 0 ? 5 : 1), top + 2, 3, 3, '#1a1020');
  pixel(ctx, x + (f > 0 ? 6 : 2), top + 3, '#3a1020');
  // trailing hem
  const hem = frame % 2 === 0 ? 2 : 0;
  fill(ctx, x + (f > 0 ? -2 : 9), top + 14, 3, 8 + hem, C.phantom);
  // legs
  if (frame === 0 || frame === 1) {
    fill(ctx, x + 2, y - 2, 2, 4, C.phantom);
    fill(ctx, x + 6, y - 2, 2, 3, C.phantom);
  } else {
    fill(ctx, x + 1, y - 2, 2, 3, C.phantom);
    fill(ctx, x + 6, y - 2, 2, 4, C.phantom);
  }
}

/** Draw one frame into a 240×135 (or already-sized) 2D context. */
export function drawHauntFrame(
  ctx: CanvasRenderingContext2D,
  timeSec: number,
  scene: HauntScene,
  reduced = false,
  joinU = 0,
): void {
  const t = timeSec;
  drawSky(ctx, t, reduced);
  drawHills(ctx);
  const swayL = reduced ? 0 : Math.round(Math.sin(t * 0.7) * 2);
  const swayR = reduced ? 0 : Math.round(Math.sin(t * 0.7 + 1.2) * 2);
  drawTree(ctx, 18, 118, swayL, 1);
  drawTree(ctx, 214, 120, swayR, -1);

  // Login: no Phantom. Home: stalking loop. During the join zoom the Phantom
  // steps into the flashlight and toward the door.
  let pose: ReturnType<typeof phantomPose> | null = null;
  if (scene === 'home' || joinU > 0) {
    pose = phantomPose(reduced ? HAUNT_LOOP_S * 0.3 : t);
    if (joinU > 0) {
      const u = smooth(joinU);
      pose = {
        ...pose,
        x: Math.round(pose.x + (DOOR.x - 10 - pose.x) * u),
        y: Math.round(pose.y + (DOOR.y + 16 - pose.y) * u),
        facing: 1,
        layer: u > 0.72 ? 'front' : pose.layer,
      };
    }
  }
  if (pose && pose.layer === 'back') drawPhantom(ctx, pose);
  drawHouse(ctx, t, reduced);
  // a nearer bush on the right, after the house, so the stalker can slip behind it
  fill(ctx, 186, 108, 22, 12, C.leaf2);
  fill(ctx, 190, 102, 14, 10, C.leaf);
  if (pose && pose.layer === 'front') drawPhantom(ctx, pose);
}

export interface HauntHandle {
  setScene(scene: HauntScene): void;
  playJoinZoom(): Promise<void>;
  destroy(): void;
}

export function mountHauntBackdrop(root: HTMLElement): HauntHandle {
  let canvas = root.querySelector<HTMLCanvasElement>('#pe-haunt');
  if (!canvas) {
    canvas = document.createElement('canvas');
    canvas.id = 'pe-haunt';
    canvas.setAttribute('aria-hidden', 'true');
    root.prepend(canvas);
  }
  const buf = document.createElement('canvas');
  buf.width = HAUNT_W;
  buf.height = HAUNT_H;
  const bctx = buf.getContext('2d');
  const dest = canvas.getContext('2d');
  let scene: HauntScene = 'login';
  let joinU = 0;
  let raf = 0;
  let last = 0;
  let acc = 0;
  let start = performance.now();
  let alive = true;
  let joinTimer: number | null = null;

  const reduced = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const visible = () => !root.hidden && typeof document !== 'undefined' && !document.hidden && scene !== 'still';

  const resize = (): void => {
    const dpr = 1; // pixel-art: keep 1 and integer CSS scale via the canvas size
    const w = Math.max(1, root.clientWidth || window.innerWidth);
    const h = Math.max(1, root.clientHeight || window.innerHeight);
    canvas!.width = w * dpr;
    canvas!.height = h * dpr;
    paint(performance.now());
  };

  const paint = (now: number): void => {
    if (!bctx || !dest || !canvas) return;
    const t = (now - start) / 1000;
    drawHauntFrame(bctx, t, scene, reduced(), joinU);
    const w = canvas.width, h = canvas.height;
    dest.fillStyle = C.sky0;
    dest.fillRect(0, 0, w, h);
    dest.imageSmoothingEnabled = false;
    const cam = hauntCamera(scene === 'still' ? 'login' : scene, joinU);
    const tall = h / w > 1.35;
    // Contain the whole mansion. On tall phones fill the width so the house isn't
    // a stamp hidden behind the card; login still stays slightly pulled back.
    const fit = tall ? (w / HAUNT_W) : Math.min(w / HAUNT_W, h / HAUNT_H);
    const pull = tall ? Math.max(cam.zoom, 0.9) : cam.zoom;
    const scale = Math.max(0.5, fit * pull);
    const dw = HAUNT_W * scale, dh = HAUNT_H * scale;
    const dx = w / 2 - cam.cx * scale;
    // Tall screens: park the whole mansion in the upper half so the centered
    // card doesn't cover it. The join zoom recenters on the door as usual.
    let dy = h / 2 - cam.cy * scale;
    if (tall && joinU === 0) {
      dy = Math.max(8, (h * 0.40 - dh) / 2);
    }
    dest.drawImage(buf, 0, 0, HAUNT_W, HAUNT_H, dx, dy, dw, dh);
    // Continue sky / lawn so the 16:9 scene isn't a boxed postage stamp.
    const groundY = dy + (98 / HAUNT_H) * dh;
    dest.fillStyle = C.grass;
    if (dy + dh < h) dest.fillRect(0, Math.floor(dy + dh) - 2, w, h - (dy + dh) + 2);
    if (dx > 0) dest.fillRect(0, Math.floor(groundY), Math.ceil(dx) + 1, Math.max(0, h - groundY));
    if (dx + dw < w) dest.fillRect(Math.floor(dx + dw) - 1, Math.floor(groundY), Math.ceil(w - (dx + dw)) + 2, Math.max(0, h - groundY));
    if (joinU > 0) drawFlashlight(dest, w, h, dx, dy, scale, joinU);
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
    const min = 1000 / HAUNT_FPS;
    if (acc < min) return;
    acc %= min;
    paint(now);
  };

  const onVis = () => {
    last = 0;
    if (visible()) raf = requestAnimationFrame(tick);
  };

  window.addEventListener('resize', resize);
  document.addEventListener('visibilitychange', onVis);
  resize();
  raf = requestAnimationFrame(tick);

  return {
    setScene(next: HauntScene) {
      scene = next;
      if (next !== 'home') joinU = 0;
      last = 0;
      paint(performance.now());
    },
    /**
     * Join-room beat: zoom into the mansion toward the door, sweep a faint
     * flashlight, and bring the Phantom into the beam. The Home menu stays up;
     * a tap skips. Resolves without holding any server timer.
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
      window.removeEventListener('resize', resize);
      document.removeEventListener('visibilitychange', onVis);
    },
  };
}

function drawFlashlight(
  dest: CanvasRenderingContext2D,
  w: number, h: number,
  dx: number, dy: number, scale: number,
  joinU: number,
): void {
  const u = smooth(joinU);
  const lx = dx + (40 + (DOOR.x - 40) * u) * scale;
  const ly = dy + (70 + (DOOR.y - 90) * 0.3) * scale;
  const ang = -0.85 + 1.7 * u;
  const r = (90 + 70 * u) * scale;
  dest.save();
  dest.fillStyle = `rgba(4, 6, 14, ${0.18 + 0.32 * u})`;
  dest.fillRect(0, 0, w, h);
  dest.translate(lx, ly);
  dest.rotate(ang);
  const g = dest.createRadialGradient(0, 0, 4 * scale, 0, 0, r);
  g.addColorStop(0, 'rgba(255, 230, 160, 0.38)');
  g.addColorStop(0.35, 'rgba(255, 210, 120, 0.16)');
  g.addColorStop(1, 'rgba(255, 200, 100, 0)');
  dest.fillStyle = g;
  dest.beginPath();
  dest.moveTo(0, 0);
  dest.arc(0, 0, r, -0.42, 0.42);
  dest.closePath();
  dest.fill();
  dest.restore();
}
