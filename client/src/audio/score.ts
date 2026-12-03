/**
 * Procedural horror score. Everything is synthesized; there are no samples or audio files.
 *
 * Two halves:
 *  - planMusic(): a pure, seeded planner that turns (bed, fear, time window) into sparse
 *    events: irregular heartbeat, sub-bass pulses, high pings, creaks, breath/whispers,
 *    Shepard-rise cycles, and silence gaps that end in a stinger. Unit-tested in node.
 *  - HorrorScore: renders those events plus continuous detuned drones into any
 *    BaseAudioContext (live AudioContext or an OfflineAudioContext for tests/previews),
 *    through a limiter and a soft-clip ceiling so peaks stay capped.
 *
 * Contexts: 'menu' (home/lobby) is quiet but uneasy; 'game' is dread, and fear 0–1
 * (distance to the Phantom, from the fear director) pushes it toward panic.
 */
export type ScoreBed = 'menu' | 'game';

/** Linear peak ceiling of the music chain (about -6 dBFS) before the engine master. */
export const MUSIC_PEAK_CAP = 0.5;
/** Output trim after the ceiling, so music sits under the SFX (whose peaks are ~0.1–0.16). */
export const MUSIC_TRIM = 0.24;
/** Hard upper bound on what the score can ever put on the music bus. */
export const MUSIC_OUTPUT_PEAK = MUSIC_PEAK_CAP * MUSIC_TRIM;
/** Shepard voices, octaves apart. */
export const SHEPARD_VOICES = 6;

export type MusicEvent =
  | { kind: 'heart'; t: number; vol: number; gap: number }
  | { kind: 'sub'; t: number; vol: number; freq: number }
  | { kind: 'ping'; t: number; vol: number; freq: number }
  | { kind: 'creak'; t: number; vol: number; freq: number; dur: number }
  | { kind: 'whisper'; t: number; vol: number; dur: number; centre: number; pan: number }
  | { kind: 'shepard'; t: number; dur: number; vol: number }
  | { kind: 'gap'; t: number; dur: number }
  | { kind: 'stinger'; t: number; vol: number; root: number; arcEnd: number };

export interface PlanState {
  nextHeart: number;
  nextSub: number;
  nextPing: number;
  nextCreak: number;
  nextWhisper: number;
  nextShepard: number;
  nextGap: number;
  /** Planned silence gaps [start, end), pruned as the cursor passes them. */
  gaps: Array<[number, number]>;
}

export type Rng = () => number;

