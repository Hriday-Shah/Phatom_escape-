/**
 * 12×12 HUD icons drawn in code (no art file): Sprint, and Catch for the Phantom.
 * Cream to match the approved sneak / interact icons; teal when Sprint is active.
 */
import Phaser from 'phaser';

const CREAM = '#e8e4da';
const TEAL = '#d6fff6';
const GOLD = '#e8c878';

type Plot = (x: number, y: number, c?: string) => void;

function addIcon(scene: Phaser.Scene, key: string, draw: (p: Plot) => void): void {
  if (scene.textures.exists(key)) return;
  const c = document.createElement('canvas');
  c.width = 12;
  c.height = 12;
  const ctx = c.getContext('2d')!;
  const p: Plot = (x, y, col = CREAM) => { ctx.fillStyle = col; ctx.fillRect(x, y, 1, 1); };
  draw(p);
  scene.textures.addCanvas(key, c);
}

/** Double chevron: a clear "go faster" mark, the same weight as the sneak footprints. */
function chevrons(p: Plot, col: string): void {
  for (const ox of [0, 5]) {
    p(2 + ox, 2, col); p(3 + ox, 3, col); p(4 + ox, 4, col); p(5 + ox, 5, col);
    p(4 + ox, 6, col); p(3 + ox, 7, col); p(2 + ox, 8, col);
    p(3 + ox, 2, col); p(4 + ox, 3, col); p(5 + ox, 4, col);
    p(5 + ox, 6, col); p(4 + ox, 7, col); p(3 + ox, 8, col);
  }
}

/** A reaching claw / hand for Catch. */
function claw(p: Plot, col: string): void {
  p(1, 1, col); p(2, 2, col); p(2, 3, col);
  p(5, 0, col); p(5, 1, col); p(5, 2, col);
  p(9, 1, col); p(8, 2, col); p(8, 3, col);
  for (let x = 2; x <= 8; x++) p(x, 4, col);
  for (let x = 3; x <= 7; x++) p(x, 5, col);
  for (let x = 4; x <= 6; x++) p(x, 6, col);
  p(4, 7, col); p(5, 7, col); p(6, 7, col);
  p(5, 8, col);
}

export function ensureHudIcons(scene: Phaser.Scene): void {
  addIcon(scene, 'icon_sprint', (p) => chevrons(p, CREAM));
  addIcon(scene, 'icon_sprint_on', (p) => chevrons(p, TEAL));
  addIcon(scene, 'icon_catch', (p) => claw(p, CREAM));
  addIcon(scene, 'icon_catch_ready', (p) => claw(p, GOLD));
}
