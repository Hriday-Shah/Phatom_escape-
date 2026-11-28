/**
 * Small circular minimap in the game screen. It is a cropped section of the
 * real floor plan (the collision walls and doors of this floor) centred on the
 * player. Only the parts this player's light has revealed are drawn. People the
 * server already allowed this phone to see are silhouettes; anyone else is, at
 * most, a bearing arrow on the rim. A Phantom gets the same map and no arrows.
 */
import Phaser from 'phaser';
import { FLOOR_GROUND, floorBounds, type FloorId } from '../data/houseFloors';
import { BEARING_SECTORS } from '../logic/interest';
import {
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
    if (frame.fullReveal) {
      const b = floorBounds(frame.floor);
      const next = pushReveal(this.stamps, frame.floor, b.x + b.width / 2, b.y + b.height / 2, Math.hypot(b.width, b.height));
      if (next !== this.stamps) { this.stamps = next; this.dirty = true; }
    } else if (frame.radius > 0) {
      const next = pushReveal(this.stamps, frame.floor, frame.x, frame.y, frame.radius);
      if (next !== this.stamps) { this.stamps = next; this.dirty = true; }
    }
    if (this.floor !== frame.floor) { this.floor = frame.floor; this.dirty = true; }
    const sil = silhouettesInWindow(frame.silhouettes, frame.x, frame.y);
    const seen = new Set(sil.map((p) => p.id));
    const bearings = frame.role === 'phantom' ? [] : frame.bearings.filter((b) => !seen.has(b.id));
    const key = [
      Math.round(frame.x / 2), Math.round(frame.y / 2), frame.floor, this.stamps.length,
      bearings.map((b) => `${b.id}:${b.sector}`).join('|'),
      sil.map((p) => `${p.id}:${Math.round(p.x / 2)}:${Math.round(p.y / 2)}`).join('|'),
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
    const to = (wx: number, wy: number) => windowToMinimap(wx, wy, frame.x, frame.y, PX);
    const k = PX / MINIMAP_WINDOW;
    ctx.clearRect(0, 0, PX, PX);
    ctx.save();
    ctx.beginPath();
    ctx.arc(PX / 2, PX / 2, PX / 2 - 1, 0, Math.PI * 2);
    ctx.clip();
    ctx.fillStyle = '#080c12';
    ctx.fillRect(0, 0, PX, PX);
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
    // Real walls and doors, only where revealed.
    ctx.save();
    ctx.clip(reveal);
    ctx.fillStyle = '#c5d4dc';
    for (const w of minimapWalls(frame.floor, frame.x, frame.y)) {
      const p = to(w.x, w.y);
      ctx.fillRect(p.x, p.y, Math.max(1, w.width * k), Math.max(1, w.height * k));
    }
    ctx.restore();
    if (!frame.fullReveal && frame.radius > 0) {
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

    // Silhouettes: a head and shoulders shape, not a dot. Self is pale, in the centre.
    this.people.clear();
    const unit = box.w / 22;
    const body = (x: number, y: number, tint: number) => {
      this.people.fillStyle(0x0b0a10, 1);
      this.people.fillCircle(x, y - unit * 1.05, unit * 0.95);
      this.people.fillRoundedRect(x - unit * 1.2, y - unit * 0.2, unit * 2.4, unit * 2.1, unit * 0.9);
      this.people.fillStyle(tint, 1);
      this.people.fillCircle(x, y - unit * 1.05, unit * 0.68);
      this.people.fillRoundedRect(x - unit * 0.92, y + unit * 0.05, unit * 1.84, unit * 1.6, unit * 0.7);
    };
    const k2 = box.w / MINIMAP_WINDOW;
    for (const p of sil) {
      body(cx + (p.x - frame.x) * k2, cy + (p.y - frame.y) * k2, p.tint);
    }
    body(cx, cy, 0xe8f0f4);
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
