/**
 * Lobby-style waiting screens: players during hiding, the Phantom during search,
 * and (unused here) a full-panel fallback. Markup: #pe-waiting in index.html.
 */
import './waiting.css';
import '../fx/cinematics.css';
import { mountWaitingArt, type WaitHandle } from '../fx/waitingArt';

let art: WaitHandle | null = null;
let remaining: number | null = null;
let avatars: readonly string[] = [];

/** The non-Phantom players' lobby colours (hex), standing in the waiting foyer at 2x. */
export function setWaitingAvatars(hexes: readonly string[]): void {
  avatars = hexes;
  art?.setAvatars(hexes);
}

function ensureArt(kind: WaitingKind): WaitHandle {
  const root = el('pe-waiting');
  if (!art) art = mountWaitingArt(root, kind === 'phantom-search' ? 'attic' : 'foyer');
  else art.setScene(kind === 'phantom-search' ? 'attic' : 'foyer');
  art.setRemaining(remaining);
  art.setAvatars(avatars);
  return art;
}

function el(id: string): HTMLElement {
  const node = document.getElementById(id);
  if (!node) throw new Error(`missing #${id}`);
  return node;
}

export type WaitingKind = 'players-hiding' | 'phantom-search';

const COPY: Record<WaitingKind, { title: string; body: string; timed: boolean }> = {
  'players-hiding': {
    title: 'Waiting for the Phantom',
    body: 'The Phantom is hiding items in the house. You will be let in when the search starts. There is no time limit.',
    timed: false,
  },
  'phantom-search': {
    title: 'The hunt has not begun',
    body: 'Players are searching the house. Stay in the dark a little longer… when the clock runs out, you will be let in to hunt.',
    timed: true,
  },
};

export function showWaitingRoom(clock: string, phantomLine?: string, untimed = true, kind: WaitingKind = 'players-hiding', remainingMs: number | null = null): void {
  const spec = COPY[kind];
  const root = el('pe-waiting');
  remaining = untimed && !spec.timed ? null : remainingMs;
  root.dataset.kind = kind;
  ensureArt(kind);
  const title = document.getElementById('pe-waiting-title');
  const copy = document.getElementById('pe-waiting-copy');
  if (title) title.textContent = spec.title;
  if (copy) copy.textContent = spec.body;
  const clockEl = el('pe-waiting-clock');
  clockEl.textContent = clock;
  clockEl.hidden = untimed && !spec.timed;
  const who = document.getElementById('pe-waiting-phantom');
  if (who) who.textContent = phantomLine ?? '';
  root.hidden = false;
}

export function updateWaitingClock(clock: string, remainingMs?: number | null): void {
  const node = document.getElementById('pe-waiting-clock');
  if (node && !node.hidden) node.textContent = clock;
  if (remainingMs !== undefined) {
    remaining = remainingMs;
    art?.setRemaining(remainingMs);
  }
}

export function hideWaitingRoom(): void {
  const root = document.getElementById('pe-waiting');
  if (root) root.hidden = true;
  remaining = null;
}

export function waitingRoomOpen(): boolean {
  const root = document.getElementById('pe-waiting');
  return !!root && !root.hidden;
}
