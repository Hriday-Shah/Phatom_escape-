/**
 * Procedural horror score. Everything is synthesized; there are no samples or audio files.
 *
 * Two halves:
 *  - planMusic(): a pure, seeded planner that turns (bed, fear, time window) into sparse
 *    events: irregular heartbeat, sub-bass pulses, high pings, creaks, breath/whispers,
 *    ghost-piano notes/clusters, a dread music-box melody, and silence gaps that end in a stinger. Unit-tested in node.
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

export type MusicEvent =
  | { kind: 'heart'; t: number; vol: number; gap: number }
  | { kind: 'sub'; t: number; vol: number; freq: number }
  | { kind: 'ping'; t: number; vol: number; freq: number }
  | { kind: 'creak'; t: number; vol: number; freq: number; dur: number }
  | { kind: 'whisper'; t: number; vol: number; dur: number; centre: number; pan: number }
  | { kind: 'piano'; t: number; notes: PianoNote[]; dur: number; cluster: boolean }
  | { kind: 'melody'; t: number; tEnd: number; phrase: number; tempo0: number; notes: MelodyNote[] }
  | { kind: 'gap'; t: number; dur: number }
  | { kind: 'stinger'; t: number; vol: number; root: number; arcEnd: number };

export interface PianoNote { midi: number; cents: number; vel: number; dt: number; pan: number }

export interface PlanState {
  nextHeart: number;
  nextSub: number;
  nextPing: number;
  nextCreak: number;
  nextWhisper: number;
  nextPiano: number;
  lastPiano: number[];
  nextMelody: number;
  lastMelodyId: number;
  melodyUntil: number;
  lastClusterT: number;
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
    nextPiano: t0 + (bed === 'game' ? between(rng, 3, 6) : between(rng, 5, 10)),
    lastPiano: [],
    nextMelody: bed === 'game' ? t0 + between(rng, 6, 14) : Infinity,
    lastMelodyId: -1,
    melodyUntil: t0,
    lastClusterT: -Infinity,
    nextGap: bed === 'game' ? t0 + between(rng, 16, 28) : Infinity,
    gaps: [],
  };
}

const PING_MIDI = [88, 89, 94, 95, 100]; // E6/F6 minor 2nd, A#6/B6, E7: tritone-ish glints
const midiHz = (n: number) => 440 * 2 ** ((n - 69) / 12);

// ---- ghost piano planner ----------------------------------------------------
/** MIDI pools, all built on the drone's A root so every note rubs against it: minor 2nd, tritone, minor 9th. */
export const PIANO_POOL_MENU = [57, 58, 60, 63, 64, 65, 69, 70, 72, 75, 76, 77]; // A3..F5
export const PIANO_POOL_DREAD = [45, 46, 48, 51, 52, 53, 57, 58, 60, 63, 64]; // A2..E4, lower
export const PIANO_POOL_PANIC = [33, 34, 36, 39, 40, 41, 45, 46, 48, 51]; // A1..D#3, very low
export const PIANO_CLUSTER_OFFSETS = [0, 1, 6, 13, 14]; // root, m2, tritone, m9, M9 above root
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const smooth = (a: number, b: number, x: number) => { const u = clamp01((x - a) / (b - a)); return u * u * (3 - 2 * u); };
/** 0 = dread, 1 = panic. Smooth in fear, so the piano morphs with it and needs no crossfade. */
export const pianoPanic = (bed: ScoreBed, f: number) => (bed === 'game' ? smooth(0.45, 0.85, f) : 0);

export function pianoInterval(bed: ScoreBed, f: number, rng: Rng): number {
  if (bed === 'menu') return between(rng, 9, 22);
  const p = pianoPanic(bed, f);
  return Math.max(1.8, between(rng, lerp(4.5, 2.2, p), lerp(11, 6, p)));
}

function pickMidi(pool: number[], rng: Rng, last: number[]): number {
  let m = pool[Math.floor(rng() * pool.length)];
  for (let i = 0; i < 4 && last.includes(m); i++) m = pool[Math.floor(rng() * pool.length)];
  return m;
}

