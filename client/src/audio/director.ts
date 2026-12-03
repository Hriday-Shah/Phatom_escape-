/**
 * High-level audio director: unlock on first gesture, menu vs in-game beds,
 * fear morph, ending jingles, tab-hide duck, and preference apply.
 */
import { engine } from './engine';
import { music, playJingle } from './music';
import { playSfx, type SfxName } from './sfx';
import { loadAudioPrefs, saveAudioPrefs, type AudioPrefs } from '../home/settings';

let bound = false;
let mode: 'menu' | 'game' | 'ended' = 'menu';

export function applyAudioPrefs(prefs?: AudioPrefs): AudioPrefs {
  const next = prefs ?? loadAudioPrefs();
  engine.applyPrefs(next);
  music.refresh(); // Sound Off stops the score scheduler; On restarts the current bed
  return next;
}

export function updateAudioPrefs(patch: Partial<AudioPrefs>): AudioPrefs {
  const next = saveAudioPrefs(patch);
  engine.applyPrefs(next);
  music.refresh();
  return next;
}

export async function unlockAudio(): Promise<void> {
  engine.ensure();
  await engine.unlock();
}

export function setAudioMode(next: 'menu' | 'game' | 'ended'): void {
  mode = next;
  if (next === 'menu') music.setBed('menu');
  else if (next === 'game') music.setBed('game');
  else music.setBed('none');
}

export function setFearLevel(v: number): void {
  music.setFear(v);
}

export function sting(name: SfxName, opts?: { rate?: number }): void {
  playSfx(name, opts);
}

export function playEndJingle(result: 'escaped' | 'phantom-wins' | string | undefined): void {
  setAudioMode('ended');
  playJingle(result === 'escaped' ? 'win' : 'lose');
}

export function bindAudioDirector(): void {
  if (bound || typeof document === 'undefined') return;
  bound = true;
  applyAudioPrefs();
  const unlock = () => { void unlockAudio().then(() => { if (mode !== 'ended' && !engine.hidden) setAudioMode(mode); }); };
  for (const ev of ['pointerdown', 'keydown', 'touchstart']) {
    document.addEventListener(ev, unlock, { passive: true });
  }
  document.addEventListener('visibilitychange', () => {
    engine.setHidden(document.hidden);
    if (!document.hidden && mode !== 'ended') music.setBed(mode === 'game' ? 'game' : 'menu');
    else music.refresh(); // hidden: stop scheduling until the tab is back
  });
  // Lobby, settings, waiting, HUD, homepage and in-game HTML buttons.
  // 'ui' and 'click' share one SFX gap, so a second hook cannot stack the tone.
  document.addEventListener('click', (e) => {
    const el = e.target as HTMLElement | null;
    if (!el || typeof el.closest !== 'function') return;
    if (!el.closest('button, [role="button"], input[type="checkbox"], input[type="button"], select')) return;
    sting('click');
  }, true);
}

export { playSfx, playJingle };
