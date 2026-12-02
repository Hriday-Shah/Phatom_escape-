/**
 * Chase-start cue markup and the click SFX hook. DOM show/hide needs a browser;
 * shouldPlayChaseStartCue is also covered in cinematicsTest.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { shouldPlayChaseStartCue } from '../logic/chaseCue';

export function runChaseCueTest(): void {
  const index = readFileSync(join(process.cwd(), 'index.html'), 'utf8');
  const css = readFileSync(join(process.cwd(), 'src/ui/phantomHud.css'), 'utf8');
  const director = readFileSync(join(process.cwd(), 'src/audio/director.ts'), 'utf8');

  if (!index.includes('id="pe-chase-cue"')) throw new Error('chase cue root missing from index.html');
  if (!index.includes('The Phantom is coming')) throw new Error('chase cue banner copy missing');
  if (!/pointer-events:\s*none/.test(css.slice(css.indexOf('#pe-chase-cue')))) {
    throw new Error('chase cue must not block input');
  }
  if (!css.includes('prefers-reduced-motion')) throw new Error('chase cue must respect reduced motion');
  if (!/sting\(\s*['"]click['"]\s*\)/.test(director)) {
    throw new Error('click SFX must be hooked on a real click/tap');
  }
  if (!shouldPlayChaseStartCue('search', 'chase') || shouldPlayChaseStartCue(null, 'chase')) {
    throw new Error('chase cue helper mismatch');
  }
  console.log('  ✓ chase-start cue markup, non-blocking, reduced motion, click hook');
}
