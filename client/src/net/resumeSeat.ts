/**
 * Reload / drop rejoin: retry taking the seat until the server's window runs out.
 * A first attempt often fails because the server has not yet noticed the drop
 * ("invalid or expired"), so a single try would kick the player out.
 */
import { RECONNECT_RETRY_MS, RECONNECT_WINDOW_MS } from './protocol';

/** Shown on the homepage when a reload could not take the seat back. */
export const REJOIN_FAILED_TEXT =
  "Couldn't rejoin the room. It may have expired, or the server hasn't been updated yet. You can try joining with the room code.";

export interface RetryUntilOpts {
  until: number;
  retryMs?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  /** Stop retrying at once (room disposed). "Invalid or expired" must not give up early. */
  giveUp?: (e: unknown) => boolean;
}

const FIRST_DELAYS_MS = [200, 400, 800];

function errorText(e: unknown): string {
  if (e && typeof e === 'object' && 'message' in e) return String((e as { message: unknown }).message ?? '');
  if (e && typeof e === 'object' && 'reason' in e) return String((e as { reason: unknown }).reason ?? '');
  return String(e ?? '');
}

/** True when the room is gone for good — not a race with a drop the server has not processed yet. */
export function reconnectRoomGone(e: unknown): boolean {
  const msg = errorText(e);
  if (/invalid or expired/i.test(msg)) return false;
  return /disposed|not found/i.test(msg);
}

/**
 * Call `attempt` until it succeeds, `giveUp` says stop, or `until` is reached.
 * Early retries are short so a tab reload rejoins quickly once the seat is held.
 */
export async function retryUntil<T>(attempt: () => Promise<T>, opts: RetryUntilOpts): Promise<T> {
  const now = opts.now ?? Date.now;
  const sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  const retryMs = opts.retryMs ?? RECONNECT_RETRY_MS;
  let last: unknown;
  let i = 0;
  for (;;) {
    try {
      return await attempt();
    } catch (e) {
      last = e;
      if (opts.giveUp?.(e)) throw e;
      const wait = i < FIRST_DELAYS_MS.length ? FIRST_DELAYS_MS[i]! : retryMs;
      i += 1;
      if (now() + wait > opts.until) break;
      await sleep(wait);
    }
  }
  throw last ?? new Error('rejoin timed out');
}

export const resumeWindowMs = (): number => RECONNECT_WINDOW_MS;