/** Small seeded PRNG so plans and offline renders are reproducible. */
export function mulberry32(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const clamp01 = (v: number) => (Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0);
const between = (rng: Rng, a: number, b: number) => a + (b - a) * rng();

/** Heartbeat rate: a slow 54 bpm when the Phantom is far, up to ~150 bpm on top of you. */
export function heartBpm(fear: number): number {
  return 54 + 96 * Math.pow(clamp01(fear), 1.3);
}

/** Seconds between silence gaps (each ends in a stinger); shorter as fear rises. */
export function gapSpacing(fear: number, rng: Rng): number {
  const f = clamp01(fear);
  return between(rng, 30 - 12 * f, 55 - 25 * f);
}

export function newPlanState(bed: ScoreBed, t0: number, rng: Rng): PlanState {
  return {
    nextHeart: t0 + 0.4,
    nextSub: t0 + between(rng, 1, 3),
    nextPing: t0 + between(rng, 3, 7),
    nextCreak: t0 + between(rng, 5, 12),
    nextWhisper: t0 + between(rng, 4, 9),
    nextShepard: t0,
    nextGap: bed === 'game' ? t0 + between(rng, 16, 28) : Infinity,
    gaps: [],
  };
}

const PING_MIDI = [88, 89, 94, 95, 100]; // E6/F6 minor 2nd, A#6/B6, E7: tritone-ish glints
const midiHz = (n: number) => 440 * 2 ** ((n - 69) / 12);

/**
 * Advance the plan to `to`, returning every event that starts in [state cursor, to).
 * Pure apart from mutating `st` and drawing from `rng`.
 */
export function planMusic(st: PlanState, bed: ScoreBed, fearIn: number, to: number, rng: Rng): MusicEvent[] {
  const out: MusicEvent[] = [];
  const game = bed === 'game';
  const f = game ? clamp01(fearIn) : 0;

  // Silence gaps first, so the other layers can respect them.
  while (game && st.nextGap < to) {
    const dur = between(rng, 1.6, 3.2) - f * 0.6;
    const t = st.nextGap;
    const end = t + dur;
    const next = end + gapSpacing(f, rng);
    st.gaps.push([t, end]);
    out.push({ kind: 'gap', t, dur });
    out.push({ kind: 'stinger', t: end, vol: 0.2 + 0.12 * f, root: between(rng, 41, 47), arcEnd: next });
    st.nextGap = next;
  }
  const silent = (t: number) => st.gaps.some(([a, b]) => t >= a && t < b);

  if (game) {
    while (st.nextHeart < to) {
      const t = st.nextHeart;
      const base = 60 / heartBpm(f);
      const jitter = 1 + (rng() * 2 - 1) * (0.06 + 0.1 * f);
      const interval = base * jitter;
      // Irregular: an occasional skipped beat (a longer pause, then it catches up).
      const skip = rng() < 0.05 + 0.04 * f;
      // The heart keeps beating through gaps only when the Phantom is close.
      if (!skip && (!silent(t) || f > 0.6)) {
        out.push({ kind: 'heart', t, vol: 0.09 + 0.2 * f, gap: Math.min(0.3, interval * 0.36) });
      }
      st.nextHeart = t + interval * (skip ? 1.7 : 1);
    }
    while (st.nextShepard < to) {
      const dur = 9 - 5 * f;
      out.push({ kind: 'shepard', t: st.nextShepard, dur, vol: 0.02 + 0.06 * f });
      st.nextShepard += dur;
    }
  } else {
    st.nextHeart = Math.max(st.nextHeart, to);
    st.nextShepard = Math.max(st.nextShepard, to);
  }

  while (st.nextSub < to) {
    const t = st.nextSub;
    if (!silent(t)) out.push({ kind: 'sub', t, vol: game ? 0.14 + 0.12 * f : 0.1, freq: between(rng, 34, 41) });
    st.nextSub = t + (game ? between(rng, 5.5 - 3.5 * f, 9 - 6 * f) : between(rng, 9, 14));
  }
  while (st.nextPing < to) {
    const t = st.nextPing;
    const freq = midiHz(PING_MIDI[Math.floor(rng() * PING_MIDI.length)]);
    if (!silent(t)) out.push({ kind: 'ping', t, vol: game ? 0.035 + 0.03 * f : 0.028, freq });
    st.nextPing = t + (game ? between(rng, 5 - 2 * f, 13 - 6 * f) : between(rng, 8, 17));
  }
  while (st.nextCreak < to) {
    const t = st.nextCreak;
    if (!silent(t)) out.push({ kind: 'creak', t, vol: game ? 0.05 + 0.03 * f : 0.035, freq: between(rng, 70, 150), dur: between(rng, 0.5, 1.2) });
    st.nextCreak = t + (game ? between(rng, 8 - 3 * f, 20 - 10 * f) : between(rng, 18, 34));
  }
  while (st.nextWhisper < to) {
    const t = st.nextWhisper;
    const dur = between(rng, 1.6, 3.2);
    if (!silent(t)) {
      out.push({ kind: 'whisper', t, vol: game ? 0.05 + 0.06 * f : 0.035, dur, centre: between(rng, 700, 2000), pan: rng() * 1.6 - 0.8 });
    }
    st.nextWhisper = t + dur + (game ? between(rng, 5 - 3 * f, 12 - 7 * f) : between(rng, 10, 20));
  }
  const cursor = Math.min(st.nextHeart, st.nextSub, st.nextPing, st.nextCreak, st.nextWhisper);
  st.gaps = st.gaps.filter(([, b]) => b > cursor);
  out.sort((a, b) => a.t - b.t);
  return out;
}

/**
 * Wave-shaper curve: linear up to `knee`, then a tanh shoulder that never exceeds
 * `ceiling`. Inputs past ±1 are clamped by the WaveShaper to the end values (≤ ceiling).
 */
export function softClipCurve(ceiling = MUSIC_PEAK_CAP, knee = ceiling * 0.7, n = 2048): Float32Array {
  const curve = new Float32Array(n);
  const room = ceiling - knee;
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    const a = Math.abs(x);
    const y = a <= knee ? a : knee + room * Math.tanh((a - knee) / room);
    curve[i] = Math.sign(x) * Math.min(y, ceiling);
  }
  return curve;
}

