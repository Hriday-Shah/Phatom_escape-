/**
 * Placeholder homepage behaviour. The markup is in index.html (#pe-home and its views), the
 * theme in home.css; this file only wires them up, so the visuals can be redesigned freely as
 * long as the element ids stay.
 *
 * History (R10-3): How to play, Story and the lobby each push a history entry, so browser /
 * Android Back returns to the homepage (and leaves the lobby). Their Back buttons go back
 * through history too.
 */
import './home.css';
import '../fx/cinematics.css';
import {
  cleanNickname, displayNickname, fixNicknameInput, fixRoomCodeInput, isFullRoomCode, loadNickname, loadSoundOn, saveNickname,
  saveSoundOn,
} from './settings';
import { LobbyScreen } from '../lobby/LobbyScreen';
import { ColourId, LobbyService, LobbySettings, LocalLobbyService, MAX_PLAYERS } from '../lobby/lobby';
import { ColyseusLobbyService, JoinError, loadSeat } from '../net/ColyseusLobbyService';
import { REJOIN_FAILED_TEXT } from '../net/resumeSeat';
import { bindNetOverlay } from '../net/NetOverlay';
import { JOIN_FAILURE_TEXT, WAKING_TEXT } from '../net/protocol';
import { OFFLINE_JOIN_TEXT, joinPrompt } from './joinPrompt';
import { mountHauntBackdrop, type HauntHandle } from './hauntBackdrop';
import { playCinematic, registerLoginLobby } from '../fx/cinematics';
import { bindAudioDirector, setAudioMode, unlockAudio } from '../audio/director';
import './phone.css'; // phone layouts (after home/lobby CSS so they win below 1024 px)
export { OFFLINE_JOIN_TEXT, joinPrompt };

export interface StartInfo {
  nickname: string; colour?: ColourId; settings?: LobbySettings;
  /** Room code, used as the offline mini-game / item seed. */
  seed?: string;
  /** Online room: the connection the game keeps using; absent offline. */
  net?: ColyseusLobbyService;
}

const ENDED_TEXT = {
  kicked: 'The host removed you from the room.',
  lost: "Connection lost: couldn't get back into the room in time.",
  closed: 'The room was closed by the game server.',
};

export interface HomeCallbacks {
  /** The host started the game from the lobby (stage 1: the single-player house). */
  onStartGame(info: StartInfo): void;
  /** Sound toggled (wired to Phaser's global mute). */
  onSoundChange(on: boolean): void;
}

type View = 'main' | 'howto' | 'story' | 'lobby';

/**
 * How a lobby was reached. Entering a lobby is the zoom into the castle (login-lobby) only; the
 * door opens later, when the host starts the game (door-game, GameScene). A player's own Create /
 * Join / "Play offline instead" tap on Home, and Play again, earn the zoom. Landing on Home (first
 * visit, back from a game), a resumed seat and debug entries never play it.
 */
export type LobbyEntry = 'create' | 'join' | 'again' | 'quiet';
export function playsLoginLobby(entry: LobbyEntry, byUser: boolean, onHome: boolean): boolean {
  if (!onHome) return false;
  if (entry === 'again') return true;
  return (entry === 'create' || entry === 'join') && byUser;
}
const HISTORY_KEY = 'peView';

export class HomeScreen {
  private root = document.getElementById('pe-home') as HTMLElement;
  private views: Record<View, HTMLElement> = {
    main: this.el('pe-view-main'),
    howto: this.el('pe-view-howto'), story: this.el('pe-view-story'), lobby: this.el('pe-lobby'),
  };
  private nickname = this.el<HTMLInputElement>('pe-nickname');
  private roomCode = this.el<HTMLInputElement>('pe-room-code');
  private joinBtn = this.el<HTMLButtonElement>('pe-join-room');
  private joinMessage = this.el('pe-join-message');
  private soundBtn = this.el<HTMLButtonElement>('pe-sound-toggle');
  private soundOn = loadSoundOn();
  private lastOpener: HTMLElement | null = null;
  private lastByKeyboard = false;
  private lobby: LobbyScreen | null = null;
  /** Online trial: the game server for this tab (?server=...), null = offline local mode. */
  private server: string | null = null;
  private busy = false;
  private homeMessage = this.el('pe-home-message');
  private current: View = 'main';
  private ac = new AbortController();
  private haunt: HauntHandle | null = null;
  /** A lobby reveal (transition + door) is running: ignore a second Create / Join meanwhile. */
  private revealing = false;

