/**
 * End-of-round card copy. Shared by the overlay and its tests. Does not depend on
 * reconnection — Play again / Home leave the room and open a new session.
 */
import { formatPhaseClock } from './roundPhase';

export interface EndScreenInput {
  result?: 'phantom-wins' | 'escaped';
  reason?: 'time' | 'caught';
  winnerId?: string;
  winnerName?: string;
  out?: string[];
  roles?: readonly { id: string; role: string }[];
  endsAt?: number;
  serverNow?: number;
}

export interface EndScreenCopy {
  title: string;
  summary: string;
}

function nameOf(id: string, players: readonly { id: string; nickname: string }[]): string {
  return players.find((p) => p.id === id)?.nickname?.trim() || 'Someone';
}

/**
 * Title and a short summary: who was caught, who escaped, and the clock.
 * `selfId` personalises the escape line ("You escaped").
 */
export function endScreenCopy(
  view: EndScreenInput,
  players: readonly { id: string; nickname: string }[] = [],
  selfId?: string | null,
): EndScreenCopy {
  const out = new Set(view.out ?? []);
  const playerIds = (view.roles ?? []).filter((r) => r.role === 'player').map((r) => r.id);
  const caught = playerIds.filter((id) => out.has(id));
  const remaining = playerIds.filter((id) => !out.has(id));
  const caughtLine = caught.length ? `Caught: ${caught.map((id) => nameOf(id, players)).join(', ')}.` : '';
  const freeLine = remaining.length ? `Still in the house: ${remaining.map((id) => nameOf(id, players)).join(', ')}.` : '';
  const left = view.endsAt != null && view.serverNow != null ? Math.max(0, view.endsAt - view.serverNow) : 0;
  const timeLine = view.reason === 'time'
    ? 'The clock ran out.'
    : (left > 0 ? `Time left: ${formatPhaseClock(left)}.` : '');

  if (view.result === 'escaped') {
    const you = !!view.winnerId && view.winnerId === selfId;
    const title = you ? 'You escaped' : 'The players escape';
    const who = you ? 'You escaped.' : `${(view.winnerName || 'A player').trim() || 'A player'} escaped.`;
    return { title, summary: [who, caughtLine, timeLine].filter(Boolean).join(' ') };
  }
  if (view.result === 'phantom-wins' && view.reason === 'caught') {
    return {
      title: 'The Phantom wins',
      summary: ['The Phantom caught everyone.', caughtLine, timeLine].filter(Boolean).join(' '),
    };
  }
  return {
    title: 'Time is up — the Phantom wins',
    summary: [timeLine || 'The clock ran out.', caughtLine, freeLine].filter(Boolean).join(' '),
  };
}
