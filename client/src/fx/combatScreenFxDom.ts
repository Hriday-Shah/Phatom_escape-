/**
 * DOM overlays for stun flash, catch vignette, and heartbeat edge pulse.
 * All roots use pointer-events: none so mobile/desktop controls stay free.
 */
import './combatScreenFx.css';
import {
  CATCH_EDGE_FRAC,
  CATCH_VIGNETTE_MS,
  HEART_VIGNETTE_RGB,
  STUN_FLASH_MS,
  advanceHeartPhase,
  catchVignetteAlpha,
  heartbeatFxVisible,
  heartbeatVignetteAlpha,
  prefersReducedMotion,
  stunFlashAlpha,
  type HeartbeatFxVisible,
} from './combatScreenFx';

function el(id: string): HTMLElement | null {
  return document.getElementById(id);
}

function reduced(): boolean {
  return prefersReducedMotion(
    typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null,
  );
}

let stunUntil = 0;
let stunStarted = 0;
let catchUntil = 0;
let catchStarted = 0;
let heartPhase = 0;
let raf = 0;

function ensureRoots(): void {
  // Markup is in index.html; nothing to create.
}

function paint(): void {
  const now = performance.now();
  const red = reduced();

  const stun = el('pe-stun-flash');
  if (stun) {
    const a = now < stunUntil ? stunFlashAlpha(now - stunStarted, red) : 0;
    stun.style.opacity = a > 0.001 ? String(a) : '0';
    stun.hidden = a <= 0.001;
  }

  const catchRoot = el('pe-catch-vignette');
  if (catchRoot) {
    const a = now < catchUntil ? catchVignetteAlpha(now - catchStarted, red) : 0;
    catchRoot.style.setProperty('--pe-catch-a', a > 0.001 ? String(a) : '0');
    catchRoot.style.setProperty('--pe-catch-edge', `${CATCH_EDGE_FRAC * 100}%`);
    catchRoot.hidden = a <= 0.001;
  }

  const still = now < stunUntil || now < catchUntil;
  if (still) raf = requestAnimationFrame(paint);
  else raf = 0;
}

function kickPaint(): void {
  if (!raf) raf = requestAnimationFrame(paint);
}

/** Full-screen white flash when a stun shot hits. */
export function triggerStunFlash(): void {
  ensureRoots();
  const now = performance.now();
  stunStarted = now;
  stunUntil = now + STUN_FLASH_MS;
  kickPaint();
}

/** Dark edge vignette when the local player is caught. */
export function triggerCatchVignette(): void {
  ensureRoots();
  const now = performance.now();
  catchStarted = now;
  catchUntil = now + CATCH_VIGNETTE_MS;
  kickPaint();
}

/**
 * Per-frame heartbeat edge pulse. Call from GameScene after fear is updated.
 * Hides itself when not visible for survivors in search/chase.
 */
export function tickHeartbeatVignette(
  dtMs: number,
  opts: HeartbeatFxVisible & { fear: number },
): void {
  const root = el('pe-heart-vignette');
  if (!root) return;
  if (!heartbeatFxVisible(opts)) {
    root.hidden = true;
    root.style.opacity = '0';
    return;
  }
  const { phase, pulse } = advanceHeartPhase(heartPhase, opts.fear, dtMs);
  heartPhase = phase;
  const a = heartbeatVignetteAlpha(opts.fear, pulse, reduced());
  root.style.opacity = a > 0.001 ? String(a) : '0';
  root.style.setProperty('--pe-heart-rgb', HEART_VIGNETTE_RGB);
  root.style.setProperty('--pe-catch-edge', `${CATCH_EDGE_FRAC * 100}%`);
  root.hidden = a <= 0.001;
}

/** Test / cleanup helper. */
export function resetCombatScreenFxForTest(): void {
  stunUntil = 0;
  catchUntil = 0;
  heartPhase = 0;
  if (raf) cancelAnimationFrame(raf);
  raf = 0;
  for (const id of ['pe-stun-flash', 'pe-catch-vignette', 'pe-heart-vignette']) {
    const node = el(id);
    if (node) {
      node.hidden = true;
      node.style.opacity = '0';
    }
  }
}
