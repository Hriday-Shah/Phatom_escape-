/**
 * Ripples on a Phantom phone. Procedural circle, no art file.
 * Drawer noise follows the host's quiet / normal / loud setting.
 * Footsteps: a walk is the smaller ring, a sprint is about twice as wide and brighter.
 * Both stay readable on the close chase camera and on the zoomed-out search view.
 * Players never receive either event.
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

function playFootstep(scene: Phaser.Scene, x: number, y: number, kind: FootstepPayload['kind']): void {
  const spec = footstepRipple(kind);
  // Anchor on the sound. A circle drawn far from a graphics object at (0, 0) is easy to lose.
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
    const radius = footstepDrawRadius(kind, zoom) * (0.45 + 0.55 * t);
    const stroke = footstepDrawStroke(kind, zoom);
    const fade = spec.alpha * (1 - t);
    g.clear();
    // Dark band first so the ring reads on the lit floor, then a bright band for the dark overlay.
    g.lineStyle(stroke * 2.2, 0x1a1008, Math.min(1, fade));
    g.strokeCircle(0, 0, radius);
    g.lineStyle(stroke, 0xfff6c8, fade);
    g.strokeCircle(0, 0, radius);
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
