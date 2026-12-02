/**
 * Simple pixel placeholders for floor-2 pieces that have no approved art yet.
 * Drawn once at 1 art px per texel (shown at 2x, like the rest of the house).
 * Replace any of these by shipping an approved PNG under the same key.
 */
import Phaser from 'phaser';

type Draw = (px: (x: number, y: number, w: number, h: number, c: string) => void, w: number, h: number) => void;

const WOOD = '#6b4a32', WOOD_D = '#4a3222', WOOD_L = '#8a6444', EDGE = '#2a1c12';

function shelf(open: boolean, rows = 1): Draw {
  return (px, w, h) => {
    px(0, 0, w, h, EDGE);
    px(1, 1, w - 2, h - 2, WOOD);
    const rh = Math.max(3, Math.floor((h - 2) / rows));
    for (let r = 0; r < rows; r++) {
      const y = 1 + r * rh;
      px(2, y + 1, w - 4, rh - 2, open ? '#1a120c' : WOOD_D);
      if (!open) for (let x = 3; x < w - 3; x += 6) px(x, y + 2, 3, Math.max(1, rh - 4), ['#7a3b3b', '#3b5a7a', '#6a7a3b', '#7a6a3b'][(x + r) % 4]);
      px(1, y + rh - 1, w - 2, 1, WOOD_L);
    }
  };
}

