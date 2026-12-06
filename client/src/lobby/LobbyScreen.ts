/**
 * Placeholder lobby screen. Markup: #pe-lobby in index.html; theme: :root in home.css plus
 * lobby.css; this file only renders a LobbyService's state into those ids. Player names are
 * always set with textContent (never innerHTML).
 */
import './lobby.css';
import '../fx/cinematics.css';
import {
  ColourId, DRAWER_NOISE, DrawerNoise, LobbyPlayer, LobbyService, LobbySettings, LobbyState, ORIGINAL_GAMEPLAY_SETTINGS, PHANTOM_RANDOM, VISIBLE_NUMERIC_SETTINGS,
  NumericSettingDef, NumericSettingKey, PLAYER_COLOURS, maxPhantoms, parseSettingInput,
} from './lobby';
import { onlineInviteLink } from '../net/serverConfig';
import { mountWaitingArt, type WaitHandle } from '../fx/waitingArt';
import { loadAudioPrefs } from '../home/settings';
import { updateAudioPrefs } from '../audio/director';

export interface LobbyCallbacks {
  /** Leave pressed (the service has already been left). */
  onLeave(): void;
  /** The host started: stage 1 starts the house with this player's nickname and colour. */
  onStart(self: LobbyPlayer, settings: LobbySettings): void;
  /** Online only: the room ended for this player (kicked, connection lost). */
  onEnded?(reason: 'kicked' | 'lost' | 'closed'): void;
  /** The party's colours (hex) changed: the phone lobby draws them on the hill outside. */
  onAvatars?(hexes: string[]): void;
}

/** Online services can also end on their own (kicked / connection lost). */
type EndingService = LobbyService & { onEnd?(cb: (r: 'kicked' | 'lost' | 'closed') => void): () => void };

const NOISE_LABEL: Record<DrawerNoise, string> = { off: 'Off', quiet: 'Quiet', normal: 'Normal', loud: 'Loud' };
const numberText = (d: NumericSettingDef, v: number) => (d.unit ? `${v} ${d.unit}` : String(v));

/** Setting -> its <select> id in index.html (restyle hooks). */
export type ShownSettingKey = Exclude<keyof LobbySettings, 'hidingMinutes'>;
/** Setting -> its <select> id in index.html. Hiding time is not shown (hiding is untimed). */
export const SETTING_ELEMENT_IDS: Record<ShownSettingKey, string> = {
  searchSeconds: 'pe-set-search',
  chaseMinutes: 'pe-set-chase',
  stunSeconds: 'pe-set-stun',
  reloadMinutes: 'pe-set-reload',
  sneakSeconds: 'pe-set-sneak',
  sneakCooldownSeconds: 'pe-set-sneak-cd',
  sprintSeconds: 'pe-set-sprint',
  sprintCooldownSeconds: 'pe-set-sprint-cd',
  phantoms: 'pe-set-phantoms',
  drawerNoise: 'pe-set-noise',
  phantomPick: 'pe-set-phantom-pick',
  flashlightMode: 'pe-set-flashlight',
  slowerPhantom: 'pe-set-slower-phantom',
};

const $ = <T extends HTMLElement = HTMLElement>(id: string): T => {
  const e = document.getElementById(id);
  if (!e) throw new Error(`lobby element #${id} missing from index.html`);
  return e as T;
};

export class LobbyScreen {
  private root = $('pe-lobby');
  private list = $<HTMLUListElement>('pe-lobby-player-list');
  private grid = $('pe-lobby-colour-grid');
  private readyBtn = $<HTMLButtonElement>('pe-lobby-ready');
  private copyStatus = $('pe-lobby-copy-status');
  private linkBox = $<HTMLInputElement>('pe-lobby-link');
  private selects = Object.fromEntries(
    Object.entries(SETTING_ELEMENT_IDS).map(([k, id]) => [k, $<HTMLSelectElement>(id)]),
  ) as Record<ShownSettingKey, HTMLSelectElement>;
  private confirm = $<HTMLDialogElement>('pe-lobby-confirm');
  private colourBtns = new Map<ColourId, HTMLButtonElement>();
  private unsub: () => void;
  private unsubEnd: () => void = () => {};
  private startedFired = false;
  /** R11-4: a Kick in flight (row index among the Kick buttons), focus moves on when it lands. */
  private pendingKick: { id: string; index: number } | null = null;
  private ac = new AbortController();
  private art: WaitHandle | null = null;