  constructor(private cb: HomeCallbacks) {
    const on = (el: EventTarget, ev: string, f: (e: any) => void) => el.addEventListener(ev, f, { signal: this.ac.signal });
    bindAudioDirector();
    setAudioMode('menu');
    this.nickname.value = loadNickname();

    // Nickname: invisible characters stripped and 16 grapheme clusters max while typing (R10-2).
    on(this.nickname, 'input', (e: InputEvent) => { if (!e.isComposing) this.fixNickname(); });
    on(this.nickname, 'compositionend', () => this.fixNickname());
    on(this.nickname, 'change', () => { this.nickname.value = cleanNickname(this.nickname.value); saveNickname(this.nickname.value); });
    on(this.nickname, 'keydown', (e: KeyboardEvent) => { if (e.key === 'Enter') { this.nickname.blur(); this.commitNickname(); } });
    on(this.nickname, 'blur', () => this.commitNickname());

    // Room code: only what's typed is upper-cased / filtered, caret kept, full = refuse (R10-1).
    on(this.roomCode, 'input', (e: InputEvent) => { if (!e.isComposing) this.fixRoomCode(); });
    on(this.roomCode, 'compositionend', () => this.fixRoomCode());
    on(this.roomCode, 'keydown', (e: KeyboardEvent) => { if (e.key === 'Enter') this.join(e.isTrusted); });

    on(this.el('pe-create-room'), 'click', (e: MouseEvent) => this.openLobby('host', false, e.isTrusted ? 'create' : 'quiet'));
    on(this.el('pe-offline-choice'), 'click', (e: MouseEvent) => this.playOffline(e.isTrusted));
    on(this.joinBtn, 'click', (e: MouseEvent) => this.join(e.isTrusted));
    on(this.el('pe-how-to-play'), 'click', (e: MouseEvent) => this.go('howto', e));
    on(this.el('pe-story'), 'click', (e: MouseEvent) => this.go('story', e));
    on(this.el('pe-howto-back'), 'click', (e: MouseEvent) => this.back(e));
    on(this.el('pe-story-back'), 'click', (e: MouseEvent) => this.back(e));
    on(this.soundBtn, 'click', () => this.setSound(!this.soundOn));
    // Escape goes back from How to play / Story.
    on(document, 'keydown', (e: KeyboardEvent) => {
      if (e.key === 'Escape' && (this.current === 'howto' || this.current === 'story')) { this.lastByKeyboard = true; history.back(); }
    });
    on(window, 'popstate', (e: PopStateEvent) => this.onPop(e.state));
    // The default "Enter a 6-character code" hint is marked so the tight phone-landscape column
    // can drop it; real messages (errors, Joining…) always show.
    const hint = joinPrompt(false, false);
    const syncHint = () => { this.joinMessage.dataset.hint = String(this.joinMessage.textContent === hint); };
    if (typeof MutationObserver === 'function') {
      const mo = new MutationObserver(syncHint);
      mo.observe(this.joinMessage, { childList: true, characterData: true, subtree: true });
      this.ac.signal.addEventListener('abort', () => mo.disconnect());
    }
    this.renderSound();
    this.renderJoin();
    syncHint();
    this.haunt = mountHauntBackdrop(this.root);
    // login → lobby plays in the login art layer (z 0), below the menu
    const haunt = this.haunt;
    registerLoginLobby(() => haunt.playJoinZoom());
  }

  /** Show the homepage; `room` pre-fills the join code (?room=CODE); `lobby` opens a debug lobby. */
  open(opts: { room?: string | null; lobby?: 'host' | 'player' | null; server?: string | null; afterGame?: boolean; playAgain?: boolean } = {}): void {
    this.root.hidden = false;
    this.server = opts.lobby ? null : opts.server ?? null; // debug lobbies stay local
    this.renderMode();
    this.el('pe-offline-choice').hidden = true;
    // Back from a game (Quit / Back): land on Create room, not <body>.
    if (opts.afterGame || opts.playAgain) { this.lastOpener = this.el('pe-create-room'); this.homeMessage.textContent = ''; }
    if (opts.room) { this.roomCode.value = opts.room; this.renderJoin(); }
    // Home always lands on the full menu; the name field lives on the same card (there is
    // no separate login gate any more, which used to hide the whole menu on a first visit).
    const land: View = 'main';
    history.replaceState({ ...(history.state ?? {}), [HISTORY_KEY]: land }, '');
    this.show(land);
    if (opts.lobby) this.openLobby(opts.lobby, true);
    else if (opts.playAgain) this.openLobby('host', false, 'again'); // zoom into the castle -> lobby (door on game start)
    else if (this.server && !opts.afterGame) void this.resume(this.server);
  }

