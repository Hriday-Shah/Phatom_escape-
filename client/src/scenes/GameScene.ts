import Phaser from 'phaser';
import { Player } from '../objects/Player';
import { DEFAULT_SETTINGS, flashlightModeOn, hoodieTint, PLAYER_COLOURS, slowerPhantomOn, type LobbySettings } from '../lobby/lobby';
import { HidingSpotManager } from '../objects/HidingSpotManager';
import { NetSync } from '../net/NetSync';
import type { GameLink } from '../net/ColyseusLobbyService';
import { type PhasePayload } from '../net/protocol';
import { canMove, canOpenSpot, canSeeInside, formatPhaseClock, isWaiting, PHASE_LABEL, phaseRemainingMs, type RoundPhase, type RoundRole } from '../logic/roundPhase';
import { BEARING_SECTORS } from '../logic/interest';
import { facingAngle, minimapShowsFullPlan, type MinimapFrame } from '../logic/minimap';
import { paceButtonFace, PaceTracker, type PaceMode, type PaceTuning } from '../logic/pace';
import { darkVisionRadius, dimStrength, FLASHLIGHT_RANGE, houseIsFullyLit, survivorHouseIsLit } from '../config/lightConfig';
import { hideWaitingRoom, setWaitingAvatars, showWaitingRoom, updateWaitingClock } from '../lobby/WaitingRoom';
import { preloadAnim } from '../fx/animAssets';
import { cinematicForHideClick, cinematicForPhantomSearchEntry, cinematicForTransition, playCinematic, preloadCinematics, type CineOpts } from '../fx/cinematics';
import { setAudioMode, setFearLevel, sting } from '../audio/director';
import { queueEndJingle } from '../fx/endings';
import { approachFear, playerFearTarget, phantomFearTarget, type Point } from '../audio/fear';
import { tickHeartbeatVignette } from '../fx/combatScreenFxDom';
import { bedroomHideError } from '../logic/bedroomHide';
import { endScreenCopy } from '../logic/endScreen';
import {
  getSelectedHideSlot,
  hideEscapeResult,
  hideHideMenu,
  hidePhantomReveal,
  showChaseStartCue,
  hideChaseStartCue,
  shouldPlayChaseStartCue,
  hidePhantomHidingActions,
  hidePlacementErrorMessage,
  showEscapeResult,
  showPhantomHideControls,
  showPhantomReveal,
  updateHideMenu,
  phantomRevealText,
  configurePhantomHidingActions,
  showOpenDoorButton,
  showSpectatorBanner,
  showTakeItemButton,
} from '../ui/phantomHud';
import { BEDROOM_DOOR_MESSAGE, BEDROOM_DOOR_REACH, canPassBedroomDoor, nearBedroomDoor } from '../logic/doorAccess';
import { mainDoorBlockedMessage, nearMainDoor } from '../logic/escapePuzzle';
import type { EscapeCode } from '../logic/escapeCode';
import { Furniture, houseLayout } from '../data/houseLayout';
import { createComposedWalls } from '../utils/wallRenderer';
import { wallBodyRects, isDoorLocked } from '../data/colliders';
import { LIGHT_OCCLUDERS, LightLayer, type LightState } from '../objects/LightLayer';
import { PLAYER_BODY_RADIUS } from '../objects/Player';
import { gameDpr } from '../config/display';
import { hasDebugFlag } from '../config/debugFlags';
import { currentShellLayout, watchInsets } from '../ui/currentLayout';
import { snappedCameraZoom } from '../logic/cameraZoom';
import { onlineStartPoint } from '../logic/onlineSpawn';
import { ItemDirector } from '../items/ItemDirector';
import { FloorView } from '../objects/FloorView';
import { composeWindowRects, FLOOR_UPPER, worldPixelBounds } from '../data/houseFloors';
import { upperFloorLayout, PUZZLE_STATIONS } from '../data/upperFloorLayout';
import {
  batterySlotPoint, carSlotPoint, CAR_SLOTS, doorArtFor, DOOR_ART, emptyPuzzle, puzzleAction, puzzlePrompt,
  type PuzzleSnapshot,
} from '../logic/escapePuzzle';
import { toyCarArtKey } from '../logic/items';
import { CombatController } from '../objects/CombatController';
import { ALL_HIDING_SPOTS } from '../data/allSpots';
import type { FloorId } from '../data/houseFloors';

export { snappedCameraZoom };

export class GameScene extends Phaser.Scene {
  private player!: Player;
  private hidingSpotManager!: HidingSpotManager;
  private cursors!: Phaser.Types.Input.Keyboard.CursorKeys;
  private wasd!: {
    up: Phaser.Input.Keyboard.Key;
    down: Phaser.Input.Keyboard.Key;
    left: Phaser.Input.Keyboard.Key;
    right: Phaser.Input.Keyboard.Key;
  };
  private interactKey!: Phaser.Input.Keyboard.Key;
  private searchKey!: Phaser.Input.Keyboard.Key;
  private dropKey!: Phaser.Input.Keyboard.Key;
  private pace!: PaceTracker;
  private wallGroup!: Phaser.Physics.Arcade.StaticGroup;
  private doorGroup!: Phaser.Physics.Arcade.StaticGroup;
  private bedroomDoorBodies: Phaser.GameObjects.Rectangle[] = [];
  private mainDoorBodies: Phaser.GameObjects.Rectangle[] = [];
  private mainDoorArt: Phaser.GameObjects.Image | null = null;
  private carSlotSprites: Phaser.GameObjects.Image[] = [];
  private batterySlotSprites: Phaser.GameObjects.Image[] = [];
  private revealTimer: Phaser.Time.TimerEvent | null = null;
  private combat: CombatController | null = null;
  private uiScene!: Phaser.Scene;
  private lightLayer: LightLayer | null = null;
  /** Online only (QA reads netSync.remotePositions()). */
  public netSync: NetSync | null = null;
  /** Online phase. Offline stays null so movement and drawers are unchanged. */
  private roundRole: RoundRole | null = null;
  private roundPhaseName: RoundPhase | null = null;
  private phaseView: PhasePayload | null = null;
  private phaseAt = 0;
  private outside = false;
  private blind!: Phaser.GameObjects.Rectangle;
  private phaseUnsubs: (() => void)[] = [];
  /** Items, Game Controller mini-game and paper-code reveal. */
  public items: ItemDirector | null = null;
  private floorView!: FloorView;
  private phantomCodeSet = false;
  private wasNearLockedBedroom = false;
  private wasNearMainDoor = false;
  private wasMainDoorOpen: boolean | null = null;
  private wasBedroomPass: boolean | null = null;
  private codeChimed = false;
  /** Bearing sectors only. Never another body's x,y. */
  private bearings: [string, number][] = [];
  private lastCinePhase: string | null = null;
  /** attic-in already started from End/Skip hiding this round. */
  private atticInPlayed = false;
  private lastEndJingle: string | null = null;
  private lastCountdownSec = -1;
  private fearValue = 0;
  private fearAim = 0;
  private footstepAcc = 0;

  constructor() {
    super({ key: 'GameScene' });
  }

