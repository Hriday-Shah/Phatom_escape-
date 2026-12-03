import { FACADE, LOGIN_ART, LOGIN_LOBBY_CUES, LOGIN_LOBBY_MS, LOGIN_REDUCED_MS, flickerFrame, insideRect, loginLobbyAt } from '../home/hauntBackdrop';
import { ANIM_GROUPS, animUrl } from '../fx/animAssets';

export function runHauntBackdropTest(): void {
  const errors: string[] = [];
  const eq = (c: unknown, m: string) => { if (!c) errors.push(m); };

  eq(LOGIN_LOBBY_MS === 2500 && LOGIN_REDUCED_MS === 300, 'login-lobby is 2500 ms, reduced motion a 300 ms crossfade');
  const a = loginLobbyAt(0), mid = loginLobbyAt(750), z = loginLobbyAt(1500), end = loginLobbyAt(2500);
  eq(a.zoom === 1 && Math.abs(z.zoom - 2.8) < 1e-9, 'camera zooms 1.0 -> 2.8 over 0-1500 ms');
  eq(mid.zoom > 1 && mid.zoom < 2.8, 'zoom interpolates');
  eq(a.beamA === 0 && loginLobbyAt(900).beamA > 0.59, 'soft beams fade in 500-900 ms to 0.6');
  eq(loginLobbyAt(1000).sweep0 !== loginLobbyAt(1000).sweep1, 'second beam lags the first');
  for (let t = 500; t <= 2300; t += 50) eq(Math.abs(loginLobbyAt(t).sweep0) <= 20 * Math.PI / 180 + 1e-9, 'sweep stays within +-20 deg');
  eq(loginLobbyAt(1499).closeUp === 0 && loginLobbyAt(1800).closeUp === 1, 'crossfade to the mansion close-up 1500-1800 ms');
  eq(loginLobbyAt(1699).winA === 0 && loginLobbyAt(2000).winA === 1, 'Phantom fades into the window from 1700 ms');
  eq(loginLobbyAt(2000).winF === 0 && end.winF === 1, 'window frame f1 from 2100 ms and held at the end');
  eq(end.narrowA === 0 && end.beamA === 0, 'beams are gone at the end');
  eq(loginLobbyAt(800).batBoost === 1 && loginLobbyAt(900).batBoost > 1, 'bats scatter at 900 ms');
  eq(loginLobbyAt(1000).flickerMs === 80, 'window flicker quickens from 1000 ms');
  eq(LOGIN_LOBBY_CUES.map((c) => c.join(':')).join(',') === '700:flashlight-on,1700:phase,2300:flashlight-off', 'audio cues on the timeline');
  for (let t = 0; t < 4000; t += 37) { const f = flickerFrame(t, 120); eq(f >= 0 && f <= 3, 'flicker frame 0-3'); }

  // particles never spawn inside the panel safe area; the mansion stays outside it
  for (const L of [LOGIN_ART.wide, LOGIN_ART.tall]) {
    for (const [x, y] of L.flies) eq(!insideRect(x + 4, y + 4, L.safe), 'firefly outside the panel safe area');
    const m = L.mansion;
    eq(!insideRect(m.x + m.w / 2, m.y + 20, L.safe), 'mansion sits outside the panel safe area');
  }
  eq(LOGIN_ART.tall.mansion.y + 81 < LOGIN_ART.tall.safe.y, 'portrait: the mansion is in the top band above the menu');
  eq(LOGIN_ART.wide.mansion.x > 480 * 0.66, 'landscape: the mansion is in the right third');
  eq(FACADE.wide.windows.length === 2 && FACADE.tall.windows.length === 2, 'facade windows');

  // assets: every key maps to a PNG under assets/anim/<group>/
  let n = 0;
  for (const [g, keys] of Object.entries(ANIM_GROUPS)) for (const k of keys) { n++; eq(animUrl(k).endsWith(`assets/anim/${g}/${k}.png`), `url for ${k}`); }
  eq(n === 70, `70 designer assets registered (got ${n})`);

  if (errors.length) { errors.forEach((e) => console.log('✗ ' + e)); throw new Error('Haunt backdrop test failed'); }
  console.log('✓ login-lobby timeline: zoom, beams, close-up crossfade, Phantom window, cues');
  console.log('✓ login art: particles outside the panel safe area; mansion right third / top band');
  console.log('✅ HAUNT BACKDROP TEST PASSED');
}
