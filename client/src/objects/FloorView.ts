/**
 * Draws the placeholder upper deck and living-room stairs. Toggles which container
 * is visible for the active floor (ground vs upper placeholder).
 */
import Phaser from 'phaser';
import {
  FLOOR_GROUND,
  FLOOR_UPPER,
  type FloorId,
  UPPER_DECK,
  LIVING_STAIR_OPENING,
  floorBounds,
} from '../data/houseFloors';
import { STAIR_PAD_GROUND, STAIR_PAD_UPPER } from '../logic/floorMovement';
import { upperFloorLayout, PUZZLE_STATIONS } from '../data/upperFloorLayout';
import { createComposedWalls } from '../utils/wallRenderer';
import { ensurePlaceholderArt } from './placeholderArt';

/** Floor-2 rooms reuse the approved floor tiles of a matching ground room. */
const UPPER_FLOOR_TILES: Record<string, string> = {
  bedroom2: 'floor_bedroom', store: 'floor_foyer', living2: 'floor_living', library: 'floor_dining',
};

/** Above mounted furniture in the ground container; below players (9+). Never reparented. */
const LIVING_STAIRS_DEPTH = 6;

export class FloorView {
  readonly ground: Phaser.GameObjects.Container;
  readonly upper: Phaser.GameObjects.Container;
  /** Scene-root layer so mountGroundFloorArt never buries the stairs. */
  readonly stairsLayer: Phaser.GameObjects.Container;
  private floor: FloorId = FLOOR_GROUND;
  private livingStairs: Phaser.GameObjects.GameObject[] = [];
  private wireImage: Phaser.GameObjects.Image | null = null;

  constructor(private scene: Phaser.Scene) {
    this.ground = scene.add.container(0, 0).setDepth(-3);
    this.upper = scene.add.container(0, 0).setDepth(-3).setVisible(false);
    this.stairsLayer = scene.add.container(0, 0).setDepth(LIVING_STAIRS_DEPTH);
    ensurePlaceholderArt(scene);
    this.drawUpperFloor();
  }

  host(): Phaser.GameObjects.Container {
    return this.ground;
  }

  getFloor(): FloorId {
    return this.floor;
  }

  showFloor(floor: FloorId): void {
    this.floor = floor;
    const groundOn = floor === FLOOR_GROUND;
    this.ground.setVisible(groundOn);
    this.upper.setVisible(floor === FLOOR_UPPER);
    this.stairsLayer.setVisible(groundOn);
  }

  /**
   * Living-room stairs at the old window opening. Call after mountGroundFloorArt() so
   * floor tiles and walls are not drawn on top of this placeholder.
   */
  drawLivingStairs(): void {
    if (this.livingStairs.length) return;
    const o = LIVING_STAIR_OPENING;
    const host = this.stairsLayer;
    const g = this.scene.add.graphics();
    g.fillStyle(0x3a4a54, 1);
    g.fillRect(o.x, o.y - 4, o.width, o.height + 52);
    g.fillStyle(0x243038, 1);
    g.fillRect(o.x + 6, o.y + 2, o.width - 12, o.height + 42);
    g.lineStyle(2, 0x8ab0b4, 0.9);
    for (let i = 0; i < 7; i++) {
      const y = o.y + 6 + i * 9;
      g.lineBetween(o.x + 10, y, o.x + o.width - 10, y);
    }
    g.lineStyle(3, 0x9ad0c8, 1);
    g.strokeRect(STAIR_PAD_GROUND.x, STAIR_PAD_GROUND.y, STAIR_PAD_GROUND.width, STAIR_PAD_GROUND.height);
    g.fillStyle(0x3a5a60, 0.75);
    g.fillRect(STAIR_PAD_GROUND.x, STAIR_PAD_GROUND.y, STAIR_PAD_GROUND.width, STAIR_PAD_GROUND.height);
    const label = this.scene.add.text(o.x + o.width / 2, o.y + 56, 'STAIRS', {
      fontFamily: 'system-ui, sans-serif',
      fontSize: '16px',
      fontStyle: 'bold',
      color: '#d8eef0',
      stroke: '#101820',
      strokeThickness: 4,
      align: 'center',
    }).setOrigin(0.5, 0);
    host.add([g, label]);
    this.livingStairs = [g, label];
  }

