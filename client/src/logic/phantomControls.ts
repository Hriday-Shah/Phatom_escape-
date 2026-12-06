import type { RoundPhase, RoundRole } from './roundPhase';

/** Phantom HUD: Place, Drop, Catch — enabled by phase. */
export function phantomButtonState(phase: RoundPhase | null): { place: boolean; drop: boolean; catch: boolean } {
  if (phase === 'hiding') return { place: true, drop: true, catch: false };
  if (phase === 'search') return { place: true, drop: true, catch: false };
  if (phase === 'chase') return { place: false, drop: false, catch: true };
  return { place: false, drop: false, catch: false };
}

export type ShellButtonId = 'interact' | 'drop' | 'sneak' | 'shoot' | 'sprint';

export type ShellHud = {
  flashlight: boolean;
  labels: 'phantom' | 'player';
  visible: Record<ShellButtonId, boolean>;
  enabled: Record<ShellButtonId, boolean>;
};

function asPhase(phase: string | null): RoundPhase | null {
  return phase === 'hiding' || phase === 'search' || phase === 'chase' || phase === 'ended' ? phase : null;
}

/**
 * Console HUD for this phone: labels, which buttons exist, and whether the Light
 * toggle is shown. The Phantom never has a flashlight, and her shell is Place,
 * Drop and Catch only (Catch is off in hiding and search; Place and Drop are off
 * in chase). Players waiting in hiding have no Light button yet.
 *
 * Apply this both when the phase arrives and once the UI scene exists — GameScene
 * can receive the stored phase before UIScene.create, and showing Light by default
 * covers the Phantom's Choose item button.
 */
export function shellHud(
  role: RoundRole | null, phase: string | null, ready: { catch?: boolean; shoot?: boolean } = {},
  flashlightMode = false,
): ShellHud {
  const p = asPhase(phase);
  if (role === 'phantom') {
    const st = phantomButtonState(p);
    return {
      flashlight: false,
      labels: 'phantom',
      visible: { interact: true, drop: true, sneak: true, shoot: false, sprint: false },
      // Catch can be tapped throughout chase; the gold face (ready.catch) means someone is in range.
      enabled: { interact: st.place, drop: st.drop, sneak: st.catch, shoot: false, sprint: false },
    };
  }
  const waiting = role === 'player' && p === 'hiding';
  return {
    flashlight: role === 'player' && !waiting && flashlightMode,
    labels: 'player',
    visible: { interact: true, drop: true, sneak: false, shoot: true, sprint: true },
    // Shoot: a loaded stun gun in hand, reload over, search or chase (Stage 6).
    enabled: { interact: true, drop: true, sneak: false, shoot: !!ready.shoot, sprint: true },
  };
}