  create(): void {
    // warm the cinematic / ending art in idle time (never awaited)
    preloadCinematics();
    void preloadAnim('endings');
    const wb = worldPixelBounds();
    this.physics.world.setBounds(wb.x, wb.y, wb.width, wb.height);
    this.floorView = new FloorView(this);

    // Add background (dark floor covering entire world)
    // Extend beyond house bounds to prevent black strips in portrait
    const bgSize = Math.max(houseLayout.width, houseLayout.height) * 2;
    this.add.rectangle(
      houseLayout.width / 2,
      houseLayout.height / 2,
      bgSize,
      bgSize,
      0x1a1a1a
    ).setDepth(-10);

    // Create the house
    this.createRooms();
    this.createWalls();
    this.createDoors();
    this.createFurniture();
    this.createUpperFloorBodies();

    // Create player at spawn point (supports ?spawn=kitchen for dev/screenshots)
    const spawnPoint = this.onlineSpawn(this.getSpawnPoint());
    // Hoodie colour from the lobby (registry 'colour'); no lobby -> the default cyan.
    this.player = new Player(this, spawnPoint.x, spawnPoint.y, hoodieTint(this.registry.get('colour')));
    this.applyLobbyMoveRules();
    this.player.onFloorChanged((f) => this.applyHouseFloor(f));
    this.pace = new PaceTracker(paceTuning(this.registry.get('lobbySettings')));

    // Runtime guard for QA N1: the body must be a 32px circle centred on the sprite.
    const expected = PLAYER_BODY_RADIUS * 2;
    if (Math.abs(this.player.getBodyDiameter() - expected) > 0.01) {
      throw new Error(`Player body is ${this.player.getBodyDiameter()}px wide, expected ${expected}px`);
    }

    // Setup collisions
    this.physics.add.collider(this.player.getBody(), this.wallGroup);
    this.physics.add.collider(this.player.getBody(), this.doorGroup);

    // Setup camera with dynamic zoom based on screen size
    this.updateCameraZoom();
    this.cameras.main.setBounds(0, 0, houseLayout.width, houseLayout.height);
    this.cameras.main.startFollow(this.player, true, 0.25, 0.25);
    this.cameras.main.centerOn(this.player.x, this.player.y);

    // Create hiding spot manager
    this.hidingSpotManager = new HidingSpotManager(this, [...ALL_HIDING_SPOTS]);
    this.hidingSpotManager.setWallGroup(this.wallGroup);
    this.applyHouseFloor(this.player.getFloor());
    this.mountGroundFloorArt();
    this.floorView.drawLivingStairs();
    this.blind = this.add.rectangle(0, 0, 4, 4, 0x07060a).setDepth(80).setVisible(false);

    // Limited vision (before NetSync so a reconnect pose on the upper floor does not leave
    // the light visible — applyHouseFloor toggles the layer when it already exists).
    if (!hasDebugFlag('nolight') && LightLayer.available(this)) this.createLight();

    // Targeting after Arcade has synced the sprite to this frame's body position (POST_UPDATE),
    // so the highlight never lags a frame behind the player (QA R7-1 at low frame rates).
    const target = () => {
      if (this.outside) return;
      this.hidingSpotManager.update(this.player.getPosition(), this.player.getFacing());
      const station = this.puzzlePromptText();
      const override = station ?? this.items?.promptOverride();
      if (override) (this.uiScene as any)?.showHidingSpotPrompt?.(override);
      else if (!this.hidingSpotManager.highlighted()) {
        (this.uiScene as any)?.hideHidingSpotPrompt?.();
      }
      this.items?.updateFx();
    };
    this.events.on(Phaser.Scenes.Events.POST_UPDATE, target);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.events.off(Phaser.Scenes.Events.POST_UPDATE, target);
      this.phaseUnsubs.forEach((u) => u());
      hideWaitingRoom();
      hideHideMenu();
      hidePhantomHidingActions();
      hidePhantomReveal();
      hideChaseStartCue();
      hideEscapeResult();
      showOpenDoorButton(false);
      showTakeItemButton(false);
      this.items?.destroy();
      this.items = null;
    });
    this.events.once(Phaser.Scenes.Events.DESTROY, () => {
      this.items?.destroy();
      this.items = null;
    });

    // Online room: other players + spot sync. Offline (no 'net') is unchanged.
    const net = this.registry.get('net') as GameLink | null | undefined;
    if (net) {
      this.netSync = new NetSync(this, net, this.player, this.hidingSpotManager);
      const apply = (view: PhasePayload, at: number) => this.applyPhase(view, at);
      this.phaseUnsubs.push(net.onPhase(apply));
      this.phaseUnsubs.push(net.onItems(() => this.onItemsChanged()));
      this.phaseUnsubs.push(net.onHideRejected((err) => {
        updateHideMenu(this.items?.worldItems() ?? [], hidePlacementErrorMessage(err));
      }));
      this.phaseUnsubs.push(net.onMap((b) => { this.bearings = b; }));
      this.bearings = net.bearings();
      this.phaseUnsubs.push(net.onPace((view) => this.pace.applyServer(view, performance.now())));
      const stored = net.phase();
      if (stored) apply(stored.view, stored.at);
      else this.setWaiting(true);
    }

    // Setup controls
    this.setupControls();

    // Console body under the game (ShellScene renders first), HUD above it (UIScene).
    this.scene.launch('ShellScene');
    this.scene.launch('UIScene');
    this.uiScene = this.scene.get('UIScene');

    // Handle screen resize
    this.scale.on('resize', this.onResize, this);

    // Handle interact (USE), drop, sneak, and sprint
    this.events.on('interact', this.onInteract, this);
    this.events.on('drop', this.onDrop, this);
    this.events.on('sneak', this.onSneak, this);
    this.events.on('sprint', this.onSprint, this);
    this.events.on('flashlight', this.onFlashlight, this);
    this.combat = new CombatController({
      scene: this,
      net: () => (this.registry.get('net') as GameLink | null | undefined) ?? null,
      role: () => this.roundRole,
      phase: () => this.phaseView,
      phaseAt: () => this.phaseAt,
      selfId: () => (this.registry.get('net') as GameLink | null | undefined)?.selfId ?? null,
      pose: () => ({ x: this.player.x, y: this.player.y, f: this.player.getFloor(), facing: this.player.getFacing() }),
      others: () => this.netSync?.remoteBodies() ?? [],
      held: () => {
        const self = (this.registry.get('net') as GameLink | null | undefined)?.selfId;
        return (self && this.items?.worldItems().find((i) => i.heldBy === self)) || null;
      },
      ui: () => this.uiScene as any,
      drop: () => this.onDrop(),
    });

    // Items / mini-game (after UIScene exists so the slot and overlay can be placed).
    this.items = new ItemDirector(this as any);
    this.time.delayedCall(0, () => { this.items?.attach(net ?? null); this.items?.place(); this.onItemsChanged(); });

    // Reconcile floor-dependent layers (light, spots) after online snap poses.
    this.applyHouseFloor(this.player.getFloor());
    if (this.outside) this.fitOutside();
    // launch() has not run UIScene.create yet, so the phase line waits for its text.
    // Phase may already have been applied above, before these scenes existed.
    // Re-apply the HUD so the Phantom doesn't keep the player Light button / labels.
    this.uiScene.events.once(Phaser.Scenes.Events.CREATE, () => {
      this.refreshPhaseHud();
      this.syncPhantomButtons();
      this.syncLightRadius();
      this.syncHideMenu();
    });

    // Reposition on safe area changes
    watchInsets(this, () => this.onResize());
  }

  /**
   * Light radius in world px: half the fx_light_mask worldSize (416 -> 208), which is 6.5 tiles
   * (tile = manifest tileSize 16 art px x artPxPerWorldUnits 2 = 32 world px).
   */
  static lightRadius(manifest: any): number {
    const mask = manifest?.assets?.find((a: any) => a.key === LightLayer.MASK_KEY);
    if (mask?.worldSize) return mask.worldSize[0] / 2;
    return 6.5 * (manifest?.tileSize ?? 16) * (manifest?.artPxPerWorldUnits ?? 2);
  }

  private createLight(): void {
    const debugUnlock = hasDebugFlag('unlock');
    const U = upperFloorLayout;
    // Both floors share one darkness layer: floor 2 has its own world rect.
    const wallsAndDoors = [
      ...houseLayout.walls,
      ...houseLayout.doors.filter((d) => isDoorLocked(d.id, d.locked, debugUnlock)),
      ...U.walls,
    ];
    const furniture = LIGHT_OCCLUDERS === 'furniture' ? [
      ...houseLayout.hidingSpots,
      ...houseLayout.furniture.filter((f) => f.blocking),
      ...U.hidingSpots,
      ...U.furniture.filter((f) => f.blocking),
    ] : [];
    this.lightLayer = new LightLayer(this, darkVisionRadius(this.roundRole), wallsAndDoors, furniture);
    // After Arcade has synced the body to the sprite (POST_UPDATE), so the light never lags.
    const sync = () => {
      if (!this.lightLayer) return;
      this.applyLobbyMoveRules();
      const modeOn = this.flashlightModeOn();
      if (houseIsFullyLit(this.roundRole, this.roundPhaseName, modeOn)) {
        this.lightLayer.setVisible(false);
      } else {
        this.lightLayer.setVisible(true);
        this.lightLayer.setLights(this.lightState());
        this.lightLayer.update(this.player.x, this.player.y);
      }
      const ui = this.uiScene as { setFlashlight?: (on: boolean, show?: boolean) => void } | undefined;
      const waiting = !!(this.roundRole && this.roundPhaseName && isWaiting(this.roundRole, this.roundPhaseName));
      ui?.setFlashlight?.(this.player.flashlight, this.roundRole !== 'phantom' && !waiting && modeOn);
    };
    this.events.on(Phaser.Scenes.Events.POST_UPDATE, sync);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.events.off(Phaser.Scenes.Events.POST_UPDATE, sync);
      this.lightLayer?.destroy();
      this.lightLayer = null;
    });
    this.lightLayer.setLights(this.lightState());
    this.lightLayer.update(this.player.x, this.player.y, true);
  }

  /**
   * No ambient light. A dim silhouette circle (wider dark vision for the Phantom),
   * this player's flashlight when it is on, and the lit flashlights of people this
   * phone has a pose for (the server's interest filter decides who that is).
   */
  private lightState(): LightState {
    const role = this.roundRole;
    const own = this.player.flashlightOn()
      ? { x: this.player.x, y: this.player.y, deg: this.player.facingDegrees() }
      : null;
    return {
      dimRadius: darkVisionRadius(role),
      dimStrength: dimStrength(role),
      own,
      others: this.netSync?.remoteBeams() ?? [],
    };
  }

  /** Flashlight button (players only, and only when Flashlight mode is on). */
  private onFlashlight(): void {
    if (this.roundRole === 'phantom' || !this.flashlightModeOn()) return;
    this.player.flashlight = !this.player.flashlight;
    const ui = this.uiScene as { setFlashlight?: (on: boolean) => void } | undefined;
    ui?.setFlashlight?.(this.player.flashlight);
    sting(this.player.flashlight ? 'flashlight-on' : 'flashlight-off');
  }

  /** Ground-floor art lives in the floor container; upper placeholder in its own container. */
  private mountGroundFloorArt(): void {
    const host = this.floorView.host();
    for (const child of [...this.children.list]) {
      if (!(child instanceof Phaser.GameObjects.GameObject)) continue;
      if (child === host || child === this.floorView.upper || child === this.floorView.stairsLayer) continue;
      // Floor-2 hiding-spot art belongs to the upper container.
      if ((child as Phaser.GameObjects.GameObject).getData?.('floor') === FLOOR_UPPER) {
        this.floorView.upper.add(child);
        continue;
      }
      const depth = (child as unknown as { depth?: number }).depth;
      if (depth != null && depth >= 9) continue;
      if (depth != null && depth <= -10) continue;
      host.add(child);
    }
  }

  /** Floor the camera last showed (a change plays the stairs transition). */
  private shownFloor: FloorId | null = null;

  private applyHouseFloor(floor: FloorId): void {
    const changed = this.shownFloor !== null && this.shownFloor !== floor;
    this.shownFloor = floor;
    this.floorView.showFloor(floor);
    const b = this.floorView.cameraBounds(floor);
    this.physics.world.setBounds(b.x, b.y, b.width, b.height);
    const cam = this.cameras.main;
    cam.setBounds(b.x, b.y, b.width, b.height);
    if (changed) {
      // Stairs (item 7): cut to the new floor under a short fade from black, centred on
      // the landing, instead of the follow camera sweeping across the world.
      cam.centerOn(this.player.x, this.player.y);
      cam.resetFX();
      cam.fadeIn(GameScene.STAIRS_FADE_MS, 0, 0, 0);
      this.lightLayer?.update(this.player.x, this.player.y, true);
    }
    this.hidingSpotManager.setActiveFloor(floor);
    this.syncLightRadius();
  }

  private updateCameraZoom(): void {
    // The game display is the console's screen rect (ui/shellLayout.ts): the camera viewport,
    // in DEVICE px (CSS x render DPR), rounded to whole device px.
    const dpr = gameDpr(this);
    const scr = currentShellLayout(this).screen;
    const cam = this.cameras.main;
    cam.setViewport(Math.round(scr.x * dpr), Math.round(scr.y * dpr), Math.round(scr.w * dpr), Math.round(scr.h * dpr));
    if (this.outside) {
      this.fitOutside();
      return;
    }
    // Close-up camera: about 280 world units on the screen's short side (roughly one room),
    // snapped so every art pixel covers the same whole number of device pixels.
    cam.setZoom(snappedCameraZoom(Math.min(cam.width, cam.height)));

    // Recenter on player if it exists
    if (this.player) {
      cam.centerOn(this.player.x, this.player.y);
    }
  }

  /** Phantom search: the whole ground floor, covered, so a drawer ripple can land anywhere. */
  private fitOutside(): void {
    const cam = this.cameras.main;
    cam.setBounds(0, 0, houseLayout.width, houseLayout.height);
    const zoom = Math.min(cam.width / houseLayout.width, cam.height / houseLayout.height) * 0.92;
    cam.setZoom(Math.max(0.05, zoom));
    cam.centerOn(houseLayout.width / 2, houseLayout.height / 2);
    this.blind.setPosition(houseLayout.width / 2, houseLayout.height / 2);
    this.blind.setSize(houseLayout.width + 80, houseLayout.height + 80);
  }

  private applyPhase(view: PhasePayload, at: number): void {
    this.phaseView = view;
    this.phaseAt = at;
    const role = view.roles.find((r) => r.id === (this.registry.get('net') as GameLink).selfId)?.role ?? 'player';
    this.roundRole = role;
    this.roundPhaseName = view.phase;
    this.applyLobbyMoveRules();
    this.player.setRole(role);
    const entry = view.entries?.find((e) => e.id === (this.registry.get('net') as GameLink).selfId);
    if (entry) this.player.place(entry.x, entry.y, (entry.f ?? 0) as FloorId);
    const waiting = isWaiting(role, view.phase);
    const phantomSearch = role === 'phantom' && view.phase === 'search';
    const prevPhase = this.lastCinePhase;
    let cine = cinematicForTransition(prevPhase, view.phase, role);
    this.lastCinePhase = view.phase;
    if (view.phase === 'hiding' && prevPhase !== 'hiding' && prevPhase !== null) {
      this.wasMainDoorOpen = null;
      this.wasBedroomPass = null;
      this.codeChimed = false;
      this.atticInPlayed = false;
    }
    // First payload of a new match (prev still null) should also reset the flag.
    if (view.phase === 'hiding' && prevPhase !== 'hiding') this.atticInPlayed = false;
    // forceSearch / no click: only when we were already in hiding, not on a mid-search reload.
    if (!cine && role === 'phantom' && view.phase === 'search' && prevPhase === 'hiding') {
      cine = cinematicForPhantomSearchEntry(this.atticInPlayed);
    }
    if (cine) {
      // Fire-and-forget: never await, so server clocks are not held.
      // its spec-timed cues (phase, door-open, chime...) live in CINE_CUES
      void playCinematic(cine, this.cineOpts(role));
    }
    // Chase start: the cue (sting + flash + banner) for every role; the Phantom also gets
    // attic-out, whose own phase lands when the camera reaches the main floor (2200 ms).
    if (shouldPlayChaseStartCue(prevPhase, view.phase)) showChaseStartCue();
    else if (view.phase !== 'chase') hideChaseStartCue();
    if (cine === 'attic-in') this.atticInPlayed = true;
    // door-game creaks on its own beat and switches to game audio at its end (also on skip)
    if ((view.phase === 'search' || view.phase === 'chase' || view.phase === 'hiding') && cine !== 'door-game') setAudioMode('game');
    if (phantomSearch) this.setWaiting(true, 'phantom-search');
    else this.setWaiting(waiting);
    const blind = !waiting && !phantomSearch && role === 'phantom' && !canSeeInside(role, view.phase);
    this.setOutside(blind);
    const open = !waiting && (!this.roundPhaseName || !this.roundRole || canOpenSpot(this.roundRole, this.roundPhaseName));
    this.hidingSpotManager.setInputEnabled(!blind && !waiting && open);
    this.hidingSpotManager.autoPickup = !(role === 'phantom' && view.phase === 'hiding');
    this.syncDoorAccess();
    this.syncEscapeScreen();
    this.syncLightRadius();
    this.syncRevealBanner();
    this.syncHideMenu();
    if (this.phaseView?.codeSet) this.phantomCodeSet = true;
    this.syncPhantomButtons();
    this.syncPublishedCode();
    this.refreshPhaseHud();
  }

  private syncPhantomButtons(): void {
    (this.uiScene as { applyPhantomButtons?: (role: 'player' | 'phantom' | null, phase: string | null) => void })
      ?.applyPhantomButtons?.(this.roundRole, this.roundPhaseName);
  }

  private syncPublishedCode(): void {
    const code = this.phaseView?.code;
    if (this.phaseView?.codePublic && code) {
      this.items?.revealSharedCode?.(code as unknown as EscapeCode);
      if (!this.codeChimed) {
        this.codeChimed = true;
        sting('code');
      }
    }
  }

  private onItemsChanged(): void {
    this.syncDoorAccess();
    this.syncHideMenu();
  }

  private syncDoorAccess(): void {
    const debugUnlock = hasDebugFlag('unlock');
    const unlocked = !!this.phaseView?.bedroomUnlocked;
    const pass = canPassBedroomDoor(this.roundRole, unlocked, debugUnlock);
    this.player.setPassBedroom(pass);
    this.setBedroomDoorSolid(!pass);
    const doorOpen = !!this.phaseView?.puzzle?.doorOpen;
    this.player.setPassMain(doorOpen);
    this.setMainDoorSolid(!doorOpen);
    this.syncPuzzleArt();
    // Real door use (not the cinematic). Skip the first snapshot so a join does not bang.
    if (this.wasMainDoorOpen !== null && this.wasMainDoorOpen !== doorOpen) {
      sting(doorOpen ? 'door-open' : 'door-close');
    }
    this.wasMainDoorOpen = doorOpen;
    if (this.wasBedroomPass !== null && this.wasBedroomPass !== pass) {
      sting(pass ? 'door-open' : 'door-close');
    }
    this.wasBedroomPass = pass;
  }

  private setMainDoorSolid(solid: boolean): void {
    for (const body of this.mainDoorBodies) {
      const phys = body.body as Phaser.Physics.Arcade.StaticBody | undefined;
      if (phys) phys.enable = solid;
      if ((body as any).doorData) (body as any).doorData.locked = solid;
    }
  }

  private puzzleNow(): PuzzleSnapshot {
    return this.phaseView?.puzzle ?? emptyPuzzle();
  }

  private heldItem(): { kind: string; variant?: string } | null {
    const net = this.registry.get('net') as GameLink | null | undefined;
    const self = net?.selfId;
    if (!self) return null;
    const held = this.items?.worldItems().find((item) => item.heldBy === self);
    return held ? { kind: held.kind, variant: held.variant } : null;
  }

  private currentPuzzleOp() {
    if (!this.player || !this.roundRole || !this.roundPhaseName) return null;
    return puzzleAction({
      pose: { x: this.player.x, y: this.player.y, f: this.player.getFloor() },
      role: this.roundRole,
      phase: this.roundPhaseName,
      held: this.heldItem(),
      puzzle: this.puzzleNow(),
    });
  }

  private puzzlePromptText(): string | null {
    const touch = typeof navigator !== 'undefined' && navigator.maxTouchPoints > 0;
    return puzzlePrompt(this.currentPuzzleOp(), touch);
  }

  private tryPuzzleAction(): boolean {
    const op = this.currentPuzzleOp();
    const net = this.registry.get('net') as GameLink | null | undefined;
    if (!op || !net) return false;
    if (op.action === 'cut-wire') net.sendCutWire();
    else if (op.action === 'battery') net.sendBattery(op.op, op.slot);
    else if (op.action === 'car') net.sendCar(op.op, op.slot);
    else net.sendWalkOut();
    if (op.action !== 'walk-out') sting('puzzle');
    return true;
  }

  private syncPuzzleArt(): void {
    const puzzle = this.puzzleNow();
    const key = DOOR_ART[doorArtFor(puzzle)];
    if (this.mainDoorArt && this.textures.exists(key)) this.mainDoorArt.setTexture(key);
    this.floorView.setWireCut(puzzle.wireCut);
    puzzle.cars.forEach((colour, i) => {
      const spr = this.carSlotSprites[i];
      if (!spr) return;
      const art = colour ? toyCarArtKey(colour) : 'ph_car_slot';
      if (this.textures.exists(art)) spr.setTexture(art).setVisible(true);
      else spr.setVisible(false);
    });
    puzzle.batteries.forEach((id, i) => {
      this.batterySlotSprites[i]?.setVisible(!!id);
    });
  }

  private syncEscapeScreen(): void {
    const view = this.phaseView;
    if (view && view.phase !== 'ended' && this.combat?.isOut()) {
      hideEscapeResult();
      showSpectatorBanner(true);
      return;
    }
    showSpectatorBanner(false);
    if (!view || view.phase !== 'ended') {
      hideEscapeResult();
      return;
    }
    const net = this.registry.get('net') as GameLink | null | undefined;
    const copy = endScreenCopy(view, net?.players() ?? [], net?.selfId);
    const roles = new Map((view.roles ?? []).map((r) => [r.id, r.role]));
    const roster = (net?.players() ?? []).map((p) => ({ id: p.id, colour: p.colour, role: roles.get(p.id) }));
    // Fire-and-forget: the end animation must not block timers, rejoin, or this sync.
    showEscapeResult(copy.title, copy.summary, view.result, roster, net?.selfId, view.winnerId);
    if (this.lastEndJingle !== view.result) {
      this.lastEndJingle = view.result ?? 'ended';
      queueEndJingle(view.result); // lands on the doors (slam 760 / open 180), endings.md
    }
  }


  /** Caught players watch whoever is still in the house. */
  private syncSpectatorCam(): void {
    if (!this.combat?.isOut() || this.roundPhaseName === 'ended' || this.roundPhaseName === 'hiding') return;
    const net = this.registry.get('net') as GameLink | null | undefined;
    const self = net?.selfId;
    const poses = net?.knownPoses() ?? [];
    const other = poses.find((row) => row[0] !== self);
    if (!other) return;
    const x = other[1], y = other[2], f = (other[5] ?? 0) as FloorId;
    if (this.shownFloor !== f) this.applyHouseFloor(f);
    this.cameras.main.stopFollow();
    this.cameras.main.centerOn(x, y);
  }

  private setBedroomDoorSolid(solid: boolean): void {
    for (const body of this.bedroomDoorBodies) {
      const phys = body.body as Phaser.Physics.Arcade.StaticBody | undefined;
      if (phys) phys.enable = solid;
      if ((body as any).doorData) (body as any).doorData.locked = solid;
    }
  }

  private lobbySettings(): Partial<LobbySettings> | null {
    return (this.registry.get('lobbySettings') as Partial<LobbySettings> | null | undefined) ?? null;
  }

  private flashlightModeOn(): boolean {
    return flashlightModeOn(this.lobbySettings());
  }

  /** Keep predicted speed and the flashlight switch in line with the host settings. */
  private applyLobbyMoveRules(): void {
    if (!this.player) return;
    this.player.allowFlashlight = this.flashlightModeOn();
    this.player.setMoveContext(this.roundPhaseName, slowerPhantomOn(this.lobbySettings()));
  }

  private syncLightRadius(): void {
    this.applyLobbyMoveRules();
    const litHouse = houseIsFullyLit(this.roundRole, this.roundPhaseName, this.flashlightModeOn());
    this.lightLayer?.setVisible(!litHouse);
    if (!litHouse) {
      this.lightLayer?.setLights(this.lightState());
      if (this.player) this.lightLayer?.update(this.player.x, this.player.y, true);
    }
    const ui = this.uiScene as { setFlashlight?: (on: boolean, show?: boolean) => void } | undefined;
    const waiting = !!(this.roundRole && this.roundPhaseName && isWaiting(this.roundRole, this.roundPhaseName));
    ui?.setFlashlight?.(this.player.flashlight, this.roundRole !== 'phantom' && !waiting && this.flashlightModeOn());
  }

  private syncRevealBanner(): void {
    const net = this.registry.get('net') as GameLink | null | undefined;
    const show = !!net && this.roundPhaseName === 'search' && this.roundRole === 'player';
    if (!show) {
      this.revealTimer?.remove(false);
      this.revealTimer = null;
      hidePhantomReveal();
      return;
    }
    const text = phantomRevealText(this.phaseView?.roles ?? [], net.players());
    showPhantomReveal(text);
    this.revealTimer?.remove(false);
    this.revealTimer = this.time.delayedCall(6000, () => hidePhantomReveal());
  }

  private syncHideMenu(): void {
    const net = this.registry.get('net') as GameLink | null | undefined;
    if (!net || this.roundRole !== 'phantom' || this.roundPhaseName !== 'hiding') {
      hideHideMenu();
      hidePhantomHidingActions();
      return;
    }
    const items = this.items?.worldItems() ?? [];
    showPhantomHideControls(items);
    configurePhantomHidingActions({
      items,
      codeSet: this.phantomCodeSet || !!this.phaseView?.codeSet,
      onEnd: () => { this.playAtticInFromHideClick(); net.sendEndHiding(); },
      onSetCode: (code) => { net.sendSetPaperCode(code); this.phantomCodeSet = true; this.syncHideMenu(); },
    });
  }

  /** Art-only cinematic options: the viewer's role and the non-Phantom lobby colours (no game state). */
  private cineOpts(role: 'player' | 'phantom'): CineOpts {
    const net = this.registry.get('net') as GameLink | null | undefined;
    const phantoms = new Set((this.phaseView?.roles ?? []).filter((r) => r.role === 'phantom').map((r) => r.id));
    const avatars = (net?.players() ?? [])
      .filter((p) => !phantoms.has(p.id))
      .map((p) => PLAYER_COLOURS.find((c) => c.id === p.colour)?.hex ?? PLAYER_COLOURS[0].hex);
    return { role, avatars };
  }

  /** Fire-and-forget attic-in on End hiding or Skip hiding. Same helper for both paths. */
  private playAtticInFromHideClick(): void {
    const kind = cinematicForHideClick(this.roundRole ?? 'player', this.roundPhaseName ?? '');
    if (!kind) return;
    this.atticInPlayed = true;
    void playCinematic(kind, this.cineOpts(this.roundRole ?? 'player')); // phase at 0 is its cue
  }

  private tryPhantomHide(): boolean {
    const net = this.registry.get('net') as GameLink | null | undefined;
    if (!net || this.roundRole !== 'phantom' || this.roundPhaseName !== 'hiding') return false;
    const slot = getSelectedHideSlot();
    if (!slot) {
      updateHideMenu(this.items?.worldItems() ?? [], 'Choose an item from the menu, then select a hiding spot.');
      return false;
    }
    const spot = this.hidingSpotManager.highlighted();
    if (!spot) {
      updateHideMenu(this.items?.worldItems() ?? [], 'Stand at an empty hiding spot.');
      return false;
    }
    const items = this.items?.worldItems() ?? [];
    if (items.some((i) => i.spotId === spot.data.id)) {
      updateHideMenu(items, 'This spot already holds an item.');
      return false;
    }
    const bedroomErr = bedroomHideError(slot.kind, spot.data.id, items);
    if (bedroomErr) {
      updateHideMenu(items, bedroomErr);
      return false;
    }
    net.sendHideItem(slot.kind, spot.data.id, slot.variant);
    this.hidingSpotManager.setOpen(spot.data.id, true);
    return true;
  }

  private setWaiting(on: boolean, kind: 'players-hiding' | 'phantom-search' = 'players-hiding'): void {
    if (on) {
      this.cameras.main.stopFollow();
      const net = this.registry.get('net') as GameLink | null | undefined;
      const who = net ? phantomRevealText(this.phaseView?.roles ?? [], net.players()) : '';
      const untimed = !!(kind === 'players-hiding' && this.phaseView?.untimedHiding);
      const remain = this.phaseView
        ? phaseRemainingMs(this.phaseView.endsAt, this.phaseView.serverNow, this.phaseAt, performance.now())
        : null;
      setWaitingAvatars(this.cineOpts('player').avatars ?? []);
      showWaitingRoom(this.waitingClockText(), who, untimed, kind, untimed ? null : remain);
      (this.uiScene as { hideHidingSpotPrompt?: () => void })?.hideHidingSpotPrompt?.();
    } else {
      hideWaitingRoom();
      if (this.player && !this.outside) {
        this.applyHouseFloor(this.player.getFloor());
        this.updateCameraZoom();
        this.cameras.main.startFollow(this.player, true, 0.25, 0.25);
      }
    }
  }

  private waitingClockText(): string {
    if (!this.phaseView) return '0:00';
    const ms = phaseRemainingMs(this.phaseView.endsAt, this.phaseView.serverNow, this.phaseAt, performance.now());
    return formatPhaseClock(ms);
  }

  private setOutside(on: boolean): void {
    this.outside = on;
    this.blind.setVisible(on);
    if (on) {
      this.cameras.main.stopFollow();
      this.fitOutside();
      (this.uiScene as { hideHidingSpotPrompt?: () => void })?.hideHidingSpotPrompt?.();
    } else if (this.player) {
      this.applyHouseFloor(this.player.getFloor());
      this.updateCameraZoom();
      this.cameras.main.startFollow(this.player, true, 0.25, 0.25);
    }
  }


  private refreshPhaseHud(): void {
    const ui = this.uiScene as { setPhaseLine?: (text: string) => void } | undefined;
    if (!ui?.setPhaseLine || !this.phaseView || !this.roundRole || !this.roundPhaseName) return;
    if (this.roundPhaseName === 'ended') {
      // The end card is the only result UI; hide the playfield phase line so it
      // does not show faintly behind the card.
      ui.setPhaseLine('');
      return;
    }
    const who = this.roundRole === 'phantom' ? 'Phantom' : 'Player';
    const outside = this.outside ? '\nYou are outside the house.' : '';
    const untimed = !!this.phaseView.untimedHiding;
    const remain = phaseRemainingMs(this.phaseView.endsAt, this.phaseView.serverNow, this.phaseAt, performance.now());
    const clock = untimed ? '' : formatPhaseClock(remain);
    ui.setPhaseLine(`${who} · ${PHASE_LABEL[this.roundPhaseName]}${clock ? '  ' + clock : ''}${outside}`);
    if (isWaiting(this.roundRole, this.roundPhaseName) || (this.roundRole === 'phantom' && this.roundPhaseName === 'search')) {
      updateWaitingClock(clock, untimed ? null : remain);
    }
    const sec = Math.ceil(remain / 1000);
    if (!untimed && sec > 0 && sec <= 10 && sec !== this.lastCountdownSec) {
      this.lastCountdownSec = sec;
      sting('countdown');
    }
  }

  private createRooms(): void {
    houseLayout.rooms.forEach(room => {
      // Map room IDs to floor texture keys (floor_<room.id>)
      const floorKey = `floor_${room.id}`;
      
      if (this.textures.exists(floorKey)) {
        // Use tiled floor art (16x16 art px tiles)
        // Create at half size and scale 2x, OR full size with tileScale 2x
        this.add.tileSprite(room.x, room.y, room.width, room.height, floorKey)
          .setOrigin(0, 0)
          .setTileScale(2, 2) // Scale the tiles themselves, not the sprite
          .setTint(0x7e8f9c)
          .setDepth(-2);
      } else {
        // Fallback to colored rectangle
        this.add.rectangle(
          room.x + room.width / 2,
          room.y + room.height / 2,
          room.width,
          room.height,
          room.floorColor
        ).setDepth(-2);
      }
    });
  }

  private createWalls(): void {
    this.wallGroup = this.physics.add.staticGroup();

    // Visuals: one texture composed from the approved wall/window tiles (falls back to grey).
    const composed = createComposedWalls(
      this,
      houseLayout.width,
      houseLayout.height,
      houseLayout.walls,
      composeWindowRects(houseLayout.windows),
    );
    if (composed && 'setTint' in composed) (composed as Phaser.GameObjects.Image).setTint(0x6d7b88);

    // Physics + line of sight: invisible bodies per layout wall rect. Exterior sides (whole or
    // partial) are grown outward (data/colliders.ts) so a body cannot be pushed outside;
    // the visible wall art still uses the layout rects.
    houseLayout.walls.forEach(layoutWall => {
      if (!composed) {
        // Grey fallback art: draw the layout rect (no body; the bodies below are invisible).
        this.add.rectangle(
          layoutWall.x + layoutWall.width / 2,
          layoutWall.y + layoutWall.height / 2,
          layoutWall.width,
          layoutWall.height,
          0x3A3A3A
        ).setDepth(-1).setStrokeStyle(1, 0x2A2A2A);
      }
      for (const wall of wallBodyRects(layoutWall)) {
        const wallSprite = this.add.rectangle(
          wall.x + wall.width / 2,
          wall.y + wall.height / 2,
          wall.width,
          wall.height,
          0x3A3A3A
        ).setDepth(-1).setVisible(false);
        wallSprite.setData('blocksSight', true); // real walls only; furniture/spot bodies don't block line of sight
        this.wallGroup.add(wallSprite);
      }
    });
  }

  private createDoors(): void {
    this.doorGroup = this.physics.add.staticGroup();

    // Check for debug unlock flag
    const debugUnlock = hasDebugFlag('unlock');

    houseLayout.doors.forEach(door => {
      const isLocked = isDoorLocked(door.id, door.locked, debugUnlock);
      // Map door IDs to art keys
      let textureKey = 'door'; // Default
      
      if (door.id === 'bedroom_door') {
        textureKey = isLocked ? 'door_locked' : (this.textures.exists('door_open') ? 'door_open' : 'door');
      } else if (door.id === 'main_door') {
        textureKey = DOOR_ART.closed;
      }
      
      let doorSprite: Phaser.GameObjects.GameObject;
      
      if (this.textures.exists(textureKey)) {
        // Use art texture at 2x scale
        const image = this.add.image(door.x, door.y, textureKey)
          .setOrigin(0, 0)
          .setScale(2)
          .setDepth(0);
        doorSprite = image;
        if (door.id === 'main_door') this.mainDoorArt = image;
      } else {
        // Fallback to rectangle
        doorSprite = this.add.rectangle(
          door.x + door.width / 2,
          door.y + door.height / 2,
          door.width,
          door.height,
          0x8B4513
        ).setStrokeStyle(2, 0x654321);
        
        if (isLocked) {
          this.add.circle(
            door.x + door.width * 0.75,
            door.y + door.height / 2,
            3,
            0xFFD700
          ).setDepth(1);
        }
      }

      // Store modified door data. Only locked doors are solid: an unlocked door
      // (e.g. the bedroom door with ?debug=unlock) gets no physics body at all.
      // The art keeps the layout rect; the solid body is invisible and, like exterior walls,
      // grown outward on any side facing outside the house (the main door's bottom).
      // checkNearbyDoor() uses doorData (layout rect), so the message trigger is unchanged.
      const doorData = { ...door, locked: isLocked };
      (doorSprite as any).doorData = doorData;
      if (isLocked) {
        wallBodyRects(door).forEach((r, i) => {
          const body = this.add.rectangle(r.x + r.width / 2, r.y + r.height / 2, r.width, r.height, 0x000000, 0)
            .setVisible(false);
          if (i === 0) (body as any).doorData = doorData;
          this.doorGroup.add(body);
          if (door.id === 'bedroom_door') this.bedroomDoorBodies.push(body);
          if (door.id === 'main_door') this.mainDoorBodies.push(body);
        });
      }
    });

    // The bathroom doorway is an always-open door: draw the approved open door art, no body.
    const bathroomDoor = houseLayout.openings.find(o => o.id === 'bathroom_door');
    if (bathroomDoor && this.textures.exists('door_small_open')) {
      this.add.image(bathroomDoor.x, bathroomDoor.y, 'door_small_open')
        .setOrigin(0, 0)
        .setScale(2)
        .setDepth(0);
    }
  }

  /**
   * Draw a blocking furniture sprite that may be cropped and/or rotated.
   * Collision uses a separate invisible body matching the layout rect, so a
   * cropped texture cannot inflate the physics size.
   */
  private placeFurnitureArt(furniture: Furniture, textureKey: string): void {
    const tex = this.textures.get(textureKey);
    const crop = furniture.artCrop;
    let frame: string | undefined;
    if (crop) {
      frame = `${textureKey}_${furniture.id}`;
      if (!tex.has(frame)) tex.add(frame, 0, crop.x, crop.y, crop.w, crop.h);
    }
    const rot = furniture.rotation ?? 0;
    this.add.image(
      furniture.x + furniture.width / 2,
      furniture.y + furniture.height / 2,
      textureKey,
      frame,
    )
      .setOrigin(0.5, 0.5)
      .setScale(2)
      .setAngle(rot)
      .setDepth(0);
  }

  private createFurniture(): void {
    // Map furniture IDs to texture keys from manifest
    const furnitureTextures: Record<string, string> = {
      'car_table': 'car_table',
      'dining_table': 'dining_table',
      'study_table': 'study_table',
    };
    
    houseLayout.furniture.forEach(furniture => {
      const textureKey = furniture.texture ?? furnitureTextures[furniture.id];
      const croppedOrRotated = !!(furniture.rotation || furniture.artCrop);
      const hasArt = !!(textureKey && this.textures.exists(textureKey));
      if (hasArt && croppedOrRotated) this.placeFurnitureArt(furniture, textureKey);
      else if (hasArt) {
        this.add.image(furniture.x, furniture.y, textureKey)
          .setOrigin(0, 0)
          .setScale(2)
          .setDepth(furniture.blocking ? 0 : -1.5);
      } else if (!hasArt) {
        this.add.rectangle(
          furniture.x + furniture.width / 2,
          furniture.y + furniture.height / 2,
          furniture.width,
          furniture.height,
          furniture.blocking ? 0x3a3038 : 0x2a3a42,
          furniture.blocking ? 1 : 0.85,
        ).setDepth(furniture.blocking ? 0 : -1.5);
      }
      if (furniture.blocking) {
        const body = this.add.rectangle(
          furniture.x + furniture.width / 2,
          furniture.y + furniture.height / 2,
          furniture.width,
          furniture.height,
          0x000000,
          0,
        );
        this.wallGroup.add(body);
      }
    });
    
    // Make all hiding spots solid (player interacts from adjacent position)
    houseLayout.hidingSpots.forEach(spot => {
      // Create invisible physics body for collision
      const body = this.add.rectangle(
        spot.x + spot.width / 2,
        spot.y + spot.height / 2,
        spot.width,
        spot.height,
        0x000000,
        0
      );
      this.wallGroup.add(body);
    });
  }

  /**
   * Floor 2 sits in its own world rect, so its bodies can share the Arcade wall
   * group with the ground floor (offline play). Online play slides with the
   * shared, floor-aware collision instead.
   */
  private createUpperFloorBodies(): void {
    const L = upperFloorLayout;
    const rects = [
      ...L.walls.flatMap((w) => wallBodyRects(w, undefined, L)),
      ...L.furniture.filter((f) => f.blocking),
      ...L.hidingSpots,
    ];
    for (const r of rects) {
      this.wallGroup.add(this.add.rectangle(r.x + r.width / 2, r.y + r.height / 2, r.width, r.height, 0x000000, 0));
    }
    // Battery station frame (placeholder). Filled slots are drawn over it.
    const bat = PUZZLE_STATIONS.find((p) => p.id === 'battery_station');
    if (bat && this.textures.exists('ph_battery_station')) {
      this.add.image(bat.x, bat.y, 'ph_battery_station').setOrigin(0.5).setScale(2).setDepth(0.5);
    }
    this.createStationSlots();
  }

  /** Cars on the library table and batteries in the bathroom grooves. */
  private createStationSlots(): void {
    for (let i = 0; i < CAR_SLOTS; i++) {
      const at = carSlotPoint(i);
      const key = this.textures.exists('ph_car_slot') ? 'ph_car_slot' : 'item_toy_car_red';
      if (!this.textures.exists(key)) continue;
      this.carSlotSprites.push(this.add.image(at.x, at.y, key).setScale(1).setDepth(1));
    }
    const slots = emptyPuzzle().batteries.length;
    if (this.textures.exists('item_battery')) {
      for (let i = 0; i < slots; i++) {
        const at = batterySlotPoint(i);
        this.batterySlotSprites.push(
          this.add.image(at.x, at.y, 'item_battery').setScale(0.5).setDepth(0.6).setVisible(false),
        );
      }
    }
  }

  /**
   * Online: spread players on a walkable grid around the spawn (label-width spacing).
   * Offline, or a dev ?spawn=, uses the spawn as is.
   */
  private onlineSpawn(p: { x: number; y: number }): { x: number; y: number } {
    const net = this.registry.get('net') as GameLink | null | undefined;
    if (!net) return p;
    const i = Math.max(0, net.players().findIndex((q) => q.id === net.selfId));
    const devSpawn = new URLSearchParams(window.location.search).has('spawn');
    return onlineStartPoint(p, i, net.selfPose(), devSpawn);
  }

  private getSpawnPoint(): { x: number; y: number } {
    // Dev-only URL param: ?spawn=kitchen (also works with ?debug=1)
    const isDev = import.meta.env.DEV;
    const params = new URLSearchParams(window.location.search);
    const hasDebug = hasDebugFlag('1');
    const spawnRoom = params.get('spawn');
    
    if ((isDev || hasDebug) && spawnRoom) {
      // Find room center
      const room = houseLayout.rooms.find(r => r.id === spawnRoom);
      if (room) {
        return {
          x: room.x + room.width / 2,
          y: room.y + room.height / 2,
        };
      }
    }
    
    // Default: entrance spawn
    return { x: 300, y: 430 };
  }

  private setupControls(): void {
    // Keyboard controls
    this.cursors = this.input.keyboard!.createCursorKeys();
    this.wasd = {
      up: this.input.keyboard!.addKey(Phaser.Input.Keyboard.KeyCodes.W),
      down: this.input.keyboard!.addKey(Phaser.Input.Keyboard.KeyCodes.S),
      left: this.input.keyboard!.addKey(Phaser.Input.Keyboard.KeyCodes.A),
      right: this.input.keyboard!.addKey(Phaser.Input.Keyboard.KeyCodes.D),
    };
    this.interactKey = this.input.keyboard!.addKey(Phaser.Input.Keyboard.KeyCodes.E);
    this.dropKey = this.input.keyboard!.addKey(Phaser.Input.Keyboard.KeyCodes.Q);
    this.searchKey = this.input.keyboard!.addKey(Phaser.Input.Keyboard.KeyCodes.F);
    // L toggles the flashlight on a keyboard.
    this.input.keyboard!.on('keydown-L', () => this.onFlashlight());
  }

  private onInteract(): void {
    if (this.outside) return;
    // Floor items and puzzle stations must work even if the player cannot open a drawer
    // (canOpenSpot is hiding/search/chase gated). Don't swallow a pick-up with that check.
    if (this.tryPuzzleAction()) return;
    if (this.items?.onUse()) return;
    if (this.roundRole && this.roundPhaseName && !canOpenSpot(this.roundRole, this.roundPhaseName)) return;
    // Check for door interaction
    const nearbyDoor = this.checkNearbyDoor();
    if (nearbyDoor && nearbyDoor.id === 'bedroom_door' && !this.player.getPassBedroom()) {
      if (!this.items?.holdsKind('room_key')) {
        (this.uiScene as any).showDoorMessage(BEDROOM_DOOR_MESSAGE, 2500);
      } else {
        const net = this.registry.get('net') as GameLink | null | undefined;
        if (net) net.sendUnlockBedroom();
        else {
          this.player.setPassBedroom(true);
          this.setBedroomDoorSolid(false);
        }
      }
      return;
    }
    if (nearbyDoor && nearbyDoor.id === 'main_door' && !this.phaseView?.puzzle?.doorOpen) {
      (this.uiScene as any).showDoorMessage(mainDoorBlockedMessage(this.puzzleNow()), 3200);
      return;
    }
    if (nearbyDoor && nearbyDoor.id !== 'bedroom_door') {
      (this.uiScene as any).showDoorMessage(nearbyDoor.message || 'This door is locked.', 2500);
      return;
    }

    if (this.roundRole === 'phantom' && this.roundPhaseName === 'hiding') {
      if (getSelectedHideSlot() && this.hidingSpotManager.highlighted()) {
        this.tryPhantomHide();
        return;
      }
    }

    // Check for hiding spot interaction
    this.hidingSpotManager.interact();
  }

  private syncTakeItemButton(): void {
    const hiding = this.roundRole === 'phantom' && this.roundPhaseName === 'hiding';
    const searching = this.roundRole === 'player' && (this.roundPhaseName === 'search' || this.roundPhaseName === 'chase');
    const net = this.registry.get('net') as GameLink | null | undefined;
    const spot = this.hidingSpotManager.highlighted();
    const hasItem = !!spot?.isOpen && !!this.items?.worldItems().some((i) => i.spotId === spot.data.id && !i.heldBy);
    const floor = !hasItem && searching && !!this.items?.floorItemInReach() && !this.items?.round?.heldBy(
      (net?.selfId ?? ''),
    );
    showTakeItemButton((hiding || searching) && (hasItem || !!floor), () => {
      if (hiding) {
        const id = this.hidingSpotManager.highlighted()?.data.id;
        if (id) net?.sendUnhideItem(id);
        return;
      }
      if (hasItem) { this.hidingSpotManager.takeHighlighted(); return; }
      this.items?.tryPickupFloor();
    });
  }

  private syncBedroomPrompt(): void {
    const unlocked = !!this.phaseView?.bedroomUnlocked || hasDebugFlag('unlock');
    const near = !this.outside && !!this.player && nearBedroomDoor(this.player.x, this.player.y, BEDROOM_DOOR_REACH, this.player.getFloor());
    const canPass = this.player?.getPassBedroom() || unlocked;
    const hasKey = !!this.items?.holdsKind('room_key');
    const net = this.registry.get('net') as GameLink | null | undefined;
    const showOpen = near && hasKey && !canPass && this.roundRole === 'player';
    showOpenDoorButton(showOpen, () => net?.sendUnlockBedroom());
    if (near && !hasKey && !canPass && this.roundRole === 'player') {
      if (!this.wasNearLockedBedroom) {
        (this.uiScene as any).showDoorMessage(BEDROOM_DOOR_MESSAGE, 2500);
      }
      this.wasNearLockedBedroom = true;
    } else {
      this.wasNearLockedBedroom = false;
    }
    const atMain = !this.outside && !!this.player && nearMainDoor({ x: this.player.x, y: this.player.y, f: this.player.getFloor() });
    const mainOpen = !!this.phaseView?.puzzle?.doorOpen;
    if (atMain && !mainOpen && this.roundRole === 'player') {
      if (!this.wasNearMainDoor) {
        (this.uiScene as any).showDoorMessage(mainDoorBlockedMessage(this.puzzleNow()), 3200);
      }
      this.wasNearMainDoor = true;
    } else {
      this.wasNearMainDoor = false;
    }
  }

  private onDrop(): void {
    this.items?.onDrop();
  }

  private onSneak(): void { /* Player sneak was removed. Phantom Catch is a separate 'catch' event. */ }
  private onSprint(): void { this.askPace('sprint'); }

  /** Players only, and only while this phase lets them walk. Offline has no role and may use both. */
  private paceAllowed(): boolean {
    if (this.roundRole === 'phantom') return false;
    if (this.roundRole && this.roundPhaseName && !canMove(this.roundRole, this.roundPhaseName)) return false;
    return true;
  }

  private askPace(mode: 'sprint'): void {
    if (this.items?.open || !this.paceAllowed()) return;
    const now = performance.now();
    const view = this.pace.view(now);
    if (paceButtonFace(view, mode, this.pace.now(now)) !== 'ready') return;
    const net = this.registry.get('net') as GameLink | null | undefined;
    if (net) { net.sendPace(mode); return; }
    this.pace.localRequest(mode, Date.now(), { role: 'player', canMove: true });
  }

  /** Apply the current sprint to the body and the sprint button. */
  private syncPace(): void {
    const ui = this.uiScene as { setPaceButtons?: (sneak: 'ready' | 'on' | 'wait', sprint: 'ready' | 'on' | 'wait', phantom: boolean) => void } | undefined;
    if (this.roundRole === 'phantom') {
      this.player.setPace('walk');
      ui?.setPaceButtons?.('ready', 'wait', true);
      return;
    }
    if (!this.paceAllowed()) {
      this.player.setPace('walk');
      ui?.setPaceButtons?.('wait', 'wait', false);
      return;
    }
    const now = performance.now();
    const view = this.pace.view(now);
    const t = this.pace.now(now);
    const mode: PaceMode = view.mode;
    this.player.setPace(mode);
    ui?.setPaceButtons?.(paceButtonFace(view, 'sneak', t), paceButtonFace(view, 'sprint', t), false);
  }

  private checkNearbyDoor(): any {
    const playerPos = this.player.getPosition();
    const checkRadius = 50;

    // Check against door sprites in the physics group (which have modified doorData)
    const doorSprites = this.doorGroup.getChildren();
    for (const sprite of doorSprites) {
      const doorData = (sprite as any).doorData;
      if (!doorData || !doorData.locked) continue;
      if (doorData.id === 'bedroom_door' && this.player.getPassBedroom()) continue;
      if (doorData.id === 'bedroom_door' && this.player.getFloor() !== 0) continue;
      
      const doorCenter = new Phaser.Math.Vector2(
        doorData.x + doorData.width / 2,
        doorData.y + doorData.height / 2
      );
      
      if (playerPos.distance(doorCenter) < checkRadius) {
        return doorData;
      }
    }

    return null;
  }

  private tickMotionAudio(delta: number, moveX: number, moveY: number): void {
    const moving = (moveX * moveX + moveY * moveY) > 0.04;
    if (moving) {
      this.footstepAcc += delta;
      if (this.footstepAcc >= 320) {
        this.footstepAcc = 0;
        sting('footstep');
      }
    } else {
      this.footstepAcc = 200;
    }
    const net = this.registry.get('net') as GameLink | null | undefined;
    const self: Point = { x: this.player.x, y: this.player.y, f: this.player.getFloor() };
    let other: Point | null = null;
    const poses = net?.knownPoses() ?? [];
    const selfId = net?.selfId;
    for (const row of poses) {
      const id = row[0], x = row[1], y = row[2], f = row[3];
      if (id === selfId) continue;
      other = { x, y, f };
      break;
    }
    const target = this.roundRole === 'phantom'
      ? phantomFearTarget(self, other, this.fearAim)
      : playerFearTarget(self, this.roundRole === 'player' ? other : null, this.fearAim);
    this.fearAim = target;
    this.fearValue = approachFear(this.fearValue, target, delta);
    setFearLevel(this.fearValue);
    tickHeartbeatVignette(delta, {
      role: this.roundRole,
      phase: this.roundPhaseName,
      out: !!this.combat?.isOut(),
      fear: this.fearValue,
    });
  }

    update(_time: number, delta: number): void {
    this.syncPace();
    this.syncSpectatorCam();
    // While a mini-game is open the stick and USE go to it; the world keeps ticking.
    if (this.items?.open) {
      this.player.setMovement(0, 0);
      this.player.update(delta);
      this.keepSpotClearOfPrompt(delta);
      this.syncMinimap();
      return;
    }
    this.syncBedroomPrompt();
    this.syncTakeItemButton();

    // Get keyboard input
    let moveX = 0;
    let moveY = 0;

    if (this.cursors.left.isDown || this.wasd.left.isDown) {
      moveX = -1;
    } else if (this.cursors.right.isDown || this.wasd.right.isDown) {
      moveX = 1;
    }

    if (this.cursors.up.isDown || this.wasd.up.isDown) {
      moveY = -1;
    } else if (this.cursors.down.isDown || this.wasd.down.isDown) {
      moveY = 1;
    }

    // Get joystick input from UIScene (overrides keyboard if active)
    const joystickDir = (this.uiScene as any).getJoystickDirection();
    if (joystickDir.length() > 0) {
      moveX = joystickDir.x;
      moveY = joystickDir.y;
    }

    if (this.roundRole && this.roundPhaseName && !canMove(this.roundRole, this.roundPhaseName)) {
      moveX = 0;
      moveY = 0;
    }
    // Caught players and a stunned Phantom stay put (the server refuses their moves too).
    if (this.combat?.frozen()) {
      moveX = 0;
      moveY = 0;
    }
    this.combat?.update();
    this.refreshPhaseHud();

    // Update player movement
    this.player.setMovement(moveX, moveY);
    this.player.update(delta);
    this.tickMotionAudio(delta, moveX, moveY);
    this.syncMinimap();

    // Hiding spot highlights are updated at POST_UPDATE (see create), from this frame's position.
    this.keepSpotClearOfPrompt(delta);

    // Check interact key
    if (Phaser.Input.Keyboard.JustDown(this.interactKey)) {
      this.onInteract();
    }
    // Desktop DROP (R14-10).
    if (Phaser.Input.Keyboard.JustDown(this.dropKey)) {
      this.onDrop();
    }
    if (this.searchKey && Phaser.Input.Keyboard.JustDown(this.searchKey)) {
      this.items?.onSearch();
    }
    // Desktop sprint. Same timed burst as the Sprint button (not a hold).
    if (this.cursors.shift && Phaser.Input.Keyboard.JustDown(this.cursors.shift)) {
      this.onSprint();
    }
  }

  /**
   * QA R4-5: on short landscape phones the top prompt can cover the far end of a tall spot
   * (the sofa) when the player stands at its lower half. While a spot is highlighted and its
   * top (with outline) would sit under the prompt, aim the camera a little higher (follow
   * offset, eased by the follow lerp) so the whole spot clears the prompt. Capped so the
   * player stays well inside the screen; back to centred when nothing is highlighted.
   */
  private keepSpotClearOfPrompt(delta = 1000 / 60): void {
    const cam = this.cameras.main;
    const spot = this.hidingSpotManager.getHighlightedBounds();
    const promptBottomCss: number = (this.uiScene as any)?.getPromptBottom?.() ?? 0;
    // Both corrections are rate-limited (QA R5-1): applying them in one go made the camera
    // jump up to a quarter of the screen on the frame the sofa became highlighted.
    const frames = Math.min(4, Math.max(0, delta) / (1000 / 60));
    let lift = 0;
    if (spot && promptBottomCss > 0) {
      const worldPerCss = gameDpr(this) / cam.zoom;
      const viewH = cam.height / cam.zoom;
      const maxLift = viewH * 0.25;
      const clearTop = (promptBottomCss + GameScene.PROMPT_CLEARANCE_CSS) * worldPerCss;
      const camTopCentred = this.player.y - viewH / 2;
      const need = camTopCentred + clearTop - spot.y;
      lift = Phaser.Math.Clamp(need, 0, maxLift);
      // The follow lerp trails the player by up to ~30 world px while walking; ease the
      // camera up out of that lag (never more than CAMERA_STEP per frame) so it can't push
      // the spot under the prompt. Only within the same lift cap.
      if (need > 0 && need <= maxLift) {
        const maxScrollY = Math.floor(spot.y - clearTop + viewH / 2 - cam.height / 2);
        if (cam.scrollY > maxScrollY) {
          cam.setScroll(cam.scrollX, Math.max(maxScrollY, cam.scrollY - GameScene.CAMERA_STEP * frames));
        }
      }
    }
    // Ease the follow offset toward the lift instead of setting it at once.
    const step = GameScene.CAMERA_STEP * frames;
    this.promptLift += Phaser.Math.Clamp(lift - this.promptLift, -step, step);
    if (Math.abs(cam.followOffset.y - this.promptLift) > 0.01) cam.setFollowOffset(0, this.promptLift);
  }

  /** Current (eased) camera lift for the prompt, in world px. */
  private promptLift = 0;

  /** Most a prompt correction may move the camera per 60 Hz frame, in world px. */
  static readonly CAMERA_STEP = 3;

  /** Fade-in after taking the stairs. Short enough not to feel like a load screen. */
  static readonly STAIRS_FADE_MS = 280;

  /** CSS px kept between the prompt's bottom edge and a highlighted spot. */
  static readonly PROMPT_CLEARANCE_CSS = 6;

  private onResize(): void {
    // Update camera zoom for new dimensions
    this.updateCameraZoom();
    if (this.lightLayer) {
      this.lightLayer.createTexture();
      this.lightLayer.update(this.player.x, this.player.y, true);
    }
    
    // Update hiding spot manager (prompt now in UIScene)
    this.hidingSpotManager.resize();
    this.items?.place();
  }

  public getUIScene(): Phaser.Scene {
    return this.uiScene;
  }

  /**
   * Own light on the current floor, plus bearings toward teammates. Offline
   * ?debug=nolight may reveal the whole floor for QA. An online room never does.
   */
  private syncMinimap(): void {
    const ui = this.uiScene as { setMinimap?: (frame: MinimapFrame) => void } | undefined;
    if (!ui?.setMinimap || !this.player) return;
    const waiting = !!(this.roundRole && this.roundPhaseName && isWaiting(this.roundRole, this.roundPhaseName));
    const net = this.registry.get('net') as GameLink | null | undefined;
    const fullPlan = minimapShowsFullPlan(this.roundRole)
      || survivorHouseIsLit(this.roundRole, this.flashlightModeOn());
    const radius = fullPlan ? 0 : darkVisionRadius(this.roundRole);
    // The flashlight reveals the map too: a stamp half-way along the beam.
    const beam = !fullPlan && this.player.flashlightOn() ? this.player.facingDegrees() * Math.PI / 180 : null;
    const extraReveal = beam == null ? [] : [{
      x: this.player.x + Math.cos(beam) * FLASHLIGHT_RANGE * 0.55,
      y: this.player.y + Math.sin(beam) * FLASHLIGHT_RANGE * 0.55,
      r: FLASHLIGHT_RANGE * 0.42,
    }];
    ui.setMinimap({
      show: !this.outside && !waiting,
      floor: this.player.getFloor(),
      x: this.player.x,
      y: this.player.y,
      radius,
      extraReveal,
      role: this.roundRole,
      bearings: this.minimapBearings(),
      silhouettes: this.minimapSilhouettes(),
      fullReveal: fullPlan || (!net && hasDebugFlag('nolight')),
      facing: facingAngle(this.player.getFacing()),
    });
  }

  /**
   * Bodies this phone already holds an exact pose for. The server's interest
   * filter has run, so a hidden player or Phantom is simply not in this list.
   */
  private minimapSilhouettes(): MinimapFrame['silhouettes'] {
    const net = this.registry.get('net') as GameLink | null | undefined;
    if (!this.netSync || !net) return [];
    const colours = new Map(net.players().map((p) => [p.id, p.colour]));
    const roles = new Map((this.phaseView?.roles ?? []).map((r) => [r.id, r.role]));
    const out: MinimapFrame['silhouettes'] = [];
    for (const r of this.netSync.remotePositions()) {
      if (r.away) continue;
      // Same-role teammates, or a Phantom this player already has a pose for.
      const them = roles.get(r.id);
      if (this.roundRole && them !== this.roundRole && !(this.roundRole === 'player' && them === 'phantom')) continue;
      const hex = PLAYER_COLOURS.find((c) => c.id === colours.get(r.id))?.hex ?? '#5FD3E6';
      out.push({ id: r.id, x: r.x, y: r.y, tint: parseInt(hex.slice(1), 16) });
    }
    return out;
  }

  /** Players only, and only a sector. A Phantom id is dropped even if one arrives. */
  private minimapBearings(): MinimapFrame['bearings'] {
    if (this.roundRole === 'phantom') return [];
    const net = this.registry.get('net') as GameLink | null | undefined;
    const roles = new Map((this.phaseView?.roles ?? []).map((r) => [r.id, r.role]));
    const colours = new Map((net?.players() ?? []).map((p) => [p.id, p.colour]));
    const out: MinimapFrame['bearings'] = [];
    for (const [id, sector] of this.bearings) {
      if (this.roundRole && roles.get(id) !== 'player') continue;
      if (!this.roundRole && roles.size > 0 && roles.get(id) !== 'player') continue;
      if (!Number.isInteger(sector) || sector < 0 || sector >= BEARING_SECTORS) continue;
      const hex = PLAYER_COLOURS.find((c) => c.id === colours.get(id))?.hex ?? '#5FD3E6';
      out.push({ id, sector, tint: parseInt(hex.slice(1), 16) });
    }
    return out;
  }
}

function paceTuning(raw: unknown): PaceTuning {
  const s = raw && typeof raw === 'object' ? raw as Partial<LobbySettings> : {};
  return {
    sneakSeconds: s.sneakSeconds ?? DEFAULT_SETTINGS.sneakSeconds,
    sneakCooldownSeconds: s.sneakCooldownSeconds ?? DEFAULT_SETTINGS.sneakCooldownSeconds,
    sprintSeconds: s.sprintSeconds ?? DEFAULT_SETTINGS.sprintSeconds,
    sprintCooldownSeconds: s.sprintCooldownSeconds ?? DEFAULT_SETTINGS.sprintCooldownSeconds,
  };
}