  /** Swap the wire-box placeholder once the lead is cut. The cut stays cut. */
  setWireCut(cut: boolean): void {
    if (!this.wireImage) return;
    const key = cut ? 'ph_wire_cut' : 'ph_wire';
    if (this.scene.textures.exists(key)) this.wireImage.setTexture(key);
  }

  cameraBounds(floor: FloorId = this.floor): { x: number; y: number; width: number; height: number } {
    return floorBounds(floor);
  }

  /**
   * Floor 2 art: floor tiles, composed walls, decor and blocking furniture, the
   * stairs coming up at the top of Living room 2, and Stage 4 station markers.
   * Hiding-spot art comes from HidingSpotManager (GameScene moves it in here).
   */
  private drawUpperFloor(): void {
    const sc = this.scene;
    const L = upperFloorLayout;
    const parts: Phaser.GameObjects.GameObject[] = [];
    for (const r of L.rooms) {
      const key = UPPER_FLOOR_TILES[r.id];
      parts.push(key && sc.textures.exists(key)
        ? sc.add.tileSprite(r.x, r.y, r.width, r.height, key).setOrigin(0, 0).setTileScale(2, 2).setTint(0x7e8f9c).setDepth(-2)
        : sc.add.rectangle(r.x + r.width / 2, r.y + r.height / 2, r.width, r.height, r.floorColor).setDepth(-2));
    }
    // Stairwell at the top-middle of Living room 2: the steps go down to the south.
    const p = STAIR_PAD_UPPER;
    const g = sc.add.graphics().setDepth(-1);
    g.fillStyle(0x3a4a54, 1).fillRect(p.x - 4, p.y - 2, p.width + 8, p.height + 6);
    g.fillStyle(0x1a242c, 1).fillRect(p.x + 4, p.y + 2, p.width - 8, p.height - 2);
    g.lineStyle(2, 0x8ab0b4, 0.9);
    for (let i = 0; i < 4; i++) g.lineBetween(p.x + 8, p.y + 5 + i * 6, p.x + p.width - 8, p.y + 5 + i * 6);
    g.lineStyle(2, 0x9ad0c8, 0.9).strokeRect(p.x, p.y, p.width, p.height);
    parts.push(g);
    const walls = createComposedWalls(sc, L.width, L.height, L.walls, [], [],
      { key: 'walls_composed_f2', origin: { x: UPPER_DECK.x, y: UPPER_DECK.y } });
    if (walls) {
      if ('setTint' in walls) (walls as Phaser.GameObjects.Image).setTint(0x6d7b88);
      parts.push(walls);
    }
    else for (const w of L.walls) parts.push(sc.add.rectangle(w.x + w.width / 2, w.y + w.height / 2, w.width, w.height, 0x2a3540).setDepth(-1));
    for (const f of L.furniture) {
      const key = f.texture ?? f.id;
      if (sc.textures.exists(key)) {
        parts.push(sc.add.image(f.x, f.y, key).setOrigin(0, 0).setScale(2).setDepth(f.blocking ? 0 : -1.5));
      } else {
        parts.push(sc.add.rectangle(f.x + f.width / 2, f.y + f.height / 2, f.width, f.height, 0x795548).setDepth(0));
      }
    }
    // Stage 4 placeholder: the main door's wire box on the Living room 2 west wall.
    const wire = PUZZLE_STATIONS.find((s) => s.id === 'main_door_wire');
    if (wire && sc.textures.exists('ph_wire')) {
      this.wireImage = sc.add.image(wire.x - 7, wire.y, 'ph_wire').setOrigin(0.5).setScale(2).setDepth(0.5);
      parts.push(this.wireImage);
    }
    this.upper.add(parts);
  }
}
