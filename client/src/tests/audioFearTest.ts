import { approachFear, fearFromDistance, FEAR_FAR_PX, FEAR_NEAR_PX, fearTargetWithHysteresis, playerFearTarget } from '../audio/fear';
import { loadAudioPrefs, saveAudioPrefs, saveSoundOn } from '../home/settings';
import { SFX_NAMES } from '../audio/sfx';
import { engine } from '../audio/engine';

class Mem {
  store = new Map<string, string>();
  getItem(k: string) { return this.store.has(k) ? this.store.get(k)! : null; }
  setItem(k: string, v: string) { this.store.set(k, v); }
  removeItem(k: string) { this.store.delete(k); }
}

export function testAudioFear(): void {
  console.log('Audio / fear');
  if (fearFromDistance(FEAR_NEAR_PX) !== 1) throw new Error('near is 1');
  if (fearFromDistance(FEAR_FAR_PX) !== 0) throw new Error('far is 0');
  const mid = fearFromDistance((FEAR_NEAR_PX + FEAR_FAR_PX) / 2);
  if (!(mid > 0 && mid < 1)) throw new Error('mid range');
  const rise = fearTargetWithHysteresis(FEAR_NEAR_PX + 10, 0);
  const fallSame = fearTargetWithHysteresis(FEAR_NEAR_PX + 10, 1);
  if (fallSame >= rise) throw new Error('hysteresis should hold fear up when backing away a little');
  const eased = approachFear(0, 1, 2000);
  if (!(eased > 0.5 && eased < 1)) throw new Error(`2s ease should land mid-high, got ${eased}`);
  const near = playerFearTarget({ x: 0, y: 0, f: 0 }, { x: 10, y: 0, f: 0 });
  const otherFloor = playerFearTarget({ x: 0, y: 0, f: 0 }, { x: 10, y: 0, f: 1 });
  if (otherFloor >= near) throw new Error('other floor is less frightening');

  const mem = new Mem();
  saveSoundOn(false, mem as any);
  const fromLegacy = loadAudioPrefs(mem as any);
  if (fromLegacy.music || fromLegacy.sfx) throw new Error('legacy mute should seed music/sfx off');
  saveAudioPrefs({ music: true, sfx: false, volume: 0.4 }, mem as any);
  const again = loadAudioPrefs(mem as any);
  if (!again.music || again.sfx || Math.abs(again.volume - 0.4) > 1e-6) throw new Error('prefs persist');
  if (!SFX_NAMES.includes('footstep') || !SFX_NAMES.includes('catch') || !SFX_NAMES.includes('flashlight-on')) {
    throw new Error('core sfx names');
  }
  // Headless: constructing the engine must not throw when AudioContext is missing.
  engine.ensure();
  console.log('  ✓ fear map, mute persistence, engine no-throw');
}
