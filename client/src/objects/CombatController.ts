/**
 * Stage 5 and 6 on the phone: Catch (Phantom), item throw and the stun gun (players),
 * the aim reticle, the caught / stunned states, and the gun slot's reload badge.
 * The server decides every outcome; this only aims, asks, and draws.
 */
import Phaser from 'phaser';
import type { GameLink, ShotPayload } from '../net/ColyseusLobbyService';
import type { PhasePayload } from '../net/protocol';
import type { RoundRole } from '../logic/roundPhase';
import type { WorldItem } from '../logic/items';
import { STUN_RANGE, THROW_RANGE, canShoot, catchButtonLit, catchRejectedMessage, castRay, reloadSecondsLeft, unitAim, type Body } from '../logic/combat';
import { hasCatchLineOfSight, losBlockers, movementBlockers } from '../logic/worldCollision';
import { sting } from '../audio/director';
import { triggerCatchVignette, triggerStunFlash } from '../fx/combatScreenFxDom';

export interface CombatHost {
  scene: Phaser.Scene;
  net(): GameLink | null;
  role(): RoundRole | null;
  phase(): PhasePayload | null;
  /** performance.now() when the phase payload arrived. */
  phaseAt(): number;
  selfId(): string | null;
  pose(): { x: number; y: number; f: number; facing: { x: number; y: number } };
  /** Other players this phone can see (drawn poses), for a local Catch hint. */
  others?(): Body[];
  held(): WorldItem | null;
  ui(): {
    setActionReady?: (r: { catch: boolean; shoot: boolean }) => void;
    setSlotBadge?: (t: string | null) => void;
    setSlotFrame?: (k: string) => void;
    showDoorMessage?: (t: string, ms?: number) => void;
  } | null;
  /** Plain Drop (a press without a drag). */
  drop(): void;
}

interface AimEvent { id: 'drop' | 'shoot'; dx: number; dy: number; dragged: boolean }

export class CombatController {
  private catchReady = false;
  private reticle: Phaser.GameObjects.Image | null = null;
  private dots: Phaser.GameObjects.Image[] = [];
  private unsubs: (() => void)[] = [];
  private keys: { c?: Phaser.Input.Keyboard.Key; t?: Phaser.Input.Keyboard.Key; g?: Phaser.Input.Keyboard.Key } = {};
  private lastBadge = '';
  private wasStunned = false;

  constructor(private host: CombatHost) {
    const s = host.scene;
    s.events.on('catch', this.onCatch, this);
    s.events.on('aim', this.onAim, this);
    s.events.on('aim-release', this.onRelease, this);
    const kb = s.input.keyboard;
    if (kb) {
      this.keys = {
        c: kb.addKey(Phaser.Input.Keyboard.KeyCodes.C),
        t: kb.addKey(Phaser.Input.Keyboard.KeyCodes.T),
        g: kb.addKey(Phaser.Input.Keyboard.KeyCodes.G),
      };
    }
    const net = host.net();
    if (net) {
      this.unsubs.push(net.onCatchReady((on) => { this.catchReady = on; }));
      this.unsubs.push(net.onCatchRejected((err) => {
        this.catchReady = false;
        this.host.ui()?.showDoorMessage?.(catchRejectedMessage(err), 2000);
      }));
      this.unsubs.push(net.onShot((shot) => this.onShot(shot)));
      this.unsubs.push(net.onCaught((id) => this.onCaught(id)));
    }
    s.events.once(Phaser.Scenes.Events.SHUTDOWN, () => this.destroy());
  }

  destroy(): void {
    const s = this.host.scene;
    s.events.off('catch', this.onCatch, this);
    s.events.off('aim', this.onAim, this);
    s.events.off('aim-release', this.onRelease, this);
    this.unsubs.forEach((u) => u());
    this.unsubs = [];
    this.hideAim();
  }

  /** Server epoch ms, estimated from the last phase payload. */
  serverNow(): number {
    const v = this.host.phase();
    if (!v) return Date.now();
    return v.serverNow + (performance.now() - this.host.phaseAt());
  }

  isOut(): boolean {
    const id = this.host.selfId();
    return !!id && !!this.host.phase()?.out?.includes(id);
  }

  isStunned(): boolean {
    const id = this.host.selfId();
    const until = this.host.phase()?.stunned?.find((s) => s.id === id)?.until ?? 0;
    return until > this.serverNow();
  }

  /** Movement is locked: caught, or a stunned Phantom. */
  frozen(): boolean { return this.isOut() || this.isStunned(); }

  private gunReadyAt(): number { return this.host.phase()?.gunReadyAt ?? 0; }

  private shootReady(): boolean {
    const held = this.host.held();
    return canShoot({
      role: this.host.role(),
      phase: this.host.phase()?.phase ?? null,
      loaded: held?.kind === 'stun_gun' && !!held.loaded,
      readyAt: this.gunReadyAt(),
      now: this.serverNow(),
      out: this.isOut(),
    });
  }

  /** Catch can be tapped throughout chase; the gold face is a separate in-range hint. */
  private catchCanAttempt(): boolean {
    return this.host.role() === 'phantom' && this.host.phase()?.phase === 'chase' && !this.isStunned();
  }

  private catchLit(): boolean {
    const p = this.host.pose();
    return catchButtonLit({
      canAttempt: this.catchCanAttempt(),
      online: !!this.host.net(),
      serverHint: this.catchReady,
      self: { id: 'self', x: p.x, y: p.y, f: p.f },
      others: this.host.others?.() ?? [],
      los: (f, ax, ay, bx, by) => hasCatchLineOfSight(ax, ay, bx, by, false, f),
    });
  }

