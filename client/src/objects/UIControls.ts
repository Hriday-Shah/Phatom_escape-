import Phaser from 'phaser';
import { gameDpr } from '../config/display';
import { ButtonId, ShellLayout, snapToDevice } from '../ui/shellLayout';
import { THROW_DRAG_MIN } from '../logic/combat';

const ICONS: Record<Exclude<ButtonId, 'sprint'>, string> = {
  interact: 'icon_interact', drop: 'icon_drop', sneak: 'icon_sneak', shoot: 'icon_shoot',
};

type ButtonIcon = Phaser.GameObjects.Image | Phaser.GameObjects.Text;
export type PaceFace = 'ready' | 'on' | 'wait';

/**
 * The console's round buttons (btn_round + 12x12 icon at +6,+5; pressed: btn_round_pressed,
 * icon at +6,+6) and the item slot, which sits inside the game screen (top-right).
 * Sprint has no approved icon, so it uses the same round button with a ">>" mark.
 * Hit area = the whole 28*s socket (>= 56 CSS px; the button art itself is >= 48).
 */
export class UIControls {
  private scene: Phaser.Scene;
  private buttons = new Map<ButtonId, { face: Phaser.GameObjects.Image; icon: ButtonIcon; zone: Phaser.GameObjects.Zone; enabled: boolean }>();
  private itemSlot: Phaser.GameObjects.Container;
  private heldIcon: Phaser.GameObjects.GameObject | null = null;
  private layout: ShellLayout | null = null;
  /** Stage 1: Shoot exists but is disabled (no stun gun yet). Sprint starts ready for players. */
  private enabled: Record<ButtonId, boolean> = { interact: true, drop: true, sneak: true, shoot: false, sprint: true };

  constructor(scene: Phaser.Scene) {
    this.scene = scene;
    (['sprint', 'drop', 'shoot', 'sneak', 'interact'] as ButtonId[]).forEach((id) => this.createButton(id));
    this.itemSlot = scene.add.container(0, 0).setDepth(1000);
    if (scene.textures.exists('ui_item_slot')) {
      this.itemSlot.add(scene.add.image(0, 0, 'ui_item_slot').setOrigin(0, 0));
    } else {
      this.itemSlot.add([
        scene.add.rectangle(0, 0, 60, 60, 0x333333, 0.5).setOrigin(0, 0),
        scene.add.rectangle(0, 0, 60, 60).setOrigin(0, 0).setStrokeStyle(2, 0x666666, 0.8),
      ]);
    }
  }

  private createButton(id: ButtonId): void {
    const s = this.scene;
    const enabled = this.enabled[id];
    const face = s.add.image(0, 0, enabled ? 'btn_round' : 'btn_round_disabled').setOrigin(0, 0).setDepth(1000);
    const icon: ButtonIcon = id === 'sprint'
      ? s.add.text(0, 0, '>>', {
        fontFamily: 'system-ui, sans-serif', fontSize: '12px', color: '#f4f1ea', fontStyle: 'bold',
      }).setOrigin(0.5, 0.5).setDepth(1001)
      : s.add.image(0, 0, id === 'shoot' && !enabled ? 'icon_shoot_disabled' : ICONS[id]).setOrigin(0, 0).setDepth(1001);
    const zone = s.add.zone(0, 0, 1, 1).setOrigin(0, 0).setDepth(1002);
    const entry = { face, icon, zone, enabled };
    this.buttons.set(id, entry);
    zone.setInteractive();
    zone.on('pointerdown', (ptr: Phaser.Input.Pointer) => {
      if (!entry.enabled) return;
      this.setPressed(id, true);
      // Drop and Shoot aim: press, drag to aim, release (Stage 5 throw / Stage 6 shot).
      // A release without a real drag is a plain Drop / a shot along the facing.
      if (id === 'drop' || id === 'shoot') { this.beginAim(id, ptr); return; }
      s.events.emit(id);
    });
    const release = () => { if (this.aim?.id !== id) this.setPressed(id, false); };
    zone.on('pointerup', release);
    zone.on('pointerout', release);
  }

  private aim: { id: 'drop' | 'shoot'; pointerId: number; x: number; y: number; stop: () => void } | null = null;

