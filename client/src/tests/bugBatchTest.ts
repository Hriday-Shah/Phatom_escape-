/** Cheap checks for the reconnect / items / sneak-ripple bug batch. */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decidePace, freshPace, type PaceTuning } from '../logic/pace';
import { computeShellLayout, hidingToolsBox } from '../ui/shellLayout';

const srcRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const repoRoot = join(srcRoot, '..', '..');

const tuning: PaceTuning = {
  sneakSeconds: 10, sneakCooldownSeconds: 30, sprintSeconds: 10, sprintCooldownSeconds: 30,
};

const overlap = (a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

function walkTs(dir: string, acc: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === 'tests' || name === 'lobby' || name === 'node_modules' || name === 'dist') continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walkTs(p, acc);
    else if (/\.(ts|tsx|css|mjs)$/.test(name)) acc.push(p);
  }
  return acc;
}

export function runBugBatchTest(): void {
  console.log('\n=== BUG-BATCH TEST ===');

  const sneak = decidePace(freshPace(), 'sneak', 0, tuning, { role: 'player', canMove: true });
  if (sneak.ok || sneak.error !== 'not-allowed') {
    throw new Error('sneak pace must be rejected');
  }

  const views: Array<[number, number]> = [[390, 844], [844, 390], [768, 1024], [1366, 768], [1440, 900]];
  for (const [w, h] of views) {
    const L = computeShellLayout(w, h, { top: 0, right: 0, bottom: 0, left: 0 }, 1);
    const tools = hidingToolsBox(L);
    if (L.logo.w > 0 && L.logo.h > 0 && overlap(tools, L.logo)) {
      throw new Error(`Phantom tools overlap the title at ${w}x${h}: tools ${JSON.stringify(tools)} logo ${JSON.stringify(L.logo)}`);
    }
  }

  const forbidden: Array<[RegExp, string]> = [
    [/spawnNoiseRipple/, 'spawnNoiseRipple'],
    [/spawnFootstepRipple/, 'spawnFootstepRipple'],
    [/playRipple\s*\(/, 'playRipple'],
    [/askPace\(\s*['"]sneak['"]\s*\)/, "askPace('sneak')"],
  ];
  for (const file of [...walkTs(srcRoot), ...walkTs(join(repoRoot, 'server', 'src'))]) {
    const text = readFileSync(file, 'utf8');
    for (const [re, label] of forbidden) {
      if (re.test(text)) {
        throw new Error(`${relative(repoRoot, file)} still references ${label}`);
      }
    }
  }

  const logic = readFileSync(join(repoRoot, 'server', 'src', 'houseLogic.ts'), 'utf8');
  const paceFn = logic.match(/pace\(m: unknown\):[\s\S]{0,280}/);
  if (!paceFn) throw new Error('parse.pace is missing');
  if (paceFn[0]!.includes('sneak')) throw new Error('parse.pace still accepts sneak');

  console.log('✓ sneak rejected, Phantom tools miss the title, no ripple spawn or sneak askPace');
  console.log('✅ BUG-BATCH TEST PASSED');
}
