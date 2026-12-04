/**
 * Console shell layout across aspect ratios (phones, tablets, desktop, odd windows, notches):
 * at DPR 1, 2, 2.625 (Pixel 7, QA R7-5) and 3: a whole number of device px per art px, buttons
 * >= 48 CSS px, every piece inside the safe area, no overlaps, every edge on a whole device px,
 * a usable game screen, the README scale rule, and (R7-6) small landscape windows keep a game
 * screen at least as wide as it is tall where possible, so the camera keeps its zoom. Insets are
 * orientation-matched (notch top/bottom in portrait, left/right in landscape) plus none; and
 * also the worst case on every viewport as a robustness check (scale steps down to fit).
 */
import { Box, computeShellLayout, flashlightBox, hidingToolsBox, hidingToolsRow, HIDE_TOOL_FACE, HIDE_TOOL_LABEL_H, minimapBox, quitButtonBox, shellScale } from '../ui/shellLayout';
import { snappedCameraZoom } from '../logic/cameraZoom';

const VIEWPORTS: [number, number][] = [
  [844, 390], [667, 375], [390, 844], [375, 667], [360, 780], [430, 932], [932, 430], [780, 360],
  [1366, 768], [1920, 1080], [1280, 720], [820, 1180], [1180, 820], [1024, 1366], [768, 1024], [568, 320], [320, 568],
  [2560, 1080], [800, 800], [1000, 400], [400, 1000], [800, 600], [640, 360], [360, 640],
];
const INSETS = [
  { top: 0, right: 0, bottom: 0, left: 0 },
  { top: 47, right: 0, bottom: 34, left: 0 },
  { top: 0, right: 47, bottom: 21, left: 47 },
];

const overlap = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const inside = (a: Box, b: Box) => a.x >= b.x && a.y >= b.y && a.x + a.w <= b.x + b.w && a.y + a.h <= b.y + b.h;
const DPRS = [1, 2, 2.625, 3];
const isWhole = (v: number) => Math.abs(v - Math.round(v)) < 1e-6;

