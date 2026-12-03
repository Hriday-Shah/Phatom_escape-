/**
 * Shared WebAudio graph: unlock after a user gesture, master compressor +
 * gain + soft-clip ceiling, separate music/SFX buses, and a duck when the tab is hidden.
 * All sound in the game is synthesized through this; there are no audio files.
 */
import { loadAudioPrefs, type AudioPrefs } from '../home/settings';
import { softClipCurve } from './score';

/** Final output ceiling: linear below 0.8, soft shoulder, never above 0.95 (no hard clipping). */
export const MASTER_PEAK_CAP = 0.95;

const Ctx = typeof window !== 'undefined'
  ? (window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext)
  : undefined;

export class AudioEngine {
  ctx: AudioContext | null = null;
  master: GainNode | null = null;
  music: GainNode | null = null;
  sfx: GainNode | null = null;
  hiddenGain: GainNode | null = null;
  prefs: AudioPrefs = loadAudioPrefs();
  unlocked = false;
  hidden = typeof document !== 'undefined' && document.hidden;
  private voices = 0;
  private noise: AudioBuffer | null = null;
  private readonly maxVoices = 18;

  ensure(): AudioContext | null {
    if (!Ctx) return null;
    if (!this.ctx) {
      const ctx = new Ctx();
      const hidden = ctx.createGain();
      hidden.gain.value = this.hidden ? 0 : 1;
      const compressor = ctx.createDynamicsCompressor();
      compressor.threshold.value = -18;
      compressor.knee.value = 12;
      compressor.ratio.value = 4;
      compressor.attack.value = 0.003;
      compressor.release.value = 0.18;
      const master = ctx.createGain();
      const music = ctx.createGain();
      const sfx = ctx.createGain();
      music.connect(hidden);
      sfx.connect(hidden);
      hidden.connect(compressor);
      // Safety ceiling after the master volume: transparent at normal levels, rounds off peaks.
      const ceiling = ctx.createWaveShaper();
      ceiling.curve = softClipCurve(MASTER_PEAK_CAP, 0.8) as Float32Array<ArrayBuffer>;
      ceiling.oversample = '2x';
      compressor.connect(master);
      master.connect(ceiling);
      ceiling.connect(ctx.destination);
      this.ctx = ctx;
      this.hiddenGain = hidden;
      this.master = master;
      this.music = music;
      this.sfx = sfx;
      this.applyPrefs(this.prefs);
    }
    return this.ctx;
  }

  applyPrefs(prefs: AudioPrefs = loadAudioPrefs()): void {
    this.prefs = prefs;
    if (!this.master || !this.music || !this.sfx || !this.ctx) return;
    const t = this.ctx.currentTime;
    this.master.gain.setTargetAtTime(prefs.volume, t, 0.04);
    this.music.gain.setTargetAtTime(prefs.music ? 1 : 0, t, 0.05);
    this.sfx.gain.setTargetAtTime(prefs.sfx ? 1 : 0, t, 0.03);
  }

  async unlock(): Promise<void> {
    const ctx = this.ensure();
    if (!ctx) return;
    try {
      if (ctx.state === 'suspended') await ctx.resume();
      // A silent tick so iOS treats this as a real user-gesture unlock.
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      g.gain.value = 0;
      o.connect(g).connect(ctx.destination);
      o.start();
      o.stop(ctx.currentTime + 0.04);
      this.unlocked = ctx.state === 'running';
    } catch {
      /* still locked */
    }
  }

  setHidden(hidden: boolean): void {
    this.hidden = hidden;
    const ctx = this.ctx;
    const g = this.hiddenGain;
    if (!ctx || !g) {
      if (!hidden) void this.unlock();
      return;
    }
    const t = ctx.currentTime;
    g.gain.cancelScheduledValues(t);
    g.gain.setTargetAtTime(hidden ? 0 : 1, t, 0.06);
    if (hidden) {
      window.setTimeout(() => { if (this.hidden && ctx.state === 'running') void ctx.suspend(); }, 180);
    } else {
      void ctx.resume().then(() => { this.unlocked = ctx.state === 'running'; });
    }
  }

  canVoice(): boolean {
    return this.voices < this.maxVoices;
  }

  takeVoice(): boolean {
    if (!this.canVoice()) return false;
    this.voices++;
    return true;
  }

  releaseVoice(): void {
    this.voices = Math.max(0, this.voices - 1);
  }

  noiseBuffer(): AudioBuffer | null {
    const ctx = this.ctx;
    if (!ctx) return null;
    if (this.noise) return this.noise;
    const len = Math.floor(ctx.sampleRate * 0.35);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    this.noise = buf;
    return buf;
  }
}

export const engine = new AudioEngine();

export function midiToHz(n: number): number {
  return 440 * (2 ** ((n - 69) / 12));
}

export interface ToneOpts {
  dest: AudioNode;
  type: OscillatorType;
  freq: number;
  t: number;
  dur: number;
  vol: number;
  attack?: number;
  detune?: number;
  slide?: number;
}

export function tone(opts: ToneOpts): void {
  const ctx = engine.ctx;
  if (!ctx || !engine.takeVoice()) return;
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = opts.type;
  o.frequency.setValueAtTime(Math.max(20, opts.freq), opts.t);
  if (opts.slide) o.frequency.exponentialRampToValueAtTime(Math.max(20, opts.slide), opts.t + opts.dur);
  if (opts.detune) o.detune.value = opts.detune;
  const atk = opts.attack ?? 0.008;
  g.gain.setValueAtTime(0.0001, opts.t);
  g.gain.exponentialRampToValueAtTime(Math.max(0.0002, opts.vol), opts.t + atk);
  g.gain.exponentialRampToValueAtTime(0.0001, opts.t + opts.dur);
  o.connect(g).connect(opts.dest);
  o.start(opts.t);
  o.stop(opts.t + opts.dur + 0.02);
  o.onended = () => engine.releaseVoice();
}

export function noiseBurst(dest: AudioNode, t: number, dur: number, vol: number, hpHz?: number, lpHz?: number): void {
  const ctx = engine.ctx;
  const buf = engine.noiseBuffer();
  if (!ctx || !buf || !engine.takeVoice()) return;
  const src = ctx.createBufferSource();
  src.buffer = buf;
  let node: AudioNode = src;
  if (hpHz) {
    const f = ctx.createBiquadFilter();
    f.type = 'highpass';
    f.frequency.value = hpHz;
    node.connect(f);
    node = f;
  }
  if (lpHz) {
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = lpHz;
    node.connect(f);
    node = f;
  }
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(Math.max(0.0002, vol), t + 0.005);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  node.connect(g).connect(dest);
  src.start(t);
  src.stop(t + dur + 0.02);
  src.onended = () => engine.releaseVoice();
}