  private beginAim(id: 'drop' | 'shoot', ptr: Phaser.Input.Pointer): void {
    this.aim?.stop();
    const s = this.scene;
    const start = { x: ptr.x, y: ptr.y };
    const vec = (p: Phaser.Input.Pointer) => ({ dx: p.x - start.x, dy: p.y - start.y });
    const move = (p: Phaser.Input.Pointer) => {
      if (!this.aim || p.id !== this.aim.pointerId) return;
      const v = vec(p);
      s.events.emit('aim', { id, ...v, dragged: Math.hypot(v.dx, v.dy) >= THROW_DRAG_MIN });
    };
    const up = (p: Phaser.Input.Pointer) => {
      if (!this.aim || p.id !== this.aim.pointerId) return;
      const v = vec(p);
      const dragged = Math.hypot(v.dx, v.dy) >= THROW_DRAG_MIN;
      this.aim.stop();
      this.setPressed(id, false);
      s.events.emit('aim-release', { id, ...v, dragged });
    };
    const stop = () => {
      s.input.off('pointermove', move);
      s.input.off('pointerup', up);
      s.input.off('pointerupoutside', up);
      this.aim = null;
    };
    s.input.on('pointermove', move);
    s.input.on('pointerup', up);
    s.input.on('pointerupoutside', up);
    this.aim = { id, pointerId: ptr.id, x: start.x, y: start.y, stop };
    s.events.emit('aim', { id, dx: 0, dy: 0, dragged: false });
  }

  private setPressed(id: ButtonId, pressed: boolean): void {
    const b = this.buttons.get(id);
    if (!b || !this.layout) return;
    const L = this.layout, s = L.s, box = L.buttons[id].button;
    if (b.enabled) b.face.setTexture(pressed ? 'btn_round_pressed' : 'btn_round');
    this.placeIcon(id, pressed, box, s);
  }

  private placeIcon(id: ButtonId, pressed: boolean, box: { x: number; y: number; w: number; h: number }, s: number): void {
    const b = this.buttons.get(id);
    if (!b) return;
    if (b.icon instanceof Phaser.GameObjects.Text) {
      b.icon.setFontSize(`${Math.max(11, Math.round(9 * s))}px`);
      b.icon.setResolution(this.layout?.dpr ?? 1);
      b.icon.setPosition(box.x + box.w / 2, box.y + box.h / 2 + (pressed ? s : 0));
      return;
    }
    b.icon.setPosition(box.x + 6 * s, box.y + (pressed ? 6 : 5) * s); // k*6/dpr: whole device px
  }

  /**
   * Sneak / sprint face. `on` is the running timer (pressed, ignores another tap).
   * `wait` is the cooldown or the other mode. `ready` accepts a tap.
   */
  public setPaceFace(id: 'sneak' | 'sprint', face: PaceFace): void {
    const b = this.buttons.get(id);
    if (!b) return;
    b.enabled = face === 'ready';
    this.enabled[id] = b.enabled;
    b.face.setTexture(face === 'wait' ? 'btn_round_disabled' : face === 'on' ? 'btn_round_pressed' : 'btn_round');
    if (b.icon instanceof Phaser.GameObjects.Text) b.icon.setAlpha(face === 'wait' ? 0.4 : 1);
    else b.icon.setAlpha(face === 'wait' ? 0.45 : 1);
    if (this.layout) this.placeIcon(id, face === 'on', this.layout.buttons[id].button, this.layout.s);
  }

  /** Centre of a button in CSS px (tests derive tap positions from this). */
  public getButtonCenter(id: ButtonId): { x: number; y: number } | null {
    const b = this.layout?.buttons[id].button;
    return b ? { x: b.x + b.w / 2, y: b.y + b.h / 2 } : null;
  }

  public resize(layout: ShellLayout): void {
    this.layout = layout;
    const s = layout.s;
    for (const [id, b] of this.buttons) {
      const r = layout.buttons[id];
      b.face.setScale(s).setPosition(r.button.x, r.button.y);
      b.icon.setScale(s);
      b.zone.setPosition(r.socket.x, r.socket.y).setSize(r.socket.w, r.socket.h);
      b.zone.input?.hitArea.setTo(0, 0, r.socket.w, r.socket.h);
      this.setPressed(id, false);
    }
    // Item slot: inside the screen, top-right (ui_item_slot is 120 px = 4x art; 2 CSS per art px).
    const scr = layout.screen;
    const size = Math.min(60, Math.floor(scr.w * 0.2), Math.floor(scr.h * 0.2));
    const m = 2 * s;
    this.itemSlot.setPosition(snapToDevice(scr.x + scr.w - m - size, layout.dpr), snapToDevice(scr.y + m, layout.dpr));
    const first = this.itemSlot.list[0] as any;
    if (first instanceof Phaser.GameObjects.Image) first.setDisplaySize(size, size);
    else this.itemSlot.setScale(size / 60);
    this.itemSlot.list.forEach((c: any) => c instanceof Phaser.GameObjects.Text && c.setResolution(gameDpr(this.scene)));
  }