export function makeNoise(ctx: BaseAudioContext, seconds = 2, rng: Rng = Math.random): AudioBuffer {
  const len = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = rng() * 2 - 1;
  return buf;
}

const MAX_EVENT_VOICES = 28;

/** Renders the score into a context. One instance per bed; stop() tears it down. */
export class HorrorScore {
  readonly out: GainNode;
  private readonly mix: GainNode;
  private readonly droneBus: GainNode;
  private readonly gapDuck: GainNode;
  private readonly echoIn: GainNode;
  private readonly st: PlanState;
  private readonly noise: AudioBuffer;
  private fear = 0;
  private cursor: number;
  private voices = 0;
  private stopped = false;
  private sources: AudioScheduledSourceNode[] = [];
  private droneLp!: BiquadFilterNode;
  private droneGain!: GainNode;
  private dissonance!: GainNode;
  private cluster!: GainNode;
  private trem!: OscillatorNode;
  private tremDepth!: GainNode;
  private rising: OscillatorNode[] = [];
  private shepard: Array<{ o: OscillatorNode; g: GainNode }> = [];

  constructor(
    readonly ctx: BaseAudioContext,
    dest: AudioNode,
    readonly bed: ScoreBed,
    t0: number,
    private readonly rng: Rng = Math.random,
    noise?: AudioBuffer,
  ) {
    this.noise = noise ?? makeNoise(ctx, 2, rng);
    this.st = newPlanState(bed, t0, rng);
    this.cursor = t0;
    // mix -> limiter -> soft-clip ceiling -> out(fade) -> dest
    this.mix = ctx.createGain();
    this.mix.gain.value = bed === 'menu' ? 0.7 : 0.9;
    const lim = ctx.createDynamicsCompressor();
    lim.threshold.value = -12;
    lim.knee.value = 3;
    lim.ratio.value = 20;
    lim.attack.value = 0.002;
    lim.release.value = 0.3;
    const clip = ctx.createWaveShaper();
    clip.curve = softClipCurve() as Float32Array<ArrayBuffer>;
    clip.oversample = '2x';
    this.out = ctx.createGain();
    this.out.gain.setValueAtTime(0.0001, t0);
    this.out.gain.exponentialRampToValueAtTime(MUSIC_TRIM, t0 + 1.5);
    this.mix.connect(lim).connect(clip).connect(this.out).connect(dest);

    this.gapDuck = ctx.createGain();
    this.gapDuck.connect(this.mix);
    this.droneBus = ctx.createGain();
    this.droneBus.connect(this.gapDuck);

    // Shared dark echo for pings / creaks.
    this.echoIn = ctx.createGain();
    const delay = ctx.createDelay(2);
    delay.delayTime.value = 0.37;
    const fb = ctx.createGain();
    fb.gain.value = 0.42;
    const damp = ctx.createBiquadFilter();
    damp.type = 'lowpass';
    damp.frequency.value = 2400;
    this.echoIn.connect(delay).connect(damp).connect(fb).connect(delay);
    damp.connect(this.mix);
    this.echoIn.connect(this.mix);

    this.buildDrones(t0);
    if (bed === 'game') this.buildShepard(t0);
    this.setFear(0, t0);
  }

  private osc(type: OscillatorType, freq: number, t0: number, dest: AudioNode | AudioParam, gain = 1): OscillatorNode {
    const o = this.ctx.createOscillator();
    o.type = type;
    o.frequency.value = freq;
    const g = this.ctx.createGain();
    g.gain.value = gain;
    o.connect(g);
    if (dest instanceof AudioParam) g.connect(dest); else g.connect(dest);
    o.start(t0);
    this.sources.push(o);
    return o;
  }