export function planPiano(t: number, bed: ScoreBed, f: number, rng: Rng, st: PlanState): MusicEvent {
  const game = bed === 'game';
  const p = pianoPanic(bed, f);
  const sign = () => (rng() < 0.5 ? -1 : 1);
  if (game && rng() < 0.02 + 0.7 * p) {
    // Low discordant cluster: a fist on the bottom keys.
    const root = 28 + Math.floor(rng() * 14); // E1..F2
    const n = Math.min(5, 3 + (rng() < 0.4 + 0.4 * p ? 1 : 0) + (p > 0.8 && rng() < 0.4 ? 1 : 0));
    const rest = [6, 13, 14].sort(() => rng() - 0.5);
    const offs = [0, 1, ...rest]; // always root + minor 2nd, then tritone / m9 / M9 in random order
    const notes: PianoNote[] = offs.slice(0, n).map((o) => ({
      midi: root + o, cents: sign() * between(rng, 12, 40), vel: between(rng, 0.7, 1.0),
      dt: rng() * 0.07, pan: between(rng, -0.2, 0.2),
    }));
    st.lastPiano = notes.map((x) => x.midi);
    st.lastClusterT = t;
    return { kind: 'piano', t, notes, dur: between(rng, 8, 11), cluster: true };
  }
  const pool = !game ? PIANO_POOL_MENU : rng() < p ? PIANO_POOL_PANIC : PIANO_POOL_DREAD;
  const midi = pickMidi(pool, rng, st.lastPiano);
  const vel = game ? between(rng, 0.35, 0.65) + 0.1 * p : between(rng, 0.25, 0.5);
  const pan = between(rng, -0.6, 0.6);
  const notes: PianoNote[] = [{ midi, cents: sign() * between(rng, 8, 30), vel, dt: 0, pan }];
  if (rng() < (game ? 0.25 * (1 - p) : 0.15)) {
    const iv = [1, 6, 13][Math.floor(rng() * 3)]; // minor 2nd, tritone, minor 9th above
    notes.push({ midi: Math.min(84, midi + iv), cents: sign() * between(rng, 8, 30), vel: vel * 0.8, dt: between(rng, 0.05, 0.14), pan });
  }
  st.lastPiano = notes.map((x) => x.midi);
  return { kind: 'piano', t, notes, dur: game ? between(rng, 6, 8.5) : between(rng, 7, 9.5), cluster: false };
}

// ---- music-box melody planner (dread only) ---------------------------------
/**
 * Original phrases for Phantom Escape. A-rooted dread scale: A, C, D#, E, F
 * (the piano-pool / glass-tritone world). Register E5–F6, sitting above the
 * glass choir (D#4, A4). 3/4 meter. Nothing is quoted from an existing tune.
 */
export const MELODY_TEMPO_BPM = 68;
export const MELODY_BEATS = 12; // 4 bars of 3/4
export const MELODY_MIDI_LO = 76; // E5
export const MELODY_MIDI_HI = 89; // F6
export const MELODY_GAP_MIN = 20;
export const MELODY_GAP_MAX = 40;
/** Full level at fear <= this; silent at fear >= MELODY_FEAR_OFF. */
export const MELODY_FEAR_ON = 0.32;
export const MELODY_FEAR_OFF = 0.62;

export interface MelodyNoteWritten { midi: number; beats: number; vel: number }
export interface MelodyNote {
  midi: number;
  written: number;
  wrong: boolean;
  hz: number;
  beats: number;
  vel: number;
  dt: number;
  ring: number;
  pan: number;
}

/** Written velocities already include downbeat accents. Durations in quarter-note beats. */
export const MELODY_PHRASES: MelodyNoteWritten[][] = [
  // 1. "The invitation" — small rise, drop to the fifth, F–E–D# sigh, hang on E.
  [
    { midi: 81, beats: 2, vel: 0.82 },   // A5
    { midi: 84, beats: 0.5, vel: 0.55 }, // C6
    { midi: 81, beats: 0.5, vel: 0.58 }, // A5
    { midi: 76, beats: 3, vel: 0.78 },   // E5
    { midi: 77, beats: 1, vel: 0.82 },   // F5
    { midi: 76, beats: 1, vel: 0.60 },   // E5
    { midi: 75, beats: 1, vel: 0.70 },   // D#5  (in-world tritone colour)
    { midi: 76, beats: 3, vel: 0.74 },   // E5
  ],
  // 2. "The climb" — same opening, then A–C–E rise, fall toward A (almost a cadence).
  [
    { midi: 81, beats: 2, vel: 0.82 },   // A5
    { midi: 84, beats: 0.5, vel: 0.55 }, // C6
    { midi: 81, beats: 0.5, vel: 0.58 }, // A5
    { midi: 76, beats: 2, vel: 0.78 },   // E5
    { midi: 77, beats: 1, vel: 0.62 },   // F5
    { midi: 81, beats: 1, vel: 0.82 },   // A5
    { midi: 84, beats: 1, vel: 0.70 },   // C6
    { midi: 88, beats: 1, vel: 0.66 },   // E6
    { midi: 84, beats: 2, vel: 0.72 },   // C6
    { midi: 81, beats: 1, vel: 0.60 },   // A5
  ],
  // 3. "The limp" — a little stepwise dance that stumbles on D# and sticks on F.
  [
    { midi: 76, beats: 1, vel: 0.82 },   // E5
    { midi: 77, beats: 1, vel: 0.60 },   // F5
    { midi: 81, beats: 1, vel: 0.68 },   // A5
    { midi: 84, beats: 2, vel: 0.84 },   // C6
    { midi: 81, beats: 1, vel: 0.60 },   // A5
    { midi: 77, beats: 0.5, vel: 0.55 }, // F5
    { midi: 76, beats: 0.5, vel: 0.50 }, // E5
    { midi: 75, beats: 1, vel: 0.72 },   // D#5
    { midi: 76, beats: 1, vel: 0.64 },   // E5
    { midi: 77, beats: 3, vel: 0.76 },   // F5
  ],
  // 4. "The close" — starts high, falls, neighbour D#, cadences on tonic A5.
  [
    { midi: 88, beats: 2, vel: 0.80 },   // E6
    { midi: 84, beats: 1, vel: 0.62 },   // C6
    { midi: 81, beats: 2, vel: 0.78 },   // A5
    { midi: 77, beats: 1, vel: 0.60 },   // F5
    { midi: 76, beats: 1, vel: 0.70 },   // E5
    { midi: 75, beats: 1, vel: 0.66 },   // D#5
    { midi: 76, beats: 1, vel: 0.58 },   // E5
    { midi: 81, beats: 3, vel: 0.72 },   // A5
  ],
];