  private catchEnabled(): boolean {
    return this.catchLit();
  }

  /** Per frame: button readiness, the gun slot, desktop keys, stun notice. */
  update(): void {
    const ui = this.host.ui();
    ui?.setActionReady?.({ catch: this.catchEnabled(), shoot: this.shootReady() });
    const held = this.host.held();
    let badge = '';
    if (held?.kind === 'stun_gun') {
      const left = reloadSecondsLeft(this.gunReadyAt(), this.serverNow());
      if (left > 0) badge = left >= 60 ? `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}` : `${left}s`;
      else if (!held.loaded) badge = 'empty';
    }
    if (badge !== this.lastBadge) { ui?.setSlotBadge?.(badge || null); this.lastBadge = badge; }
    ui?.setSlotFrame?.(held?.kind === 'stun_gun' && held.loaded ? 'ui_item_slot_gun_loaded' : 'ui_item_slot');
    const stunned = this.isStunned();
    if (stunned && !this.wasStunned) {
      ui?.showDoorMessage?.('Stunned! You cannot move or Catch.', 2500);
      sting('stun');
    }
    this.wasStunned = stunned;
    const k = this.keys;
    if (k.c && Phaser.Input.Keyboard.JustDown(k.c) && this.host.role() === 'phantom') this.onCatch();
    if (k.t && Phaser.Input.Keyboard.JustDown(k.t)) this.throwAlong(this.host.pose().facing);
    if (k.g && Phaser.Input.Keyboard.JustDown(k.g)) this.shootAlong(this.host.pose().facing);
  }

  private onCatch(): void {
    if (!this.catchCanAttempt()) return;
    this.host.net()?.sendCatch();
  }

  private canThrow(): boolean {
    const p = this.host.phase()?.phase;
    return this.host.role() === 'player' && !this.isOut() && !!this.host.held() && (p === 'search' || p === 'chase');
  }

  private aimDir(a: AimEvent): { x: number; y: number } {
    return (a.dragged ? unitAim(a.dx, a.dy) : null) ?? this.host.pose().facing;
  }

  private onAim(a: AimEvent): void {
    if (a.id === 'drop' && (!a.dragged || !this.canThrow())) { this.hideAim(); return; }
    if (a.id === 'shoot' && !this.shootReady()) { this.hideAim(); return; }
    this.showAim(this.aimDir(a), a.id === 'shoot' ? STUN_RANGE : THROW_RANGE, a.id === 'shoot');
  }

  private onRelease(a: AimEvent): void {
    this.hideAim();
    if (a.id === 'drop') {
      if (a.dragged && this.canThrow()) this.throwAlong(this.aimDir(a));
      else this.host.drop();
      return;
    }
    this.shootAlong(this.aimDir(a));
  }

  private throwAlong(dir: { x: number; y: number }): void {
    if (!this.canThrow()) return;
    this.host.net()?.sendThrow(dir.x, dir.y);
  }

  private shootAlong(dir: { x: number; y: number }): void {
    if (!this.shootReady()) return;
    this.host.net()?.sendShoot(dir.x, dir.y);
  }

  private showAim(dir: { x: number; y: number }, range: number, shot: boolean): void {
    const s = this.host.scene;
    const p = this.host.pose();
    const blockers = shot ? losBlockers(false, p.f) : movementBlockers(false, p.f);
    const end = castRay(p, dir, range, blockers, shot ? 2 : 6);
    if (!this.reticle) {
      const key = s.textures.exists('ui_aim_reticle') ? 'ui_aim_reticle' : null;
      if (!key) return;
      this.reticle = s.add.image(0, 0, key).setDepth(50).setScale(1.5);
      if (s.textures.exists('ui_aim_dot')) {
        for (let i = 0; i < 6; i++) this.dots.push(s.add.image(0, 0, 'ui_aim_dot').setDepth(49));
      }
    }
    this.reticle.setPosition(end.x, end.y).setVisible(true);
    this.dots.forEach((d, i) => {
      const t = (i + 1) / (this.dots.length + 1);
      d.setPosition(p.x + (end.x - p.x) * t, p.y + (end.y - p.y) * t).setVisible(true);
    });
  }

  private hideAim(): void {
    this.reticle?.setVisible(false);
    this.dots.forEach((d) => d.setVisible(false));
  }

  private onShot(shot: ShotPayload): void {
    const s = this.host.scene;
    const ui = this.host.ui();
    if (shot.hit) {
      sting('stun');
      triggerStunFlash();
    }
    if (shot.hit && s.textures.exists('fx_stun_hit') && shot.f === this.host.pose().f) {
      const fx = s.add.image(shot.x, shot.y, 'fx_stun_hit').setDepth(60).setScale(2);
      s.tweens.add({ targets: fx, alpha: 0, scale: 3, duration: 700, onComplete: () => fx.destroy() });
    }
    if (this.host.role() === 'player') ui?.showDoorMessage?.(shot.hit ? 'Hit! The Phantom is stunned.' : 'Missed. The bullet dropped.', 2200);
  }

  private onCaught(id: string): void {
    sting('catch');
    const ui = this.host.ui();
    const self = this.host.selfId();
    if (id === self) {
      triggerCatchVignette();
      return; // the full-screen "You were caught" covers the door banner
    }
    if (this.host.role() === 'phantom') ui?.showDoorMessage?.('Caught!', 1500);
    else ui?.showDoorMessage?.('A player was caught.', 2000);
  }
}