  private buildDrones(t0: number): void {
    const ctx = this.ctx;
    this.droneGain = ctx.createGain();
    this.droneLp = ctx.createBiquadFilter();
    this.droneLp.type = 'lowpass';
    this.droneLp.Q.value = 3;
    this.droneLp.frequency.value = 220;
    this.droneLp.connect(this.droneGain).connect(this.droneBus);
    // Root A1 with a twin detuned 0.35 Hz -> slow beating.
    this.osc('sawtooth', 55, t0, this.droneLp, 0.5);
    this.osc('sawtooth', 55.35, t0, this.droneLp, 0.5);
    this.osc('sine', 27.5, t0, this.droneGain, 0.6);
    // Dissonance: minor 2nd (A#1) and tritone (D#2), slowly beating against their twins.
    this.dissonance = ctx.createGain();
    this.dissonance.connect(this.droneLp);
    this.rising = [
      this.osc('sawtooth', 58.27, t0, this.dissonance, 0.35),
      this.osc('triangle', 77.78, t0, this.dissonance, 0.5),
      this.osc('triangle', 78.2, t0, this.dissonance, 0.4),
    ];
    // Slow wandering filter so the drone breathes.
    const lfo = this.osc('sine', 0.045, t0, this.droneLp.frequency, 70);
    void lfo;
    // High cluster (A4, A#4, D#5) with a tremolo that flutters faster in panic.
    this.cluster = ctx.createGain();
    this.cluster.gain.value = 0;
    const tremGain = ctx.createGain();
    tremGain.gain.value = 0.5;
    this.tremDepth = ctx.createGain();
    this.tremDepth.gain.value = 0.5;
    this.trem = this.osc('sine', 0.3, t0, this.tremDepth, 1);
    this.tremDepth.connect(tremGain.gain);
    this.cluster.connect(tremGain).connect(this.droneBus);
    for (const [hz, type] of [[440, 'sine'], [466.16, 'sine'], [622.25, 'triangle'], [443, 'sine']] as Array<[number, OscillatorType]>) {
      this.osc(type, hz, t0, this.cluster, 0.25);
    }
    // Slowly rising tension until the first gap.
    this.arc(t0, Number.isFinite(this.st.nextGap) ? this.st.nextGap : t0 + 60);
  }

  /** Detune the dissonant voices upward from 0 to +90 cents between t and end (tension arc). */
  private arc(t: number, end: number): void {
    for (const o of this.rising) {
      o.detune.cancelScheduledValues(t);
      o.detune.setValueAtTime(0, t);
      o.detune.linearRampToValueAtTime(this.bed === 'game' ? 90 : 25, Math.max(t + 1, end));
    }
  }

  private buildShepard(t0: number): void {
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 1800;
    lp.connect(this.gapDuck);
    for (let k = 0; k < SHEPARD_VOICES; k++) {
      const g = this.ctx.createGain();
      g.gain.value = 0;
      g.connect(lp);
      const o = this.osc('sine', 40 * 2 ** k, t0, g, 1);
      this.shepard.push({ o, g });
    }
  }

  setFear(v: number, t = this.ctx.currentTime): void {
    const f = this.bed === 'game' ? clamp01(v) : 0;
    this.fear = f;
    const game = this.bed === 'game';
    const tc = 0.8;
    this.droneGain.gain.setTargetAtTime(game ? 0.13 + 0.08 * f : 0.09, t, tc);
    this.droneLp.frequency.setTargetAtTime(game ? 200 + 650 * f : 170, t, tc);
    this.dissonance.gain.setTargetAtTime(game ? 0.35 + 0.65 * f : 0.18, t, tc);
    this.cluster.gain.setTargetAtTime(game ? Math.max(0, f - 0.25) * 0.05 : 0.004, t, tc);
    this.trem.frequency.setTargetAtTime(0.3 + 7 * f * f, t, tc);
  }

  /** Plan and render everything up to `to` (seconds on the context clock). */
  schedule(to: number): void {
    if (this.stopped || to <= this.cursor) return;
    const events = planMusic(this.st, this.bed, this.fear, to, this.rng);
    this.cursor = to;
    for (const e of events) this.render(e);
  }