  /** `server`: the online game server (the invite link carries it), or null when offline. */
  constructor(private svc: EndingService, private cb: LobbyCallbacks, private server: string | null = null) {
    const on = (el: EventTarget, ev: string, f: (e: Event) => void) => el.addEventListener(ev, f, { signal: this.ac.signal });
    // Colour buttons (built once).
    this.grid.replaceChildren();
    for (const c of PLAYER_COLOURS) {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'pe-colour'; b.dataset.colour = c.id;
      b.style.setProperty('--pe-swatch', c.hex);
      b.setAttribute('aria-label', c.name); b.title = c.name;
      on(b, 'click', () => this.svc.setColour(c.id));
      this.grid.append(b);
      this.colourBtns.set(c.id, b);
    }
    // Settings selects (options built once from the placeholder limits).
    const fill = (sel: HTMLSelectElement, values: Array<string | number | boolean>, text: (v: any) => string) => {
      sel.replaceChildren(...values.map((v) => { const o = document.createElement('option'); o.value = String(v); o.textContent = text(v); return o; }));
    };
    const range = (l: { min: number; max: number; step: number }) => { const r: number[] = []; for (let v = l.min; v <= l.max; v += l.step) r.push(v); return r; };
    for (const d of VISIBLE_NUMERIC_SETTINGS) {
      const sel = this.selects[d.key as Exclude<NumericSettingKey, 'hidingMinutes'>];
      fill(sel, range(d), (v: number) => numberText(d, v));
      // '' / junk (or a refused value) reverts to the room's current value; never clamps to the min.
      on(sel, 'change', () => {
        const v = parseSettingInput(sel.value);
        if (v === null || !this.svc.updateSettings({ [d.key]: v }).ok) this.render(this.svc.getState());
      });
    }
    fill(this.selects.drawerNoise, [...DRAWER_NOISE.options], (v: DrawerNoise) => NOISE_LABEL[v]);
    on(this.selects.drawerNoise, 'change', () => {
      if (!this.svc.updateSettings({ drawerNoise: this.selects.drawerNoise.value as DrawerNoise }).ok) this.render(this.svc.getState());
    });
    const onOff = (v: boolean) => (v ? 'On' : 'Off');
    fill(this.selects.flashlightMode, [false, true], onOff);
    fill(this.selects.slowerPhantom, [false, true], onOff);
    on(this.selects.flashlightMode, 'change', () => {
      if (!this.svc.updateSettings({ flashlightMode: this.selects.flashlightMode.value === 'true' }).ok) this.render(this.svc.getState());
    });
    on(this.selects.slowerPhantom, 'change', () => {
      if (!this.svc.updateSettings({ slowerPhantom: this.selects.slowerPhantom.value === 'true' }).ok) this.render(this.svc.getState());
    });
    const originalBtn = document.getElementById('pe-set-original');
    if (originalBtn) {
      on(originalBtn, 'click', () => {
        if (!this.svc.updateSettings({ ...ORIGINAL_GAMEPLAY_SETTINGS }).ok) this.render(this.svc.getState());
      });
    }
    // Phantom: Random or a picked player (options follow the player list in render()).
    on(this.selects.phantomPick, 'change', () => {
      if (!this.svc.updateSettings({ phantomPick: this.selects.phantomPick.value }).ok) this.render(this.svc.getState());
    });

    const settingsBtn = document.getElementById('pe-lobby-settings-btn');
    const settingsPanel = document.getElementById('pe-lobby-settings');
    if (settingsBtn && settingsPanel) {
      on(settingsBtn, 'click', () => {
        const open = settingsPanel.hasAttribute('hidden');
        settingsPanel.toggleAttribute('hidden', !open);
        settingsBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
      });
    }
    const music = document.getElementById('pe-set-music') as HTMLInputElement | null;
    const sfx = document.getElementById('pe-set-sfx') as HTMLInputElement | null;
    const vol = document.getElementById('pe-set-volume') as HTMLInputElement | null;
    const prefs = loadAudioPrefs();
    if (music) music.checked = prefs.music;
    if (sfx) sfx.checked = prefs.sfx;
    if (vol) vol.value = String(Math.round(prefs.volume * 100));
    if (music) on(music, 'change', () => updateAudioPrefs({ music: music.checked }));
    if (sfx) on(sfx, 'change', () => updateAudioPrefs({ sfx: sfx.checked }));
    if (vol) on(vol, 'input', () => updateAudioPrefs({ volume: Number(vol.value) / 100 }));

    on(this.readyBtn, 'click', () => { const me = this.self(); if (me) this.svc.setReady(!me.ready); });
    on($('pe-lobby-start'), 'click', () => {
      if (this.svc.allReady()) { this.start(); return; }
      // Not everyone is ready: ask first (HTML dialog, restyle via #pe-lobby-confirm).
      const s = this.svc.getState();
      const waiting = s.players.filter((p) => !p.ready && p.id !== s.hostId).map((p) => p.nickname);
      $('pe-lobby-confirm-detail').textContent = `Not ready: ${waiting.join(', ')}`;
      this.confirm.returnValue = '';
      this.confirm.showModal();
      $('pe-lobby-confirm-cancel').focus();
    });
    // Closing the dialog (buttons, Escape) resolves it; only "ok" starts.
    on(this.confirm, 'close', () => { if (this.confirm.returnValue === 'ok') this.start(); });
    on($('pe-lobby-leave'), 'click', () => this.leave());
    on($('pe-lobby-copy'), 'click', () => this.copyLink());
    const share = $<HTMLButtonElement>('pe-lobby-share');
    share.hidden = typeof navigator.share !== 'function';
    on(share, 'click', () => navigator.share?.({ title: 'Phantom Escape', text: `Join my Phantom Escape room ${this.svc.getState().code}`, url: this.link() }).catch(() => {}));
    on(this.list, 'click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLButtonElement>('.pe-lobby-kick');
      if (!b?.dataset.playerId) return;
      const index = [...this.list.querySelectorAll('.pe-lobby-kick')].indexOf(b);
      this.pendingKick = { id: b.dataset.playerId, index };
      if (!this.svc.kick(b.dataset.playerId).ok) this.pendingKick = null;
    });

