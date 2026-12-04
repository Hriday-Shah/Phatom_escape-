/**
 * Procedural horror score (audio/score.ts) planner + safety, pure and node-only.
 * A recording mock AudioContext renders the score to check that no oscillator pitch is ever
 * ramped upward, and that the dread music-box melody (designer melody SPEC) plays in dread only,
 * with every planned tine rendered even in one long schedule (voice expiry by stop time).
 * Offline rendering (peaks, mute) and the live scheduler are covered by musicRenderPlay.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  HorrorScore, MELODY_BUS_GAIN, MELODY_MIDI_HI, MELODY_MIDI_LO, MELODY_PHRASES, MUSIC_OUTPUT_PEAK, MUSIC_PEAK_CAP,
  PIANO_POOL_DREAD, PIANO_POOL_MENU, PIANO_POOL_PANIC, heartBpm, melodyFearGain, mulberry32, newPlanState, planMusic,
  softClipCurve, type MusicEvent, type ScoreBed,
} from '../audio/score';

const here = path.dirname(fileURLToPath(import.meta.url));

function plan(bed: ScoreBed, fear: number, secs: number, seed = 3): MusicEvent[] {
  const rng = mulberry32(seed);
  const st = newPlanState(bed, 0, rng);
  const out: MusicEvent[] = [];
  for (let t = 0.8; t <= secs; t += 0.8) out.push(...planMusic(st, bed, fear, t, rng)); // like the live look-ahead
  return out;
}
// ---- recording mock AudioContext -------------------------------------------------------
type Op = { op: string; v: number; curve?: number[] };
class MockParam {
  ops: Op[] = [];
  constructor(public value = 0) {}
  setValueAtTime(v: number) { this.ops.push({ op: 'set', v }); return this; }
  linearRampToValueAtTime(v: number) { this.ops.push({ op: 'ramp', v }); return this; }
  exponentialRampToValueAtTime(v: number) { this.ops.push({ op: 'ramp', v }); return this; }
  setTargetAtTime(v: number) { this.ops.push({ op: 'ramp', v }); return this; }
  setValueCurveAtTime(v: Float32Array) { this.ops.push({ op: 'curve', v: v[v.length - 1]!, curve: Array.from(v) }); return this; }
  cancelScheduledValues() { return this; }
}
class MockNode {
  numberOfInputs = 1;
  inputs = 0;
  connect<T>(d: T): T { if (d instanceof MockNode) d.inputs++; return d; }
  disconnect() {}
}
const oscFreqs: MockParam[] = [];
class MockSource extends MockNode {
  onended: (() => void) | null = null;
  type = 'sine'; buffer: unknown = null; loop = false;
  frequency = new MockParam(440);
  detune = new MockParam(0);
  constructor(osc: boolean) { super(); if (osc) oscFreqs.push(this.frequency); }
  setPeriodicWave() {}
  start() {} stop() {}
}
const gains: MockNode[] = [];
const mockCtx = {
  sampleRate: 4000, currentTime: 0,
  createGain: () => { const g = Object.assign(new MockNode(), { gain: new MockParam(1) }); gains.push(g); return g; },
  createOscillator: () => new MockSource(true),
  createBufferSource: () => new MockSource(false),
  createBiquadFilter: () => Object.assign(new MockNode(), { type: 'lowpass', frequency: new MockParam(350), Q: new MockParam(1) }),
  createDynamicsCompressor: () => Object.assign(new MockNode(), { threshold: new MockParam(), knee: new MockParam(), ratio: new MockParam(), attack: new MockParam(), release: new MockParam() }),
  createWaveShaper: () => Object.assign(new MockNode(), { curve: null, oversample: 'none' }),
  createDelay: () => Object.assign(new MockNode(), { delayTime: new MockParam() }),
  createConvolver: () => Object.assign(new MockNode(), { buffer: null }),
  createStereoPanner: () => Object.assign(new MockNode(), { pan: new MockParam() }),
  createPeriodicWave: () => ({}),
  createBuffer: (ch: number, len: number) => { const d = Array.from({ length: ch }, () => new Float32Array(len)); return { getChannelData: (c: number) => d[c] }; },
};
function newMockScore(bed: ScoreBed, fear: number, seed = 4): HorrorScore {
  oscFreqs.length = 0;
  gains.length = 0;
  const sc = new HorrorScore(mockCtx as unknown as BaseAudioContext, new MockNode() as unknown as AudioNode, bed, 0, mulberry32(seed));
  sc.setFear(fear, 0);
  return sc;
}
function mockScore(bed: ScoreBed, fear: number, secs: number, seed = 4): HorrorScore {
  const sc = newMockScore(bed, fear, seed);
  for (let t = 0.8; t <= secs; t += 0.8) sc.schedule(t);
  return sc;
}
type MelodyEv = Extract<MusicEvent, { kind: 'melody' }>;
/** Oscillators one fully rendered phrase creates: twin fundamentals, partials under 10 kHz, the tick. */
const tineOscs = (e: MelodyEv) => e.notes.reduce((n, x) => n + 3 + [2.003, 2.758, 5.404, 8.933].filter((r) => x.hz * r <= 10000).length, 0);

