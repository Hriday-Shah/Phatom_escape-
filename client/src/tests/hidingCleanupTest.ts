/**
 * Skip hiding removed, Hiding time not shown (value unchanged), and the host's Phantom pick
 * in the shared lobby model (the server uses the same LobbyRoom + pickPhantomsWithChoice).
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEV_SKIP_HIDING } from '../logic/devFlags';
import { DEFAULT_SETTINGS, LobbyRoom, PHANTOM_RANDOM, VISIBLE_NUMERIC_SETTINGS } from '../lobby/lobby';
import { pickPhantomsWithChoice } from '../logic/roundPhase';

const here = path.dirname(fileURLToPath(import.meta.url));

export function runHidingCleanupTest(): void {
  assert.equal(DEV_SKIP_HIDING, false, 'dev skip hiding is off');
  const html = fs.readFileSync(path.resolve(here, '../../index.html'), 'utf8');
  assert.ok(!/pe-skip-hiding|Skip hiding/i.test(html), 'no Skip hiding button in index.html');
  assert.ok(!/pe-set-hiding|Hiding time/.test(html), 'no Hiding time field in the lobby settings');
  assert.ok(/id="pe-end-hiding"/.test(html) && /id="pe-hide-open"/.test(html) && /id="pe-code-open"/.test(html), 'Phantom hiding tools kept');
  const src = ['../ui/phantomHud.ts', '../scenes/GameScene.ts', '../net/ColyseusLobbyService.ts']
    .map((f) => fs.readFileSync(path.resolve(here, f), 'utf8')).join('\n');
  assert.ok(!/skipHiding|SkipHiding|pe-skip-hiding|onSkip/.test(src), 'no Skip hiding wiring left in the client');
  assert.ok(!VISIBLE_NUMERIC_SETTINGS.some((d) => d.key === 'hidingMinutes'), 'Hiding time is not a visible setting');
  const screen = fs.readFileSync(path.resolve(here, '../lobby/LobbyScreen.ts'), 'utf8');
  assert.ok(!/hidingMinutes: 'pe-set-hiding'/.test(screen) && /phantomPick: 'pe-set-phantom-pick'/.test(screen), 'no Hiding time select; Phantom pick select');
  assert.equal(DEFAULT_SETTINGS.hidingMinutes, 5, 'Hiding time value unchanged');

  // Phantom pick (offline lobby uses the same model).
  assert.equal(DEFAULT_SETTINGS.phantomPick, PHANTOM_RANDOM);
  const r = new LobbyRoom('ABC234', 'Host');
  const b = r.add('Bee'), c = r.add('Cat');
  assert.equal(r.updateSettings(b.id, { phantomPick: c.id }).ok, false, 'non-host cannot pick');
  assert.equal(r.updateSettings(r.hostId, { phantomPick: 'p99' }).ok, false, 'pick must be in the room');
  assert.equal(r.updateSettings(r.hostId, { phantomPick: c.id }).ok, true);
  assert.equal(r.state.settings.phantomPick, c.id);
  r.leave(c.id);
  assert.equal(r.state.settings.phantomPick, PHANTOM_RANDOM, 'picked player leaving falls back to Random');
  assert.equal(r.updateSettings(r.hostId, { phantomPick: b.id }).ok, true);
  assert.equal(r.kick(r.hostId, b.id).ok, true);
  assert.equal(r.state.settings.phantomPick, PHANTOM_RANDOM, 'kicked pick falls back too');

  assert.deepEqual(pickPhantomsWithChoice(['a', 'b', 'c'], 1, 'c', () => 0), ['c']);
  assert.deepEqual(pickPhantomsWithChoice(['a', 'b', 'c'], 1, 'z', () => 0), ['a'], 'absent pick -> random');
  assert.deepEqual(pickPhantomsWithChoice(['a', 'b', 'c', 'd'], 2, 'd', () => 0), ['d', 'a']);
  assert.deepEqual(pickPhantomsWithChoice(['a', 'b'], 1, undefined, () => 0.99), ['b']);
  console.log('  ✓ Skip hiding removed, Hiding time hidden (value 5 kept), Phantom pick host-only with Random fallback');
}
