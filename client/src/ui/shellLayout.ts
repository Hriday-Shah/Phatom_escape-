/**
 * Handheld-console shell layout (console-shell/README.md), in CSS px. Pure, so the node tests
 * can check every aspect ratio and DPR. Art is 1x pixel art shown at a whole number `k` of
 * DEVICE px per art px (s = k / dpr CSS px); 9-slice pieces (body, bezel) stretch without
 * distortion, everything else is anchored, and every edge is on a whole device px.
 */
export interface Box { x: number; y: number; w: number; h: number; }
export interface Insets { top: number; right: number; bottom: number; left: number; }
export type ButtonId = 'shoot' | 'interact' | 'drop' | 'sneak' | 'sprint' | 'light';

export interface ShellLayout {
  /** CSS px per art px: k / dpr (may be fractional at fractional DPRs, e.g. 6 / 2.625). */
  s: number;
  /** Device px per art px: always a whole number (QA R7-5). */
  k: number;
  /** Render DPR the layout was computed for; every box edge is on a whole device px. */
  dpr: number;
  /** Landscape with narrow wings (no logo, half margins): small windows keep a bigger screen. */
  compact: boolean;
  portrait: boolean;
  /** Whole window: shell_body 9-slice (may extend under the notch / home bar). */
  body: Box;
  /** screen_bezel 9-slice. */
  bezel: Box;
  /** Game display (GameScene camera viewport): the bezel inset by BEZEL_BORDER * s. */
  screen: Box;
  well: Box;
  /** Max knob-centre travel from the well centre, CSS px. */
  knobTravel: number;
  /** Per button: its socket (28*s), the button (24*s, at +2,+2 in the socket) and the label anchor (top-centre). */
  buttons: Record<ButtonId, { socket: Box; button: Box; labelX: number; labelY: number }>;
  logo: Box;
  led: Box;
  grille: Box;
}

/** 1x art sizes (README). */
export const SHELL_ART = {
  bodyCorner: 8, bezelBorder: 6, well: 40, knob: 18, button: 24, socket: 28,
  colPitch: 30, rowPitch: 36, icon: 12, logo: { w: 66, h: 10 }, led: 5, grille: { w: 20, h: 12 },
  knobTravel: 11, labelGap: 1, labelH: 7,
} as const;

/**
 * Shell scale (CSS px per art px, the README rule): portrait 3 when the short side is >= 390
 * CSS px, else 2 (4 on tablets, short side >= 700). Landscape 2 (buttons exactly 48 CSS px), 3
 * when the short side is >= 600 (desktop / tablet), 4 when >= 1000. Never below 2, so buttons
 * are never under 48 CSS px. computeShellLayout turns it into whole device px per art px.
 */
export function shellScale(width: number, height: number): number {
  const short = Math.min(width, height);
  if (height > width) return short >= 700 ? 4 : short >= 390 ? 3 : 2;
  return short >= 1000 ? 4 : short >= 600 ? 3 : 2;
}

const R = Math.round;
const EPS = 1e-6;
/** Landscape: the game screen keeps at least this share of the window area (R7-6). */
export const MIN_SCREEN_SHARE = 0.45;

/**
 * Layout for a window of width x height CSS px at render DPR `dpr`.
 * - Art is drawn at k whole DEVICE px per art px (R7-5): k = floor(scale x dpr), but never
 *   below ceil(2 x dpr) so buttons stay >= 48 CSS px. E.g. Pixel 7 (2.625): 2 -> 6, 3 -> 7.
 * - Every box is computed in device px and lands on whole device px.
 * - Narrow safe areas (portrait): the scale steps down (whole CSS steps) until the controls fit.
 * - Landscape (R7-6): the scale steps down while the game screen would get under
 *   MIN_SCREEN_SHARE of the window (800x600 at 3x: 36%), and at 2x the compact wing (no logo,
 *   half margins) is used when the screen is still narrower than tall (800x600 desktop,
 *   568x320 phones), so the game camera keeps its zoom.
 */
