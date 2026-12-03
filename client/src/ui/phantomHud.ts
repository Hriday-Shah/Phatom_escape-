/**
 * Phantom hide item picker (overlay) and the search-start reveal banner for non-Phantoms.
 */
import './phantomHud.css';
import { toyCarArtKey, type ToyCarColour, type WorldItem } from '../logic/items';
import { CODE_CSS, CODE_GLYPH, codeIsUnique, cycleCodeSlot } from '../logic/escapeCode';
import { hideInstanceAlreadyPlaced } from '../logic/hidePlacement';
import {
  BEDROOM_HIDE_LIMIT, BEDROOM_KEY_ERROR, BEDROOM_LIMIT_ERROR, bedroomItemCount,
} from '../logic/bedroomHide';
import {
  type HideMenuSlot,
  hideSlotById,
  itemIconSrc,
  remainingHideSlots,
} from './phantomHideItems';
import { hidingComplete } from './phantomHideSlots';
import { DEV_SKIP_HIDING } from '../logic/devFlags';
import { qaHooksAllowed } from '../config/debugFlags';
import {
  endAvatarRoster,
  playEndAnim,
  skipEndAnim,
  stopEndAnim,
  type EndResult,
} from '../fx/endings';
import { sting } from '../audio/director';
import { shouldPlayChaseStartCue } from '../logic/chaseCue';
export { shouldPlayChaseStartCue };

export { hidePlacementErrorMessage } from './phantomHideItems';

function el<T extends HTMLElement = HTMLElement>(id: string): T | null {
  return document.getElementById(id) as T | null;
}


let toolsPointerBound = false;
function syncHideToolsPanel(): void {
  const panel = el('pe-hide-tools');
  if (!panel) return;
  const ids = ['pe-hide-open', 'pe-code-open', 'pe-end-hiding', 'pe-skip-hiding'];
  panel.hidden = ids.every((id) => { const b = el(id); return !b || b.hidden; });
  if (!toolsPointerBound) {
    toolsPointerBound = true;
    for (const ev of ['pointerdown', 'touchstart', 'mousedown']) {
      panel.addEventListener(ev, (e) => e.stopPropagation());
    }
  }
}

export function phantomRevealText(
  roles: readonly { id: string; role: string }[],
  players: readonly { id: string; nickname: string }[],
): string {
  const names = roles
    .filter((r) => r.role === 'phantom')
    .map((r) => players.find((p) => p.id === r.id)?.nickname || 'a Phantom');
  if (names.length === 0) return 'A Phantom is among you.';
  if (names.length === 1) return `${names[0]} is the Phantom.`;
  if (names.length === 2) return `The Phantoms are ${names[0]} and ${names[1]}.`;
  return `The Phantoms are ${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}.`;
}

export function showPhantomReveal(text: string): void {
  const root = el('pe-reveal');
  if (!root) return;
  root.textContent = text;
  root.hidden = false;
}

export function hidePhantomReveal(): void {
  const root = el('pe-reveal');
  if (root) root.hidden = true;
}

const CHASE_CUE_MS = 1800;
let chaseCueGen = 0;
let chaseCueTimer: ReturnType<typeof setTimeout> | null = null;

/** Brief, non-blocking banner + vignette. Respects the SFX toggle and reduced motion. */
export function showChaseStartCue(): void {
  const root = el('pe-chase-cue');
  if (!root) return;
  const gen = ++chaseCueGen;
  if (chaseCueTimer != null) {
    clearTimeout(chaseCueTimer);
    chaseCueTimer = null;
  }
  sting('phase');
  const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  root.classList.add('pe-chase-cue-anim');
  root.hidden = false;
  chaseCueTimer = setTimeout(() => {
    if (gen !== chaseCueGen) return;
    hideChaseStartCue();
  }, reduced ? 1400 : CHASE_CUE_MS);
}

export function hideChaseStartCue(): void {
  chaseCueGen += 1;
  if (chaseCueTimer != null) {
    clearTimeout(chaseCueTimer);
    chaseCueTimer = null;
  }
  const root = el('pe-chase-cue');
  if (!root) return;
  root.hidden = true;
  root.classList.remove('pe-chase-cue-anim');
}

export type EndScreenHandlers = { onAgain: () => void; onHome: () => void };

let endHandlers: EndScreenHandlers | null = null;
let endBound = false;