export function melodyFearGain(f: number): number {
  const u = clamp01((clamp01(f) - MELODY_FEAR_ON) / (MELODY_FEAR_OFF - MELODY_FEAR_ON));
  const s = u * u * (3 - 2 * u);
  return 1 - s;
}

/** Local BPM at a beat position: phrase wind-down, bar-cycle wobble, end ritardando. */
export function melodyBpmAt(beat: number, tempo0: number, phase: number, total = MELODY_BEATS): number {
  const p = clamp01(beat / total);
  let t = tempo0 * (1 - 0.26 * p ** 1.35);
  t *= 1 + 0.04 * Math.sin(2 * Math.PI * beat / 3 + phase);
  const ritStart = total - 3;
  if (beat > ritStart) {
    const q = clamp01((beat - ritStart) / 3);
    t *= 1 - 0.42 * q ** 1.15;
  }
  return Math.max(24, t);
}

/** Duration in seconds of `beats` starting at `beat0`, integrating the tempo curve. */
export function melodySeconds(beat0: number, beats: number, tempo0: number, phase: number, total = MELODY_BEATS): number {
  const n = Math.max(8, Math.round(beats * 32));
  let acc = 0;
  for (let i = 0; i < n; i++) {
    const b = beat0 + beats * ((i + 0.5) / n);
    acc += (beats / n) * (60 / melodyBpmAt(b, tempo0, phase, total));
  }
  return acc;
}

function clampMidi(m: number): number {
  return Math.max(MELODY_MIDI_LO, Math.min(MELODY_MIDI_HI, m));
}

function applyWrong(written: number, p: number, isFirst: boolean, isCadenceA: boolean, prevWrong: boolean, rng: Rng): { midi: number; wrong: boolean } {
  if (isFirst || prevWrong) return { midi: written, wrong: false };
  let pWrong = 0.10 + 0.06 * p;
  if (isCadenceA) pWrong = 0.07;
  if (rng() >= pWrong) return { midi: written, wrong: false };
  const pick = rng();
  const steps = pick < 0.50 ? 1 : pick < 0.80 ? 2 : 6;
  let sign = rng() < 0.5 ? -1 : 1;
  let midi = written + sign * steps;
  if (midi < MELODY_MIDI_LO || midi > MELODY_MIDI_HI) midi = written - sign * steps;
  midi = clampMidi(midi);
  if (midi === written) return { midi: written, wrong: false };
  return { midi, wrong: true };
}