export function computeShellLayout(width: number, height: number, insets: Insets, dpr = 1): ShellLayout {
  const kMin = Math.ceil(2 * dpr - EPS);
  const portrait = height > width;
  // Candidate k per whole CSS scale step (so integer DPRs keep integer CSS scales).
  const ks: number[] = [];
  for (let sc = shellScale(width, height); sc >= 2; sc--) {
    const k = Math.max(kMin, Math.floor(sc * dpr + EPS));
    if (k > kMin && !ks.includes(k)) ks.push(k);
  }
  for (const k of ks) {
    const l = layoutAt(width, height, insets, dpr, k, false);
    if (portrait) {
      if (l.well.x + l.well.w + 2 * l.s <= l.buttons.drop.socket.x + EPS) return l;
    } else if (l.screen.w * l.screen.h >= MIN_SCREEN_SHARE * width * height) return l;
  }
  const l = layoutAt(width, height, insets, dpr, kMin, false);
  if (!portrait && l.screen.w < l.screen.h) return layoutAt(width, height, insets, dpr, kMin, true);
  return l;
}

function layoutAt(width: number, height: number, insets: Insets, dpr: number, k: number, compact: boolean): ShellLayout {
  const A = SHELL_ART;
  const portrait = height > width;
  const s = k; // device px per art px; everything below is in device px
  const m = (compact ? 2 : 4) * s;
  const W = R(width * dpr), H = R(height * dpr);
  const L = R(insets.left * dpr), T = R(insets.top * dpr), Rt = W - R(insets.right * dpr), B = H - R(insets.bottom * dpr);
  const clusterW = (A.colPitch + A.socket) * s; // 58*s
  // Three rows, two columns: sprint + light on top, then the original 2×2.
  const clusterH = 3 * A.rowPitch * s; // 108*s
  const well = A.well * s;

  let clusterX: number, clusterY: number, wellBox: Box, logo: Box, led: Box, grille: Box, bezel: Box;
  if (portrait) {
    clusterX = Rt - m - clusterW;
    clusterY = B - m - clusterH;
    wellBox = { x: L + m, y: R(clusterY + clusterH / 2 - well / 2), w: well, h: well };
    const gw = A.grille.w * s, gh = A.grille.h * s;
    const between = (wellBox.x + well + clusterX) / 2;
    grille = { x: R(between - gw / 2), y: clusterY + clusterH - gh, w: gw, h: gh };
    // Decoration only: dropped when there is no room between the well and the cluster.
    if (grille.x < wellBox.x + well + s || grille.x + gw > clusterX - s) grille = { x: 0, y: 0, w: 0, h: 0 };
    const lw = A.logo.w * s, lh = A.logo.h * s;
    logo = { x: R(W / 2 - lw / 2), y: clusterY - m - lh, w: lw, h: lh };
    led = { x: L + m + 2 * s, y: R(logo.y + lh / 2 - (A.led * s) / 2), w: A.led * s, h: A.led * s };
    bezel = { x: L + m, y: T + m, w: Rt - m - (L + m), h: logo.y - m - (T + m) };
  } else {
    const wing = (compact ? clusterW : Math.max(clusterW, A.logo.w * s)) + 2 * m;
    bezel = { x: L + wing, y: T + m, w: Rt - wing - (L + wing), h: B - m - (T + m) };
    const cy = R(T + (B - T) * 0.58);
    clusterX = Rt - m - clusterW;
    clusterY = R(cy - clusterH / 2);
    // A third row can hang past a short landscape safe area (notch + home bar).
    // Shift the cluster up so the buttons stay inside it; the joystick well stays put.
    if (clusterY + clusterH > B) clusterY = B - clusterH;
    if (clusterY < T) clusterY = T;
    wellBox = { x: R(L + wing / 2 - well / 2), y: R(cy - well / 2), w: well, h: well };
    const lw = A.logo.w * s, lh = A.logo.h * s;
    logo = compact ? { x: 0, y: 0, w: 0, h: 0 } : { x: R(L + wing / 2 - lw / 2), y: T + m, w: lw, h: lh };
    led = { x: R(Rt - wing / 2 - (A.led * s) / 2), y: T + m + 2 * s, w: A.led * s, h: A.led * s };
    const gw = A.grille.w * s, gh = A.grille.h * s;
    grille = { x: R(L + wing / 2 - gw / 2), y: B - m - gh, w: gw, h: gh };
    const clusterBox = { x: clusterX, y: clusterY, w: clusterW, h: clusterH };
    const hits = (a: Box) => a.w > 0 && a.x < clusterBox.x + clusterBox.w && clusterBox.x < a.x + a.w
      && a.y < clusterBox.y + clusterBox.h && clusterBox.y < a.y + a.h;
    if (hits(led)) led = { x: 0, y: 0, w: 0, h: 0 };
  }

  const b = A.bezelBorder * s;
  const screen = { x: bezel.x + b, y: bezel.y + b, w: bezel.w - 2 * b, h: bezel.h - 2 * b };
  const sock = A.socket * s, btn = A.button * s;
  const at = (col: number, row: number) => {
    const socket = { x: clusterX + col * A.colPitch * s, y: clusterY + row * A.rowPitch * s, w: sock, h: sock };
    return {
      socket,
      button: { x: socket.x + 2 * s, y: socket.y + 2 * s, w: btn, h: btn },
      labelX: socket.x + sock / 2,
      labelY: socket.y + sock + A.labelGap * s,
    };
  };
  const c = (b: Box): Box => ({ x: b.x / dpr, y: b.y / dpr, w: b.w / dpr, h: b.h / dpr });
  // Sprint top-left, Light top-right; the original four keep their places below
  // (drop, shoot, sneak, use). The cluster size is unchanged (2×3).
  const btns = { sprint: at(0, 0), light: at(1, 0), drop: at(0, 1), shoot: at(1, 1), sneak: at(0, 2), interact: at(1, 2) };
  return {
    s: k / dpr, k, dpr, compact, portrait,
    body: { x: 0, y: 0, w: width, h: height },
    bezel: c(bezel), screen: c(screen), well: c(wellBox), knobTravel: (A.knobTravel * s) / dpr,
    // Order: Sprint / Light on the top row; then Drop, Shoot, Sneak, Use.
    buttons: Object.fromEntries(Object.entries(btns).map(([id, b]) => [id, {
      socket: c(b.socket), button: c(b.button), labelX: b.labelX / dpr, labelY: b.labelY / dpr,
    }])) as ShellLayout['buttons'],
    logo: c(logo), led: c(led), grille: c(grille),
  };
}