/** Play again leaves the ended room and opens a new host lobby; Home returns to the homepage. */
export function configureEndScreen(handlers: EndScreenHandlers): void {
  endHandlers = handlers;
  if (endBound) return;
  endBound = true;
  el('pe-escape-again')?.addEventListener('click', (e) => {
    e.stopPropagation();
    hideEscapeResult();
    endHandlers?.onAgain();
  });
  el('pe-escape-home')?.addEventListener('click', (e) => {
    e.stopPropagation();
    hideEscapeResult();
    endHandlers?.onHome();
  });
  const root = el('pe-escape');
  if (root) {
    for (const ev of ['pointerdown', 'touchstart', 'mousedown']) {
      root.addEventListener(ev, (e) => {
        e.stopPropagation();
        const t = e.target as HTMLElement | null;
        if (t?.closest('#pe-escape-actions, button, a')) return;
        finishEscapeResult();
      });
    }
  }
}

function escapeKind(result?: string): EndResult {
  return result === 'escaped' ? 'escaped' : 'phantom';
}

/** Jump the end card to its final frame: result, doors, avatars, and buttons. */
export function finishEscapeResult(): void {
  const root = el('pe-escape');
  if (!root || root.hidden) return;
  skipEndAnim();
  root.classList.add('is-final');
}

/** Gothic end-of-round card for every client: caught-all, escape, and time-out. */
export function showEscapeResult(
  title: string,
  summary = '',
  result?: string,
  roster?: readonly { id?: string; colour?: unknown; role?: string }[],
  selfId?: string | null,
  /** Who walked out (view.winnerId): the players-win runner wears the escaper's colour. */
  escaperId?: string | null,
): void {
  const root = el('pe-escape');
  const titleEl = el('pe-escape-title');
  const sum = el('pe-escape-summary');
  const canvas = el<HTMLCanvasElement>('pe-escape-stage');
  if (!root || !titleEl) return;
  stopEndAnim();
  titleEl.textContent = title;
  if (sum) sum.textContent = summary;
  const kind = escapeKind(result);
  const avatars = endAvatarRoster(roster, selfId, escaperId);
  root.dataset.result = kind;
  root.dataset.avatars = String(avatars.length);
  root.classList.remove('pe-escape-anim', 'is-final');
  root.hidden = false;
  void root.offsetWidth;
  root.classList.add('pe-escape-anim');
  const reduced =
    typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reduced) root.classList.add('is-final');
  const gen = ++escapeGen;
  if (canvas) {
    // Fire-and-forget: never await around timers, rejoin, or the end-of-round flow.
    void playEndAnim({ canvas, result: kind, avatars, reduced, banner: title }).then(() => {
      if (gen !== escapeGen || root.hidden) return;
      root.classList.add('is-final');
    });
  } else {
    root.classList.add('is-final');
  }
}

let escapeGen = 0;

export function hideEscapeResult(): void {
  escapeGen += 1;
  const root = el('pe-escape');
  stopEndAnim();
  const canvas = el<HTMLCanvasElement>('pe-escape-stage');
  if (canvas) {
    const ctx = canvas.getContext('2d');
    ctx?.clearRect(0, 0, canvas.width, canvas.height);
    canvas.width = 1;
    canvas.height = 1;
  }
  if (root) {
    root.hidden = true;
    root.classList.remove('pe-escape-anim', 'is-final');
    delete root.dataset.result;
    delete root.dataset.avatars;
  }
}

export function showSpectatorBanner(on: boolean): void {
  const root = el('pe-spectator');
  if (root) root.hidden = !on;
}

let menuPickId: string | null = null;
let confirmedSlot: HideMenuSlot | null = null;
let bound = false;
let lastError: string | null = null;

function syncOpenButton(): void {
  const open = el('pe-hide-open');
  const picked = el('pe-hide-picked');
  if (!open) return;
  if (confirmedSlot) {
    open.textContent = `Holding: ${confirmedSlot.label}`;
    if (picked) {
      picked.hidden = false;
      picked.textContent = `Selected: ${confirmedSlot.label}. Use a hiding spot to place it.`;
    }
  } else {
    open.textContent = 'Choose item';
    if (picked) picked.hidden = true;
  }
}

