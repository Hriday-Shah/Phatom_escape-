/**
 * Lobby-style waiting screens: players during hiding, the Phantom during search,
 * and (unused here) a full-panel fallback. Markup: #pe-waiting in index.html.
 */
import './waiting.css';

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

export function showWaitingRoom(clock: string, phantomLine?: string, untimed = true, kind: WaitingKind = 'players-hiding'): void {
  const spec = COPY[kind];
  const root = el('pe-waiting');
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

export function updateWaitingClock(clock: string): void {
  const node = document.getElementById('pe-waiting-clock');
  if (node && !node.hidden) node.textContent = clock;
}

export function hideWaitingRoom(): void {
  const root = document.getElementById('pe-waiting');
  if (root) root.hidden = true;
}

export function waitingRoomOpen(): boolean {
  const root = document.getElementById('pe-waiting');
  return !!root && !root.hidden;
}