    this.unsub = this.svc.onChange((s) => this.render(s));
    if (this.svc.onEnd) {
      this.unsubEnd = this.svc.onEnd((reason) => {
        if (this.confirm.open) this.confirm.close();
        this.destroy();
        this.cb.onEnded?.(reason);
      });
    }
    // Online rooms are real: replace the offline "only on this device" notice.
    if (server) $('pe-lobby-notice').textContent = 'Online trial room: friends with the invite link can join (up to 15).';
    // R12-4: an offline room is only on this device; an invite link would lead nowhere.
    const copy = $<HTMLButtonElement>('pe-lobby-copy');
    copy.disabled = !server;
    if (!server) { share.hidden = true; this.copyStatus.textContent = 'Offline room: invites need the online game (a game server).'; }
    else this.copyStatus.textContent = '';
    this.art = mountWaitingArt($('pe-lobby'), 'foyer');
    this.render(this.svc.getState());
  }

  /** Host: ask to start. The game starts for everyone once the room says it started (render). */
  private start(): void {
    this.svc.start();
  }

  /** ?room=CODE, plus &server= when online (a friend only has to open it). */
  private link(): string {
    return onlineInviteLink(this.svc.getState().code, this.server, window.location);
  }

  /** Leave the room (Leave button, browser Back). */
  leave(): void {
    if (this.confirm.open) this.confirm.close();
    this.svc.leave();
    this.destroy();
    this.cb.onLeave();
  }

  destroy(): void {
    this.unsub();
    this.unsubEnd();
    this.ac.abort();
    this.art?.destroy();
    this.art = null;
  }

  private self(): LobbyPlayer | undefined {
    const s = this.svc.getState();
    return s.players.find((p) => p.id === s.selfId);
  }

  private render(s: LobbyState): void {
    if (s.started && !this.startedFired) {
      // Started (by this host, or online by the room's host): everyone goes into the house.
      this.startedFired = true;
      const self = s.players.find((p) => p.id === s.selfId);
      if (self) this.cb.onStart(self, s.settings);
      return;
    }
    const me = s.players.find((p) => p.id === s.selfId);
    const isHost = s.selfId === s.hostId;
    this.root.dataset.role = isHost ? 'host' : 'player';
    $('pe-lobby-role').textContent = isHost ? '(host)' : '(player)';
    $('pe-lobby-code').textContent = s.code;

    // Player list (textContent only: nicknames are untrusted). The host is always ready (R11-2):
    // its row says only "Host", and the count is of the other players.
    const others = s.players.filter((p) => p.id !== s.hostId);
    const ready = others.filter((p) => p.ready).length;
    $('pe-lobby-ready-count').textContent = others.length ? `${ready}/${others.length} ready` : 'waiting for players';
    const focusedKick = (document.activeElement as HTMLElement | null)?.closest?.('.pe-lobby-kick') as HTMLElement | null;
    const keepFocusOn = focusedKick && this.list.contains(focusedKick) ? focusedKick.dataset.playerId : undefined;
    const hexes = s.players.map((p) => PLAYER_COLOURS.find((c) => c.id === p.colour)?.hex ?? PLAYER_COLOURS[0].hex);
    this.art?.setAvatars(hexes);
    this.cb.onAvatars?.(hexes);
    this.list.replaceChildren(...s.players.map((p) => {
      const li = document.createElement('li');
      li.className = 'pe-lobby-player'; li.dataset.playerId = p.id;
      if (p.id === s.selfId) li.classList.add('pe-self');
      if (p.away) li.classList.add('pe-away'); // online: dropped, seat held while reconnecting
      const sw = document.createElement('span'); sw.className = 'pe-lobby-swatch';
      sw.style.setProperty('--pe-swatch', PLAYER_COLOURS.find((c) => c.id === p.colour)!.hex);
      sw.title = PLAYER_COLOURS.find((c) => c.id === p.colour)!.name;
      const name = document.createElement('span'); name.className = 'pe-lobby-name';
      name.textContent = p.nickname + (p.id === s.selfId ? ' (you)' : '');
      const tags = document.createElement('span'); tags.className = 'pe-lobby-tags';
      if (p.isHost) { const h = document.createElement('span'); h.className = 'pe-lobby-host-badge'; h.textContent = 'Host'; tags.append(h); }
      if (!p.isHost) {
        const r = document.createElement('span'); r.className = 'pe-lobby-ready-state'; r.dataset.ready = String(p.ready);
        r.textContent = p.ready ? 'Ready' : 'Not ready'; tags.append(r);
      }
      if (p.away) { const a = document.createElement('span'); a.className = 'pe-lobby-away'; a.textContent = 'Reconnecting…'; tags.append(a); }
      li.append(sw, name, tags);
      if (isHost && p.id !== s.selfId) {
        const k = document.createElement('button'); k.type = 'button'; k.className = 'pe-lobby-kick'; k.dataset.playerId = p.id;
        k.textContent = 'Kick'; k.setAttribute('aria-label', `Kick ${p.nickname}`);
        li.append(k);
      }
      return li;
    }));
    this.restoreKickFocus(s, keepFocusOn);

    // Colours: mine pressed, taken ones disabled.
    for (const [id, b] of this.colourBtns) {
      const owner = s.players.find((p) => p.colour === id);
      b.setAttribute('aria-pressed', String(owner?.id === s.selfId));
      b.disabled = !!owner && owner.id !== s.selfId;
      b.setAttribute('aria-label', `${PLAYER_COLOURS.find((c) => c.id === id)!.name}${b.disabled ? ' (taken)' : ''}`);
    }

    // Settings: editable for the host, read-only text for players.
    $('pe-lobby-host-settings').hidden = !isHost;
    $('pe-lobby-settings-readonly').hidden = isHost;
    $('pe-lobby-settings-note').textContent = isHost ? '' : '(set by the host)';
    const pickSel = this.selects.phantomPick;
    const pickOpts = [[PHANTOM_RANDOM, 'Random'], ...s.players.map((p) => [p.id, p.nickname])];
    if (pickSel.options.length !== pickOpts.length || pickOpts.some(([v, t], i) => pickSel.options[i]?.value !== v || pickSel.options[i]?.textContent !== t)) {
      pickSel.replaceChildren(...pickOpts.map(([v, t]) => { const o = document.createElement('option'); o.value = v; o.textContent = t; return o; }));
    }
    for (const k of Object.keys(this.selects) as ShownSettingKey[]) {
      if (k === 'flashlightMode') this.selects[k].value = String(s.settings.flashlightMode === true);
      else if (k === 'slowerPhantom') this.selects[k].value = String(s.settings.slowerPhantom !== false);
      else this.selects[k].value = String(s.settings[k] ?? PHANTOM_RANDOM);
    }
    // Phantoms: at most one fewer than the players (the room re-clamps as players come and go).
    const cap = maxPhantoms(s.players.length);
    for (const o of this.selects.phantoms.options) o.disabled = Number(o.value) > cap;
    const dl = $('pe-lobby-settings-readonly');
    dl.replaceChildren(...[
      ['Flashlight mode', s.settings.flashlightMode === true ? 'On' : 'Off'] as const,
      ['Slower Phantom (catching)', s.settings.slowerPhantom !== false ? 'On' : 'Off'] as const,
      ...VISIBLE_NUMERIC_SETTINGS.map((d) => [d.label, numberText(d, s.settings[d.key as NumericSettingKey])] as const),
      ['Drawer noise', NOISE_LABEL[s.settings.drawerNoise]] as const,
      ['Phantom', s.players.find((p) => p.id === s.settings.phantomPick)?.nickname ?? 'Random'] as const,
    ].flatMap(([k, v]) => { const dt = document.createElement('dt'); dt.textContent = k; const dd = document.createElement('dd'); dd.textContent = v; return [dt, dd]; }));

    // Actions. The host has no Ready toggle (always ready).
    this.readyBtn.hidden = isHost;
    this.readyBtn.setAttribute('aria-pressed', String(!!me?.ready));
    this.readyBtn.textContent = me?.ready ? 'Ready ✓' : 'Ready';
    $('pe-lobby-start').hidden = !isHost;
    $('pe-lobby-wait').hidden = isHost;
  }

  /**
   * R11-4: after a Kick lands, focus the next row's Kick, else the previous row's, else Start.
   * Any other re-render keeps focus on the Kick button that had it.
   */
  private restoreKickFocus(s: LobbyState, keep: string | undefined): void {
    const kicks = [...this.list.querySelectorAll<HTMLButtonElement>('.pe-lobby-kick')];
    const pk = this.pendingKick;
    if (pk && !s.players.some((p) => p.id === pk.id)) {
      this.pendingKick = null;
      const target = kicks[pk.index] ?? kicks[pk.index - 1] ?? $<HTMLButtonElement>('pe-lobby-start');
      target.focus({ preventScroll: false });
      return;
    }
    if (keep) kicks.find((k) => k.dataset.playerId === keep)?.focus({ preventScroll: true });
  }

  /** Copy the invite link: Clipboard API, then execCommand, then show it selected. */
  private async copyLink(): Promise<void> {
    const link = this.link();
    let copied = false;
    try { await navigator.clipboard.writeText(link); copied = true; } catch { /* no permission / insecure context */ }
    if (!copied) {
      this.linkBox.value = link; this.linkBox.hidden = false;
      this.linkBox.focus(); this.linkBox.select();
      try { copied = document.execCommand('copy'); } catch { copied = false; }
    }
    if (copied) this.linkBox.hidden = true;
    this.copyStatus.textContent = copied ? 'Invite link copied.' : 'Copy the link above to invite players.';
  }
}
