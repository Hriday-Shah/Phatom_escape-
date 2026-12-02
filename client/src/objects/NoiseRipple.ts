/**
 * Ripples on a Phantom phone. Procedural circles, no art file.
 * Drawer noise follows the host's quiet / normal / loud setting.
 * Footsteps: several soft concentric rings that expand and fade. A sprint is
 * about twice as wide as a walk (and a throw is larger still). Players never
 * receive either event.
 */
import Phaser from 'phaser';
import { footstepDrawRadius, footstepDrawStroke, footstepRipple } from '../logic/footsteps';
import { rippleFor, type RippleSpec } from '../logic/roundPhase';
import type { FootstepPayload, NoisePayload } from '../net/protocol';

function playRipple(scene: Phaser.Scene, x: number, y: number, spec: RippleSpec): void {
  const g = scene.add.graphics().setDepth(100);
  const start = performance.now();
  const tick = (): void => {
    const t = (performance.now() - start) / spec.ms;
    if (t >= 1) {
      scene.events.off(Phaser.Scenes.Events.POST_UPDATE, tick);
      g.destroy();
      return;
    }
    g.clear();
    g.lineStyle(4, 0xfff2c4, spec.alpha * (1 - t));
    g.strokeCircle(x, y, spec.radius * (0.2 + 0.8 * t));
  };
  scene.events.on(Phaser.Scenes.Events.POST_UPDATE, tick);
  scene.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
    scene.events.off(Phaser.Scenes.Events.POST_UPDATE, tick);
    g.destroy();
  });
}

/** Above the darkness (depth 50) and the search blind (depth 80). */
const FOOTSTEP_DEPTH = 200;
/** Staggered rings that bloom outward, then fade. */
const RINGS = [0, 0.18, 0.36];

function playFootstep(scene: Phaser.Scene, x: number, y: number, kind: FootstepPayload['kind']): void {
  const spec = footstepRipple(kind);
  const g = scene.add.graphics().setPosition(x, y).setDepth(FOOTSTEP_DEPTH);
  const start = performance.now();
  const tick = (): void => {
    const t = (performance.now() - start) / spec.ms;
    if (t >= 1 || !g.active) {
      scene.events.off(Phaser.Scenes.Events.POST_UPDATE, tick);
      g.destroy();
      return;
    }
    const zoom = scene.cameras.main.zoom;
    const maxR = footstepDrawRadius(kind, zoom);
    const stroke = footstepDrawStroke(kind, zoom);
    g.clear();
    for (const lag of RINGS) {
      const u = t - lag;
      if (u <= 0 || u >= 1) continue;
      const ease = 1 - (1 - u) * (1 - u);
      const radius = maxR * (0.12 + 0.88 * ease);
      const fade = spec.alpha * (1 - u) * (1 - u);
      // Soft dark halo so the ring reads on a lit floor, then a cool teal band.
      g.lineStyle(stroke * 2.4, 0x0c1218, Math.min(0.45, fade * 0.7));
      g.strokeCircle(0, 0, radius);
      g.lineStyle(stroke, 0xb7d4d8, fade);
      g.strokeCircle(0, 0, radius);
    }
  };
  tick();
  scene.events.on(Phaser.Scenes.Events.POST_UPDATE, tick);
  scene.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
    scene.events.off(Phaser.Scenes.Events.POST_UPDATE, tick);
    g.destroy();
  });
}

export function spawnNoiseRipple(scene: Phaser.Scene, noise: NoisePayload): void {
  playRipple(scene, noise.x, noise.y, rippleFor(noise.level));
}

export function spawnFootstepRipple(scene: Phaser.Scene, step: FootstepPayload): void {
  playFootstep(scene, step.x, step.y, step.kind);
}