function setMenuOpen(open: boolean): void {
  const backdrop = el('pe-hide-backdrop');
  if (!backdrop) return;
  backdrop.hidden = !open;
  if (open) syncSelectEnabled();
}

function syncSelectEnabled(): void {
  const select = el<HTMLButtonElement>('pe-hide-select');
  if (select) select.disabled = menuPickId == null;
}

function refreshKindButtons(): void {
  const kinds = el('pe-hide-kinds');
  if (!kinds) return;
  for (const btn of kinds.querySelectorAll<HTMLButtonElement>('button[data-slot-id]')) {
    btn.setAttribute('aria-pressed', String(btn.dataset.slotId === menuPickId));
  }
}

function renderHideSlots(items: readonly WorldItem[]): void {
  const kinds = el('pe-hide-kinds');
  if (!kinds) return;
  const slots = remainingHideSlots(items);
  const nextIds = slots.map((s) => s.slotId);
  const prevIds = [...kinds.querySelectorAll<HTMLButtonElement>('button[data-slot-id]')].map((b) => b.dataset.slotId ?? '');
  // Pose ticks resend the item list. Rebuilding the buttons on every tick
  // swallowed clicks and froze the menu (select / close stopped working).
  if (nextIds.join(',') !== prevIds.join(',')) {
    kinds.replaceChildren();
    for (const slot of slots) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'pe-hide-item';
      b.dataset.slotId = slot.slotId;
      b.dataset.kind = slot.kind;
      if (slot.variant) b.dataset.variant = slot.variant;
      const img = document.createElement('img');
      img.src = itemIconSrc(slot.artKey);
      img.alt = '';
      img.width = 32;
      img.height = 32;
      const label = document.createElement('span');
      label.textContent = slot.label;
      b.append(img, label);
      kinds.appendChild(b);
    }
  }
  if (menuPickId && !slots.some((s) => s.slotId === menuPickId)) {
    menuPickId = slots[0]?.slotId ?? null;
  }
  if (confirmedSlot && hideInstanceAlreadyPlaced(confirmedSlot.kind, confirmedSlot.variant, items)) {
    confirmedSlot = null;
  }
  refreshKindButtons();
  syncSelectEnabled();
  syncOpenButton();
}

function bindHideMenu(): void {
  if (bound) return;
  const kinds = el('pe-hide-kinds');
  const openBtn = el('pe-hide-open');
  const backdrop = el('pe-hide-backdrop');
  const select = el('pe-hide-select');
  const cancel = el('pe-hide-cancel');
  if (!kinds || !openBtn || !backdrop || !select || !cancel) return;
  bound = true;

  openBtn.addEventListener('click', () => {
    lastError = null;
    setMenuOpen(true);
  });

  cancel.addEventListener('click', () => setMenuOpen(false));

  backdrop.addEventListener('click', (ev) => {
    if (ev.target === backdrop) setMenuOpen(false);
  });
  // Keep Phaser / joystick from seeing these pointers. Do not preventDefault —
  // that would swallow the pan the item list needs to scroll.
  for (const ev of ['pointerdown', 'touchstart', 'mousedown']) {
    backdrop.addEventListener(ev, (e) => e.stopPropagation());
  }

  const TAP_PX = 10;
  let press: { x: number; y: number; id: number; dragged: boolean } | null = null;
  kinds.addEventListener('pointerdown', (ev) => {
    press = { x: ev.clientX, y: ev.clientY, id: ev.pointerId, dragged: false };
  });
  kinds.addEventListener('pointermove', (ev) => {
    if (!press || ev.pointerId !== press.id) return;
    if (Math.hypot(ev.clientX - press.x, ev.clientY - press.y) > TAP_PX) press.dragged = true;
  });
  kinds.addEventListener('pointercancel', () => { press = null; });
  kinds.addEventListener('click', (ev) => {
    const dragged = !!press?.dragged;
    press = null;
    if (dragged) {
      ev.preventDefault();
      ev.stopPropagation();
      return;
    }
    const btn = (ev.target as HTMLElement | null)?.closest('button[data-slot-id]') as HTMLButtonElement | null;
    if (!btn || btn.disabled) return;
    menuPickId = btn.dataset.slotId!;
    refreshKindButtons();
    syncSelectEnabled();
  });

  select.addEventListener('click', () => {
    const slot = menuPickId ? hideSlotById(menuPickId) : null;
    if (!slot) return;
    confirmedSlot = slot;
    syncOpenButton();
    setMenuOpen(false);
    const err = el('pe-hide-error');
    if (err) err.textContent = '';
    lastError = null;
  });
}

