/**
 * Live music: the procedural horror score (score.ts) driven by bed + fear.
 * 'menu' (home/lobby) is quiet but uneasy; 'game' is dread that rises to panic as the
 * Phantom nears (fear 0–1 from the fear director). A short look-ahead scheduler feeds
 * the score; it only runs while there is a bed, music is on and the tab is visible, so
 * Sound Off / scene end / a hidden tab stop it and tear the score down.
 * Win/lose jingles are one-shots. No audio files.
 */
import { engine, midiToHz, tone } from './engine';
import { HorrorScore, makeNoise } from './score';

export type MusicBed = 'menu' | 'game' | 'none';

/** Scheduler tick and look-ahead window (seconds). */
export const MUSIC_TICK_MS = 200;
export const MUSIC_LOOKAHEAD_S = 0.8;

export class MusicBedPlayer {
  private bed: MusicBed = 'none';
  private fear = 0;
  private timer: ReturnType<typeof setInterval> | null = null;
  private score: HorrorScore | null = null;
  private noise: AudioBuffer | null = null;
  private appliedFear = -1;

  /** Called every frame by the game; applied to the score at most once per tick. */
  setFear(v: number): void {
    this.fear = Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0;
  }

  private applyFear(): void {
    if (!this.score || Math.abs(this.fear - this.appliedFear) < 0.005) return;
    this.appliedFear = this.fear;
    this.score.setFear(this.fear);
  }

  get currentBed(): MusicBed { return this.bed; }

  /** True while the look-ahead scheduler is live (tests). */
  isRunning(): boolean { return this.timer != null && this.score != null; }

  setBed(bed: MusicBed): void {
    if (this.bed === bed) { this.refresh(); return; }
    this.bed = bed;
    this.halt(1.2); // crossfade: the old score fades while the new one swells in
    this.refresh();
  }

  stop(): void {
    this.bed = 'none';
    this.halt();
  }

  /** Start or stop to match bed + Sound pref + tab visibility. */
  refresh(): void {
    const want = this.bed !== 'none' && engine.prefs.music && !engine.hidden;
    if (!want) { this.halt(); return; }
    engine.ensure();
    const ctx = engine.ctx;
    if (!ctx || !engine.music) return;
    if (!this.score || this.score.isStopped || this.score.bed !== this.bed) {
      this.halt(1.2);
      this.noise ??= makeNoise(ctx, 2);
      this.score = new HorrorScore(ctx, engine.music, this.bed as 'menu' | 'game', ctx.currentTime + 0.05, Math.random, this.noise);
      this.appliedFear = -1;
      this.applyFear();
    }
    if (this.timer == null) {
      const tick = () => {
        const c = engine.ctx;
        if (!c || !this.score) return;
        if (!engine.prefs.music || engine.hidden || this.bed === 'none') { this.halt(); return; }
        this.applyFear();
        this.score.schedule(c.currentTime + MUSIC_LOOKAHEAD_S);
      };
      tick();
      this.timer = setInterval(tick, MUSIC_TICK_MS);
    }
  }

  private halt(fade = 0.6): void {
    if (this.timer != null) { clearInterval(this.timer); this.timer = null; }
    if (this.score) { this.score.stop(undefined, fade); this.score = null; }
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
