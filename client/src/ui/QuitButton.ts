/**
 * In-game Quit / Home button (#pe-quit) and its "Leave game?" confirm (#pe-quit-confirm, an
 * HTML <dialog> like #pe-lobby-confirm). Markup in index.html, styles in quit.css (theme from
 * the :root variables in home.css), so both can be restyled freely as long as the ids stay.
 * Placement comes from ui/shellLayout.ts quitButtonBox (game screen top-left, clear of the
 * joystick and the buttons in every layout).
 */
import './quit.css';
import { flashlightBox, hidingToolsRow, quitButtonBox, ShellLayout } from './shellLayout';

const el = <T extends HTMLElement>(id: string) => document.getElementById(id) as T | null;

/** Position the button for the current shell layout (UIScene calls this on every resize). */
export function placeQuitButton(layout: ShellLayout): void {
  const b = el<HTMLButtonElement>('pe-quit');
  if (!b) return;
  const q = quitButtonBox(layout);
  Object.assign(b.style, { left: `${q.x}px`, top: `${q.y}px`, width: `${q.w}px`, height: `${q.h}px` });
  // The Phantom's hiding tools sit in the shell chrome, next to the joystick /
  // action buttons, never on the playfield. Light is a cluster socket (flashlightBox).
  const gap = Math.max(6, layout.s * 2);
  const root = document.documentElement.style;
  root.setProperty('--pe-hud-left', `${q.x + q.w + gap}px`);
  root.setProperty('--pe-hud-top', `${q.y}px`);
  root.setProperty('--pe-hud-size', `${q.h}px`);
  root.setProperty('--pe-hud-gap', `${gap}px`);
  // Pick up / Open door sit just above the Place (interact) button, in the shell, not on the map.
  const place = layout.buttons.interact.button;
  const aw = Math.max(place.w, 72);
  const ax = place.x;
  const ay = Math.max(0, place.y - place.h - gap);
  root.setProperty('--pe-action-left', `${ax}px`);
  root.setProperty('--pe-action-top', `${ay}px`);
  root.setProperty('--pe-action-left-2', `${ax + aw + gap}px`);
  const tools = document.getElementById('pe-hide-tools');
  if (tools) {
    const { box: tbox, gap: tgap, layout: tlayout } = hidingToolsRow(layout);
    Object.assign(tools.style, {
      left: `${tbox.x}px`, top: `${tbox.y}px`, width: `${tbox.w}px`, height: `${tbox.h}px`,
    });
    tools.style.setProperty('--pe-tools-gap', `${tgap}px`);
    tools.dataset.layout = tlayout;
    applyHideToolArt();
  }
  const light = document.getElementById('pe-flashlight');
  if (light) {
    const lb = flashlightBox(layout);
    Object.assign(light.style, {
      left: `${lb.x}px`, top: `${lb.y}px`, width: `${lb.w}px`, height: `${lb.h}px`,
    });
  }
}

/** Designer button art (phantom-buttons SPEC, 2x composites + labels), served from public/assets. */
const HIDE_TOOL_ART: ReadonlyArray<[string, string]> = [
  ['pe-hide-open', 'choose_item'], ['pe-code-open', 'code'], ['pe-end-hiding', 'end_hiding'],
];

export function hideToolArtUrl(file: string): string {
  const base = (import.meta as { env?: { BASE_URL?: string } }).env?.BASE_URL || '/';
  return `${base}assets/ui/phantom_tools/${file}.png`;
}

function applyHideToolArt(): void {
  for (const [id, name] of HIDE_TOOL_ART) {
    const b = document.getElementById(id);
    if (!b || b.dataset.art === name) continue;
    b.dataset.art = name;
    for (const st of ['normal', 'hover', 'pressed', 'disabled']) {
      b.style.setProperty(`--pe-art-${st}`, `url("${hideToolArtUrl(`${name}_${st}`)}")`);
    }
    b.style.setProperty('--pe-label', `url("${hideToolArtUrl(`label_${name}`)}")`);
    b.style.setProperty('--pe-label-disabled', `url("${hideToolArtUrl(`label_${name}_disabled`)}")`);
    b.style.setProperty('--pe-label-w', name === 'code' ? '36px' : '54px');
    b.style.setProperty('--pe-label-h', name === 'code' ? '14px' : '30px');
  }
}

let ac: AbortController | null = null;

/** Show the button while a game runs; `onQuit` is called when it is tapped. */
export function showQuitButton(onQuit: () => void): void {
  const b = el<HTMLButtonElement>('pe-quit');
  if (!b) return;
  ac?.abort();
  ac = new AbortController();
  b.addEventListener('click', (e) => { e.preventDefault(); onQuit(); }, { signal: ac.signal });
  // Keep taps on the button from reaching the game canvas underneath.
  for (const ev of ['pointerdown', 'touchstart', 'mousedown']) b.addEventListener(ev, (e) => e.stopPropagation(), { signal: ac.signal });
  b.hidden = false;
}

export function hideQuitButton(): void {
  ac?.abort();
  ac = null;
  const b = el<HTMLButtonElement>('pe-quit');
  if (b) b.hidden = true;
  const d = el<HTMLDialogElement>('pe-quit-confirm');
  if (d?.open) d.close('cancel');
}

let pending: Promise<boolean> | null = null;

/** "Leave game?": resolves true on Leave, false on Cancel / Escape. One at a time. */
export function confirmLeave(): Promise<boolean> {
  if (pending) return pending;
  const d = el<HTMLDialogElement>('pe-quit-confirm');
  if (!d) return Promise.resolve(window.confirm('Leave the game?'));
  pending = new Promise<boolean>((resolve) => {
    d.returnValue = '';
    // Escape fires 'cancel' and closes with returnValue '' (= Cancel).
    d.addEventListener('close', () => { pending = null; resolve(d.returnValue === 'ok'); }, { once: true });
    d.showModal();
    el<HTMLButtonElement>('pe-quit-cancel')?.focus({ preventScroll: true });
  });
  return pending;
}