export function getSelectedHideSlot(): HideMenuSlot | null {
  return confirmedSlot;
}

/** @deprecated Use getSelectedHideSlot */
export function getSelectedHideKind(): HideMenuSlot['kind'] | null {
  return confirmedSlot?.kind ?? null;
}

export function showPhantomHideControls(items: readonly WorldItem[]): void {
  bindHideMenu();
  const open = el('pe-hide-open');
  const rules = el('pe-hide-rules');
  if (!open) return;
  if (rules) rules.textContent = `${BEDROOM_LIMIT_ERROR} ${BEDROOM_KEY_ERROR}`;
  open.hidden = false;
  updateHideMenu(items);
  syncHideToolsPanel();
}

export function updateHideMenu(items: readonly WorldItem[], error?: string | null): void {
  if (error !== undefined) lastError = error;
  renderHideSlots(items);
  const count = el('pe-hide-count');
  if (count) count.textContent = `Bedroom used: ${bedroomItemCount(items)}/${BEDROOM_HIDE_LIMIT}`;
  const err = el('pe-hide-error');
  if (err) err.textContent = lastError ?? '';
}

export function hidePhantomHideControls(): void {
  const open = el('pe-hide-open');
  const backdrop = el('pe-hide-backdrop');
  if (open) open.hidden = true;
  if (backdrop) backdrop.hidden = true;
  syncHideToolsPanel();
  menuPickId = null;
  confirmedSlot = null;
  lastError = null;
}

/** @deprecated Use hidePhantomHideControls */
export const hideHideMenu = hidePhantomHideControls;


const DEFAULT_CODE: ToyCarColour[] = ['red', 'blue', 'violet', 'yellow'];
let draftCode: ToyCarColour[] = [...DEFAULT_CODE];
let committedCode: ToyCarColour[] | null = null;
let codeConfirmed = false;
let hidingActionsBound = false;
let onEndHiding: (() => void) | null = null;
let onSetCode: ((code: ToyCarColour[]) => void) | null = null;

function setCodePanelOpen(open: boolean): void {
  const backdrop = el('pe-code-backdrop');
  if (backdrop) backdrop.hidden = !open;
  if (open) {
    if (committedCode) draftCode = [...committedCode];
    paintCodeDraft();
  }
}

function bindHidingActions(): void {
  if (hidingActionsBound) return;
  const end = el('pe-end-hiding');
  const confirm = el('pe-code-set-confirm');
  const slots = el('pe-code-set-slots');
  const cancel = el('pe-code-cancel');
  const open = el('pe-code-open');
  const backdrop = el('pe-code-backdrop');
  if (!end || !confirm || !slots) return;
  hidingActionsBound = true;
  if (!slots.childElementCount) {
    for (let i = 0; i < 4; i++) {
      const b = document.createElement('button');
      b.type = 'button';
      b.dataset.index = String(i);
      const img = document.createElement('img');
      img.alt = '';
      const label = document.createElement('span');
      b.append(img, label);
      slots.appendChild(b);
    }
  }
  slots.addEventListener('click', (ev) => {
    const btn = (ev.target as HTMLElement | null)?.closest('button[data-index]') as HTMLButtonElement | null;
    if (!btn) return;
    draftCode = cycleCodeSlot(draftCode, Number(btn.dataset.index));
    paintCodeDraft();
  });
  confirm.addEventListener('click', () => {
    if (!codeIsUnique(draftCode)) {
      paintCodeDraft();
      return;
    }
    committedCode = draftCode.slice() as ToyCarColour[];
    codeConfirmed = true;
    onSetCode?.(draftCode.slice() as ToyCarColour[]);
    paintCodeDraft();
    setCodePanelOpen(false);
  });
  cancel?.addEventListener('click', () => {
    draftCode = committedCode ? [...committedCode] : [...DEFAULT_CODE];
    paintCodeDraft();
    setCodePanelOpen(false);
  });
  backdrop?.addEventListener('click', (ev) => {
    if (ev.target === backdrop) {
      draftCode = committedCode ? [...committedCode] : [...DEFAULT_CODE];
      paintCodeDraft();
      setCodePanelOpen(false);
    }
  });
  open?.addEventListener('click', () => setCodePanelOpen(true));
  end.addEventListener('click', () => { if (!(end as HTMLButtonElement).disabled) onEndHiding?.(); });
}