/** Snap a CSS coordinate to the nearest whole device px. */
export function snapToDevice(v: number, dpr: number): number {
  return Math.round(v * dpr) / dpr;
}

/** Minimum touch target, CSS px. */
export const TOUCH_MIN = 48;

/**
 * Quit / Home button (an HTML button, #pe-quit): inside the game screen's top-left corner,
 * mirroring the item slot (top-right), so it is always on the HUD and never near the joystick
 * well or the button cluster, which are outside the screen in every layout. At least 48 CSS px
 * square (16 art px at s >= 3), corners on whole device px.
 */
export function quitButtonBox(l: ShellLayout): Box {
  const size = Math.max(TOUCH_MIN, snapToDevice(16 * l.s, l.dpr));
  const m = 2 * l.s;
  return { x: snapToDevice(l.screen.x + m, l.dpr), y: snapToDevice(l.screen.y + m, l.dpr), w: size, h: size };
}

function closestOnBox(box: Box, x: number, y: number): { x: number; y: number } {
  return {
    x: Math.max(box.x, Math.min(x, box.x + box.w)),
    y: Math.max(box.y, Math.min(y, box.y + box.h)),
  };
}

/** True when `box` stays outside the joystick's 1.5× touch circle. */
function clearOfJoystick(box: Box, l: ShellLayout): boolean {
  const cx = l.well.x + l.well.w / 2;
  const cy = l.well.y + l.well.h / 2;
  const zr = (l.well.w / 2) * 1.5;
  const p = closestOnBox(box, cx, cy);
  return Math.hypot(p.x - cx, p.y - cy) >= zr - 0.5;
}

/**
 * Circular minimap: bottom-left of the game screen, inside the shell, in both
 * orientations. Stays off the Quit button (top-left) and the joystick.
 */
