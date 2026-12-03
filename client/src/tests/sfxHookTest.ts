/**
 * Every name in SFX_NAMES must have a sting() or playSfx() call site in game
 * code, or sit on the allow-list with a reason.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SFX_NAMES, type SfxName } from '../audio/sfx';

/** Names with no sting/playSfx call site, and why that is acceptable. */
export const SFX_HOOK_ALLOW: Partial<Record<SfxName, string>> = {
  claw: 'fired from the attic-in CINE_CUES timeline table in fx/cinematics.ts (1600 ms)',
};

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === 'tests' || name === 'node_modules' || name === 'dist') continue;
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) walk(p, out);
    else if (name.endsWith('.ts') || name.endsWith('.tsx')) out.push(p);
  }
  return out;
}

export function testSfxHooks(): void {
  console.log('SFX hook call sites');
  const srcRoot = fileURLToPath(new URL('..', import.meta.url));
  const files = walk(srcRoot).filter((f) => !f.replace(/\\/g, '/').endsWith('/audio/sfx.ts'));
  const bodies = files.map((f) => readFileSync(f, 'utf8'));
  const missing: string[] = [];
  for (const name of SFX_NAMES) {
    const reason = SFX_HOOK_ALLOW[name];
    if (reason !== undefined) {
      if (!reason.trim()) throw new Error(`SFX_HOOK_ALLOW["${name}"] needs a reason`);
      continue;
    }
    const re = new RegExp(String.raw`(?:sting|playSfx)\s*\([\s\S]{0,240}?['"]${name}['"]`);
    if (!bodies.some((b) => re.test(b))) missing.push(name);
  }
  if (missing.length) {
    throw new Error(`SFX has no sting/playSfx call site: ${missing.join(', ')}`);
  }
  console.log(`  ✓ ${SFX_NAMES.length} names hooked or allow-listed`);
}