export function runShellLayoutTest(): void {
  console.log('=== SHELL LAYOUT TEST ===');
  const errors: string[] = [];
  if (shellScale(390, 844) !== 3 || shellScale(360, 780) !== 2 || shellScale(844, 390) !== 2 || shellScale(667, 375) !== 2) {
    errors.push('shell scale rule: portrait 3 at short side >= 390 else 2, landscape 2');
  }
  let n = 0;
  for (const dpr of DPRS) for (const [w, h] of VIEWPORTS) for (const [ii, ins] of INSETS.entries()) {
    // DPR 1 also gets every inset set on every viewport (robustness); other DPRs get the
    // realistic ones (notch top/bottom in portrait, left/right in landscape).
    if (dpr !== 1 && ii !== 0 && (h > w) !== (ii === 1)) continue;
    n++;
    const L = computeShellLayout(w, h, ins, dpr);
    const tag = `${w}x${h}@${dpr} insets ${JSON.stringify(ins)}`;
    const safe = { x: ins.left, y: ins.top, w: w - ins.left - ins.right, h: h - ins.top - ins.bottom };
    const whole = (b: Box) => [b.x, b.y, b.w, b.h].every((v) => isWhole(v * dpr));
    if (!Number.isInteger(L.k) || L.s < 2 - 1e-9 || !isWhole(L.s * dpr)) errors.push(`${tag}: scale ${L.s} (k ${L.k})`);
    if (dpr === Math.round(dpr) && L.s !== Math.round(L.s)) errors.push(`${tag}: integer DPR but fractional CSS scale ${L.s}`);
    const pieces: [string, Box][] = [
      ['bezel', L.bezel], ['well', L.well], ['logo', L.logo], ['led', L.led], ['grille', L.grille],
      ...Object.entries(L.buttons).map(([id, b]) => [`socket ${id}`, b.socket] as [string, Box]),
    ];
    const shown = pieces.filter(([, b]) => b.w > 0);
    for (const [n, b] of shown) {
      if (!inside(b, { x: safe.x - 1e-6, y: safe.y - 1e-6, w: safe.w + 2e-6, h: safe.h + 2e-6 })) errors.push(`${tag}: ${n} outside the safe area ${JSON.stringify(b)}`);
      if (!whole(b)) errors.push(`${tag}: ${n} not on whole device px ${JSON.stringify(b)}`);
    }
    for (let i = 0; i < shown.length; i++) for (let j = i + 1; j < shown.length; j++) {
      if (overlap(shown[i][1], shown[j][1])) errors.push(`${tag}: ${shown[i][0]} overlaps ${shown[j][0]}`);
    }
    if (!whole(L.screen)) errors.push(`${tag}: screen not on whole device px`);
    for (const [id, b] of Object.entries(L.buttons)) if (b.button.w < 48 - 1e-6) errors.push(`${tag}: ${id} button ${b.button.w} < 48 CSS px`);
    if (!inside(L.screen, L.bezel)) errors.push(`${tag}: screen not inside the bezel`);
    if (L.screen.w < 150 || L.screen.h < 150) errors.push(`${tag}: game screen too small ${L.screen.w}x${L.screen.h}`);
    if (L.portrait !== h > w) errors.push(`${tag}: orientation`);
    // Quit / Home button: >= 48 CSS px, on the game screen, clear of the item slot, the joystick
    // (well and its 1.5x touch circle) and every button socket; whole device px.
    const q = quitButtonBox(L);
    if (q.w < 48 || q.h < 48) errors.push(`${tag}: quit button ${q.w}x${q.h} < 48`);
    if (!inside(q, L.screen)) errors.push(`${tag}: quit button off the game screen`);
    if (!whole(q)) errors.push(`${tag}: quit button not on whole device px`);
    const slotSize = Math.min(60, Math.floor(L.screen.w * 0.2), Math.floor(L.screen.h * 0.2));
    const slot = { x: L.screen.x + L.screen.w - 2 * L.s - slotSize, y: L.screen.y + 2 * L.s, w: slotSize, h: slotSize };
    if (overlap(q, slot)) errors.push(`${tag}: quit button overlaps the item slot`);
    for (const [n, b] of shown) if (n !== 'bezel' && overlap(q, b)) errors.push(`${tag}: quit button overlaps ${n}`);
    const cx = L.well.x + L.well.w / 2, cy = L.well.y + L.well.h / 2, zr = (L.well.w / 2) * 1.5;
    const nx = Math.max(q.x, Math.min(cx, q.x + q.w)), ny = Math.max(q.y, Math.min(cy, q.y + q.h));
    if (Math.hypot(nx - cx, ny - cy) < zr) errors.push(`${tag}: quit button inside the joystick touch zone`);
    // Minimap: a circle inside the game screen, clear of Quit and the joystick, both orientations.
    const map = minimapBox(L);
    if (map.w < 36 || Math.abs(map.w - map.h) > 0.01) errors.push(`${tag}: minimap ${map.w}x${map.h}`);
    if (!inside(map, L.screen)) errors.push(`${tag}: minimap outside the game screen ${JSON.stringify(map)}`);
    if (!whole(map)) errors.push(`${tag}: minimap not on whole device px ${JSON.stringify(map)}`);
    if (overlap(map, q)) errors.push(`${tag}: minimap overlaps quit`);
    if (overlap(map, L.well)) errors.push(`${tag}: minimap overlaps the joystick`);
    const mx = Math.max(map.x, Math.min(cx, map.x + map.w)), my = Math.max(map.y, Math.min(cy, map.y + map.h));
    if (Math.hypot(mx - cx, my - cy) < zr - 0.5) errors.push(`${tag}: minimap inside the joystick touch zone`);
    // Hiding tools live in the shell chrome, off the playfield, >= 48 CSS px,
    // clear of the joystick and the action sockets (portrait and landscape).
    const tools = hidingToolsBox(L);
    const lay = hidingToolsRow(L).layout;
    const [tc, tr] = lay === 'row' ? [3, 1] : lay === 'column' ? [1, 3] : [2, 2];
    if (tools.w < 48 * tc - 1e-6 || tools.h < 48 * tr - 1e-6) {
      errors.push(`${tag}: hiding tools (${lay}) ${tools.w.toFixed(1)}x${tools.h.toFixed(1)} too small for 48 px faces`);
    }
    if (overlap(tools, L.screen)) errors.push(`${tag}: hiding tools overlap the playfield ${JSON.stringify(tools)}`);
    if (tools.x < -0.5 || tools.y < -0.5 || tools.x + tools.w > L.body.w + 0.5 || tools.y + tools.h > L.body.h + 0.5) errors.push(`${tag}: hiding tools off-screen ${JSON.stringify(tools)}`);
    if (!whole(tools)) errors.push(`${tag}: hiding tools not on whole device px ${JSON.stringify(tools)}`);
    if (overlap(tools, L.well)) errors.push(`${tag}: hiding tools overlap the joystick`);
    const tx = Math.max(tools.x, Math.min(cx, tools.x + tools.w)), ty = Math.max(tools.y, Math.min(cy, tools.y + tools.h));
    if (Math.hypot(tx - cx, ty - cy) < zr - 0.5) errors.push(`${tag}: hiding tools inside the joystick touch zone`);
    for (const [id, b] of Object.entries(L.buttons)) if (overlap(tools, b.socket)) errors.push(`${tag}: hiding tools overlap ${id}`);
    // Light is a cluster button (top-right), same size as the others, off the playfield.
    const light = flashlightBox(L);
    const lightBtn = L.buttons.light.button;
    if (lightBtn.w < 48 - 1e-6 || lightBtn.h < 48 - 1e-6) errors.push(`${tag}: flashlight button ${lightBtn.w.toFixed(1)}x${lightBtn.h.toFixed(1)} < 48`);
    if (light.w < 48 - 1e-6 || light.h < 48 - 1e-6) errors.push(`${tag}: flashlight socket ${light.w.toFixed(1)}x${light.h.toFixed(1)} < 48`);
    if (overlap(light, L.screen)) errors.push(`${tag}: flashlight overlaps the playfield ${JSON.stringify(light)}`);
    if (!whole(light) || !whole(lightBtn)) errors.push(`${tag}: flashlight not on whole device px ${JSON.stringify(light)}`);
    if (overlap(light, L.well)) errors.push(`${tag}: flashlight overlaps the joystick`);
    if (overlap(light, tools)) errors.push(`${tag}: flashlight overlaps hiding tools`);
    if (overlap(light, q) || overlap(light, map)) errors.push(`${tag}: flashlight overlaps the HUD (quit/minimap)`);
    const lx = Math.max(light.x, Math.min(cx, light.x + light.w)), ly = Math.max(light.y, Math.min(cy, light.y + light.h));
    if (Math.hypot(lx - cx, ly - cy) < zr - 0.5) errors.push(`${tag}: flashlight inside the joystick touch zone`);
    for (const [id, b] of Object.entries(L.buttons)) {
      if (id === 'light') continue;
      if (overlap(light, b.socket)) errors.push(`${tag}: flashlight overlaps ${id}`);
    }
    // Light sits in the top-right of the 2×3 cluster, next to Sprint.
    if (Math.abs(light.x - L.buttons.shoot.socket.x) > 0.01 || Math.abs(light.w - L.buttons.shoot.socket.w) > 0.01) {
      errors.push(`${tag}: flashlight is not the top-right cluster socket`);
    }
  }
  // Light in the action cluster: no overlaps, in-bounds, tappable at the four QA viewports.
  for (const [w, h, dpr] of [[390, 844, 2], [844, 390, 2], [768, 1024, 2], [1366, 768, 1]] as const) {
    const L = computeShellLayout(w, h, { top: 0, right: 0, bottom: 0, left: 0 }, dpr);
    const tag = `light-cluster ${w}x${h}@${dpr}`;
    const light = flashlightBox(L);
    const tools = hidingToolsBox(L);
    const q = quitButtonBox(L);
    const map = minimapBox(L);
    const cx = L.well.x + L.well.w / 2, cy = L.well.y + L.well.h / 2, zr = (L.well.w / 2) * 1.5;
    if (L.buttons.light.button.w < 48 - 1e-6) errors.push(`${tag}: button ${L.buttons.light.button.w} < 48`);
    if (overlap(light, L.screen) || overlap(light, L.well) || overlap(light, tools) || overlap(light, q) || overlap(light, map)) {
      errors.push(`${tag}: Light overlaps the playfield, joystick, hiding tools or HUD`);
    }
    const p = { x: Math.max(light.x, Math.min(cx, light.x + light.w)), y: Math.max(light.y, Math.min(cy, light.y + light.h)) };
    if (Math.hypot(p.x - cx, p.y - cy) < zr - 0.5) errors.push(`${tag}: Light inside the joystick touch zone`);
    for (const [id, b] of Object.entries(L.buttons)) if (id !== 'light' && overlap(light, b.socket)) errors.push(`${tag}: overlaps ${id}`);
    if (light.x < -1e-6 || light.y < -1e-6 || light.x + light.w > w + 1e-6 || light.y + light.h > h + 1e-6) {
      errors.push(`${tag}: Light out of bounds ${JSON.stringify(light)}`);
    }
  }
  // R7-6: small landscape windows keep the camera zoom (screen at least as wide as tall).
  for (const [w, h, dpr, minZoom] of [[800, 600, 1, 2], [568, 320, 2, 2], [844, 390, 3, 3.5], [667, 375, 2, 2.5], [1366, 768, 1, 2.5]] as const) {
    const L = computeShellLayout(w, h, { top: 0, right: 0, bottom: 0, left: 0 }, dpr);
    const z = snappedCameraZoom(Math.round(Math.min(L.screen.w, L.screen.h) * dpr));
    if (z < minZoom) errors.push(`R7-6 ${w}x${h}@${dpr}: screen ${L.screen.w}x${L.screen.h}, zoom ${z} (< ${minZoom})`);
  }
  // R7-5: Pixel 7 gets whole device px per art px (6 landscape, 7 portrait).
  const p7l = computeShellLayout(915, 412, { top: 0, right: 0, bottom: 0, left: 0 }, 2.625);
  const p7p = computeShellLayout(412, 915, { top: 0, right: 0, bottom: 0, left: 0 }, 2.625);
  if (p7l.k !== 6 || p7p.k !== 7) errors.push(`R7-5 Pixel 7: k landscape ${p7l.k}, portrait ${p7p.k}`);
  // Designer spec (phantom-buttons/SPEC.md): exact face rows at the two QA phone sizes;
  // labels below the faces stay off the stick well, title and playfield.
  {
    const P = computeShellLayout(390, 844, { top: 0, right: 0, bottom: 0, left: 0 }, 2);
    const p = hidingToolsRow(P);
    if (p.layout !== 'row' || p.box.x !== 16 || p.box.y !== 526 || p.gap !== 12) errors.push(`spec 390x844: tools ${JSON.stringify(p)} (want x 16, y 526, pitch 60)`);
    const Ls = computeShellLayout(844, 390, { top: 0, right: 0, bottom: 0, left: 0 }, 2);
    const q = hidingToolsRow(Ls);
    if (q.layout !== 'row' || q.box.x !== 2 || q.box.y !== 44 || q.gap !== 0) errors.push(`spec 844x390: tools ${JSON.stringify(q)} (want x 2, y 44, pitch 48)`);
    if (q.box.x + q.box.w > 160) errors.push('spec 844x390: tools past x 160');
    for (const [L, r, tag] of [[P, p, '390x844'], [Ls, q, '844x390']] as const) {
      const labels = { x: r.box.x, y: r.box.y + HIDE_TOOL_FACE, w: r.box.w, h: HIDE_TOOL_LABEL_H };
      if (overlap(labels, L.well) || overlap(labels, L.screen) || overlap(labels, L.logo)) errors.push(`spec ${tag}: labels overlap stick/playfield/title`);
      if (r.box.y < L.logo.y + L.logo.h) errors.push(`spec ${tag}: tools not below the title`);
    }
  }
  // Phantom hiding tools must not cover the "Phantom Escape" title on the shell.
  for (const [w, h, dpr] of [[390, 844, 2], [844, 390, 2], [768, 1024, 2], [1366, 768, 1], [1440, 900, 1]] as const) {
    const L = computeShellLayout(w, h, { top: 0, right: 0, bottom: 0, left: 0 }, dpr);
    const tools = hidingToolsBox(L);
    if (L.logo.w > 0 && L.logo.h > 0 && overlap(tools, L.logo)) {
      errors.push(`Phantom tools overlap the title at ${w}x${h}@${dpr}: tools ${JSON.stringify(tools)} logo ${JSON.stringify(L.logo)}`);
    }
  }

  if (errors.length) {
    errors.slice(0, 20).forEach((e) => console.error(`  - ${e}`));
    throw new Error(`Shell layout: ${errors.length} problems`);
  }
  console.log(`✓ ${n} viewport x inset x DPR combinations: whole device px per art px, in the safe area, no overlaps, buttons >= 48 CSS px`);
  console.log('✓ R7-5 Pixel 7 (2.625): 6 / 7 device px per art px; R7-6 800x600 and 568x320 keep zoom >= 2');
  console.log('✅ SHELL LAYOUT TEST PASSED');
}