export function minimapBox(l: ShellLayout): Box {
  const scr = l.screen;
  const dpr = l.dpr;
  const m = snapToDevice(Math.max(4, 2 * l.s), dpr);
  const quit = quitButtonBox(l);
  const gap = snapToDevice(Math.max(4, l.s), dpr);
  let size = Math.min(88, Math.max(52, Math.min(scr.w, scr.h) * 0.22));
  size = Math.min(size, scr.w - m * 2, scr.h - m * 2);
  const belowQuit = quit.y + quit.h + gap;
  const roomUnderQuit = scr.y + scr.h - m - belowQuit;
  if (roomUnderQuit < size) size = Math.max(36, roomUnderQuit);
  size = snapToDevice(size, dpr);
  let x = snapToDevice(scr.x + m, dpr);
  let y = snapToDevice(scr.y + scr.h - m - size, dpr);
  let box: Box = { x, y, w: size, h: size };
  const step = Math.max(l.s, 1 / dpr);
  for (let i = 0; i < 12 && !clearOfJoystick(box, l); i++) {
    if (l.portrait) y = snapToDevice(y - step * 2, dpr);
    else x = snapToDevice(x + step * 2, dpr);
    if (y < scr.y + m) y = snapToDevice(scr.y + m, dpr);
    if (x + size > scr.x + scr.w - m) {
      size = snapToDevice(Math.max(36, scr.x + scr.w - m - x), dpr);
    }
    box = { x, y, w: size, h: size };
  }
  if (x < scr.x) x = snapToDevice(scr.x, dpr);
  if (y < scr.y) y = snapToDevice(scr.y, dpr);
  if (x + size > scr.x + scr.w) size = snapToDevice(scr.x + scr.w - x, dpr);
  if (y + size > scr.y + scr.h) y = snapToDevice(scr.y + scr.h - size, dpr);
  return { x, y, w: size, h: size };
}

const overlap = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** Axis-aligned bounds of the action-button cluster. */
export function buttonClusterBox(l: ShellLayout): Box {
  const socks = Object.values(l.buttons).map((b) => b.socket);
  const x = Math.min(...socks.map((s) => s.x));
  const y = Math.min(...socks.map((s) => s.y));
  return {
    x, y,
    w: Math.max(...socks.map((s) => s.x + s.w)) - x,
    h: Math.max(...socks.map((s) => s.y + s.h)) - y,
  };
}

function gridSize(l: ShellLayout, cols: number, rows: number, pad: number, gap: number): { w: number; h: number } {
  return {
    w: snapToDevice(pad * 2 + TOUCH_MIN * cols + gap * Math.max(0, cols - 1), l.dpr),
    h: snapToDevice(pad * 2 + TOUCH_MIN * rows + gap * Math.max(0, rows - 1), l.dpr),
  };
}

/** True when `box` sits in the shell chrome: off the playfield, clear of the joystick and sockets. */
function inChrome(box: Box, l: ShellLayout, avoid: readonly Box[] = []): boolean {
  const scr = l.screen;
  const onField = box.x + 0.5 < scr.x + scr.w && scr.x + 0.5 < box.x + box.w
    && box.y + 0.5 < scr.y + scr.h && scr.y + 0.5 < box.y + box.h;
  if (onField) return false;
  if (box.x < -0.5 || box.y < -0.5 || box.x + box.w > l.body.w + 0.5 || box.y + box.h > l.body.h + 0.5) return false;
  if (!clearOfJoystick(box, l) || overlap(box, l.well)) return false;
  for (const b of Object.values(l.buttons)) if (overlap(box, b.socket)) return false;
  for (const e of avoid) if (e.w > 0 && overlap(box, e)) return false;
  return true;
}