  private renderMode(): void {
    this.el('pe-online-status').textContent = this.server ? 'Online: Create and Join use real rooms on the game server.' : '';
  }

  /** Reloaded the tab while in an online room: take the seat back (lobby or straight into the game). */
  private async resume(server: string): Promise<void> {
    this.setBusy(true);
    this.homeMessage.textContent = 'Rejoining your room…';
    const seat = loadSeat(server);
    const svc = await ColyseusLobbyService.resume(server);
    this.setBusy(false);
    if (svc) {
      this.homeMessage.textContent = '';
      this.showLobby(svc, server); // a started room goes straight into the house
      return;
    }
    // Seat gone or the server never held it (an older host that has not been redeployed).
    this.homeMessage.textContent = REJOIN_FAILED_TEXT;
    if (seat?.code) { this.roomCode.value = seat.code; this.renderJoin(); }
  }

  /** The server this visit uses (null after "Play offline instead"), for the next homepage. */
  get serverInUse(): string | null { return this.server; }

  /**
   * Hide the homepage and drop its listeners once the game starts. The markup stays in the
   * page (hidden), so a new HomeScreen can open it again after the game (Quit / Back).
   */
  close(): void {
    this.ac.abort();
    this.lobby?.destroy();
    this.lobby = null;
    (document.activeElement as HTMLElement | null)?.blur?.(); // dismiss a mobile keyboard
    this.root.hidden = true;
    registerLoginLobby(null); // a closed homepage's backdrop can never be asked to play
    this.haunt?.setScene('still');
    this.haunt?.destroy();
    this.haunt = null;
  }

  // ---- views & history ----

  private go(view: View, e?: MouseEvent): void {
    this.lastOpener = (e?.currentTarget as HTMLElement) ?? null;
    this.lastByKeyboard = !!e && e.detail === 0; // a click from Enter / Space has detail 0
    history.pushState({ ...(history.state ?? {}), [HISTORY_KEY]: view }, '');
    this.show(view);
  }

  /** On-screen Back: same as the browser's (our entry is on top), else just show main. */
  private back(e?: MouseEvent): void {
    this.lastByKeyboard = !!e && e.detail === 0;
    if (history.state?.[HISTORY_KEY] && history.state[HISTORY_KEY] !== 'main' && history.state[HISTORY_KEY] !== 'login') history.back(); // 'login': an old entry
    else this.show('main');
  }

  private onPop(state: any): void {
    const view: View = state?.[HISTORY_KEY] ?? 'main';
    // Back out of the lobby leaves the room (its onLeave then shows main; history is already popped).
    if (this.current === 'lobby' && view !== 'lobby' && this.lobby) { this.lobby.leave(); return; }
    if (view === 'lobby' && !this.lobby) { history.back(); return; } // forward into a room already left
    this.show(view === 'main' || view === 'howto' || view === 'story' || view === 'lobby' ? view : 'main');
  }

  private show(view: View): void {
    this.current = view;
    for (const [k, el] of Object.entries(this.views)) el.hidden = k !== view;
    if (view !== 'main') this.views[view].scrollTop = 0;
    this.haunt?.setScene(view === 'main' ? 'home' : view === 'lobby' ? 'lobby' : 'login');
    // Keyboard users land on the view's first control and back on the opener on return; after
    // a pointer, focus moves silently to the view (no ring: :focus-visible only, R10).
    if (view === 'main') {
      if (this.lastOpener?.isConnected && !this.lastOpener.closest('[hidden]')) this.lastOpener.focus({ preventScroll: true });
    } else if (this.lastByKeyboard) {
      this.views[view].querySelector<HTMLElement>('button:not([disabled]), select, input')?.focus({ preventScroll: true });
    } else {
      this.views[view].setAttribute('tabindex', '-1');
      this.views[view].focus({ preventScroll: true });
    }
  }