export function planMelody(t: number, rng: Rng, st: PlanState): Extract<MusicEvent, { kind: 'melody' }> {
  let id = Math.floor(rng() * MELODY_PHRASES.length);
  for (let i = 0; i < 3 && id === st.lastMelodyId; i++) id = Math.floor(rng() * MELODY_PHRASES.length);
  st.lastMelodyId = id;
  const written = MELODY_PHRASES[id];
  const tempo0 = MELODY_TEMPO_BPM * between(rng, 0.94, 1.08);
  const phase = rng() * 2 * Math.PI;
  const notes: MelodyNote[] = [];
  let beat = 0;
  let prevWrong = false;
  const isClose = id === 3;
  for (let i = 0; i < written.length; i++) {
    const w = written[i];
    const p = beat / MELODY_BEATS;
    const dt = (beat === 0 ? 0 : melodySeconds(0, beat, tempo0, phase)) + (beat === 0 ? 0 : between(rng, -0.008, 0.012));
    const isCadenceA = isClose && i === written.length - 1;
    const { midi, wrong } = applyWrong(w.midi, p, i === 0, isCadenceA, prevWrong, rng);
    prevWrong = wrong;
    const vel = w.vel * (1 - 0.12 * p);
    const pan = 0.08 * Math.sin((2 * Math.PI * beat) / 3) + between(rng, -0.06, 0.06);
    notes.push({ midi, written: w.midi, wrong, hz: midiHz(midi), beats: w.beats, vel, dt: Math.max(0, dt), ring: 0, pan });
    beat += w.beats;
  }
  const tEndCore = t + melodySeconds(0, MELODY_BEATS, tempo0, phase);
  const fillRings = (arr: MelodyNote[]) => {
    for (let i = 0; i < arr.length; i++) {
      const held = (i + 1 < arr.length ? arr[i + 1].dt : (tEndCore - t)) - arr[i].dt;
      const decay = 1.05 + 0.7 * Math.max(0, Math.min(1, (84 - arr[i].midi) / 12));
      arr[i].ring = Math.max(0.12, held) + decay;
    }
  };
  fillRings(notes);
  if (rng() < 0.12) {
    const last = notes[notes.length - 1];
    const dt = last.dt + between(rng, 0.18, 0.28);
    notes.push({
      midi: last.midi, written: last.written, wrong: false, hz: last.hz,
      beats: 0.5, vel: last.vel * 0.35, dt, ring: 0,
      pan: last.pan,
    });
    fillRings(notes);
  }
  const last = notes[notes.length - 1];
  const tEnd = Math.max(tEndCore, t + last.dt + last.ring);
  return { kind: 'melody', t, tEnd, phrase: id, tempo0, notes };
}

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
  } else {
    st.nextHeart = Math.max(st.nextHeart, to);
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
  while (st.nextPiano < to) {
    const t = st.nextPiano;
    const ev = planPiano(t, bed, f, rng, st);
    if (!silent(t)) out.push(ev);
    st.nextPiano = t + pianoInterval(bed, f, rng);
  }
  while (game && st.nextMelody < to) {
    const t = st.nextMelody;
    if (melodyFearGain(f) < 0.12) {
      st.nextMelody = t + between(rng, 8, 16);
      continue;
    }
    if (silent(t) || t < st.melodyUntil + 0.5) {
      st.nextMelody = t + 1.5;
      continue;
    }
    // Don't start a phrase on top of a silence gap / stinger, or a piano cluster.
    const phraseWin = 16;
    const gapHits = st.gaps.some(([a, b]) => a < t + phraseWin && b > t);
    const clusterHits = (t - st.lastClusterT) < 2 || out.some((e) => e.kind === 'piano' && e.cluster && e.t < t + phraseWin && e.t + 2.5 > t);
    if (gapHits || clusterHits) {
      const gapEnd = st.gaps.reduce((m, [, b]) => (b > t && b < t + phraseWin ? Math.max(m, b) : m), t);
      const clEnd = out.reduce((m, e) => (e.kind === 'piano' && e.cluster && e.t < t + phraseWin ? Math.max(m, e.t + 2.5) : m), t);
      st.nextMelody = Math.max(t + 1.5, gapHits ? gapEnd + 1 : t, clusterHits ? Math.max(st.lastClusterT + 2.5, clEnd) : t);
      continue;
    }
    const ev = planMelody(t, rng, st);
    out.push(ev);
    st.melodyUntil = ev.tEnd;
    st.nextMelody = ev.tEnd + between(rng, MELODY_GAP_MIN, MELODY_GAP_MAX);
  }
  const cursor = Math.min(st.nextHeart, st.nextSub, st.nextPing, st.nextCreak, st.nextWhisper, st.nextPiano, st.nextMelody);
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
/** Piano gets its own voice budget so clusters never starve the heart / sub / pings. */
export const PIANO_MAX_VOICES = 40;
/** Piano inharmonicity (stretch) coefficient: f_n = n * f0 * sqrt(1 + B * n^2). */
export const PIANO_B = 0.0009;

export const MELODY_MAX_VOICES = 48;
/** Dry bus gain at full dread (fear <= 0.32). */
export const MELODY_BUS_GAIN = 2.4;

/** Procedural reverb impulse: decorrelated stereo noise, 25 ms pre-delay, exponential decay, darkening with time. */
export function makeReverbIR(ctx: BaseAudioContext, seconds = 3.2, t60 = 3.0, rng: Rng = Math.random): AudioBuffer {
  const sr = ctx.sampleRate;
  const len = Math.floor(sr * seconds);
  const pre = Math.floor(sr * 0.025);
  const buf = ctx.createBuffer(2, len, sr);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    let lp = 0;
    for (let i = pre; i < len; i++) {
      const t = (i - pre) / sr;
      const c = 0.55 - 0.45 * Math.min(1, t / 2.5); // one-pole coefficient 0.55 -> 0.10 (darker tail)
      lp += ((rng() * 2 - 1) - lp) * c;
      d[i] = lp * 10 ** (-3 * t / t60);
    }
  }
  return buf;
}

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
  private arcGain!: GainNode;
  private glassBus!: GainNode;
  private glassLp!: BiquadFilterNode;
  private glassAir!: GainNode;
  private glassDetune: Array<{ param: AudioParam; sgn: 1 | -1 }> = [];
  private pianoBus!: GainNode;
  private pianoSend!: GainNode;
  private pianoWave!: PeriodicWave;
  private pianoVoices = 0;
  private melodyBus!: GainNode;
  private melodySend!: GainNode;
  private melodyVoices = 0;
  private readonly voiceRng: Rng;
  private voiceEnds: number[] = [];
  private pianoEnds: number[] = [];
  private melodyEnds: number[] = [];

  constructor(
    readonly ctx: BaseAudioContext,
    dest: AudioNode,
    readonly bed: ScoreBed,
    t0: number,
    private readonly rng: Rng = Math.random,
    noise?: AudioBuffer,
  ) {
    this.noise = noise ?? makeNoise(ctx, 2, rng);
    // Separate stream for render-time jitter so look-ahead / voices cannot move later planned phrases.
    this.voiceRng = mulberry32((rng() * 0xffffffff) >>> 0);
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
    if (bed === 'game') this.buildGlass(t0);
    this.buildPiano();
    if (bed === 'game') this.buildMelody();
    this.setFear(0, t0);
  }

  private osc(type: OscillatorType, freq: number, t0: number, dest: AudioNode | AudioParam, gain = 1): OscillatorNode {
    const o = this.ctx.createOscillator();
    o.type = type;
    o.frequency.value = freq;
    const g = this.ctx.createGain();
    g.gain.value = gain;
    o.connect(g);
    if (typeof (dest as AudioNode).numberOfInputs === 'number') g.connect(dest as AudioNode); else g.connect(dest as AudioParam);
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
    this.arcGain = ctx.createGain();
    this.arcGain.gain.value = 0.6;
    this.dissonance.connect(this.arcGain).connect(this.droneLp);
    this.osc('sawtooth', 58.27, t0, this.dissonance, 0.35);
    this.osc('triangle', 77.78, t0, this.dissonance, 0.5);
    this.osc('triangle', 78.2, t0, this.dissonance, 0.4);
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
    // Tension arc (level only) until the first gap.
    this.arc(t0, Number.isFinite(this.st.nextGap) ? this.st.nextGap : t0 + 60);
  }

  /**
   * Tension arc, level not pitch: the dissonant drone voices swell from 0.6x to 1x between t and `end`
   * (menu: 0.75x to 1x over 60 s). Replaces the old +90 cent upward detune ramp.
   */
  private arc(t: number, end: number): void {
    const g = this.arcGain.gain;
    g.cancelScheduledValues(t);
    g.setValueAtTime(this.bed === 'game' ? 0.6 : 0.75, t);
    g.linearRampToValueAtTime(1, Math.max(t + 1, end));
  }

  /**
   * Replaces the old climbing-octave layer: "glass choir", a sustained tritone (D#4 + A4) from two pure-sine
   * voices each, beating against their twins, swelling in and out of phase. Static pitch. Game bed only.
   */
  private buildGlass(t0: number): void {
    const ctx = this.ctx;
    this.glassBus = ctx.createGain();
    this.glassBus.gain.value = 0.022;
    this.glassLp = ctx.createBiquadFilter();
    this.glassLp.type = 'lowpass';
    this.glassLp.Q.value = 0.6;
    this.glassLp.frequency.value = 1100;
    this.glassBus.connect(this.glassLp).connect(this.gapDuck);
    const cosine = ctx.createPeriodicWave(new Float32Array([0, 1]), new Float32Array([0, 0]));
    // wow: +-5 cents at 0.17 Hz on every voice (cyclic, never a net rise)
    const wowDepth = ctx.createGain();
    wowDepth.gain.value = 5;
    const wowOsc = ctx.createOscillator();
    wowOsc.frequency.value = 0.17;
    wowOsc.connect(wowDepth);
    wowOsc.start(t0);
    this.sources.push(wowOsc);
    const notes: Array<{ hz: number; lfoHz: number; cos: boolean }> = [
      { hz: 311.13, lfoHz: 0.071, cos: false }, // D#4
      { hz: 440, lfoHz: 0.053, cos: true }, // A4, a tritone above
    ];
    for (const n of notes) {
      const noteGain = ctx.createGain();
      noteGain.gain.value = 0.5; // + lfo * 0.5  -> swells 0..1
      noteGain.connect(this.glassBus);
      const lfo = ctx.createOscillator();
      if (n.cos) lfo.setPeriodicWave(cosine); else lfo.type = 'sine';
      lfo.frequency.value = n.lfoHz;
      const lfoDepth = ctx.createGain();
      lfoDepth.gain.value = 0.5;
      lfo.connect(lfoDepth).connect(noteGain.gain);
      lfo.start(t0);
      this.sources.push(lfo);
      for (const sgn of [1, -1] as const) {
        const o = this.osc('sine', n.hz, t0, noteGain, 0.5);
        o.detune.value = sgn * 3;
        wowDepth.connect(o.detune);
        this.glassDetune.push({ param: o.detune, sgn });
      }
      const hi = this.osc('sine', n.hz * 2.76, t0, noteGain, 0.05); // glassy, inharmonic bowl mode
      wowDepth.connect(hi.detune);
    }
    // Breath: narrow noise at D#5 that swells slowly, the "air" in the glass.
    const air = ctx.createBufferSource();
    air.buffer = this.noise;
    air.loop = true;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 622.25;
    bp.Q.value = 25;
    this.glassAir = ctx.createGain();
    this.glassAir.gain.value = 0.004;
    const airSwell = ctx.createGain();
    airSwell.gain.value = 0.5;
    const airLfo = ctx.createOscillator();
    airLfo.frequency.value = 0.037;
    const airDepth = ctx.createGain();
    airDepth.gain.value = 0.5;
    airLfo.connect(airDepth).connect(airSwell.gain);
    airLfo.start(t0);
    this.sources.push(airLfo);
    air.connect(bp).connect(this.glassAir).connect(airSwell).connect(this.glassBus);
    air.start(t0);
    this.sources.push(air);
  }

  /** Ghost piano: shared bus, convolution reverb, and the string waveform. */
  private buildPiano(): void {
    const ctx = this.ctx;
    this.pianoBus = ctx.createGain();
    this.pianoBus.gain.value = 1;
    this.pianoBus.connect(this.gapDuck);
    this.pianoSend = ctx.createGain();
    this.pianoSend.gain.value = 0.6;
    const verb = ctx.createConvolver();
    verb.buffer = makeReverbIR(ctx, 3.2, 3.0, this.rng);
    const wet = ctx.createGain();
    wet.gain.value = 0.9;
    this.pianoSend.connect(verb).connect(wet).connect(this.gapDuck);
    const imag = new Float32Array(11);
    for (let n = 1; n <= 10; n++) imag[n] = Math.abs(Math.sin((Math.PI * n) / 8)) / n ** 1.1; // hammer struck at 1/8
    this.pianoWave = ctx.createPeriodicWave(new Float32Array(11), imag);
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
    if (game) {
      this.glassBus.gain.setTargetAtTime(0.022 + 0.045 * f, t, tc);
      this.glassLp.frequency.setTargetAtTime(1100 + 1500 * f, t, tc);
      this.glassAir.gain.setTargetAtTime(0.004 + 0.02 * f, t, tc);
      for (const d of this.glassDetune) d.param.setTargetAtTime(d.sgn * (3 + 14 * f), t, tc);
    }
    const pp = pianoPanic(this.bed, f);
    this.pianoSend.gain.setTargetAtTime(game ? 0.5 + 0.2 * pp : 0.6, t, tc);
    this.pianoBus.gain.setTargetAtTime(game ? 1.2 + 0.1 * pp : 1.7, t, tc);
    if (this.melodyBus) {
      this.melodyBus.gain.setTargetAtTime(game ? MELODY_BUS_GAIN * melodyFearGain(f) : 0, t, tc);
    }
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

  private expireVoices(t: number): void {
    // Offline and long schedule() windows never fire onended until render, so
    // expire by scheduled stop time. Live onended still keeps the counters honest.
    this.voiceEnds = this.voiceEnds.filter((e) => e > t);
    this.voices = this.voiceEnds.length;
    this.pianoEnds = this.pianoEnds.filter((e) => e > t);
    this.pianoVoices = this.pianoEnds.length;
    this.melodyEnds = this.melodyEnds.filter((e) => e > t);
    this.melodyVoices = this.melodyEnds.length;
  }

  private voice(src: AudioScheduledSourceNode, start: number, end: number): void {
    this.voiceEnds.push(end);
    this.voices = this.voiceEnds.length;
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
    this.expireVoices(e.t);
    if (this.voices >= MAX_EVENT_VOICES && e.kind !== 'gap' && e.kind !== 'piano' && e.kind !== 'melody') return;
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
        for (let i = 0; i < n; i++) wob[i] = e.freq * (0.85 + 0.35 * this.voiceRng());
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
        rat.frequency.value = 22 + 18 * this.voiceRng();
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
        this.voiceEnds.push(e.t + e.dur + 0.05);
        this.voices = this.voiceEnds.length;
        src.onended = () => { this.voices = Math.max(0, this.voices - 1); };
        src.start(e.t, this.voiceRng() * 1.5);
        src.stop(e.t + e.dur + 0.05);
        break;
      }
      case 'piano': this.renderPiano(e); break;
      case 'melody': this.renderMelody(e); break;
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
          o.detune.value = (this.voiceRng() * 2 - 1) * 12;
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

  // ---- ghost piano voice -----------------------------------------------------
  private renderPiano(e: Extract<MusicEvent, { kind: 'piano' }>): void {
    const ctx = this.ctx;
    // Safety duck: a rare dread cluster pushes the music box down for ~2 s.
    if (e.cluster && this.melodyBus) {
      const now = e.t;
      const back = MELODY_BUS_GAIN * melodyFearGain(this.fear);
      this.melodyBus.gain.setTargetAtTime(0.15 * back, now, 0.08);
      this.melodyBus.gain.setTargetAtTime(back, now + 2.0, 0.4);
    }
    for (const n of e.notes) {
      if (this.pianoVoices > PIANO_MAX_VOICES - 6) return;
      const t = e.t + n.dt;
      const f0 = midiHz(n.midi) * 2 ** (n.cents / 1200);
      const vel = n.vel;
      const peak = (0.03 + 0.14 * vel ** 1.5) * (e.cluster ? 0.55 : 1);
      const dur = e.dur * (1 + Math.max(0, Math.min(1, (60 - n.midi) / 60)) * 0.4);
      // amplitude: 4 ms strike, fast "prompt" decay to 38% by 0.45 s, then a long exponential tail
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(peak, t + 0.004);
      g.gain.exponentialRampToValueAtTime(peak * 0.38, t + 0.45);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      // soft tone: velocity-dependent lowpass that keeps closing as the note dies
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.Q.value = 0.4;
      const fc = e.cluster ? 420 + 1000 * vel : 650 + 2600 * vel;
      lp.frequency.setValueAtTime(fc, t);
      lp.frequency.exponentialRampToValueAtTime(fc * 0.4, t + dur * 0.6);
      let tail: AudioNode = lp;
      g.connect(lp);
      if (typeof (ctx as AudioContext).createStereoPanner === 'function') {
        const p = ctx.createStereoPanner();
        p.pan.value = n.pan;
        lp.connect(p);
        tail = p;
      }
      tail.connect(this.pianoBus);
      tail.connect(this.pianoSend);
      const end = t + dur + 0.05;
      // two strings of the unison, detuned +-(1.2..3.7) cents (slow beating), custom harmonic wave
      for (const sgn of [1, -1] as const) {
        const o = ctx.createOscillator();
        o.setPeriodicWave(this.pianoWave);
        o.frequency.value = f0;
        o.detune.value = sgn * (1.2 + 2.5 * this.voiceRng());
        const og = ctx.createGain();
        og.gain.value = 0.5;
        o.connect(og).connect(g);
        this.pianoVoice(o, t, end);
      }
      // inharmonic upper partials (stretched), dying fast: the "bonk" and shimmer
      for (const [k, a, life] of [[6, 0.1, 0.25], [9, 0.05, 0.15]] as Array<[number, number, number]>) {
        const fk = f0 * k * Math.sqrt(1 + PIANO_B * k * k);
        if (fk > 6000) continue;
        const o = ctx.createOscillator();
        o.type = 'sine';
        o.frequency.value = fk;
        const og = ctx.createGain();
        og.gain.setValueAtTime(a, t);
        og.gain.exponentialRampToValueAtTime(0.0001, t + dur * life);
        o.connect(og).connect(g);
        this.pianoVoice(o, t, t + dur * life + 0.05);
      }
      // hammer: 40 ms of band-passed noise
      const nz = ctx.createBufferSource();
      nz.buffer = this.noise;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 2000;
      bp.Q.value = 0.8;
      const hg = ctx.createGain();
      hg.gain.setValueAtTime(0.0001, t);
      hg.gain.exponentialRampToValueAtTime(peak * 0.28, t + 0.001);
      hg.gain.exponentialRampToValueAtTime(0.0001, t + 0.04);
      nz.connect(bp).connect(hg).connect(tail);
      nz.start(t, this.voiceRng() * 1.5);
      nz.stop(t + 0.06);
    }
  }

  private pianoVoice(src: AudioScheduledSourceNode, start: number, end: number): void {
    this.pianoEnds.push(end);
    this.pianoVoices = this.pianoEnds.length;
    src.onended = () => { this.pianoVoices = Math.max(0, this.pianoVoices - 1); };
    src.start(start);
    src.stop(end);
  }

  /** Music-box / celesta bus, short bright parlour reverb. Game bed only, gain is fear-scaled in setFear. */
  private buildMelody(): void {
    const ctx = this.ctx;
    this.melodyBus = ctx.createGain();
    this.melodyBus.gain.value = 0;
    this.melodyBus.connect(this.gapDuck);
    this.melodySend = ctx.createGain();
    this.melodySend.gain.value = 0.40;
    const verb = ctx.createConvolver();
    // Shorter, brighter than the piano hall: a small foyer, so tines stay articulate.
    verb.buffer = makeReverbIR(ctx, 2.0, 1.8, this.rng);
    const wet = ctx.createGain();
    wet.gain.value = 0.85;
    this.melodySend.connect(verb).connect(wet).connect(this.gapDuck);
  }

  private renderMelody(e: Extract<MusicEvent, { kind: 'melody' }>): void {
    const ctx = this.ctx;
    for (const n of e.notes) {
      const t = e.t + n.dt;
      this.expireVoices(t);
      if (this.melodyVoices > MELODY_MAX_VOICES - 8) return;
      const f0 = n.hz;
      const vel = n.vel;
      const peak = 0.026 + 0.055 * vel ** 1.3;
      const ring = n.ring;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(peak, t + 0.0025);
      g.gain.exponentialRampToValueAtTime(peak * 0.42, t + 0.09);
      g.gain.exponentialRampToValueAtTime(0.0001, t + ring);
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 280;
      hp.Q.value = 0.5;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.Q.value = 0.7;
      const fc = 4200 + 2800 * vel;
      lp.frequency.setValueAtTime(fc, t);
      lp.frequency.exponentialRampToValueAtTime(Math.max(400, fc * 0.55), t + ring * 0.7);
      g.connect(hp).connect(lp);
      let tail: AudioNode = lp;
      if (typeof (ctx as AudioContext).createStereoPanner === 'function') {
        const p = ctx.createStereoPanner();
        p.pan.value = n.pan;
        lp.connect(p);
        tail = p;
      }
      tail.connect(this.melodyBus);
      tail.connect(this.melodySend);
      const end = t + ring + 0.05;
      // Two slightly detuned fundamentals (beating tine) plus free-free bar partials.
      const det = 3 + 3 * this.voiceRng(); // 3..6 cents
      for (const sgn of [1, -1] as const) {
        const o = ctx.createOscillator();
        o.type = 'sine';
        o.frequency.value = f0;
        o.detune.value = sgn * det;
        const og = ctx.createGain();
        og.gain.value = 0.42;
        o.connect(og).connect(g);
        this.melodyVoice(o, t, end);
      }
      const partials: Array<[number, number, number]> = [
        [2.003, 0.10, 0.55],
        [2.758, 0.24, 0.45],
        [5.404, 0.09, 0.28],
        [8.933, 0.035, 0.18],
      ];
      for (const [ratio, amp, life] of partials) {
        const fk = f0 * ratio;
        if (fk > 10000) continue;
        const o = ctx.createOscillator();
        o.type = 'sine';
        o.frequency.value = fk;
        const og = ctx.createGain();
        og.gain.setValueAtTime(amp, t);
        og.gain.exponentialRampToValueAtTime(0.0001, t + ring * life);
        o.connect(og).connect(g);
        this.melodyVoice(o, t, t + ring * life + 0.05);
      }
      // Tine click: brief band-passed noise plus a short 3.3 kHz tick.
      const nz = ctx.createBufferSource();
      nz.buffer = this.noise;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 4200;
      bp.Q.value = 1.2;
      const hg = ctx.createGain();
      hg.gain.setValueAtTime(0.0001, t);
      hg.gain.exponentialRampToValueAtTime(peak * 0.18, t + 0.0008);
      hg.gain.exponentialRampToValueAtTime(0.0001, t + 0.012);
      nz.connect(bp).connect(hg).connect(tail);
      nz.start(t, this.voiceRng() * 1.5);
      nz.stop(t + 0.02);
      const tick = ctx.createOscillator();
      tick.type = 'sine';
      tick.frequency.value = 3300;
      const tg = ctx.createGain();
      tg.gain.setValueAtTime(0.0001, t);
      tg.gain.exponentialRampToValueAtTime(peak * 0.04, t + 0.001);
      tg.gain.exponentialRampToValueAtTime(0.0001, t + 0.008);
      tick.connect(tg).connect(tail);
      this.melodyVoice(tick, t, t + 0.012);
    }
  }

  private melodyVoice(src: AudioScheduledSourceNode, start: number, end: number): void {
    this.melodyEnds.push(end);
    this.melodyVoices = this.melodyEnds.length;
    src.onended = () => { this.melodyVoices = Math.max(0, this.melodyVoices - 1); };
    src.start(start);
    src.stop(end);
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