function placeChromeGrid(l: ShellLayout, cols: number, rows: number, avoid: readonly Box[] = []): Box {
  const dpr = l.dpr;
  const gap = snapToDevice(Math.max(4, l.s), dpr);
  const cluster = buttonClusterBox(l);
  const pads = [snapToDevice(Math.max(4, l.s), dpr), 0];
  const candidates: Box[] = [];
  const add = (x: number, y: number, w: number, h: number) => {
    candidates.push({ x: snapToDevice(x, dpr), y: snapToDevice(y, dpr), w, h });
  };
  for (const pad of pads) {
    const { w, h } = gridSize(l, cols, rows, pad, gap);
    if (l.portrait) {
      const bandY = l.screen.y + l.screen.h;
      const bandH = cluster.y - bandY;
      const belowLogo = l.logo.h > 0 ? l.logo.y + l.logo.h + gap : bandY;
      if (bandH + 1e-6 >= h) {
        // Prefer just above the cluster when that sits below the title.
        const yLow = cluster.y - gap - h;
        if (yLow >= belowLogo - 1e-6) {
          add(cluster.x + cluster.w - w, yLow, w, h);
          add(cluster.x - gap - w, yLow, w, h);
          add(cluster.x - w, yLow, w, h);
          add(l.well.x, yLow, w, h);
        }
        const yMid = bandY + Math.max(0, (bandH - h) / 2);
        if (yMid >= belowLogo - 1e-6) {
          add(cluster.x + cluster.w - w, yMid, w, h);
          add(cluster.x - gap - w, yMid, w, h);
        }
      }
      // When the chrome band is shorter than the grid (or the title sits in it),
      // sit left of the cluster, below the title — beside the action buttons.
      // A wide 4-button row may need to sit flush with the cluster (no gap) to fit.
      const ySide = Math.max(belowLogo, bandY);
      add(cluster.x - w, ySide, w, h);
      add(cluster.x - gap - w, ySide, w, h);
      add(l.well.x, ySide, w, h);
      add(0, ySide, w, h);
      add(cluster.x - w, l.well.y - gap - h, w, h);
      add(cluster.x - gap - w, l.well.y - gap - h, w, h);
      add(l.well.x, l.well.y - gap - h, w, h);
      // Last: the chrome band just above the cluster, even if it meets the title,
      // so very short phones still keep the tools off the playfield and joystick.
      if (bandH + 1e-6 >= h) {
        const yLow = Math.max(bandY, cluster.y - gap - h);
        add(cluster.x + cluster.w - w, yLow, w, h);
        add(cluster.x - gap - w, yLow, w, h);
        add(cluster.x - w, yLow, w, h);
        add(l.well.x, yLow, w, h);
        add(0, yLow, w, h);
        const yMid = bandY + Math.max(0, (bandH - h) / 2);
        add(cluster.x + cluster.w - w, yMid, w, h);
        add(cluster.x - w, yMid, w, h);
        add(l.well.x, yMid, w, h);
      }
    } else {
      const wingX = l.screen.x + l.screen.w + gap;
      add(cluster.x + cluster.w - w, cluster.y - gap - h, w, h);
      add(Math.max(wingX, cluster.x), cluster.y - gap - h, w, h);
      add(cluster.x + cluster.w - w, cluster.y + cluster.h + gap, w, h);
      add(Math.max(wingX, cluster.x), cluster.y + cluster.h + gap, w, h);
    }
  }
  const hit = candidates.find((b) => inChrome(b, l, avoid));
  if (hit) return hit;
  const loose = avoid.length ? candidates.find((b) => inChrome(b, l, [])) : undefined;
  return loose ?? candidates[0] ?? { x: cluster.x, y: Math.max(0, cluster.y - TOUCH_MIN), w: TOUCH_MIN * cols, h: TOUCH_MIN * rows };
}

/** Phantom tool faces (designer spec phantom-buttons/SPEC.md): 24 art px at s = 2, label below. */
export const HIDE_TOOL_FACE = 48;
/** Label art (2x) under each face: 1 art px gap + 15 art px tall. */
export const HIDE_TOOL_LABEL_H = 32;

// Labels take no taps (pointer-events: none), so they only have to stay visible:
// off the playfield, inside the shell, clear of the stick well, sockets and title.
function labelsClear(box: Box, l: ShellLayout, avoid: readonly Box[]): boolean {
  const scr = l.screen;
  if (box.x + 0.5 < scr.x + scr.w && scr.x + 0.5 < box.x + box.w && box.y + 0.5 < scr.y + scr.h && scr.y + 0.5 < box.y + box.h) return false;
  if (box.x < -0.5 || box.y < -0.5 || box.x + box.w > l.body.w + 0.5 || box.y + box.h > l.body.h + 0.5) return false;
  if (overlap(box, l.well)) return false;
  for (const b of Object.values(l.buttons)) if (overlap(box, b.socket)) return false;
  return !avoid.some((e) => e.w > 0 && overlap(box, e));
}

export interface HidingToolsRow {
  box: Box;
  /** Space between faces (row: horizontal; column: below each label; grid: both). */
  gap: number;
  /** 'row' per spec; 'column' / 'grid' only in narrow odd shells ('grid' hides labels). */
  layout: 'row' | 'column' | 'grid';
}

function legacyToolsBox(l: ShellLayout, cols: number, rows: number): Box | null {
  const avoid = l.logo.w > 0 && l.logo.h > 0 ? [l.logo] : [];
  for (const clear of [avoid, []]) {
    const box = placeChromeGrid(l, cols, rows, clear);
    if (inChrome(box, l, clear)) return box;
  }
  return null;
}

