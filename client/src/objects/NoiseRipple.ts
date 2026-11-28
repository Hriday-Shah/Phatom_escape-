/**
 * Ripples on a Phantom phone. Procedural circle, no art file.
 * Drawer noise follows the host's quiet / normal / loud setting.
 * Footsteps are smaller: a walk is faint, a sprint is about twice as wide and a little brighter.
 * Players never receive either event.
 */
import Phaser from 'phaser';
import { footstepRipple, type FootstepRipple } from '../logic/footsteps';
import { rippleFor, type RippleSpec } from '../logic/roundPhase';
import type { FootstepPayload, NoisePayload } from '../net/protocol';

function playRipple(scene: Phaser.Scene, x: number, y: number, spec: RippleSpec | FootstepRipple): void {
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

export function spawnNoiseRipple(scene: Phaser.Scene, noise: NoisePayload): void {
  playRipple(scene, noise.x, noise.y, rippleFor(noise.level));
}

export function spawnFootstepRipple(scene: Phaser.Scene, step: FootstepPayload): void {
  playRipple(scene, step.x, step.y, footstepRipple(step.kind));
}
