/**
 * Pure math for stun flash, catch vignette, and heartbeat edge pulse.
 * Matches Roblox CombatFx / FeedbackMath feel; overlays stay pointer-events: none.
 */

export const STUN_FLASH_MS = 280;
export const STUN_FLASH_PEAK = 0.55;
export const STUN_FLASH_PEAK_REDUCED = 0.22;

export const CATCH_VIGNETTE_MS = 2200;
export const CATCH_RAMP_END_MS = 200;
export const CATCH_HOLD_END_MS = 1400;
export const CATCH_VIGNETTE_PEAK = 0.85;
export const CATCH_VIGNETTE_PEAK_REDUCED = 0.50;
/** Soft edge thickness as a fraction of the shorter viewport axis. */
export const CATCH_EDGE_FRAC = 0.22;

export const HEART_PULSE_SCALE = 0.50;
export const HEART_PULSE_SCALE_REDUCED = 0.28;
export const HEART_VIGNETTE_RGB = '80, 8, 12';

export function prefersReducedMotion(mq: { matches: boolean } | null | undefined): boolean {
  return !!mq?.matches;
}

/** smoothstep(0,1,t) */
export function smoothstep01(t: number): number {
  const x = Math.max(0, Math.min(1, t));
  return x * x * (3 - 2 * x);
}

/** Peak * (1 - t)^2 over [0, duration]. */
export function stunFlashAlpha(elapsedMs: number, reduced = false): number {
  if (elapsedMs < 0 || elapsedMs >= STUN_FLASH_MS) return 0;
  const t = elapsedMs / STUN_FLASH_MS;
  const peak = reduced ? STUN_FLASH_PEAK_REDUCED : STUN_FLASH_PEAK;
  return peak * (1 - t) * (1 - t);
}

/**
 * Catch vignette alpha: smoothstep ramp 0–200, hold 200–1400, smoothstep fade 1400–2200.
 */
export function catchVignetteAlpha(elapsedMs: number, reduced = false): number {
  if (elapsedMs < 0 || elapsedMs >= CATCH_VIGNETTE_MS) return 0;
  const peak = reduced ? CATCH_VIGNETTE_PEAK_REDUCED : CATCH_VIGNETTE_PEAK;
  if (elapsedMs < CATCH_RAMP_END_MS) {
    return peak * smoothstep01(elapsedMs / CATCH_RAMP_END_MS);
  }
  if (elapsedMs < CATCH_HOLD_END_MS) return peak;
  const fadeT = (elapsedMs - CATCH_HOLD_END_MS) / (CATCH_VIGNETTE_MS - CATCH_HOLD_END_MS);
  return peak * (1 - smoothstep01(fadeT));
}

/** BPM from fear (same curve as score.ts heartBpm). */
export function heartBpmFromFear(fear: number): number {
  const f = Number.isFinite(fear) ? Math.max(0, Math.min(1, fear)) : 0;
  return 54 + 96 * Math.pow(f, 1.3);
}

/**
 * Advance heartbeat phase by dt. phase is cycles (0..1 wraps).
 * Returns { phase, pulse } where pulse = 0.35 + 0.65 * |sin(phase01 * π)|.
 */
export function advanceHeartPhase(phase: number, fear: number, dtMs: number): { phase: number; pulse: number } {
  const f = Number.isFinite(fear) ? Math.max(0, Math.min(1, fear)) : 0;
  const bpm = heartBpmFromFear(f);
  const periodMs = bpm > 0 ? 60_000 / bpm : 1_000;
  const next = phase + (dtMs / periodMs);
  const phase01 = next - Math.floor(next);
  const pulse = 0.35 + 0.65 * Math.abs(Math.sin(phase01 * Math.PI));
  return { phase: next, pulse };
}

/** Edge vignette alpha for living/uncaught survivors with fear > 0. */
export function heartbeatVignetteAlpha(fear: number, pulse: number, reduced = false): number {
  const f = Number.isFinite(fear) ? Math.max(0, Math.min(1, fear)) : 0;
  if (f <= 0) return 0;
  const p = Number.isFinite(pulse) ? Math.max(0, pulse) : 0;
  const scale = reduced ? HEART_PULSE_SCALE_REDUCED : HEART_PULSE_SCALE;
  return f * p * scale;
}

export type HeartbeatFxVisible = {
  role: 'phantom' | 'player' | null | undefined;
  phase: 'hiding' | 'search' | 'chase' | 'ended' | null | undefined;
  out: boolean;
  fear: number;
};

/** Show only for living/uncaught survivors during active chase/search when fear > 0. */
export function heartbeatFxVisible(opts: HeartbeatFxVisible): boolean {
  if (opts.role !== 'player') return false;
  if (opts.out) return false;
  if (opts.phase !== 'search' && opts.phase !== 'chase') return false;
  return (opts.fear ?? 0) > 0;
}
