/**
 * Login / Home backdrop: the designer's zoomed-out haunted mansion (anim-v1 pixel art, PNGs in
 * public/assets/anim/login + mansion), and the `login-lobby` transition. Everything plays in this
 * z-0 canvas (pointer-events: none) BELOW the menu (#pe-home views, z 1 / page z 10), so the menu
 * stays visible and clickable throughout (zorder.md). Animation is capped, pauses when hidden,
 * and reduced motion holds still frames (the transition becomes a 300 ms crossfade).
 */
import {
  animImg, avatarSheet, drawFrame, drawImg, ease, hash01, preloadAnim, sceneBuffer, span, tileX,
} from '../fx/animAssets';
import { sting } from '../audio/director';
import type { SfxName } from '../audio/sfx';

export type HauntScene = 'login' | 'home' | 'lobby' | 'still';

export const HAUNT_FPS = 20;
export const LOGIN_LOBBY_MS = 2500;
export const LOGIN_REDUCED_MS = 300;

/** Scene sizes (art px) and where things sit, from the designer's manifest. */
export const LOGIN_ART = {
  wide: {
    w: 480, h: 270,
    mansion: { key: 'login_mansion', win: 'login_mansion_windows', x: 334, y: 96, w: 150 },
    door: { x: 410, y: 206 },
    treeA: { x: -6, y: 120 }, treeB: { x: 6, y: 150 }, cloudsY: 10,
    mist: [210, 232] as const,
    bats: [[120, 30, 0], [150, 40, 1], [300, 24, 2]] as const,
    flies: [[60, 200], [140, 236], [420, 215], [250, 252]] as const,
    /** Panel safe area: centred 40% x 62% (no bats / fireflies / beams inside). */
    safe: { x: 144, y: 51, w: 192, h: 168 },
  },
  /**
   * Phone portrait (phone-layout NOTES.md): the castle band is the top 340 CSS px of 390x844,
   * drawn at an integer 2x (1 art px = 2 CSS px), centred: login_mansion (150x112) at CSS (45,72)
   * = art (60,36). Hill and mist sit under the door, ending around CSS y 340 (art 170); the
   * card starts at CSS 360 (art 180), so nothing busy goes below art y 178.
   */
  tall: {
    w: 270, h: 480,
    mansion: { key: 'login_mansion', win: 'login_mansion_windows', x: 60, y: 36, w: 150 },
    door: { x: 136, y: 146 },
    treeA: { x: 196, y: 26 }, treeB: { x: -22, y: 44 }, cloudsY: 6,
    mist: [150, 162] as const,
    bats: [[30, 18, 0], [220, 10, 1]] as const,
    flies: [[34, 160], [226, 168], [120, 174]] as const,
    /** Players' feet in the phone lobby (CSS y ~322). */
    feetY: 161,
    safe: { x: 0, y: 178, w: 270, h: 302 },
  },
  /**
   * Phone landscape (NOTES.md): castle column CSS 0-500, side panel from CSS 516. Same 480x270
   * art at 2x anchored LEFT, the mansion near CSS (110,71) = art (55,96) with oy -121 CSS.
   */
  phone: {
    w: 480, h: 270,
    mansion: { key: 'login_mansion', win: 'login_mansion_windows', x: 55, y: 96, w: 150 },
    door: { x: 131, y: 206 },
    treeA: { x: 196, y: 108 }, treeB: { x: -24, y: 150 }, cloudsY: 10,
    mist: [210, 232] as const,
    bats: [[20, 30, 0], [120, 40, 1], [200, 24, 2]] as const,
    flies: [[30, 236], [110, 250], [222, 232]] as const,
    feetY: 235,
    /** The side panel (CSS x >= 516 -> art >= 258). */
    safe: { x: 254, y: 0, w: 226, h: 270 },
  },
} as const;

