/**
 * Procedural horror score (audio/score.ts) planner + safety, pure and node-only.
 * Offline rendering (peaks, mute) and the live scheduler are covered by musicRenderPlay.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  MUSIC_OUTPUT_PEAK, MUSIC_PEAK_CAP, heartBpm, mulberry32, newPlanState, planMusic, softClipCurve,
  type MusicEvent, type ScoreBed,
} from '../audio/score';

const here = path.dirname(fileURLToPath(import.meta.url));

function plan(bed: ScoreBed, fear: number, secs: number, seed = 3): MusicEvent[] {
  const rng = mulberry32(seed);
  const st = newPlanState(bed, 0, rng);
  const out: MusicEvent[] = [];
  for (let t = 0.8; t <= secs; t += 0.8) out.push(...planMusic(st, bed, fear, t, rng)); // like the live look-ahead
  return out;
}
const of = <K extends MusicEvent['kind']>(ev: MusicEvent[], k: K) => ev.filter((e) => e.kind === k) as Extract<MusicEvent, { kind: K }>[];

export function testMusicScore(): void {
  // Home/lobby: uneasy but quiet: no heartbeat, Shepard rise, gaps or stingers.
  const menu = plan('menu', 1, 120);
  for (const k of ['heart', 'shepard', 'gap', 'stinger'] as const) assert.equal(of(menu, k).length, 0, `menu has no ${k}`);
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
      const inside = ev.filter((e) => e.t > g.t && e.t < g.t + g.dur && e.kind !== 'heart' && e.kind !== 'shepard' && e.kind !== 'stinger' && e.kind !== 'gap');
      assert.equal(inside.length, 0, 'gap is silent');
    }
    assert.ok(of(ev, 'shepard').length > 0, 'Shepard rise in game');
  }
  // Panic is denser than dread.
  assert.ok(plan('game', 1, 120).length > plan('game', 0.2, 120).length * 1.5, 'panic denser');

  // Deterministic with a seed; every event level is modest before the limiter.
  assert.deepEqual(plan('game', 0.5, 30, 9), plan('game', 0.5, 30, 9));
  for (const e of [...plan('game', 1, 240), ...menu]) if ('vol' in e) assert.ok(e.vol > 0 && e.vol <= 0.35, `${e.kind} vol ${e.vol}`);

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
  console.log('  ✓ horror score: menu uneasy, heartbeat speeds with fear, gaps → stingers, peaks capped');
}