  // ---- lobby ----

  private openLobby(role: 'host' | 'player', debugEntry = false, entry: LobbyEntry = 'quiet'): void {
    if (this.busy || this.revealing) return;
    this.homeMessage.textContent = '';
    const name = displayNickname(this.nickname.value);
    saveNickname(cleanNickname(this.nickname.value));
    if (this.server && !debugEntry) { void this.openOnline(role, name, this.server, entry); return; }
    // R12-4: offline there is no room to join (a room lives on its host's device): never fake one.
    if (role === 'player' && !debugEntry) { this.joinMessage.textContent = OFFLINE_JOIN_TEXT; return; }
    // Stage 1: local room. The debug entries add placeholder players; a real Create is just you
    // (a joined room needs a placeholder host to follow).
    const rawSeats = new URLSearchParams(window.location.search).get('seats');
    const seatsQ = rawSeats != null && rawSeats !== '' ? Number(rawSeats) : NaN;
    const seats = debugEntry && Number.isFinite(seatsQ) && seatsQ > 0
      ? Math.max(1, Math.min(MAX_PLAYERS, Math.round(seatsQ)))
      : 3;
    const svc = role === 'host'
      ? LocalLobbyService.create(name, { placeholders: debugEntry ? seats - 1 : 0 })
      : LocalLobbyService.joinLocal(name, isFullRoomCode(this.roomCode.value) ? this.roomCode.value : 'DEBUG1', { placeholders: debugEntry ? Math.max(0, seats - 2) : 0 });
    void this.revealLobby(svc, null, debugEntry ? 'none' : this.motionFor(entry));
  }

  /** The zoom for the player's own Create / Join from Home and Play again; otherwise none. */
  private motionFor(entry: LobbyEntry): 'zoom' | 'none' {
    return playsLoginLobby(entry, entry !== 'quiet', this.current === 'main' && !this.root.hidden) ? 'zoom' : 'none';
  }

  /**
   * Online: create / join a real room on the server; friendly messages when it fails. If the
   * server can't be reached, offer "Play offline instead" (never a silent fallback).
   */
  private async openOnline(role: 'host' | 'player', name: string, server: string, entry: LobbyEntry): Promise<void> {
    const msgEl = role === 'host' ? this.homeMessage : this.joinMessage;
    this.setBusy(true);
    this.homeMessage.textContent = ''; msgEl.textContent = role === 'host' ? 'Creating room…' : 'Joining room…';
    this.el('pe-offline-choice').hidden = true;
    // A sleeping free-tier server: say so, and offer offline play while it wakes.
    const awake = await ColyseusLobbyService.wake(server, () => {
      msgEl.textContent = WAKING_TEXT;
      this.el('pe-offline-choice').hidden = false;
    }, undefined, () => this.server !== server);
    if (this.server !== server) return; // chose "Play offline instead" meanwhile
    if (!awake) {
      this.setBusy(false);
      if (role === 'player') this.renderJoin();
      msgEl.textContent = JOIN_FAILURE_TEXT.unreachable;
      this.el('pe-offline-choice').hidden = false;
      return;
    }
    this.el('pe-offline-choice').hidden = true;
    msgEl.textContent = role === 'host' ? 'Creating room…' : 'Joining room…';
    try {
      const svc = role === 'host'
        ? await ColyseusLobbyService.create(server, name)
        : await ColyseusLobbyService.join(server, this.roomCode.value, name);
      msgEl.textContent = '';
      this.setBusy(false);
      void this.revealLobby(svc, server, this.motionFor(entry));
    } catch (e) {
      this.setBusy(false);
      if (role === 'player') this.renderJoin();
      const reason = e instanceof JoinError ? e.reason : 'unreachable';
      msgEl.textContent = JOIN_FAILURE_TEXT[reason];
      if (reason === 'unreachable') this.el('pe-offline-choice').hidden = false;
    }
  }

  /** "Play offline instead": this visit uses the local (this device only) mode. */
  private playOffline(byUser = true): void {
    this.server = null; // also stops a wait for a sleeping server
    this.setBusy(false);
    this.el('pe-offline-choice').hidden = true;
    this.homeMessage.textContent = ''; this.renderJoin();
    this.el('pe-online-status').textContent = 'Offline: this device only.';
    this.openLobby('host', false, byUser ? 'create' : 'quiet');
  }

