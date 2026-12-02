/**
 * Handheld-console shell layout (console-shell/README.md), in CSS px. Pure, so the node tests
 * can check every aspect ratio and DPR. Art is 1x pixel art shown at a whole number `k` of
 * DEVICE px per art px (s = k / dpr CSS px); 9-slice pieces (body, bezel) stretch without
 * distortion, everything else is anchored, and every edge is on a whole device px.
 */
export interface Box { x: number; y: number; w: number; h: number; }
export interface Insets { top: number; right: number; bottom: number; left: number; }
export type ButtonId = 'shoot' | 'interact' | 'drop' | 'sneak' | 'sprint';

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
  // Three rows: sprint centred above the original 2×2 (drop, shoot, sneak, use).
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
  // Sprint sits in the middle of the top row. The original four keep their places
  // in the two rows below (drop top-left, shoot top-right, sneak bottom-left, use bottom-right).
  const btns = { sprint: at(0.5, 0), drop: at(0, 1), shoot: at(1, 1), sneak: at(0, 2), interact: at(1, 2) };
  return {
    s: k / dpr, k, dpr, compact, portrait,
    body: { x: 0, y: 0, w: width, h: height },
    bezel: c(bezel), screen: c(screen), well: c(wellBox), knobTravel: (A.knobTravel * s) / dpr,
    // Order: Sprint centred above; Shoot top-right, Use bottom-right, Drop top-left, Sneak bottom-left.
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
const inside = (a: Box, b: Box) => a.x >= b.x && a.y >= b.y && a.x + a.w <= b.x + b.w && a.y + a.h <= b.y + b.h;

/**
 * Phantom hiding tools (Choose item, Code, End hiding, Skip hiding): a 2×2 panel
 * at the bottom-right of the game screen, next to the joystick / action cluster,
 * clear of the minimap, Quit, the item slot, and the joystick touch zone.
 * Buttons stay at least 48 CSS px.
 */
export function hidingToolsBox(l: ShellLayout): Box {
  const scr = l.screen;
  const dpr = l.dpr;
  const m = snapToDevice(Math.max(4, 2 * l.s), dpr);
  const gap = snapToDevice(Math.max(4, l.s), dpr);
  const map = minimapBox(l);
  const quit = quitButtonBox(l);
  const pad = snapToDevice(Math.max(6, 2 * l.s), dpr);
  const btnGap = snapToDevice(Math.max(4, l.s), dpr);
  const slotSize = Math.min(60, Math.floor(scr.w * 0.2), Math.floor(scr.h * 0.2));
  const slot = { x: scr.x + scr.w - 2 * l.s - slotSize, y: scr.y + 2 * l.s, w: slotSize, h: slotSize };
  const inset = { x: scr.x + m, y: scr.y + m, w: scr.w - 2 * m, h: scr.h - 2 * m };
  const rightLimit = snapToDevice(Math.min(inset.x + inset.w, slot.x - gap), dpr);
  const bottomLimit = snapToDevice(inset.y + inset.h, dpr);
  const minW = snapToDevice(pad * 2 + TOUCH_MIN * 2 + btnGap, dpr);
  const minH = snapToDevice(pad * 2 + TOUCH_MIN * 2 + btnGap, dpr);
  const preferredW = snapToDevice(Math.min(
    pad * 2 + Math.max(TOUCH_MIN, Math.min(88, scr.w * 0.22)) * 2 + btnGap,
    Math.max(minW, rightLimit - inset.x),
  ), dpr);

  const ok = (box: Box) => box.w + 1e-6 >= minW && box.h + 1e-6 >= minH
    && inside(box, inset)
    && !overlap(box, map) && !overlap(box, quit) && !overlap(box, slot)
    && clearOfJoystick(box, l);

  const atBottomRight = (w: number, h: number): Box => {
    let x = snapToDevice(rightLimit - w, dpr);
    let y = snapToDevice(bottomLimit - h, dpr);
    if (x < inset.x) x = inset.x;
    if (y < inset.y) y = inset.y;
    const box = { x, y, w, h };
    if (!overlap(box, map) && !overlap(box, quit)) return box;
    // Sit to the right of the minimap when the bottom-right corner hits it.
    const afterMap = snapToDevice(map.x + map.w + gap, dpr);
    if (afterMap + w <= rightLimit + 0.5 && !overlap({ x: afterMap, y, w, h }, quit)) {
      return { x: afterMap, y, w, h };
    }
    // Otherwise lift the panel just above the minimap, still right-aligned.
    y = snapToDevice(Math.min(y, map.y - gap - h), dpr);
    if (y < inset.y) y = inset.y;
    return { x, y, w, h };
  };

  let box = atBottomRight(preferredW, minH);
  if (!ok(box)) box = atBottomRight(minW, minH);
  const step = Math.max(l.s, 1 / dpr);
  for (let i = 0; i < 16 && !ok(box); i++) {
    const y = snapToDevice(box.y - step * 2, dpr);
    box = { ...box, y: y < inset.y ? inset.y : y };
  }
  return box;
}