/**
 * Phantom hiding tools (Choose item, Code, End hiding): a row of three 48 CSS px
 * faces in the shell chrome, labels underneath, never on the playfield.
 * Portrait: under the title, left of SPRINT and centred on it (spec: y 526,
 * x 16 / 76 / 136 at 390x844). Landscape / desktop: in the left wing under the
 * title (spec: y 44, x 2 / 50 / 98 at 844x390). Odd narrow shells fall back to a
 * labelled column in the wing, then the nearest free chrome strip / 2x2 block.
 */
export function hidingToolsRow(l: ShellLayout): HidingToolsRow {
  const F = HIDE_TOOL_FACE, dpr = l.dpr;
  const logoBottom = l.logo.w > 0 && l.logo.h > 0 ? l.logo.y + l.logo.h : l.body.y;
  const avoid = l.logo.w > 0 && l.logo.h > 0 ? [l.logo] : [];
  const fits = (x: number, y: number, gap: number): HidingToolsRow | null => {
    const box = { x: snapToDevice(x, dpr), y: snapToDevice(y, dpr), w: snapToDevice(F * 3 + gap * 2, dpr), h: F };
    const labels = { x: box.x, y: box.y + F, w: box.w, h: HIDE_TOOL_LABEL_H };
    if (!inChrome(box, l, avoid) || !labelsClear(labels, l, avoid)) return null;
    return { box, gap: (box.w - F * 3) / 2, layout: 'row' };
  };
  const gapFor = (room: number) => Math.max(0, Math.min(12, Math.floor((room - F * 3) / 2)));
  if (l.portrait) {
    const sprint = l.buttons.sprint.button;
    const y = Math.max(logoBottom + 4, Math.min(sprint.y + sprint.h / 2 - F / 2, l.well.y - 2 - F - HIDE_TOOL_LABEL_H));
    const right = sprint.x - 12;
    const left = l.well.x + 4;
    const beside = l.well.x + l.well.w + 4;
    const got = fits(left, y, gapFor(right - left)) ?? fits(beside, y, gapFor(right - beside));
    if (got) return got;
  } else {
    const wing = l.bezel.x;
    const gap = gapFor(wing - 4);
    const x = Math.max(2, Math.floor((wing - (F * 3 + gap * 2)) / 2));
    const got = fits(x, logoBottom + 16, gap);
    if (got) return got;
    // Narrow wing: a labelled column above the joystick.
    const step = 4;
    const col = {
      x: snapToDevice(Math.max(2, (wing - F) / 2), dpr), y: snapToDevice(logoBottom + 8, dpr),
      w: F, h: F * 3 + (HIDE_TOOL_LABEL_H + step) * 2,
    };
    const lastLabel = { x: col.x, y: col.y + col.h, w: F, h: HIDE_TOOL_LABEL_H };
    if (inChrome(col, l, avoid) && labelsClear(lastLabel, l, avoid)) return { box: col, gap: HIDE_TOOL_LABEL_H + step, layout: 'column' };
    // Very short wing: a 2x2 block of faces (labels hidden) at the top of the wing.
    const blk = { x: snapToDevice(Math.max(2, (wing - F * 2 - step) / 2), dpr), y: snapToDevice(logoBottom + step, dpr), w: F * 2 + step, h: F * 2 + step };
    if (inChrome(blk, l, avoid)) return { box: blk, gap: step, layout: 'grid' };
  }
  const strip = legacyToolsBox(l, 3, 1);
  if (strip) return { box: strip, gap: Math.max(0, (strip.w - F * 3) / 2), layout: 'row' };
  const block = legacyToolsBox(l, 2, 2) ?? placeChromeGrid(l, 2, 2, []);
  return { box: block, gap: Math.max(0, Math.min(block.w - F * 2, block.h - F * 2)), layout: 'grid' };
}

/** The hiding tools row's bounding box (faces only; labels sit just below). */
export function hidingToolsBox(l: ShellLayout): Box {
  return hidingToolsRow(l).box;
}

/** Player flashlight toggle: the top-right socket in the action cluster (same size as the others). */
export function flashlightBox(l: ShellLayout): Box {
  return l.buttons.light.socket;
}