  stop(t = this.ctx.currentTime, fade = 0.6): void {
    if (this.stopped) return;
    this.stopped = true;
    this.out.gain.cancelScheduledValues(t);
    this.out.gain.setValueAtTime(Math.max(0.0001, this.out.gain.value), t);
    this.out.gain.exponentialRampToValueAtTime(0.0001, t + fade);
    for (const s of this.sources) { try { s.stop(t + fade + 0.05); } catch { /* already stopped */ } }
    this.sources = [];
    setTimeout(() => { try { this.out.disconnect(); } catch { /* gone */ } }, (fade + 0.2) * 1000);
  }

  get isStopped(): boolean { return this.stopped; }

  // ---- event voices --------------------------------------------------------

  private voice(src: AudioScheduledSourceNode, start: number, end: number): void {
    this.voices++;
    src.onended = () => { this.voices = Math.max(0, this.voices - 1); };
    src.start(start);
    src.stop(end);
  }

  private env(t: number, peak: number, atk: number, dur: number): GainNode {
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + atk);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    return g;
  }

  private render(e: MusicEvent): void {
    if (this.voices >= MAX_EVENT_VOICES && e.kind !== 'gap' && e.kind !== 'shepard') return;
    const ctx = this.ctx;
    switch (e.kind) {
      case 'heart': {
        for (const [dt, v] of [[0, 1], [e.gap, 0.7]] as Array<[number, number]>) {
          const t = e.t + dt;
          const o = ctx.createOscillator();
          o.type = 'sine';
          o.frequency.setValueAtTime(62, t);
          o.frequency.exponentialRampToValueAtTime(38, t + 0.14);
          const g = this.env(t, e.vol * v, 0.012, 0.2);
          o.connect(g).connect(this.mix);
          this.voice(o, t, t + 0.24);
        }
        break;
      }
      case 'sub': {
        const o = ctx.createOscillator();
        o.type = 'sine';
        o.frequency.setValueAtTime(e.freq, e.t);
        o.frequency.exponentialRampToValueAtTime(e.freq * 0.82, e.t + 1.4);
        const g = this.env(e.t, e.vol, 0.06, 1.4);
        o.connect(g).connect(this.gapDuck);
        this.voice(o, e.t, e.t + 1.45);
        break;
      }
      case 'ping': {
        for (const [mul, v] of [[1, 1], [1.0595, 0.45]] as Array<[number, number]>) {
          const o = ctx.createOscillator();
          o.type = 'sine';
          o.frequency.value = e.freq * mul;
          const g = this.env(e.t, e.vol * v, 0.003, 2.6);
          o.connect(g).connect(this.echoIn);
          this.voice(o, e.t, e.t + 2.65);
        }
        break;
      }
      case 'creak': {
        const o = ctx.createOscillator();
        o.type = 'sawtooth';
        const n = 12;
        const wob = new Float32Array(n);
        for (let i = 0; i < n; i++) wob[i] = e.freq * (0.85 + 0.35 * this.rng());
        o.frequency.setValueCurveAtTime(wob, e.t, e.dur);
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.value = 850;
        bp.Q.value = 5;
        // Ratchet: a fast square tremolo gives the wood its grain.
        const am = ctx.createGain();
        am.gain.value = 0.5;
        const rat = ctx.createOscillator();
        rat.type = 'square';
        rat.frequency.value = 22 + 18 * this.rng();
        const ratDepth = ctx.createGain();
        ratDepth.gain.value = 0.5;
        rat.connect(ratDepth).connect(am.gain);
        const g = this.env(e.t, e.vol, 0.08, e.dur);
        o.connect(bp).connect(am).connect(g).connect(this.echoIn);
        this.voice(o, e.t, e.t + e.dur + 0.05);
        rat.start(e.t);
        rat.stop(e.t + e.dur + 0.05);
        break;
      }
      case 'whisper': {
        const src = ctx.createBufferSource();
        src.buffer = this.noise;
        src.loop = true;
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.Q.value = 2.5;
        bp.frequency.setValueAtTime(e.centre, e.t);
        bp.frequency.linearRampToValueAtTime(e.centre * 1.45, e.t + e.dur * 0.4);
        bp.frequency.linearRampToValueAtTime(e.centre * 0.75, e.t + e.dur);
        const hp = ctx.createBiquadFilter();
        hp.type = 'highpass';
        hp.frequency.value = 450;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0, e.t);
        g.gain.linearRampToValueAtTime(e.vol, e.t + e.dur * 0.45); // breathe in...
        g.gain.linearRampToValueAtTime(e.vol * 0.3, e.t + e.dur * 0.6);
        g.gain.linearRampToValueAtTime(0, e.t + e.dur); // ...and out
        let tail: AudioNode = g;
        if (typeof (ctx as AudioContext).createStereoPanner === 'function') {
          const p = ctx.createStereoPanner();
          p.pan.value = e.pan;
          g.connect(p);
          tail = p;
        }
        src.connect(bp).connect(hp).connect(g);
        tail.connect(this.gapDuck);
        this.voices++;
        src.onended = () => { this.voices = Math.max(0, this.voices - 1); };
        src.start(e.t, this.rng() * 1.5);
        src.stop(e.t + e.dur + 0.05);
        break;
      }
      case 'shepard': {
        const n = 24;
        for (let k = 0; k < this.shepard.length; k++) {
          const { o, g } = this.shepard[k];
          const lo = 40 * 2 ** k;
          o.frequency.setValueAtTime(lo, e.t);
          o.frequency.exponentialRampToValueAtTime(lo * 2, e.t + e.dur);
          const curve = new Float32Array(n);
          for (let i = 0; i < n; i++) {
            const p = (k + i / (n - 1)) / SHEPARD_VOICES;
            curve[i] = e.vol * Math.sin(Math.PI * p) ** 2;
          }
          try { g.gain.setValueCurveAtTime(curve, e.t, e.dur * 0.995); } catch { /* overlapping curve after a clock jump */ }
        }
        break;
      }
      case 'gap': {
        const d = this.gapDuck.gain;
        d.setTargetAtTime(0.03, e.t, 0.08);
        break;
      }
      case 'stinger': {
        const t = e.t;
        const d = this.gapDuck.gain;
        d.cancelScheduledValues(t);
        d.setValueAtTime(0.03, t);
        d.linearRampToValueAtTime(1, t + 0.5);
        this.arc(t, e.arcEnd);
        // Dissonant cluster: root, minor 2nd, tritone, minor 9th, through a closing filter.
        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.setValueAtTime(3200, t);
        lp.frequency.exponentialRampToValueAtTime(300, t + 2.2);
        const g = this.env(t, e.vol, 0.04, 2.4);
        lp.connect(g).connect(this.mix);
        for (const semis of [0, 1, 6, 13, 18]) {
          const o = ctx.createOscillator();
          o.type = 'sawtooth';
          o.frequency.value = 440 * 2 ** ((e.root + 12 + semis - 69) / 12);
          o.detune.value = (this.rng() * 2 - 1) * 12;
          const vg = ctx.createGain();
          vg.gain.value = 0.22;
          o.connect(vg).connect(lp);
          this.voice(o, t, t + 2.45);
        }
        const nz = ctx.createBufferSource();
        nz.buffer = this.noise;
        const nbp = ctx.createBiquadFilter();
        nbp.type = 'bandpass';
        nbp.frequency.value = 1400;
        nbp.Q.value = 0.8;
        const ng = this.env(t, e.vol * 0.5, 0.02, 0.9);
        nz.connect(nbp).connect(ng).connect(this.mix);
        this.voice(nz, t, t + 0.95);
        break;
      }
    }
  }
}

/** Offline render of one context for tests and WAV previews (browser only). */
export async function renderScoreOffline(
  bed: ScoreBed, fear: number, seconds: number, opts: { sampleRate?: number; seed?: number; muted?: boolean } = {},
): Promise<AudioBuffer> {
  const sr = opts.sampleRate ?? 22050;
  const ctx = new OfflineAudioContext(2, Math.ceil(sr * seconds), sr);
  const bus = ctx.createGain();
  bus.gain.value = opts.muted ? 0 : 1;
  bus.connect(ctx.destination);
  const rng = mulberry32(opts.seed ?? 1);
  const score = new HorrorScore(ctx, bus, bed, 0, rng);
  score.setFear(fear, 0);
  score.schedule(seconds);
  return ctx.startRendering();
}
