/**
 * Simple pixel placeholders for floor-2 pieces that have no approved art yet.
 * Drawn once at 1 art px per texel (shown at 2x, like the rest of the house).
 * Replace any of these by shipping an approved PNG under the same key.
 */
import Phaser from 'phaser';

type Draw = (px: (x: number, y: number, w: number, h: number, c: string) => void, w: number, h: number) => void;

const WOOD = '#6b4a32', WOOD_D = '#4a3222', WOOD_L = '#8a6444', EDGE = '#2a1c12';
const IRON = '#3a4048', GOLD = '#d8c890', CREAM = '#f0e8a0', VELVET = '#3a2428';

/** Filled disk in 1× art px. */
function disk(px: (x: number, y: number, w: number, h: number, c: string) => void, cx: number, cy: number, r: number, c: string): void {
  for (let y = -r; y <= r; y++) {
    for (let x = -r; x <= r; x++) {
      if (x * x + y * y <= r * r) px(cx + x, cy + y, 1, 1, c);
    }
  }
}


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
    // Top-down upright: dark case against the far side, keyboard along the near (top) edge.
    px(0, 4, w, h - 4, EDGE); px(1, 5, w - 2, h - 6, '#1a161c');
    px(2, 8, w - 4, h - 12, '#2a2228'); px(3, 10, w - 6, 2, '#3a3038');
    px(1, 0, w - 2, 8, EDGE); px(2, 1, w - 4, 6, '#e8e2d4');
    for (let x = 3; x < w - 3; x += 3) px(x, 1, 1, 5, '#151215');
    px(2, 1, 2, 6, '#f4f0e8'); px(w - 5, 1, 2, 6, '#f4f0e8');
  } },
  ph_chair: { w: 14, h: 14, draw: (px, w, h) => {
    // Top-down: seat, armrests, backrest along the top edge (rotate to face a table).
    px(1, 4, w - 2, h - 5, EDGE); px(2, 5, w - 4, h - 7, '#5a3a28');
    px(3, 6, w - 6, 4, '#7a5640');
    px(0, 4, 3, 8, WOOD_D); px(w - 3, 4, 3, 8, WOOD_D);
    px(0, 0, w, 5, EDGE); px(1, 1, w - 2, 3, VELVET); px(2, 2, w - 4, 1, '#4a3034');
    px(2, h - 2, 2, 2, WOOD); px(w - 4, h - 2, 2, 2, WOOD);
  } },
  ph_rug: { w: 45, h: 35, draw: (px, w, h) => {
    px(0, 0, w, h, '#5a2e34'); px(2, 2, w - 4, h - 4, '#7a3e44'); px(5, 5, w - 10, h - 10, '#8c5a4a'); px(9, 9, w - 18, h - 18, '#7a3e44');
  } },
  ph_carpet: { w: 80, h: 70, draw: (px, w, h) => {
    px(0, 0, w, h, '#2e3a4a'); px(3, 3, w - 6, h - 6, '#3e4e60'); px(8, 8, w - 16, h - 16, '#4a5a6a'); px(14, 14, w - 28, h - 28, '#3e4e60');
  } },
  ph_lamp: { w: 13, h: 14, draw: (px, w, h) => {
    // Top-down floor lamp: wide shade over a smaller base and stem.
    const cx = Math.floor(w / 2), cy = Math.floor(h / 2);
    disk(px, cx, cy, 6, EDGE); disk(px, cx, cy, 5, '#d8c890'); disk(px, cx, cy, 3, '#f0e8a0');
    disk(px, cx, cy, 1, WOOD_D);
  } },
  ph_tyre: { w: 18, h: 18, draw: (px) => {
    disk(px, 8, 8, 8, '#141414'); disk(px, 8, 8, 6, '#2a2a2a'); disk(px, 8, 8, 3, '#3a3a3a'); disk(px, 8, 8, 2, '#111');
    px(8, 1, 1, 15, '#222'); px(1, 8, 15, 1, '#222');
  } },
  ph_ladder: { w: 10, h: 36, draw: (px, w, h) => {
    px(0, 0, 2, h, WOOD_L); px(w - 2, 0, 2, h, WOOD_L);
    for (let y = 3; y < h; y += 5) px(2, y, w - 4, 1, WOOD);
  } },
  ph_dryer: { w: 26, h: 24, draw: (px, w, h) => {
    // Top-down front-loader: box, back control strip, door seam on the front half.
    px(0, 0, w, h, '#6a6e72'); px(1, 1, w - 2, h - 2, '#c8ccd0');
    px(2, 2, w - 4, 4, '#a8acb0'); px(4, 3, 3, 2, '#4a8a4a'); px(18, 3, 4, 2, '#3a4048');
    px(2, 8, w - 4, 1, '#8a8e92');
    disk(px, Math.floor(w / 2), 15, 6, '#6a6e72'); disk(px, Math.floor(w / 2), 15, 4, '#3a4048');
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
  ph_clock: { w: 14, h: 12, draw: (px, w, h) => {
    // Top-down tall-case clock: slim wooden cabinet, hood at the wall end (top).
    px(1, 2, w - 2, h - 2, EDGE); px(2, 3, w - 4, h - 4, WOOD_D); px(3, 4, w - 6, h - 6, WOOD);
    px(0, 0, w, 5, EDGE); px(1, 1, w - 2, 3, '#2a3038'); disk(px, Math.floor(w / 2), 2, 2, '#c8d0c4');
    px(Math.floor(w / 2), 2, 1, 2, '#1a2028');
  } },
  ph_coat_rack: { w: 12, h: 12, draw: (px) => {
    // Top-down stand: circular base, pole, radiating hooks and hanging coats.
    disk(px, 5, 5, 5, EDGE); disk(px, 5, 5, 4, WOOD_D); disk(px, 5, 5, 1, WOOD_L);
    px(0, 5, 12, 1, WOOD); px(5, 0, 1, 12, WOOD);
    px(0, 2, 3, 4, '#2a3038'); px(8, 6, 3, 4, '#3a2428');
  } },
  ph_candlestand: { w: 8, h: 8, draw: (px) => {
    disk(px, 3, 3, 3, EDGE); disk(px, 3, 3, 2, IRON); disk(px, 3, 3, 1, GOLD);
    px(3, 1, 1, 1, CREAM);
  } },
  ph_urn: { w: 10, h: 10, draw: (px) => {
    disk(px, 4, 4, 4, '#3a4a52'); disk(px, 4, 4, 3, '#2a3a42'); disk(px, 4, 4, 1, '#1a2a32');
    px(1, 4, 2, 1, '#8ab0b4'); px(7, 4, 2, 1, '#8ab0b4');
  } },
  ph_armchair: { w: 18, h: 16, draw: (px, w, h) => {
    // Top-down: seat, two arms, backrest along the top.
    px(1, 4, w - 2, h - 5, EDGE); px(2, 5, w - 4, h - 7, '#4a3034'); px(4, 7, w - 8, 4, '#5a3a40');
    px(0, 3, 4, h - 4, '#2a1a1c'); px(w - 4, 3, 4, h - 4, '#2a1a1c');
    px(0, 0, w, 6, EDGE); px(1, 1, w - 2, 4, VELVET);
  } },
  ph_candelabra: { w: 14, h: 10, draw: (px) => {
    disk(px, 6, 5, 5, EDGE); disk(px, 6, 5, 4, IRON);
    for (const [x, y] of [[2, 4], [6, 2], [10, 4]]) { disk(px, x, y, 1, GOLD); px(x, y - 1, 1, 1, CREAM); }
  } },
  ph_portrait: { w: 16, h: 6, draw: (px, w, h) => {
    // Top-down wall frame: a thin gilt strip along the wall, canvas in the middle.
    px(0, 0, w, h, '#5a4a28'); px(1, 1, w - 2, h - 2, '#2a3038'); px(2, 2, w - 4, h - 4, '#4a3a32');
    px(1, 0, w - 2, 1, GOLD);
  } },
  ph_sconce: { w: 6, h: 6, draw: (px) => {
    px(2, 0, 2, 3, EDGE); disk(px, 2, 3, 2, GOLD); px(2, 3, 2, 2, CREAM);
  } },
  ph_gothic_rug: { w: 40, h: 24, draw: (px, w, h) => {
    px(0, 0, w, h, '#2a1a22'); px(2, 2, w - 4, h - 4, '#3a242c');
    px(5, 5, w - 10, h - 10, '#4a2a34'); px(8, 8, w - 16, h - 16, '#2a3a42');
    px(2, 2, w - 4, 1, '#8ab0b4'); px(2, h - 3, w - 4, 1, '#8ab0b4');
  } },
  ph_iron_chest: { w: 16, h: 10, draw: (px, w, h) => {
    px(0, 0, w, h, EDGE); px(1, 1, w - 2, h - 2, IRON);
    px(1, 4, w - 2, 1, '#8ab0b4'); px(2, 1, 1, h - 2, '#2a3038'); px(w - 3, 1, 1, h - 2, '#2a3038');
    px(7, 5, 2, 2, GOLD); px(3, 2, 2, 1, WOOD_L); px(w - 5, 2, 2, 1, WOOD_L);
  } },
  ph_bust: { w: 8, h: 8, draw: (px) => {
    disk(px, 3, 3, 3, '#4a4e52'); disk(px, 3, 3, 2, '#8a8e92'); px(3, 3, 2, 2, '#7a7e82');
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
