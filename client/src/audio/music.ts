/**
 * Looping synthesized chiptune. A carnival-haunted menu theme crossfades into
 * an in-game loop that morphs with fear 0–1 (playful square → eerie, more
 * dissonant pulse). Win/lose jingles are one-shots. No audio files.
 */
import { engine, midiToHz, tone } from './engine';

export type MusicBed = 'menu' | 'game' | 'none';

const BAR = 1.6;

// Slightly off-kilter carnival in G minor, 8-bit intervals.
const MENU_BASS = [43, 43, 38, 41, 43, 46, 38, 41];
const MENU_LEAD = [70, 67, 65, 67, 70, 74, 72, 67];
const GAME_LEAD = [67, 63, 65, 60, 67, 70, 63, 58];

export class MusicBedPlayer {
  private bed: MusicBed = 'none';
  private fear = 0;
  private timer: number | null = null;
  private step = 0;
  private gain: GainNode | null = null;

  setFear(v: number): void {
    this.fear = Math.max(0, Math.min(1, v));
  }

  setBed(bed: MusicBed): void {
    if (this.bed === bed) return;
    this.bed = bed;
    if (bed === 'none') this.stop();
    else this.ensureLoop();
  }

  stop(): void {
    if (this.timer != null) { clearInterval(this.timer); this.timer = null; }
    this.bed = 'none';
  }

  private ensureLoop(): void {
    engine.ensure();
    const ctx = engine.ctx;
    if (!ctx || !engine.music) return;
    if (!this.gain) {
      this.gain = ctx.createGain();
      this.gain.gain.value = 0.18;
      this.gain.connect(engine.music);
    }
    if (this.timer != null) return;
    const tick = () => this.playStep();
    tick();
    this.timer = window.setInterval(tick, (BAR / 8) * 1000);
  }

  private playStep(): void {
    const ctx = engine.ctx;
    const dest = this.gain;
    if (!ctx || !dest || this.bed === 'none' || !engine.prefs.music || engine.hidden) return;
    const t = ctx.currentTime;
    const i = this.step % 8;
    this.step++;
    const f = this.fear;
    const menu = this.bed === 'menu';
    const bass = MENU_BASS[i] - (menu ? 0 : Math.round(f * 2));
    const leadMidi = menu
      ? MENU_LEAD[i]
      : Math.round(MENU_LEAD[i] * (1 - f) + GAME_LEAD[i] * f);
    const vol = menu ? 0.11 : 0.09 + f * 0.04;
    tone({ dest, type: 'square', freq: midiToHz(bass), t, dur: BAR / 8 - 0.02, vol: vol * 0.7, attack: 0.01 });
    tone({ dest, type: 'triangle', freq: midiToHz(leadMidi), t, dur: BAR / 8 - 0.01, vol, attack: 0.012, detune: menu ? 0 : f * 18 });
    if (!menu && f > 0.4 && i % 2 === 0) {
      tone({ dest, type: 'square', freq: midiToHz(leadMidi + 6), t, dur: 0.08, vol: 0.04 * f, attack: 0.005 });
    }
  }
}

export const music = new MusicBedPlayer();

export function playJingle(kind: 'win' | 'lose'): void {
  engine.ensure();
  const ctx = engine.ctx;
  const dest = engine.music;
  if (!ctx || !dest || !engine.prefs.music) return;
  const t = ctx.currentTime;
  if (kind === 'win') {
    [72, 76, 79, 84].forEach((n, i) => tone({ dest, type: 'square', freq: midiToHz(n), t: t + i * 0.12, dur: 0.22, vol: 0.16 }));
  } else {
    [67, 63, 60, 55].forEach((n, i) => tone({ dest, type: 'square', freq: midiToHz(n), t: t + i * 0.16, dur: 0.28, vol: 0.16, slide: midiToHz(n - 2) }));
  }
}
