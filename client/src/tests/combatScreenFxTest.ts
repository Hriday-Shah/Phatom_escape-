/**
 * Pure math for stun flash, catch vignette, and heartbeat edge pulse.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  CATCH_HOLD_END_MS,
  CATCH_RAMP_END_MS,
  CATCH_VIGNETTE_MS,
  CATCH_VIGNETTE_PEAK,
  CATCH_VIGNETTE_PEAK_REDUCED,
  HEART_PULSE_SCALE,
  HEART_PULSE_SCALE_REDUCED,
  STUN_FLASH_MS,
  STUN_FLASH_PEAK,
  STUN_FLASH_PEAK_REDUCED,
  advanceHeartPhase,
  catchVignetteAlpha,
  heartBpmFromFear,
  heartbeatFxVisible,
  heartbeatVignetteAlpha,
  prefersReducedMotion,
  smoothstep01,
  stunFlashAlpha,
} from '../fx/combatScreenFx';

export function runCombatScreenFxTest(): void {
  assert.equal(stunFlashAlpha(-1), 0);
  assert.equal(stunFlashAlpha(STUN_FLASH_MS), 0);
  assert.ok(Math.abs(stunFlashAlpha(0) - STUN_FLASH_PEAK) < 1e-9);
  assert.ok(Math.abs(stunFlashAlpha(0, true) - STUN_FLASH_PEAK_REDUCED) < 1e-9);
  const mid = stunFlashAlpha(STUN_FLASH_MS / 2);
  assert.ok(mid > 0 && mid < STUN_FLASH_PEAK);
  assert.ok(Math.abs(mid - STUN_FLASH_PEAK * 0.25) < 1e-9, 'decay is (1-t)^2');

  assert.equal(catchVignetteAlpha(-1), 0);
  assert.equal(catchVignetteAlpha(CATCH_VIGNETTE_MS), 0);
  assert.ok(catchVignetteAlpha(CATCH_RAMP_END_MS / 2) > 0);
  assert.ok(Math.abs(catchVignetteAlpha(CATCH_RAMP_END_MS) - CATCH_VIGNETTE_PEAK) < 1e-6);
  assert.ok(Math.abs(catchVignetteAlpha(800) - CATCH_VIGNETTE_PEAK) < 1e-9);
  assert.ok(Math.abs(catchVignetteAlpha(800, true) - CATCH_VIGNETTE_PEAK_REDUCED) < 1e-9);
  const fading = catchVignetteAlpha((CATCH_HOLD_END_MS + CATCH_VIGNETTE_MS) / 2);
  assert.ok(fading > 0 && fading < CATCH_VIGNETTE_PEAK);

  assert.equal(smoothstep01(0), 0);
  assert.equal(smoothstep01(1), 1);
  assert.ok(smoothstep01(0.5) > 0.4 && smoothstep01(0.5) < 0.6);

  assert.equal(heartBpmFromFear(0), 54);
  assert.equal(heartBpmFromFear(1), 150);
  const { phase, pulse } = advanceHeartPhase(0, 1, 0);
  assert.ok(pulse >= 0.35 && pulse <= 1);
  const next = advanceHeartPhase(phase, 1, 400); // one beat at 150 bpm
  assert.ok(Math.abs(next.phase - 1) < 0.05, `150 bpm / 400ms ≈ 1 cycle, got ${next.phase}`);

  assert.equal(heartbeatVignetteAlpha(0, 1), 0);
  assert.ok(Math.abs(heartbeatVignetteAlpha(1, 1) - HEART_PULSE_SCALE) < 1e-9);
  assert.ok(Math.abs(heartbeatVignetteAlpha(1, 1, true) - HEART_PULSE_SCALE_REDUCED) < 1e-9);

  assert.equal(heartbeatFxVisible({ role: 'phantom', phase: 'chase', out: false, fear: 1 }), false);
  assert.equal(heartbeatFxVisible({ role: 'player', phase: 'hiding', out: false, fear: 1 }), false);
  assert.equal(heartbeatFxVisible({ role: 'player', phase: 'search', out: true, fear: 1 }), false);
  assert.equal(heartbeatFxVisible({ role: 'player', phase: 'search', out: false, fear: 0 }), false);
  assert.equal(heartbeatFxVisible({ role: 'player', phase: 'chase', out: false, fear: 0.2 }), true);
  assert.equal(prefersReducedMotion({ matches: true }), true);
  assert.equal(prefersReducedMotion({ matches: false }), false);
  assert.equal(prefersReducedMotion(null), false);

  const index = readFileSync(join(process.cwd(), 'index.html'), 'utf8');
  const css = readFileSync(join(process.cwd(), 'src/fx/combatScreenFx.css'), 'utf8');
  for (const id of ['pe-stun-flash', 'pe-catch-vignette', 'pe-heart-vignette']) {
    assert.ok(index.includes(`id="${id}"`), `${id} missing from index.html`);
  }
  assert.ok(/pointer-events:\s*none/.test(css), 'combat FX must not block input');
  assert.ok(!/There is no time limit/.test(index), 'waiting copy must not claim hiding is untimed');

  console.log('  ✓ combat screen FX math, reduced motion, non-blocking markup');
}
