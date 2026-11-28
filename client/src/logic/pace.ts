/**
 * Sneak and sprint. The server decides whether a request is allowed and how fast a
 * pose may move. Phones only display that answer. Sneak is slower than a walk;
 * sprint is faster. They never run together, and each has its own cooldown after
 * its timer. Footstep ripples are separate: sneak is silent, walk and sprint are not.
 */
import { PLAYER_SPEED } from '../config/physicsConfig';
import type { RoundRole } from './roundPhase';

export const SNEAK_SPEED_SCALE = 0.5;
export const SPRINT_SPEED_SCALE = 1.6;

export type PaceMode = 'walk' | 'sneak' | 'sprint';
export type PaceRequest = 'sneak' | 'sprint';
export type PaceError = 'phantom' | 'busy' | 'cooldown' | 'not-allowed' | 'bad-mode';
export type PaceFace = 'ready' | 'on' | 'wait';

/** Host lobby timers, in seconds. */
export interface PaceTuning {
  sneakSeconds: number;
  sneakCooldownSeconds: number;
  sprintSeconds: number;
  sprintCooldownSeconds: number;
}

/**
 * `until` is when the active sneak or sprint ends (server epoch ms).
 * `sneakReadyAt` / `sprintReadyAt` are when that mode may start again.
 * A running mode stores its ready time up front (end + cooldown) so a phone
 * can grey the button without another message.
 */
export interface PaceClock {
  mode: PaceMode;
  until: number;
  sneakReadyAt: number;
  sprintReadyAt: number;
}

export function paceSpeed(mode: PaceMode): number {
  if (mode === 'sneak') return PLAYER_SPEED * SNEAK_SPEED_SCALE;
  if (mode === 'sprint') return PLAYER_SPEED * SPRINT_SPEED_SCALE;
  return PLAYER_SPEED;
}

export function freshPace(): PaceClock {
  return { mode: 'walk', until: 0, sneakReadyAt: 0, sprintReadyAt: 0 };
}

/** Drop an expired sneak or sprint back to a walk. Ready times were set when it started. */
export function paceViewAt(clock: PaceClock, now: number): PaceClock {
  if (clock.mode !== 'walk' && now >= clock.until) {
    return { ...clock, mode: 'walk', until: 0 };
  }
  return clock;
}

export function paceButtonFace(clock: PaceClock, which: PaceRequest, now: number): PaceFace {
  const view = paceViewAt(clock, now);
  if (view.mode === which) return 'on';
  if (view.mode !== 'walk') return 'wait';
  const readyAt = which === 'sneak' ? view.sneakReadyAt : view.sprintReadyAt;
  return now < readyAt ? 'wait' : 'ready';
}

/** Phone-side clock. Offline applies a request locally. Online replaces the clock from the server. */
export class PaceTracker {
  private clock: PaceClock = freshPace();
  private anchor: { serverNow: number; at: number } | null = null;

  constructor(private tuning: PaceTuning) {}

  localRequest(mode: PaceRequest, now: number, who: { role: RoundRole; canMove: boolean }): boolean {
    const r = decidePace(this.clock, mode, now, this.tuning, who);
    this.clock = r.clock;
    return r.ok;
  }

  applyServer(view: { mode: PaceMode; until: number; sneakReadyAt: number; sprintReadyAt: number; serverNow: number }, receivedAt: number): void {
    this.anchor = { serverNow: view.serverNow, at: receivedAt };
    this.clock = {
      mode: view.mode,
      until: view.until,
      sneakReadyAt: view.sneakReadyAt,
      sprintReadyAt: view.sprintReadyAt,
    };
  }

  /** Server epoch ms when online, otherwise `Date.now()`. */
  now(perfNow: number): number {
    if (!this.anchor) return Date.now();
    return this.anchor.serverNow + (perfNow - this.anchor.at);
  }

  view(perfNow: number): PaceClock {
    const next = paceViewAt(this.clock, this.now(perfNow));
    this.clock = next;
    return next;
  }
}

export function decidePace(
  clock: PaceClock,
  mode: PaceRequest,
  now: number,
  tuning: PaceTuning,
  who: { role: RoundRole; canMove: boolean },
): { ok: true; clock: PaceClock } | { ok: false; error: PaceError; clock: PaceClock } {
  const settled = paceViewAt(clock, now);
  if (who.role === 'phantom') return { ok: false, error: 'phantom', clock: settled };
  if (!who.canMove) return { ok: false, error: 'not-allowed', clock: settled };
  if (settled.mode !== 'walk') return { ok: false, error: 'busy', clock: settled };
  const readyAt = mode === 'sneak' ? settled.sneakReadyAt : settled.sprintReadyAt;
  if (now < readyAt) return { ok: false, error: 'cooldown', clock: settled };
  const seconds = mode === 'sneak' ? tuning.sneakSeconds : tuning.sprintSeconds;
  const cooldown = mode === 'sneak' ? tuning.sneakCooldownSeconds : tuning.sprintCooldownSeconds;
  const until = now + seconds * 1000;
  const next: PaceClock = {
    mode,
    until,
    sneakReadyAt: mode === 'sneak' ? until + cooldown * 1000 : settled.sneakReadyAt,
    sprintReadyAt: mode === 'sprint' ? until + cooldown * 1000 : settled.sprintReadyAt,
  };
  return { ok: true, clock: next };
}