  /** Item slot bounds (CSS px), so the prompt can keep clear of it. */
  public getItemSlotBounds(): Phaser.Geom.Rectangle {
    return this.itemSlot.getBounds();
  }

  /** Show a held-item icon in the slot (texture key), or clear it. */
  public setHeldItem(key: string | null): void {
    if (this.heldIcon) { this.heldIcon.destroy(); this.heldIcon = null; }
    if (!key) return;
    const size = this.itemSlotSize();
    const inset = Math.round(size * (8 / 120)); // inner 104/120 of the approved slot art
    const inner = size - inset * 2;
    if (this.scene.textures.exists(key)) {
      const img = this.scene.add.image(inset + inner / 2, inset + inner / 2, key).setDisplaySize(inner, inner);
      this.itemSlot.add(img);
      this.heldIcon = img;
    } else {
      const r = this.scene.add.rectangle(inset + inner / 2, inset + inner / 2, inner, inner, 0x5fd3e6);
      this.itemSlot.add(r);
      this.heldIcon = r;
    }
  }

  private slotBadge: Phaser.GameObjects.Text | null = null;

  /** Small text over the item slot (stun gun reload seconds), or null to clear. */
  public setSlotBadge(text: string | null): void {
    if (!text) { this.slotBadge?.setVisible(false); return; }
    const size = this.itemSlotSize();
    if (!this.slotBadge) {
      this.slotBadge = this.scene.add.text(0, 0, '', {
        fontFamily: 'system-ui, sans-serif', fontSize: '12px', color: '#f4f1ea', fontStyle: 'bold',
        backgroundColor: '#1b2a33',
      }).setOrigin(1, 1).setDepth(1003);
      this.itemSlot.add(this.slotBadge);
    }
    this.slotBadge.setResolution(gameDpr(this.scene)).setPosition(size - 2, size - 2).setText(text).setVisible(true);
    this.itemSlot.bringToTop(this.slotBadge);
  }

  /** Swap the slot frame (e.g. the loaded-gun frame). Falls back to the plain slot. */
  public setSlotFrame(key: string): void {
    const first = this.itemSlot.list[0];
    if (!(first instanceof Phaser.GameObjects.Image)) return;
    const want = this.scene.textures.exists(key) ? key : 'ui_item_slot';
    if (first.texture.key === want) return;
    const w = first.displayWidth, h = first.displayHeight;
    first.setTexture(want).setDisplaySize(w, h);
  }

  private itemSlotSize(): number {
    const L = this.layout;
    if (!L) return 60;
    const scr = L.screen;
    return Math.min(60, Math.floor(scr.w * 0.2), Math.floor(scr.h * 0.2));
  }

  public setEnabled(id: ButtonId, on: boolean): void {
    const b = this.buttons.get(id);
    if (!b) return;
    b.enabled = on;
    this.enabled[id] = on;
    if (b.face.texture) b.face.setTexture(on ? 'btn_round' : 'btn_round_disabled');
    if (id === 'shoot' && b.icon instanceof Phaser.GameObjects.Image) b.icon.setTexture(on ? 'icon_shoot' : 'icon_shoot_disabled');
    if (b.icon instanceof Phaser.GameObjects.Text) b.icon.setAlpha(on ? 1 : 0.4);
  }

  public setButtonVisible(id: ButtonId, on: boolean): void {
    const b = this.buttons.get(id);
    if (!b) return;
    b.face.setVisible(on);
    b.icon.setVisible(on);
    b.zone.setVisible(on);
    if (!on) b.zone.disableInteractive();
    else b.zone.setInteractive();
  }

  public destroy(): void {
    this.aim?.stop();
    this.buttons.forEach((b) => { b.face.destroy(); b.icon.destroy(); b.zone.destroy(); });
    this.buttons.clear();
    this.heldIcon = null;
    this.itemSlot.destroy();
  }
}

