/** Online trial (client side): server URL handling, invite links, pose interpolation. */
import assert from 'node:assert/strict';
import { SERVER_KEY, httpBase, normaliseServer, onlineInviteLink, serverFromUrl } from '../net/serverConfig';
import { GAP_MS, PoseBuffer } from '../net/interpolation';
import { dirOf, poseIntent } from '../net/dirOf';
import { reconcilePose } from '../net/reconcile';
import { loadSeat, SEAT_KEY } from '../net/ColyseusLobbyService';
import { INTERP_DELAY_MS, RECONNECT_WINDOW_MS, SEND_HZ } from '../net/protocol';
import { createNudgeableSleep, nextReconnectAction, reconnectBackoffMs, reconnectRoomGone, retryUntil } from '../net/resumeSeat';

function memStore() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), m };
}

export async function runNetTest(): Promise<void> {
  console.log('Online (client): server config, invite link, interpolation');
  assert.equal(normaliseServer('wss://game-server.example'), 'wss://game-server.example');
  assert.equal(normaliseServer('https://game-server.example/'), 'wss://game-server.example');
  assert.equal(normaliseServer('ws://localhost:2567'), 'ws://localhost:2567');
  assert.equal(normaliseServer('http://127.0.0.1:2567'), 'ws://127.0.0.1:2567');
  assert.equal(normaliseServer('ws://evil.example'), null, 'plain ws only for localhost');
  assert.equal(normaliseServer('javascript:alert(1)'), null);
  assert.equal(normaliseServer('wss://user:pw@x.example'), null);
  assert.equal(normaliseServer(''), null);
  assert.equal(normaliseServer('not a url'), null);
  assert.equal(normaliseServer('wss://x.example/path?q=1#h'), 'wss://x.example/path');

  const st = memStore();
  assert.equal(serverFromUrl('', st), null);
  assert.equal(serverFromUrl('?server=wss%3A%2F%2Fgame.example&room=ABC234', st), 'wss://game.example');
  assert.equal(st.m.get(SERVER_KEY), 'wss://game.example');
  assert.equal(serverFromUrl('?room=ABC234', st), 'wss://game.example', 'remembered for the tab');
  assert.equal(serverFromUrl('?server=', st), null, 'empty ?server= = offline');
  assert.equal(st.m.get(SERVER_KEY), 'off');
  assert.equal(serverFromUrl('', st, 'wss://default.example'), null, 'remembered offline beats the build default');
  assert.equal(serverFromUrl('?server=wss%3A%2F%2Fgame.example', st, 'wss://default.example'), 'wss://game.example', '?server= beats the build default');
  const st2 = memStore();
  assert.equal(serverFromUrl('', st2, 'wss://default.example'), 'wss://default.example', 'build default');
  assert.equal(serverFromUrl('', st2, ''), null, 'empty build default = offline');
  assert.equal(serverFromUrl('', st2, 'javascript:x'), null);
  assert.equal(serverFromUrl('?server=off', st2, 'wss://default.example'), null, '?server=off');
  assert.equal(httpBase('wss://a.example'), 'https://a.example');
  assert.equal(httpBase('ws://localhost:2567'), 'http://localhost:2567');

  const loc = { origin: 'https://hriday-shah.github.io', pathname: '/Phatom_escape-/' };
  assert.equal(onlineInviteLink('ABC234', null, loc), 'https://hriday-shah.github.io/Phatom_escape-/?room=ABC234');
  const link = onlineInviteLink('ABC234', 'wss://game.example', loc);
  assert.equal(link, 'https://hriday-shah.github.io/Phatom_escape-/?server=wss%3A%2F%2Fgame.example&room=ABC234');
  const q = new URL(link).searchParams;
  assert.equal(q.get('server'), 'wss://game.example'); assert.equal(q.get('room'), 'ABC234');

  const b = new PoseBuffer(100);
  assert.equal(b.sample(0), null);
  b.push({ t: 1000, x: 0, y: 0, d: 2, m: 1, f: 0 });
  b.push({ t: 1080, x: 16, y: 0, d: 2, m: 1, f: 0 });
  assert.deepEqual(b.sample(1100), { t: 1000, x: 0, y: 0, d: 2, m: 1, f: 0 });
  assert.equal(b.sample(1140)!.x, 8);
  b.push({ t: 1080, x: 99, y: 0, d: 2, m: 1, f: 0 }); // same clock reading: keep the newer arrival
  assert.equal(b.sample(1500)!.x, 99, 'a same-time burst shows the newest pose, not the oldest');
  // a hole holds the last real pose; it does not slide a chord toward the next one
  b.push({ t: 1080 + GAP_MS + 500, x: 40, y: 0, d: 2, m: 1, f: 0 });
  const t = 1080 + GAP_MS + 500;
  assert.equal(b.sample(t - 1000 / 12 + 100)!.x, 99);
  assert.equal(b.sample(t + 100)!.x, 40);
  const burst = new PoseBuffer(0);
  burst.push({ t: 50, x: 744, y: 330, d: 2, m: 1, f: 0 });
  burst.push({ t: 50, x: 820, y: 270, d: 2, m: 1, f: 0 });
  burst.push({ t: 50, x: 900, y: 265, d: 2, m: 1, f: 0 });
  assert.equal(burst.sample(50)!.x, 900, 'foyer burst is not frozen on the first sample');
  const hole = new PoseBuffer(0);
  hole.push({ t: 0, x: 0, y: 0, d: 0, m: 0, f: 0 });
  hole.push({ t: 1000, x: 200, y: 0, d: 2, m: 1, f: 0 });
  assert.equal(hole.sample(500)!.x, 0, 'a hole does not draw the straight line across it');
  assert.equal(hole.sample(1000)!.x, 200);

  assert.equal(dirOf(1, 0, { x: 0, y: 1 }), 2);
  assert.equal(dirOf(-1, 0.5, { x: 0, y: 1 }), 1);
  assert.equal(dirOf(0, -1, { x: 0, y: 1 }), 3);
  assert.equal(dirOf(0, 0, { x: 0, y: 1 }), 0);
  assert.equal(dirOf(0, 0, { x: -1, y: 0 }), 1);

  // Held into a wall the stick still walks and faces the stick, not the stopped body.
  assert.deepEqual(poseIntent(0, -1, 0), { d: 3, m: 1 });
  assert.deepEqual(poseIntent(0.2, -1, 2), { d: 3, m: 1 }, 'slide along a table keeps the stick facing');
  assert.deepEqual(poseIntent(1, -0.2, 0), { d: 2, m: 1 });
  assert.deepEqual(poseIntent(0, 0, 2), { d: 2, m: 0 });

  const ack = reconcilePose([{ x: 0, y: 0 }, { x: 10, y: 0 }], { x: 10, y: 0 }, { x: 10, y: 0 });
  assert.equal(ack.dx, 0);
  assert.deepEqual(ack.pending, []);
  const nudge = reconcilePose([{ x: 10, y: 0 }, { x: 20, y: 0 }], { x: 8, y: 0 }, { x: 20, y: 0 });
  assert.equal(nudge.dx, -2);
  assert.deepEqual(nudge.pending, [{ x: 18, y: 0 }]);
  const rewind = reconcilePose([{ x: 10, y: 0 }], { x: 400, y: 0 }, { x: 30, y: 0 });
  assert.equal(rewind.dx, 0, 'a reconnect snapshot far from the last send is not a nudge');
  // A drifted accepted pose is a dedicated `posCorrect` (NetSync.adoptCorrection), not this path.
  assert.deepEqual(rewind.pending, [{ x: 10, y: 0 }]);
  const spawn = reconcilePose([], { x: 12, y: 0 }, { x: 10, y: 0 });
  assert.equal(spawn.dx, 2);
  const farSpawn = reconcilePose([], { x: 100, y: 0 }, { x: 10, y: 0 });
  assert.equal(farSpawn.dx, 0);

  assert.ok(RECONNECT_WINDOW_MS === Number.POSITIVE_INFINITY, 'the client retries with no seat time limit');

  assert.ok(INTERP_DELAY_MS >= 80 && INTERP_DELAY_MS <= 120, 'remote poses lerp across about one send');
  assert.ok(INTERP_DELAY_MS >= (1000 / SEND_HZ) - 10);

  // Rejoin retries: the first reconnect often races the server noticing the drop.
  let tries = 0;
  const ok = await retryUntil(async () => {
    tries += 1;
    if (tries < 3) throw new Error('Invalid or expired reconnection token');
    return 'seat';
  }, { until: 10_000, now: () => tries * 100, sleep: async () => {}, giveUp: reconnectRoomGone });
  assert.equal(ok, 'seat');
  assert.equal(tries, 3, 'keeps retrying invalid-or-expired');
  assert.equal(reconnectRoomGone(new Error('Invalid or expired reconnection token')), false);
  assert.equal(reconnectRoomGone(new Error('room disposed')), true);

  let once = 0;
  await retryUntil(async () => { once += 1; throw new Error('room not found'); }, {
    until: 10_000, now: () => 0, sleep: async () => { throw new Error('should not sleep'); }, giveUp: reconnectRoomGone,
  }).then(() => { throw new Error('expected give-up'); }, () => {});
  assert.equal(once, 1, 'a disposed room does not retry');

  assert.equal(reconnectBackoffMs(0), 200);
  assert.equal(reconnectBackoffMs(1), 400);
  assert.equal(reconnectBackoffMs(2), 800);
  assert.equal(reconnectBackoffMs(3), 2_000);
  // In the seat window, always try — even if the tab is hidden (the attempt may fail; we do not Leave).
  assert.equal(nextReconnectAction({ now: 1_000, until: 62_000, hidden: true, lastChanceTried: false }), 'attempt');
  assert.equal(nextReconnectAction({ now: 1_000, until: 62_000, hidden: false, lastChanceTried: false }), 'attempt');
  // Window ran out while the tab was frozen / locked: wait, do not give up or clear the token.
  assert.equal(nextReconnectAction({ now: 70_000, until: 62_000, hidden: true, lastChanceTried: false }), 'wait');
  // Back in the foreground: one last attempt, then give up only after it has been tried.
  assert.equal(nextReconnectAction({ now: 70_000, until: 62_000, hidden: false, lastChanceTried: false }), 'attempt');
  assert.equal(nextReconnectAction({ now: 70_000, until: 62_000, hidden: false, lastChanceTried: true }), 'give-up');
  // No deadline: keep trying even long after the drop, hidden or not.
  assert.equal(nextReconnectAction({ now: 3_600_000, until: Number.POSITIVE_INFINITY, hidden: true, lastChanceTried: false }), 'attempt');
  assert.equal(nextReconnectAction({ now: 3_600_000, until: Number.POSITIVE_INFINITY, hidden: false, lastChanceTried: true }), 'attempt');

  const waiter = createNudgeableSleep();
  let done = false;
  const slept = waiter.sleep(60_000).then(() => { done = true; });
  waiter.nudge();
  await slept;
  assert.equal(done, true, 'visibility / online cuts the reconnect backoff');

  const seatStore = memStore();
  const seat = { server: 'wss://game.example', code: 'ABC234', token: 'tok-1' };
  seatStore.setItem(SEAT_KEY, JSON.stringify(seat));
  assert.deepEqual(loadSeat('wss://game.example', seatStore), seat, 'reload reads the token from sessionStorage');
  assert.equal(loadSeat('wss://other.example', seatStore), null, 'a token from another server is ignored');
  seatStore.setItem(SEAT_KEY, '{not json');
  assert.equal(loadSeat('wss://game.example', seatStore), null);

  console.log('  ✓ server URL, invite link, pose buffer, direction, reconnect seat');
}