export type HauntLayout = 'laptop' | 'phonePortrait' | 'phoneLandscape';
/** Phone layouts below 1024 CSS px wide (NOTES.md); laptop / desktop keeps the old framing. */
export function hauntLayout(cssW: number, cssH: number): HauntLayout {
  if (cssW >= 1024) return 'laptop';
  return cssH >= cssW ? 'phonePortrait' : 'phoneLandscape';
}
/** Phone art scale (CSS px per art px): an integer 2x when that still covers, else plain cover. */
export function phoneArtScale(cssW: number, cssH: number, artW: number, artH: number): number {
  const base = Math.max(cssW / artW, cssH / artH);
  return base <= 2 ? 2 : base;
}
/** Phone-lobby avatar feet (art px) for `n` players, centred on the door, one staggered row. */
export function lobbyAvatarSpots(n: number, layout: 'phonePortrait' | 'phoneLandscape'): Array<{ x: number; y: number }> {
  const L = layout === 'phonePortrait' ? LOGIN_ART.tall : LOGIN_ART.phone;
  const step = n > 5 ? 18 : 22;
  const x0 = L.door.x - ((n - 1) * step) / 2;
  return Array.from({ length: n }, (_, i) => ({ x: Math.round(x0 + i * step), y: L.feetY + (i % 2 ? -3 : 0) }));
}

/** Mansion close-up (the end of login-lobby; the door scenes start from the same shot). */
export const FACADE = {
  wide: { key: 'mansion_facade_wide', door: { x: 208, y: 142 }, windows: [[96, 124], [348, 124]], lanterns: [[160, 182], [320, 182]] },
  tall: { key: 'mansion_facade_tall', door: { x: 103, y: 304 }, windows: [[24, 250], [210, 250]], lanterns: [[55, 344], [215, 344]] },
} as const;

export function insideRect(x: number, y: number, r: { x: number; y: number; w: number; h: number }, pad = 0): boolean {
  return x > r.x - pad && x < r.x + r.w + pad && y > r.y - pad && y < r.y + r.h + pad;
}

/** Login-lobby keyframes (transition-1 spec) at `ms` from the start. Pure, for tests. */
export function loginLobbyAt(ms: number) {
  const zoom = 1 + 1.8 * ease.cubicInOut(span(ms, 0, 1500));
  const beamIn = 0.6 * span(ms, 500, 900);
  const beamOut = 1 - span(ms, 2300, 2500);
  const beamA = ms < 500 ? 0 : beamIn * beamOut * (ms > 1800 ? 0 : 1);
  const sweep = (lag: number) => (ms < 500 ? 0 : Math.sin(((ms - 500 - lag) / 1400) * Math.PI * 2) * (20 * Math.PI / 180));
  const closeUp = span(ms, 1500, 1800);
  const winA = span(ms, 1700, 2000);
  const winF = ms >= 2100 ? 1 : 0;
  const narrowU = ease.sineOut(span(ms, 1800, 2300));
  const narrowA = ms < 1800 ? 0 : 0.7 * beamOut;
  const batBoost = ms >= 900 ? 2 : 1;
  const flickerMs = ms >= 1000 ? 80 : 190;
  return { zoom, beamA, sweep0: sweep(0), sweep1: sweep(350), closeUp, winA, winF, narrowU, narrowA, batBoost, flickerMs };
}

/** One-shot audio on the login-lobby timeline (dropped on skip; there are no end-state hooks). */
export const LOGIN_LOBBY_CUES: ReadonlyArray<readonly [number, SfxName]> = [[700, 'flashlight-on'], [1700, 'phase'], [2300, 'flashlight-off']];

/** Window flicker frame (0-3), random order, `stepMs` per frame. */
export function flickerFrame(ms: number, stepMs: number, seed = 0): number {
  const step = Math.floor(ms / stepMs);
  return Math.floor(hash01(step, seed) * 4) % 4;
}

type LoginArt = (typeof LOGIN_ART)['wide' | 'tall' | 'phone'];
function artFor(layout: HauntLayout, tall: boolean): LoginArt {
  if (tall) return LOGIN_ART.tall;
  return layout === 'phoneLandscape' ? LOGIN_ART.phone : LOGIN_ART.wide;
}