const of = <K extends MusicEvent['kind']>(ev: MusicEvent[], k: K) => ev.filter((e) => e.kind === k) as Extract<MusicEvent, { kind: K }>[];

export function testMusicScore(): void {
  // Home/lobby: uneasy but quiet: no heartbeat, gaps or stingers.
  const menu = plan('menu', 1, 120);
  for (const k of ['heart', 'gap', 'stinger'] as const) assert.equal(of(menu, k).length, 0, `menu has no ${k}`);
  assert.ok(of(menu, 'ping').length > 0 && of(menu, 'whisper').length > 0 && of(menu, 'sub').length > 0, 'menu has sparse pings/whispers/sub');

  // Heartbeat speeds up as the Phantom nears, and stays irregular.
  assert.ok(heartBpm(0) < 60 && heartBpm(1) > 140 && heartBpm(0.5) > heartBpm(0.2), 'bpm rises with fear');
  const beats = (f: number) => of(plan('game', f, 60), 'heart').map((e) => e.t);
  const mean = (ts: number[]) => (ts[ts.length - 1] - ts[0]) / (ts.length - 1);
  const calm = beats(0), panic = beats(1);
  assert.ok(panic.length > calm.length * 2, `panic heart is much faster (${calm.length} vs ${panic.length} beats/min)`);
  assert.ok(mean(panic) < 0.5 && mean(calm) > 0.95, 'beat spacing');
  const d = calm.slice(1).map((t, i) => t - calm[i]);
  assert.ok(Math.max(...d) - Math.min(...d) > 0.08, 'heartbeat is irregular');

  // Gaps: every silence gap ends in a stinger, and only the (panic) heartbeat sounds inside one.
  for (const f of [0.2, 1]) {
    const ev = plan('game', f, 240, 11);
    const gaps = of(ev, 'gap');
    assert.ok(gaps.length >= 3, `gaps happen (fear ${f})`);
    for (const g of gaps) {
      assert.ok(of(ev, 'stinger').some((s) => Math.abs(s.t - (g.t + g.dur)) < 1e-9), 'stinger at gap end');
      const inside = ev.filter((e) => e.t > g.t && e.t < g.t + g.dur && e.kind !== 'heart' && e.kind !== 'stinger' && e.kind !== 'gap');
      assert.equal(inside.length, 0, 'gap is silent (no piano either)');
    }
    assert.ok(of(ev, 'piano').length > 0, 'ghost piano in game');
  }
  // Panic is denser than dread.
  assert.ok(plan('game', 1, 120).length > plan('game', 0.2, 120).length * 1.5, 'panic denser');

  // Deterministic with a seed; every event level is modest before the limiter.
  assert.deepEqual(plan('game', 0.5, 30, 9), plan('game', 0.5, 30, 9));
  for (const e of [...plan('game', 1, 240), ...menu]) if ('vol' in e) assert.ok(e.vol > 0 && e.vol <= 0.35, `${e.kind} vol ${e.vol}`);

  // Ghost piano per mood (designer spec section 8).
  const menu10 = of(plan('menu', 0, 600, 5), 'piano');
  assert.ok(menu10.length >= 30 && menu10.length <= 50, `menu piano about 4/min (${menu10.length} in 10 min)`);
  assert.ok(!menu10.some((e) => e.cluster), 'no clusters in the menu');
  const panicPiano = of(plan('game', 1, 600, 5), 'piano');
  assert.ok(panicPiano.filter((e) => e.cluster).length > panicPiano.length / 2, 'fear 1: more than half are clusters');
  const inPool = (pool: number[], m: number) => pool.includes(m) || pool.some((p) => m - p === 1 || m - p === 6 || m - p === 13); // dyads add m2 / tritone / m9 above
  for (const e of menu10) for (const n of e.notes) assert.ok(inPool(PIANO_POOL_MENU, n.midi), `menu note ${n.midi} in pool`);
  for (const e of of(plan('game', 0.2, 600, 5), 'piano')) {
    if (e.cluster) continue;
    for (const n of e.notes) assert.ok(inPool(PIANO_POOL_DREAD, n.midi) || inPool(PIANO_POOL_PANIC, n.midi), `dread note ${n.midi} in pool`);
  }
  for (const e of panicPiano) if (!e.cluster) for (const n of e.notes) assert.ok(inPool(PIANO_POOL_PANIC, n.midi) || inPool(PIANO_POOL_DREAD, n.midi), `panic note ${n.midi} in pool`);

  // No rising tone: no oscillator frequency is ever ramped upward (sub-10 Hz LFO rates aside).
  for (const [bed, f] of [['menu', 0], ['game', 0.25], ['game', 1]] as const) {
    mockScore(bed, f, 120);
    let ramps = 0;
    for (const p of oscFreqs) {
      let cur = p.value;
      for (const o of p.ops) {
        if (o.op === 'ramp') {
          ramps++;
          if (!(cur < 10 && o.v < 10)) assert.ok(o.v <= cur + 1e-9, `${bed} ${f}: upward pitch ramp ${cur} -> ${o.v}`);
        } else if (o.op === 'curve') {
          // A creak's random wobble around one pitch is fine; a curve that only climbs is a glide.
          const c = o.curve!;
          assert.ok(c.slice(1).some((x, i) => x < c[i]!), `${bed} ${f}: monotonic upward pitch curve`);
        }
        cur = o.v;
      }
    }
    assert.ok(ramps > 0, 'pitch automation recorded');
  }

  // Dread music-box melody (designer melody SPEC section 9).
  assert.equal(of(plan('menu', 0, 600, 5), 'melody').length, 0, 'menu has no melody');
  assert.equal(of(plan('game', 1, 600, 5), 'melody').length, 0, 'fear 1 (panic) has no melody');
  let phrases = 0, runs = 0, repeats = 0, pairs = 0, longGaps = 0, offCount = 0;
  for (let seed = 1; seed <= 40; seed++) {
    const ev = of(plan('game', 0.25, 180, seed), 'melody');
    // Spec: 2-5 phrases per 3 min at dread. Checked in aggregate: a seed that meets several silence
    // gaps can land one outside, and float rounding differs slightly across machines.
    assert.ok(ev.length >= 1 && ev.length <= 6, `fear 0.25, 3 min, seed ${seed}: ${ev.length} phrases`);
    if (ev.length < 2 || ev.length > 5) offCount++;
    phrases += ev.length; runs++;
    ev.forEach((e, i) => {
      assert.ok(e.phrase >= 0 && e.phrase <= 3, 'phrase id 0-3');
      if (i > 0) {
        // Spec planner rerolls a repeat up to 3 times, so a repeat is rare (~1.6%), not impossible.
        if (e.phrase === ev[i - 1]!.phrase) repeats++;
        pairs++;
        const gap = e.t - ev[i - 1]!.tEnd;
        // Planned 20-40 s after tEnd; a start can only be pushed later (silence gap / piano cluster).
        assert.ok(gap >= 20 - 1e-9, `seed ${seed}: phrase gap from tEnd ${gap.toFixed(2)} s (>= 20)`);
        if (gap > 40 + 1e-9) longGaps++;
      }
      const written = MELODY_PHRASES[e.phrase]!;
      assert.ok(e.notes.length === written.length || e.notes.length === written.length + 1, 'every written tine, plus at most a double strike');
      assert.equal(e.notes[0]!.wrong, false, 'first note of a phrase is never wrong');
      e.notes.forEach((n, j) => {
        if (n.wrong) assert.ok(n.midi >= MELODY_MIDI_LO && n.midi <= MELODY_MIDI_HI, `wrong note ${n.midi} in E5-F6`);
        if (j < written.length) assert.equal(n.written, written[j]!.midi, 'written pitches kept in order');
        if (j > 0) assert.ok(!(n.wrong && e.notes[j - 1]!.wrong), 'no two wrong notes in a row');
        assert.ok(Math.abs(n.hz - 440 * 2 ** ((n.midi - 69) / 12)) < 1e-6, 'sounding Hz is equal temperament');
      });
    });
  }
  assert.ok(phrases / runs >= 2 && phrases / runs <= 5, 'mean phrases per 3 min in range');
  assert.ok(pairs > 40 && repeats / pairs < 0.08, `immediate phrase repeats are rare (${repeats}/${pairs})`);
  assert.ok(longGaps / pairs < 0.2, `phrase gaps mostly 20-40 s (${longGaps}/${pairs} pushed later)`);
  assert.ok(offCount <= 4, `2-5 phrases per 3 min for nearly every seed (${offCount}/40 off)`);
  // Layer is live in dread only: bus at full gain at fear 0.25, faded to 0 in panic, absent on the menu.
  const bus = (sc: HorrorScore) => (sc as unknown as { melodyBus?: { gain: MockParam } }).melodyBus;
  const lastTarget = (p: MockParam) => p.ops.filter((o) => o.op === 'ramp').at(-1)?.v;
  assert.equal(bus(newMockScore('menu', 0)), undefined, 'menu builds no melody graph');
  assert.ok(Math.abs(lastTarget(bus(newMockScore('game', 0.25))!.gain)! - MELODY_BUS_GAIN) < 1e-9, 'dread: melody bus at full gain');
  assert.equal(lastTarget(bus(newMockScore('game', 1))!.gain), 0, 'panic: melody bus silent');
  assert.ok(melodyFearGain(0.32) === 1 && melodyFearGain(0.62) === 0 && melodyFearGain(0.47) > 0 && melodyFearGain(0.47) < 1, 'fear fade 0.32 -> 0.62');
  // Voice expiry: one 70 s schedule (like an offline render) still renders every tine of every
  // phrase; without expiry by scheduled stop time the later phrases would be dropped.
  let checked = 0;
  for (let seed = 1; seed <= 60 && checked < 3; seed++) {
    const sc = newMockScore('game', 0.25, seed);
    const rendered: Array<{ e: MelodyEv; oscs: number }> = [];
    const self = sc as unknown as { renderMelody: (e: MelodyEv) => void };
    const orig = self.renderMelody.bind(sc);
    self.renderMelody = (e) => { const before = oscFreqs.length; orig(e); rendered.push({ e, oscs: oscFreqs.length - before }); };
    sc.schedule(70);
    if (rendered.length < 2) continue;
    checked++;
    for (const r of rendered) assert.equal(r.oscs, tineOscs(r.e), `seed ${seed}: phrase at ${r.e.t.toFixed(1)} s rendered all tines`);
  }
  assert.ok(checked >= 1, 'found a 70 s dread schedule with two phrases');

  // Ceiling: linear below the knee, never above the cap; output cap sits under the SFX peaks.
  const c = softClipCurve();
  assert.ok(Math.max(...Array.from(c).map(Math.abs)) <= MUSIC_PEAK_CAP + 1e-6, 'soft clip ceiling');
  const mid = Math.floor(c.length * 0.6); // x = 0.2
  assert.ok(Math.abs(c[mid] - ((mid / (c.length - 1)) * 2 - 1)) < 1e-6, 'transparent below knee');
  assert.ok(MUSIC_OUTPUT_PEAK <= 0.125, 'music output peak cap');

  // Music only; no samples / audio files, and SFX cue timing is not part of this layer.
  const audioDir = path.resolve(here, '../audio');
  const src = fs.readdirSync(audioDir).map((f) => fs.readFileSync(path.join(audioDir, f), 'utf8')).join('\n');
  assert.ok(!/\.(mp3|ogg|wav|m4a|flac)['"]|decodeAudioData|fetch\(/.test(src), 'no audio files or decoding');
  const score = fs.readFileSync(path.join(audioDir, 'score.ts'), 'utf8');
  assert.ok(!/playSfx|sting\(/.test(score), 'score never fires SFX cues');
  const music = fs.readFileSync(path.join(audioDir, 'music.ts'), 'utf8');
  assert.ok(!/shepard|buildShepard|rising[- ]?(tone|pitch)/i.test(score + music), 'no Shepard / rising-tone references');
  assert.ok(/buildGlass/.test(score) && /renderPiano/.test(score) && /renderMelody/.test(score), 'glass choir + ghost piano + music box present');
  console.log('  ✓ horror score: no rising tone (glass choir, level-only arc), ghost piano per mood, dread music-box melody (dread only, voices expire), gaps → stingers, peaks capped');
}
