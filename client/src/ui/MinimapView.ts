/**
 * Small circular minimap in the game screen. It is a cropped section of the
 * real floor plan (walls, doors, and furniture footprints of this floor)
 * centred on the player. Only the parts this player's light has revealed are
 * drawn. People the server already allowed this phone to see are hooded
 * silhouettes; you have a facing wedge. Anyone else is, at most, a bearing
 * arrow on the rim. A Phantom gets the full floor plan, unfogged, and no arrows.
 */
import Phaser from 'phaser';
import { FLOOR_GROUND, floorBounds, type FloorId } from '../data/houseFloors';
import { BEARING_SECTORS } from '../logic/interest';
import {
  allMinimapFurniture, allMinimapWalls, floorToMinimap, minimapFurniture, minimapShowsFullPlan,
  minimapWalls, pushReveal, silhouettesInWindow, windowToMinimap, MINIMAP_WINDOW,
  type MinimapFrame, type RevealStamp,
} from '../logic/minimap';
import { currentShellLayout } from './currentLayout';
import { minimapBox } from './shellLayout';

const TEX = 'pe-minimap-fog';
const PX = 192;

export class MinimapView {
  private image: Phaser.GameObjects.Image | null = null;
  private rim: Phaser.GameObjects.Graphics;
  private arrows: Phaser.GameObjects.Graphics;
  private people: Phaser.GameObjects.Graphics;
  private lastKey = '';
  private stamps: RevealStamp[] = [];
  private floor: FloorId = FLOOR_GROUND;
  private dirty = true;
  private shown = false;

  constructor(private scene: Phaser.Scene) {
    this.rim = scene.add.graphics().setDepth(851);
    this.arrows = scene.add.graphics().setDepth(852);
    this.people = scene.add.graphics().setDepth(853);
    scene.events.once(Phaser.Scenes.Events.SHUTDOWN, () => this.destroy());
    scene.events.once(Phaser.Scenes.Events.DESTROY, () => this.destroy());
  }

  layout(): void {
    this.dirty = true;
  }

  setFrame(frame: MinimapFrame): void {
    const show = frame.show;
    if (!show) {
      this.setShown(false);
      return;
    }
    this.setShown(true);
    const fullPlan = minimapShowsFullPlan(frame.role);
    if (!fullPlan) {
      if (frame.fullReveal) {
        const b = floorBounds(frame.floor);
        const next = pushReveal(this.stamps, frame.floor, b.x + b.width / 2, b.y + b.height / 2, Math.hypot(b.width, b.height));
        if (next !== this.stamps) { this.stamps = next; this.dirty = true; }
      } else if (frame.radius > 0) {
        let next = pushReveal(this.stamps, frame.floor, frame.x, frame.y, frame.radius);
        for (const e of frame.extraReveal ?? []) next = pushReveal(next, frame.floor, e.x, e.y, e.r);
        if (next !== this.stamps) { this.stamps = next; this.dirty = true; }
      }
    }
    if (this.floor !== frame.floor) { this.floor = frame.floor; this.dirty = true; }
    const sil = fullPlan ? [...frame.silhouettes] : silhouettesInWindow(frame.silhouettes, frame.x, frame.y);
    const seen = new Set(sil.map((p) => p.id));
    const bearings = frame.role === 'phantom' ? [] : frame.bearings.filter((b) => !seen.has(b.id));
    const key = [
      Math.round(frame.x / 2), Math.round(frame.y / 2), frame.floor, fullPlan ? 'full' : this.stamps.length,
      bearings.map((b) => `${b.id}:${b.sector}`).join('|'),
      sil.map((p) => `${p.id}:${Math.round(p.x / 2)}:${Math.round(p.y / 2)}`).join('|'),
      Math.round((frame.facing ?? 99) * 8),
    ].join(';');
    if (this.dirty || key !== this.lastKey) this.redraw(frame, bearings, sil);
    this.lastKey = key;
  }

  private setShown(on: boolean): void {
    if (this.shown === on) return;
    this.shown = on;
    this.image?.setVisible(on);
    this.rim.setVisible(on);
    this.arrows.setVisible(on);
    this.people.setVisible(on);
    if (!on) {
      this.arrows.clear();
      this.people.clear();
    }
  }