export const PLACEHOLDER_ART: Record<string, { w: number; h: number; draw: Draw }> = {
  ph_round_table: { w: 20, h: 20, draw: (px) => {
    px(4, 0, 12, 20, EDGE); px(0, 4, 20, 12, EDGE); px(2, 2, 16, 16, EDGE);
    px(5, 1, 10, 18, WOOD_L); px(1, 5, 18, 10, WOOD_L); px(3, 3, 14, 14, WOOD_L);
    px(6, 4, 6, 2, '#a07a54');
  } },
  ph_plant_shelf: { w: 23, h: 13, draw: (px, w, h) => {
    shelf(false)(px, w, h);
    px(8, 0, 7, 5, '#3f6b3a'); px(6, 1, 3, 3, '#4f8a46'); px(14, 1, 3, 3, '#4f8a46'); px(9, 4, 5, 3, '#7a4a2a');
  } },
  ph_plant_shelf_open: { w: 23, h: 13, draw: (px, w, h) => {
    shelf(true)(px, w, h);
    px(8, 0, 7, 5, '#3f6b3a'); px(9, 4, 5, 3, '#7a4a2a');
  } },
  ph_long_shelf: { w: 95, h: 13, draw: shelf(false) },
  ph_long_shelf_open: { w: 95, h: 13, draw: shelf(true) },
  ph_long_shelf_b: { w: 75, h: 13, draw: shelf(false) },
  ph_long_shelf_b_open: { w: 75, h: 13, draw: shelf(true) },
  ph_small_shelf: { w: 15, h: 18, draw: shelf(false, 2) },
  ph_small_shelf_open: { w: 15, h: 18, draw: shelf(true, 2) },
  ph_bookshelf: { w: 18, h: 90, draw: (px, w, h) => {
    px(0, 0, w, h, EDGE); px(1, 1, w - 2, h - 2, WOOD);
    for (let y = 3; y < h - 4; y += 11) {
      px(2, y, w - 4, 9, WOOD_D);
      for (let x = 3; x < w - 3; x += 3) px(x, y + 1, 2, 8, ['#7a3b3b', '#3b5a7a', '#6a7a3b', '#8a7a5a'][(x + y) % 4]);
    }
  } },
  ph_bookshelf_open: { w: 18, h: 90, draw: (px, w, h) => {
    px(0, 0, w, h, EDGE); px(1, 1, w - 2, h - 2, WOOD);
    for (let y = 3; y < h - 4; y += 11) px(2, y, w - 4, 9, '#1a120c');
  } },
  ph_piano_bench: { w: 25, h: 9, draw: (px, w, h) => {
    px(0, 0, w, h, EDGE); px(1, 1, w - 2, h - 2, '#2a2228'); px(2, 2, w - 4, 2, '#4a3f48');
  } },
  ph_piano_bench_open: { w: 25, h: 9, draw: (px, w, h) => {
    px(0, 0, w, h, EDGE); px(1, 1, w - 2, h - 2, '#120e10'); px(1, 0, w - 2, 1, '#4a3f48');
  } },
  ph_piano: { w: 55, h: 29, draw: (px, w, h) => {
    px(0, 0, w, h, EDGE); px(1, 1, w - 2, h - 2, '#2a2228'); px(2, 2, w - 4, 6, '#3a3038');
    px(2, 9, w - 4, 5, '#e8e2d4');
    for (let x = 4; x < w - 3; x += 4) px(x, 9, 2, 3, '#151215');
  } },
  ph_rug: { w: 45, h: 35, draw: (px, w, h) => {
    px(0, 0, w, h, '#5a2e34'); px(2, 2, w - 4, h - 4, '#7a3e44'); px(5, 5, w - 10, h - 10, '#8c5a4a'); px(9, 9, w - 18, h - 18, '#7a3e44');
  } },
  ph_carpet: { w: 80, h: 70, draw: (px, w, h) => {
    px(0, 0, w, h, '#2e3a4a'); px(3, 3, w - 6, h - 6, '#3e4e60'); px(8, 8, w - 16, h - 16, '#4a5a6a'); px(14, 14, w - 28, h - 28, '#3e4e60');
  } },
  ph_lamp: { w: 13, h: 14, draw: (px) => {
    px(3, 0, 7, 7, EDGE); px(4, 1, 5, 5, '#d8c890'); px(6, 7, 1, 4, EDGE); px(3, 11, 7, 3, EDGE); px(4, 12, 5, 1, WOOD_L);
  } },
  ph_tyre: { w: 18, h: 18, draw: (px) => {
    px(4, 0, 10, 18, '#141414'); px(0, 4, 18, 10, '#141414'); px(2, 2, 14, 14, '#141414');
    px(6, 6, 6, 6, '#3a3a3a'); px(7, 7, 4, 4, '#222');
  } },
  ph_ladder: { w: 10, h: 36, draw: (px, w, h) => {
    px(0, 0, 2, h, WOOD_L); px(w - 2, 0, 2, h, WOOD_L);
    for (let y = 3; y < h; y += 5) px(2, y, w - 4, 1, WOOD);
  } },
  ph_dryer: { w: 26, h: 24, draw: (px, w, h) => {
    px(0, 0, w, h, '#6a6e72'); px(1, 1, w - 2, h - 2, '#c8ccd0'); px(2, 2, w - 4, 3, '#a8acb0');
    px(7, 8, 12, 12, '#6a6e72'); px(9, 10, 8, 8, '#3a4048'); px(20, 3, 2, 1, '#4a8a4a');
  } },
  ph_battery_station: { w: 8, h: 20, draw: (px) => {
    px(0, 0, 8, 20, EDGE); px(1, 1, 6, 18, '#4a4e52');
    for (let i = 0; i < 4; i++) { px(2, 2 + i * 4, 4, 3, '#1a1c1e'); px(3, 2 + i * 4, 2, 1, '#d8b82a'); }
  } },
  ph_wire: { w: 8, h: 14, draw: (px) => {
    px(0, 0, 8, 14, EDGE); px(1, 1, 6, 12, '#4a4e52'); px(2, 3, 1, 9, '#c83a2a'); px(4, 3, 1, 9, '#2a6ac8'); px(6, 3, 1, 9, '#d8b82a');
  } },
  /** Cut wire box: the same housing with a gap in each lead. No approved sprite yet. */
  ph_wire_cut: { w: 8, h: 14, draw: (px) => {
    px(0, 0, 8, 14, EDGE); px(1, 1, 6, 12, '#4a4e52');
    px(2, 3, 1, 3, '#c83a2a'); px(2, 9, 1, 3, '#c83a2a');
    px(4, 3, 1, 3, '#2a6ac8'); px(4, 9, 1, 3, '#2a6ac8');
    px(6, 3, 1, 3, '#d8b82a'); px(6, 9, 1, 3, '#d8b82a');
  } },
  /** Empty groove on the car table. Filled slots use the approved toy-car sprites. */
  ph_car_slot: { w: 14, h: 8, draw: (px, w, h) => {
    px(0, 0, w, h, EDGE); px(1, 1, w - 2, h - 2, '#1a120c'); px(2, 2, w - 4, 1, WOOD_L);
  } },
  ph_clock: { w: 16, h: 28, draw: (px, w, h) => {
    px(0, 0, w, h, EDGE); px(1, 1, w - 2, h - 2, '#2a3038');
    px(3, 2, w - 6, 12, '#1a2028'); px(4, 3, w - 8, 10, '#c8d0c4');
    px(7, 6, 2, 2, '#1a2028'); px(8, 5, 1, 5, '#1a2028');
    px(3, 15, w - 6, 11, '#3a2428'); px(4, 16, w - 8, 2, '#5a3a3a');
  } },
  ph_coat_rack: { w: 12, h: 24, draw: (px, _w, h) => {
    px(5, 2, 2, h - 4, '#3a2a22'); px(4, h - 3, 4, 2, EDGE);
    px(1, 3, 10, 1, EDGE); px(2, 2, 2, 4, '#4a3a32'); px(8, 2, 2, 4, '#4a3a32');
    px(0, 6, 3, 6, '#2a3038'); px(9, 7, 3, 7, '#3a2428');
  } },
  ph_candlestand: { w: 8, h: 16, draw: (px) => {
    px(3, 6, 2, 8, EDGE); px(1, 14, 6, 2, '#3a3038');
    px(2, 2, 4, 5, '#d8c890'); px(3, 0, 2, 3, '#f0e8a0'); px(3, 5, 2, 2, '#7a3a2a');
  } },
  ph_urn: { w: 10, h: 14, draw: (px) => {
    px(2, 0, 6, 2, '#3a4a52'); px(1, 2, 8, 8, '#2a3a42'); px(2, 10, 6, 3, '#3a4a52');
    px(3, 3, 4, 5, '#1a2a32'); px(4, 1, 2, 1, '#8ab0b4');
  } },
  ph_armchair: { w: 18, h: 16, draw: (px, w, h) => {
    px(0, 2, w, h - 2, EDGE); px(1, 3, w - 2, h - 4, '#3a2428');
    px(0, 0, 3, h, '#2a1a1c'); px(w - 3, 0, 3, h, '#2a1a1c');
    px(3, 4, w - 6, 5, '#4a3034');
  } },
  ph_candelabra: { w: 14, h: 10, draw: (px) => {
    px(6, 4, 2, 6, EDGE); px(2, 8, 10, 2, '#3a3038');
    for (const x of [1, 6, 11]) { px(x, 1, 2, 4, '#d8c890'); px(x, 0, 2, 2, '#f0e8a0'); }
  } },
  ph_portrait: { w: 12, h: 16, draw: (px, w, h) => {
    px(0, 0, w, h, '#5a4a28'); px(1, 1, w - 2, h - 2, '#2a3038');
    px(3, 3, 6, 5, '#4a3a32'); px(4, 9, 4, 4, '#3a2428'); px(2, 2, w - 4, 1, '#8ab0b4');
  } },
  ph_sconce: { w: 6, h: 8, draw: (px) => {
    px(2, 3, 2, 5, EDGE); px(1, 0, 4, 4, '#d8c890'); px(2, 0, 2, 2, '#f0e8a0');
  } },
  ph_gothic_rug: { w: 40, h: 24, draw: (px, w, h) => {
    px(0, 0, w, h, '#2a1a22'); px(2, 2, w - 4, h - 4, '#3a242c');
    px(5, 5, w - 10, h - 10, '#4a2a34'); px(8, 8, w - 16, h - 16, '#2a3a42');
    px(2, 2, w - 4, 1, '#8ab0b4'); px(2, h - 3, w - 4, 1, '#8ab0b4');
  } },
  ph_iron_chest: { w: 16, h: 10, draw: (px, w, h) => {
    px(0, 0, w, h, EDGE); px(1, 1, w - 2, h - 2, '#3a4048');
    px(1, 3, w - 2, 1, '#8ab0b4'); px(7, 5, 2, 2, '#d8c890');
  } },
  ph_bust: { w: 8, h: 12, draw: (px) => {
    px(2, 0, 4, 4, '#8a8e92'); px(1, 4, 6, 4, '#7a7e82'); px(0, 9, 8, 3, '#4a4e52');
  } },

};

/** Register every placeholder that has no approved texture under the same key. */
export function ensurePlaceholderArt(scene: Phaser.Scene): string[] {
  const made: string[] = [];
  for (const [key, art] of Object.entries(PLACEHOLDER_ART)) {
    if (scene.textures.exists(key)) continue;
    const c = document.createElement('canvas');
    c.width = art.w; c.height = art.h;
    const ctx = c.getContext('2d')!;
    art.draw((x, y, w, h, col) => { ctx.fillStyle = col; ctx.fillRect(x, y, w, h); }, art.w, art.h);
    scene.textures.addCanvas(key, c);
    made.push(key);
  }
  return made;
}