function paintLogin(ctx: CanvasRenderingContext2D, tall: boolean, ms: number, still: boolean, batBoost = 1, flickerMs = 190, zoomFx: { x: number; y: number } | null = null, L: LoginArt = tall ? LOGIN_ART.tall : LOGIN_ART.wide, avatars: readonly string[] = []): void {
  const T = tall ? 'tall' : 'wide';
  const t = still ? 0 : ms;
  ctx.clearRect(0, 0, L.w, L.h);
  drawImg(ctx, `login_sky_${T}`, 0, 0);
  tileX(ctx, 'login_clouds', (t / 1000) * 4, L.cloudsY, L.w);
  const treeF = still ? 0 : [0, 1, 2, 3, 2, 1][Math.floor(t / 250) % 6];
  drawFrame(ctx, 'login_tree_b', treeF, 72, 110, L.treeB.x, L.treeB.y);
  if (tall) drawImg(ctx, 'login_hill_far', 0, 118);
  const m = L.mansion;
  drawImg(ctx, m.key, m.x, m.y);
  drawFrame(ctx, m.win, still ? 0 : flickerFrame(t, flickerMs, 3), m.w, 112, m.x, m.y);
  if (tall) {
    // the lawn runs from under the door down behind the card (the lobby sheet shows some of it)
    drawImg(ctx, 'login_ground_tall', 0, 140);
    ctx.fillStyle = '#0b0d14';
    ctx.fillRect(0, 290, L.w, L.h - 290);
  } else {
    drawImg(ctx, 'login_ground_wide', 0, 180);
  }
  drawFrame(ctx, 'login_tree_a', treeF, 96, 150, L.treeA.x, L.treeA.y);
  const mist = animImg('login_mist');
  if (mist) {
    ctx.globalAlpha = 0.8; tileX(ctx, 'login_mist', (t / 1000) * 8, L.mist[0], L.w);
    ctx.globalAlpha = 1; tileX(ctx, 'login_mist', (t / 1000) * 14 + 97, L.mist[1], L.w);
  }
  if (!still) {
    // bats flap across the sky band; never inside the panel safe area; they scatter from the zoom target
    for (let i = 0; i < L.bats.length; i++) {
      const [bx0, by, bf] = L.bats[i];
      const travel = ((t / 1000) * 18 * batBoost + i * 140) % (L.w + 60);
      let x = (bx0 + travel) % (L.w + 40) - 20;
      let y = by + Math.sin(t / 400 + i) * 4;
      if (zoomFx && batBoost > 1) { x += (x - zoomFx.x) * 0.25; y += (y - zoomFx.y) * 0.25; }
      if (insideRect(x + 8, y + 5, L.safe, 6)) continue;
      drawFrame(ctx, 'login_bat', bf + Math.floor(t / 83), 16, 10, x, y);
    }
    for (let i = 0; i < L.flies.length; i++) {
      const [fx, fy] = L.flies[i];
      const x = fx + Math.sin(t / 900 + i * 2) * 6, y = fy + Math.cos(t / 1300 + i) * 3;
      if (insideRect(x + 4, y + 4, L.safe)) continue;
      drawFrame(ctx, 'fx_firefly', Math.floor(t / 166) + i, 9, 9, x, y);
    }
  }
  // phone lobby: the party waits on the hill in front of the door (avatar_cine 1x art = 2x CSS)
  for (let i = 0; i < avatars.length && L !== LOGIN_ART.wide; i++) {
    const sp = lobbyAvatarSpots(avatars.length, tall ? 'phonePortrait' : 'phoneLandscape')[i];
    const sheet = avatarSheet(avatars[i]);
    if (sheet) drawFrame(ctx, sheet, 12 + ((still ? 0 : Math.floor(t / 166)) + i) % 6, 32, 32, sp.x - 16, sp.y - 30);
  }
  drawImg(ctx, `login_vignette_${T}`, 0, 0);
}

function paintFacade(ctx: CanvasRenderingContext2D, tall: boolean, ms: number, still: boolean, winA: number, winF: number): void {
  const F = tall ? FACADE.tall : FACADE.wide;
  ctx.clearRect(0, 0, tall ? 270 : 480, tall ? 480 : 270);
  drawImg(ctx, F.key, 0, 0);
  drawImg(ctx, 'door_closed', F.door.x, F.door.y);
  for (let i = 0; i < F.lanterns.length; i++) {
    const [lx, ly] = F.lanterns[i];
    const f = still ? 0 : Math.floor(hash01(Math.floor(ms / 140), i) * 3);
    drawFrame(ctx, 'mansion_lantern_glow', f, 64, 64, lx - 32, ly - 32);
  }
  if (winA > 0) {
    // approved: the Phantom shows in a mansion window at the end of the transition (right window)
    const [wx, wy] = F.windows[1];
    ctx.globalAlpha = winA;
    drawFrame(ctx, 'mansion_phantom_window', winF, 36, 62, wx, wy);
    ctx.globalAlpha = 1;
  }
}

