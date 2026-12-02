/** End-of-round card copy: caught-all, escape, and time-out, with a short summary. */
import assert from 'node:assert/strict';
import { endScreenCopy } from '../logic/endScreen';

export function runEndScreenTest(): void {
  console.log('End screen');
  const players = [
    { id: 'ph', nickname: 'Mina' },
    { id: 'a', nickname: 'Asha' },
    { id: 'b', nickname: 'Ben' },
  ];
  const roles = [
    { id: 'ph', role: 'phantom' },
    { id: 'a', role: 'player' },
    { id: 'b', role: 'player' },
  ];

  const caught = endScreenCopy(
    { result: 'phantom-wins', reason: 'caught', out: ['a', 'b'], roles, endsAt: 90_000, serverNow: 40_000 },
    players, 'ph',
  );
  assert.equal(caught.title, 'The Phantom wins');
  assert.match(caught.summary, /caught everyone/i);
  assert.match(caught.summary, /Caught: Asha, Ben/);
  assert.match(caught.summary, /Time left: 0:50/);

  const you = endScreenCopy(
    { result: 'escaped', winnerId: 'a', winnerName: 'Asha', out: ['b'], roles, endsAt: 90_000, serverNow: 30_000 },
    players, 'a',
  );
  assert.equal(you.title, 'You escaped');
  assert.match(you.summary, /You escaped/);
  assert.match(you.summary, /Caught: Ben/);
  assert.match(you.summary, /Time left: 1:00/);

  const them = endScreenCopy(
    { result: 'escaped', winnerId: 'a', winnerName: 'Asha', out: [], roles },
    players, 'ph',
  );
  assert.equal(them.title, 'The players escape');
  assert.match(them.summary, /Asha escaped/);

  const time = endScreenCopy(
    { result: 'phantom-wins', reason: 'time', out: ['a'], roles, endsAt: 10, serverNow: 10 },
    players, 'b',
  );
  assert.equal(time.title, 'Time is up — the Phantom wins');
  assert.match(time.summary, /clock ran out/i);
  assert.match(time.summary, /Caught: Asha/);
  assert.match(time.summary, /Still in the house: Ben/);
}