function paintCodeDraft(): void {
  const slots = el('pe-code-set-slots');
  if (!slots) return;
  [...slots.querySelectorAll('button')].forEach((b, i) => {
    const c = draftCode[i];
    const img = b.querySelector('img');
    const label = b.querySelector('span');
    if (c) {
      b.style.background = CODE_CSS[c];
      if (img) {
        img.src = itemIconSrc(toyCarArtKey(c));
        img.alt = c;
      }
      if (label) label.textContent = `${i + 1} · ${CODE_GLYPH[c]}`;
    }
  });
  const confirm = el('pe-code-set-confirm') as HTMLButtonElement | null;
  const unique = codeIsUnique(draftCode);
  if (confirm) {
    confirm.disabled = !unique;
    confirm.textContent = codeConfirmed && committedCode?.join() === draftCode.join() ? 'Update code' : 'Confirm';
  }
  const err = el('pe-code-error');
  if (err) err.textContent = unique ? '' : 'Each colour can be used only once.';
}

export function configurePhantomHidingActions(opts: {
  items: readonly WorldItem[];
  codeSet: boolean;
  onEnd: () => void;
  onSetCode: (code: ToyCarColour[]) => void;
  onSkip?: () => void;
}): void {
  bindHidingActions();
  onEndHiding = opts.onEnd;
  onSetCode = opts.onSetCode;
  codeConfirmed = opts.codeSet;
  if (opts.codeSet && !committedCode) committedCode = draftCode.slice() as ToyCarColour[];
  const end = el('pe-end-hiding') as HTMLButtonElement | null;
  const open = el('pe-code-open');
  if (open) open.hidden = false;
  paintCodeDraft();
  if (end) {
    end.hidden = false;
    end.disabled = !(opts.codeSet && hidingComplete(opts.items));
  }
  const skip = el('pe-skip-hiding') as HTMLButtonElement | null;
  if (skip) {
    skip.hidden = !DEV_SKIP_HIDING;
    skip.onclick = (e) => { e.preventDefault(); opts.onSkip?.(); };
  }
  syncHideToolsPanel();
}

export function hidePhantomHidingActions(): void {
  const end = el('pe-end-hiding');
  const skip = el('pe-skip-hiding');
  const open = el('pe-code-open');
  const take = el('pe-spot-take');
  if (end) end.hidden = true;
  if (skip) { skip.hidden = true; skip.onclick = null; }
  if (open) open.hidden = true;
  if (take) take.hidden = true;
  syncHideToolsPanel();
  setCodePanelOpen(false);
  onEndHiding = null;
  onSetCode = null;
}

export function showTakeItemButton(on: boolean, click?: () => void): void {
  const b = el('pe-spot-take') as HTMLButtonElement | null;
  if (!b) return;
  b.hidden = !on;
  b.onclick = on && click ? click : null;
}

export function showOpenDoorButton(on: boolean, click?: () => void): void {
  const b = el('pe-open-door') as HTMLButtonElement | null;
  if (!b) return;
  b.hidden = !on;
  b.onclick = on && click ? click : null;
}


/** Fill the choose-item list and open it. Used by the touch-scroll Playwright check. */
export function openHideMenuForTest(count = 24): void {
  bindHideMenu();
  const kinds = el('pe-hide-kinds');
  if (!kinds) return;
  kinds.replaceChildren();
  for (let i = 0; i < count; i++) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'pe-hide-item';
    b.dataset.slotId = `test:${i}`;
    const label = document.createElement('span');
    label.textContent = `Test item ${i + 1}`;
    b.append(label);
    kinds.appendChild(b);
  }
  menuPickId = null;
  confirmedSlot = null;
  refreshKindButtons();
  syncSelectEnabled();
  setMenuOpen(true);
}

export function hideMenuPickIdForTest(): string | null {
  return menuPickId;
}

if (typeof window !== 'undefined' && qaHooksAllowed()) {
  (window as unknown as { __PE_HIDE_MENU__?: unknown }).__PE_HIDE_MENU__ = {
    openWithSlots: openHideMenuForTest,
    selectedId: hideMenuPickIdForTest,
  };
}