  private texture(): Phaser.Textures.CanvasTexture | null {
    if (!this.scene.textures.exists(TEX)) {
      const created = this.scene.textures.createCanvas(TEX, PX, PX);
      if (!created) return null;
    }
    const tex = this.scene.textures.get(TEX);
    return tex instanceof Phaser.Textures.CanvasTexture ? tex : null;
  }

  private redraw(frame: MinimapFrame, bearings: MinimapFrame['bearings'], sil: ReturnType<typeof silhouettesInWindow>): void {
    const box = minimapBox(currentShellLayout(this.scene));
    const tex = this.texture();
    if (!tex) return;
    const ctx = tex.getContext();
    const fullPlan = minimapShowsFullPlan(frame.role);
    const b = floorBounds(frame.floor);
    // Phantom: fit the whole floor in the circle. Players: a cropped, fogged window.
    const side = PX * Math.SQRT1_2;
    const margin = (PX - side) / 2;
    const fitScale = side / Math.max(b.width, b.height);
    const ox = margin + (side - b.width * fitScale) / 2;
    const oy = margin + (side - b.height * fitScale) / 2;
    const to = fullPlan
      ? (wx: number, wy: number) => ({ x: ox + (wx - b.x) * fitScale, y: oy + (wy - b.y) * fitScale })
      : (wx: number, wy: number) => windowToMinimap(wx, wy, frame.x, frame.y, PX);
    const k = fullPlan ? fitScale : PX / MINIMAP_WINDOW;
    ctx.clearRect(0, 0, PX, PX);
    ctx.save();
    ctx.beginPath();
    ctx.arc(PX / 2, PX / 2, PX / 2 - 1, 0, Math.PI * 2);
    ctx.clip();
    ctx.fillStyle = fullPlan ? '#1c2d33' : '#080c12';
    ctx.fillRect(0, 0, PX, PX);
    if (!fullPlan) {
      // Revealed floor: every spot this player's light has touched.
      const reveal = new Path2D();
      for (const s of this.stamps) {
        if (s.floor !== frame.floor) continue;
        const c = to(s.x, s.y);
        reveal.moveTo(c.x + s.r * k, c.y);
        reveal.arc(c.x, c.y, Math.max(1, s.r * k), 0, Math.PI * 2);
      }
      ctx.fillStyle = '#1c2d33';
      ctx.fill(reveal);
      ctx.save();
      ctx.clip(reveal);
    }
    ctx.fillStyle = '#c5d4dc';
    const walls = fullPlan ? allMinimapWalls(frame.floor) : minimapWalls(frame.floor, frame.x, frame.y);
    for (const w of walls) {
      const p = to(w.x, w.y);
      ctx.fillRect(p.x, p.y, Math.max(1, w.width * k), Math.max(1, w.height * k));
    }
    ctx.fillStyle = '#3e5560';
    const furn = fullPlan ? allMinimapFurniture(frame.floor) : minimapFurniture(frame.floor, frame.x, frame.y);
    for (const f of furn) {
      const p = to(f.x, f.y);
      ctx.fillRect(p.x, p.y, Math.max(1, f.width * k), Math.max(1, f.height * k));
    }
    if (!fullPlan) ctx.restore();
    if (!fullPlan && !frame.fullReveal && frame.radius > 0) {
      const c = to(frame.x, frame.y);
      ctx.fillStyle = 'rgba(130, 200, 210, 0.18)';
      ctx.beginPath();
      ctx.arc(c.x, c.y, Math.max(1, frame.radius * k), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
    tex.refresh();
    if (!this.image) {
      this.image = this.scene.add.image(box.x, box.y, TEX).setOrigin(0, 0).setDepth(850);
    }
    this.image.setPosition(box.x, box.y).setDisplaySize(box.w, box.h).setVisible(true);

    const cx = box.x + box.w / 2;
    const cy = box.y + box.h / 2;
    const radius = box.w / 2;
    this.rim.clear();
    this.rim.lineStyle(Math.max(2, box.w * 0.035), 0x6a8494, 1);
    this.rim.strokeCircle(cx, cy, radius - 1);

    this.arrows.clear();
    const used = new Map<number, number>();
    for (const arrow of bearings) {
      if (!Number.isInteger(arrow.sector) || arrow.sector < 0 || arrow.sector >= BEARING_SECTORS) continue;
      const n = used.get(arrow.sector) ?? 0;
      used.set(arrow.sector, n + 1);
      const ang = ((arrow.sector + n * 0.22) / BEARING_SECTORS) * Math.PI * 2;
      const r2 = radius * 0.94;
      const r1 = radius * 0.74;
      const spread = 0.3;
      this.arrows.fillStyle(arrow.tint, 1);
      this.arrows.fillTriangle(
        cx + Math.cos(ang) * r2, cy + Math.sin(ang) * r2,
        cx + Math.cos(ang + spread) * r1, cy + Math.sin(ang + spread) * r1,
        cx + Math.cos(ang - spread) * r1, cy + Math.sin(ang - spread) * r1,
      );
    }

    // Hooded silhouettes. You are larger, pale, with a facing wedge. Teammates
    // are smaller and wear their colour, so they stay distinct.
    this.people.clear();
    const unit = box.w / 20;
    const hood = (x: number, y: number, tint: number, self: boolean) => {
      const u = unit * (self ? 1 : 0.78);
      const g = this.people;
      // Soft glow, stronger on yourself.
      g.fillStyle(tint, self ? 0.32 : 0.2);
      g.fillCircle(x, y - u * 0.2, u * (self ? 2.45 : 2.05));
      const outline = (scale: number, color: number) => {
        const r = u * 1.08 * scale;
        g.fillStyle(color, 1);
        g.fillCircle(x, y - u * 1.05, r);
        // Hood point.
        g.fillTriangle(
          x, y - u * 2.25 * scale,
          x - u * 0.95 * scale, y - u * 1.15 * scale,
          x + u * 0.95 * scale, y - u * 1.15 * scale,
        );
        g.fillRoundedRect(
          x - u * 1.35 * scale, y - u * 0.15 * scale,
          u * 2.7 * scale, u * 2.2 * scale, u * 0.95 * scale,
        );
      };
      outline(1, 0x071018);
      outline(0.78, tint);
      if (!self) {
        // Colour ring so a teammate is not mistaken for you.
        g.lineStyle(Math.max(1.5, u * 0.22), tint, 1);
        g.strokeCircle(x, y - u * 0.35, u * 2.05);
        g.lineStyle(1, 0x071018, 0);
      }
    };
    const wedge = (x: number, y: number, ang: number, tint: number) => {
      const u = unit;
      const dist = u * 2.55;
      const spread = 0.55;
      const tipX = x + Math.cos(ang) * dist;
      const tipY = y + Math.sin(ang) * dist;
      const b1x = x + Math.cos(ang + spread) * u * 0.95;
      const b1y = y + Math.sin(ang + spread) * u * 0.95;
      const b2x = x + Math.cos(ang - spread) * u * 0.95;
      const b2y = y + Math.sin(ang - spread) * u * 0.95;
      this.people.fillStyle(0x071018, 1);
      this.people.fillTriangle(
        tipX + Math.cos(ang) * u * 0.2, tipY + Math.sin(ang) * u * 0.2,
        b1x, b1y, b2x, b2y,
      );
      this.people.fillStyle(tint, 1);
      this.people.fillTriangle(tipX, tipY, b1x, b1y, b2x, b2y);
    };
    const k2 = box.w / MINIMAP_WINDOW;
    const at = (wx: number, wy: number) => {
      if (fullPlan) return floorToMinimap(frame.floor, wx, wy, box);
      return { x: cx + (wx - frame.x) * k2, y: cy + (wy - frame.y) * k2 };
    };
    for (const p of sil) {
      const pos = at(p.x, p.y);
      hood(pos.x, pos.y, p.tint, false);
    }
    if (fullPlan) {
      const self = at(frame.x, frame.y);
      hood(self.x, self.y, 0xe8f0f4, true);
      if (frame.facing != null) wedge(self.x, self.y, frame.facing, 0xe8f0f4);
    } else {
      hood(cx, cy, 0xe8f0f4, true);
      if (frame.facing != null) wedge(cx, cy, frame.facing, 0xe8f0f4);
    }
    this.dirty = false;
  }

  destroy(): void {
    this.image?.destroy();
    this.image = null;
    this.rim.destroy();
    this.arrows.destroy();
    this.people.destroy();
    if (this.scene.textures.exists(TEX)) this.scene.textures.remove(TEX);
  }
}