  /**
   * Play the zoom into the castle (login-lobby, menu stays up) then open the lobby. No door here:
   * the door opens when the host starts the game. Skippable; never holds a server timer.
   * `motion` 'none': no zoom (debug entries, an untrusted click).
   */
  private async revealLobby(svc: LobbyService, server: string | null, motion: 'zoom' | 'none'): Promise<void> {
    void unlockAudio();
    if (motion === 'zoom' && this.haunt) {
      this.revealing = true;
      try { await playCinematic('login-lobby'); } catch { /* backdrop gone */ } finally { this.revealing = false; }
    }
    if (this.root.hidden) return;
    this.showLobby(svc, server);
    setAudioMode('menu');
  }

  private showLobby(svc: LobbyService, server: string | null): void {
    this.lobby?.destroy();
    if (svc instanceof ColyseusLobbyService) bindNetOverlay(svc);
    this.lobby = new LobbyScreen(svc, {
      onLeave: () => {
        this.lobby = null;
        // R11-4: back on the homepage, focus Create room (not <body>).
        this.lastOpener = this.el('pe-create-room');
        if (history.state?.[HISTORY_KEY] === 'lobby') history.back(); else this.show('main');
      },
      onStart: (self, settings) => this.cb.onStartGame({
        nickname: self.nickname, colour: self.colour, settings,
        seed: svc.getState().code,
        net: svc instanceof ColyseusLobbyService ? svc : undefined,
      }),
      onEnded: (reason) => {
        this.lobby = null;
        this.lastOpener = this.el('pe-create-room'); // R12-8: kicked / lost -> focus Create room
        if (history.state?.[HISTORY_KEY] === 'lobby') history.back(); else this.show('main');
        this.homeMessage.textContent = ENDED_TEXT[reason];
      },
      onAvatars: (hexes) => this.haunt?.setAvatars(hexes),
    }, server);
    // A resumed seat in a started room went straight into the game (the homepage is closed):
    // no lobby history entry on top of the game's.
    if (this.root.hidden) return;
    this.go('lobby');
  }

  private setBusy(b: boolean): void {
    this.busy = b;
    (this.el('pe-create-room') as HTMLButtonElement).disabled = b;
    this.joinBtn.disabled = b || !isFullRoomCode(this.roomCode.value);
  }

  private join(byUser = true): void {
    if (!isFullRoomCode(this.roomCode.value)) { this.renderJoin(); return; }
    this.openLobby('player', false, byUser ? 'join' : 'quiet');
  }

  // ---- inputs ----

  private fixNickname(): void {
    const el = this.nickname;
    const r = fixNicknameInput(el.value, el.selectionStart ?? el.value.length);
    if (r.value !== el.value) { el.value = r.value; el.setSelectionRange(r.caret, r.caret); }
    saveNickname(cleanNickname(el.value));
  }

  private fixRoomCode(): void {
    const el = this.roomCode;
    const r = fixRoomCodeInput(el.value, el.selectionStart ?? el.value.length);
    if (r.value !== el.value) { el.value = r.value; el.setSelectionRange(r.caret, r.caret); }
    this.renderJoin();
  }

  /** The name may be empty: it displays as Player. */
  private commitNickname(): void {
    this.nickname.value = cleanNickname(this.nickname.value);
    saveNickname(this.nickname.value);
  }

  /** Join is enabled only with a full 6-character code. */
  private renderJoin(): void {
    const full = isFullRoomCode(this.roomCode.value);
    this.joinBtn.disabled = !full || this.busy;
    this.joinMessage.textContent = joinPrompt(full, !!this.server);
  }

  private setSound(on: boolean): void {
    this.soundOn = on;
    saveSoundOn(on);
    this.renderSound();
    this.cb.onSoundChange(on);
  }

  private renderSound(): void {
    this.soundBtn.setAttribute('aria-pressed', String(this.soundOn));
    this.soundBtn.textContent = `Sound: ${this.soundOn ? 'On' : 'Off'}`;
  }

  private el<T extends HTMLElement = HTMLElement>(id: string): T {
    const e = document.getElementById(id);
    if (!e) throw new Error(`homepage element #${id} missing from index.html`);
    return e as T;
  }
}