export interface HauntHandle {
  setScene(scene: HauntScene): void;
  /** The `login-lobby` transition (2500 ms, tap-skippable). Kept under its old name. */
  playJoinZoom(): Promise<void>;
  /** Lobby party colours (hex), drawn on the hill in the phone lobby. */
  setAvatars(hexes: readonly string[]): void;
  destroy(): void;
}

export function mountHauntBackdrop(root: HTMLElement): HauntHandle {
  let canvas = root.querySelector<HTMLCanvasElement>('#pe-haunt');
  if (!canvas) {
    canvas = document.createElement('canvas');
    canvas.id = 'pe-haunt';
    canvas.setAttribute('aria-hidden', 'true');
    root.prepend(canvas);
  }
  const dest = canvas.getContext('2d', { alpha: false }) ?? canvas.getContext('2d');
  void preloadAnim('login').then(() => paint(performance.now()));
  // the transition / door scenes need these next; fetch them once the first screen is up
  const idle = (cb: () => void) => (typeof requestIdleCallback === 'function' ? requestIdleCallback(cb, { timeout: 1500 }) : window.setTimeout(cb, 600));
  idle(() => { void preloadAnim('mansion', 'door'); });

  let scene: HauntScene = 'login';
  let raf = 0, last = 0, acc = 0, alive = true;
  const start = performance.now();
  /** null = the login loop; otherwise the transition clock (ms) or Infinity when held at its end. */
  let joinMs: number | null = null;
  let joinTimer: number | null = null;

  /** Lobby party colours (phone lobby: drawn on the hill; the laptop lobby has its own foyer art). */
  let lobbyAvatars: readonly string[] = [];
  const reducedQ = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;
  const reduced = () => !!reducedQ?.matches;
  const visible = () => !root.hidden && typeof document !== 'undefined' && !document.hidden && scene !== 'still';
  const tall = () => canvas!.height > canvas!.width;
  /** Top of the visible menu box (CSS px from the top of #pe-home), for the portrait close-up. */
  let menuTop = 0;
  const measureMenu = (): void => {
    const view = root.querySelector<HTMLElement>('.pe-screen:not([hidden])');
    const r = root.getBoundingClientRect();
    menuTop = view ? Math.max(0, view.getBoundingClientRect().top - r.top) : 0;
  };

  const resize = (): void => {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas!.width = Math.max(1, Math.round((root.clientWidth || window.innerWidth) * dpr));
    canvas!.height = Math.max(1, Math.round((root.clientHeight || window.innerHeight) * dpr));
    measureMenu();
    paint(performance.now());
  };

  const paint = (now: number): void => {
    if (!dest || !canvas) return;
    const w = canvas.width, h = canvas.height, isTall = tall();
    const cssW = root.clientWidth || window.innerWidth, cssH = root.clientHeight || window.innerHeight;
    const layout = hauntLayout(cssW, cssH);
    const L = artFor(layout, isTall);
    const dpr = w / Math.max(1, cssW);
    const still = reduced();
    const ms = now - start;
    dest.fillStyle = '#07060d';
    dest.fillRect(0, 0, w, h);
    const sky = sceneBuffer('login', L.w, L.h);
    const fac = sceneBuffer('facade', L.w, L.h);
    if (!sky || !fac) return;
    // wide: anchor RIGHT when the sides crop (the mansion is in the right third); tall: anchor TOP
    const phone = layout !== 'laptop';
    const cover = (src: HTMLCanvasElement, zoom: number, fx: number, fy: number, alpha = 1) => {
      // phones: an integer 2x CSS scale where it covers; portrait centred / top, landscape LEFT
      const base = phone ? phoneArtScale(cssW, cssH, src.width, src.height) * dpr : Math.max(w / src.width, h / src.height);
      const s = base * zoom;
      const bx = isTall ? (w - src.width * base) / 2 : layout === 'phoneLandscape' ? 0 : w - src.width * base;
      const by = isTall ? 0 : layout === 'phoneLandscape'
        ? Math.min(0, Math.max(h - src.height * base, 71 * dpr - LOGIN_ART.phone.mansion.y * base))
        : (h - src.height * base) / 2;
      const k = 0; // zoom about the target: the mansion stays where it is (outside the menu)
      const tx = bx + fx * base + (w / 2 - (bx + fx * base)) * k;
      const ty = by + fy * base + (h / 2 - (by + fy * base)) * k;
      let ox = tx - fx * s, oy = ty - fy * s;
      ox = Math.min(0, Math.max(w - src.width * s, ox));
      oy = Math.min(0, Math.max(h - src.height * s, oy));
      dest.imageSmoothingEnabled = false;
      dest.globalAlpha = alpha;
      dest.drawImage(src, Math.round(ox), Math.round(oy), Math.round(src.width * s), Math.round(src.height * s));
      dest.globalAlpha = 1;
      return { s, ox, oy };
    };
    /** Portrait: the menu fills the middle, so the close-up frames HER window in the band above it. */
    const windowShot = (src: HTMLCanvasElement, alpha: number) => {
      const band = Math.max(h * 0.16, menuTop * (h / Math.max(1, root.clientHeight || h)));
      const [wx, wy] = FACADE.tall.windows[1];
      const cx = wx + 18, cy = wy + 31;
      const base = Math.max(w / src.width, h / src.height);
      const s = Math.max(base, (h - band * 0.5) / (src.height - cy), (band * 0.92) / 62);
      let ox = w * 0.6 - cx * s, oy = band * 0.5 - cy * s;
      ox = Math.min(0, Math.max(w - src.width * s, ox));
      oy = Math.min(0, Math.max(h - src.height * s, oy));
      dest.imageSmoothingEnabled = false;
      dest.globalAlpha = alpha;
      dest.drawImage(src, Math.round(ox), Math.round(oy), Math.round(src.width * s), Math.round(src.height * s));
      dest.globalAlpha = 1;
      return { s, ox, oy };
    };
    // phone lobby (NOTES.md): the castle stays in its band with the party on the hill
    const phoneLobby = phone && scene === 'lobby' && joinTimer == null;
    if (joinMs == null || phoneLobby) {
      paintLogin(sky, isTall, ms, still, 1, 190, null, L, phoneLobby ? lobbyAvatars : []);
      cover(sky.canvas, 1, L.door.x, L.door.y);
      return;
    }
    const jm = Math.min(joinMs, LOGIN_LOBBY_MS);
    const k = loginLobbyAt(jm);
    if (k.closeUp < 1) {
      paintLogin(sky, isTall, ms, still, k.batBoost, k.flickerMs, L.door, L);
      const map = cover(sky.canvas, k.zoom, L.door.x, L.door.y);
      // two soft beams from the hill, 30 px left / right of the door, sweeping +-20 deg (second lags)
      if (k.beamA > 0 && !still) {
        const beam = animImg('fx_flashlight_beam_soft');
        if (beam) {
          dest.save();
          dest.globalCompositeOperation = 'lighter';
          for (let i = 0; i < 2; i++) {
            const ax = L.door.x + (i ? 30 : -30), ay = L.door.y + 26;
            dest.setTransform(map.s, 0, 0, map.s, map.ox + ax * map.s, map.oy + ay * map.s);
            dest.rotate(-Math.PI / 2 + (i ? 0.35 : -0.35) + (i ? k.sweep1 : k.sweep0));
            dest.globalAlpha = k.beamA;
            dest.drawImage(beam, 0, -36);
          }
          dest.restore();
        }
      }
    }
    if (k.closeUp > 0) {
      paintFacade(fac, isTall, ms, still, k.winA, k.winF);
      const F = isTall ? FACADE.tall : FACADE.wide;
      const map = isTall ? windowShot(fac.canvas, k.closeUp) : cover(fac.canvas, 1, F.door.x + 32, F.door.y + 48, k.closeUp);
      // the narrow beam sweeps across the facade and stops on her window
      if (k.narrowA > 0 && !still) {
        const nb = animImg('fx_flashlight_beam_narrow');
        if (nb) {
          const [wx, wy] = F.windows[1];
          const ax = F.door.x + 32, ay = F.door.y + 110;
          const target = Math.atan2(wy + 31 - ay, wx + 18 - ax);
          const from = target - 1.1;
          dest.save();
          dest.globalCompositeOperation = 'lighter';
          dest.setTransform(map.s, 0, 0, map.s, map.ox + ax * map.s, map.oy + ay * map.s);
          dest.rotate(from + (target - from) * k.narrowU);
          dest.globalAlpha = k.narrowA * k.closeUp;
          const len = Math.hypot(wx + 18 - ax, wy + 31 - ay) / 200;
          dest.scale(len, 1);
          dest.drawImage(nb, 0, -20);
          dest.restore();
        }
      }
    }
  };

  const tick = (now: number): void => {
    if (!alive) return;
    raf = requestAnimationFrame(tick);
    if (!visible() || (reduced() && joinTimer == null)) { if (last === 0) paint(now); last = now; return; }
    if (!last) last = now;
    acc += now - last; last = now;
    const min = 1000 / HAUNT_FPS;
    if (acc < min && joinTimer == null) return;
    acc %= min;
    paint(now);
  };
  const onVis = () => { last = 0; };
  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => resize()) : null;
  ro?.observe(root);
  window.addEventListener('resize', resize);
  document.addEventListener('visibilitychange', onVis);
  resize();
  raf = requestAnimationFrame(tick);

  let skipCurrent: (() => void) | null = null;
  return {
    setScene(next: HauntScene) {
      // Back on Home (the main menu): always the plain login loop, never a held or running
      // login-lobby (that only plays from an explicit Create / Join). The lobby keeps the close-up.
      if (next === 'home' && scene !== 'home') { skipCurrent?.(); joinMs = null; }
      if (next === 'still') { skipCurrent?.(); joinMs = null; }
      scene = next;
      last = 0;
      paint(performance.now());
    },
    setAvatars(hexes: readonly string[]) {
      if (hexes.length) void preloadAnim('characters').then(() => paint(performance.now()));
      lobbyAvatars = [...hexes];
      paint(performance.now());
    },
    playJoinZoom(): Promise<void> {
      skipCurrent?.();
      void preloadAnim('mansion', 'door');
      measureMenu();
      const isReduced = reduced();
      const dur = isReduced ? LOGIN_REDUCED_MS : LOGIN_LOBBY_MS;
      return new Promise<void>((resolve) => {
        const t0 = performance.now();
        const cues = isReduced ? [] : LOGIN_LOBBY_CUES.map((c) => ({ at: c[0], name: c[1], fired: false }));
        let settled = false;
        const done = () => {
          if (settled) return;
          settled = true;
          if (joinTimer != null) window.clearInterval(joinTimer);
          joinTimer = null;
          skipCurrent = null;
          root.removeEventListener('pointerdown', skip, true);
          joinMs = Infinity; // hold the end state (the close-up, Phantom window f1); remaining cues dropped
          delete canvas!.dataset.transition;
          paint(performance.now());
          resolve();
        };
        const skip = () => done();
        skipCurrent = done;
        // a tap anywhere skips; the tap still reaches the menu (no preventDefault)
        root.addEventListener('pointerdown', skip, { capture: true, once: true });
        joinMs = 0;
        canvas!.dataset.transition = 'login-lobby'; // observable by tests; cleared when done
        joinTimer = window.setInterval(() => {
          const el = performance.now() - t0;
          if (isReduced) {
            // 300 ms crossfade straight to the end state
            joinMs = el >= dur ? Infinity : 1500 + el;
          } else {
            joinMs = el;
            for (const c of cues) if (!c.fired && el >= c.at) { c.fired = true; sting(c.name); }
          }
          paint(performance.now());
          if (el >= dur) done();
        }, 1000 / 30);
      });
    },
    destroy() {
      alive = false;
      skipCurrent?.();
      if (joinTimer != null) window.clearInterval(joinTimer);
      cancelAnimationFrame(raf);
      ro?.disconnect();
      window.removeEventListener('resize', resize);
      document.removeEventListener('visibilitychange', onVis);
    },
  };
}
