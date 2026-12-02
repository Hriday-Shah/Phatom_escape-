/** Grid A* routing for scripted test clients (bots and Playwright steering): same walls, doors and stairs as the server. */
import { movementBlockersForFloor } from '../../../client/src/logic/floorMovement';
import { FLOOR_GROUND, STAIR_PAD_GROUND, STAIR_PAD_UPPER, poseInsideFloor, type FloorId } from '../../../client/src/data/houseFloors';
import { PLAYER_BODY_RADIUS, pointBlocked } from '../../../client/src/logic/worldCollision';

export type P = { x: number; y: number; f: FloorId };
export const R = PLAYER_BODY_RADIUS + 2;
export const GRID = 8;
export const blockCache = new Map<string, ReturnType<typeof movementBlockersForFloor>>();
export function blockers(f: FloorId, passBedroom: boolean, passMain: boolean) {
  const k = `${f}${+passBedroom}${+passMain}`;
  // Stair pads count as solid for routing: walking across one rides the stairs.
  if (!blockCache.has(k)) blockCache.set(k, [...movementBlockersForFloor(f, false, passBedroom, passMain), f === FLOOR_GROUND ? STAIR_PAD_GROUND : STAIR_PAD_UPPER]);
  return blockCache.get(k)!;
}
export interface NavOpts { passBedroom?: boolean; passMain?: boolean }
export function free(f: FloorId, x: number, y: number, o: NavOpts): boolean {
  return poseInsideFloor(x, y, f, R) && !pointBlocked(x, y, blockers(f, !!o.passBedroom, !!o.passMain), R);
}
export function segFree(f: FloorId, a: { x: number; y: number }, b: { x: number; y: number }, o: NavOpts): boolean {
  const d = Math.hypot(b.x - a.x, b.y - a.y);
  for (let s = 0; s <= d; s += 3) { const t = d ? s / d : 0; if (!free(f, a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, o)) return false; }
  return true;
}
export function nearestFree(f: FloorId, p: { x: number; y: number }, o: NavOpts) {
  for (let r = 0; r < 200; r += 2) for (let a = 0; a < 16; a++) {
    const x = p.x + Math.cos(a * Math.PI / 8) * r, y = p.y + Math.sin(a * Math.PI / 8) * r;
    if (free(f, x, y, o)) return { x, y };
  }
  throw new Error(`no free point near ${p.x},${p.y} f${f}`);
}
/** A* on an 8px grid, then string-pulled. Same floor only. */
export function pathOn(f: FloorId, from: { x: number; y: number }, to: { x: number; y: number }, o: NavOpts) {
  const key = (gx: number, gy: number) => `${gx},${gy}`;
  const g0 = { x: Math.round(from.x / GRID), y: Math.round(from.y / GRID) };
  const goal = nearestFree(f, to, o);
  const g1 = { x: Math.round(goal.x / GRID), y: Math.round(goal.y / GRID) };
  // Binary heap on f-score.
  const heap: [number, number, number][] = [];
  const push = (n: [number, number, number]) => {
    heap.push(n); let i = heap.length - 1;
    while (i > 0) { const pa = (i - 1) >> 1; if (heap[pa]![0] <= heap[i]![0]) break; [heap[pa], heap[i]] = [heap[i]!, heap[pa]!]; i = pa; }
  };
  const pop = (): [number, number, number] => {
    const top = heap[0]!; const last = heap.pop()!;
    if (heap.length) {
      heap[0] = last; let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1; let m = i;
        if (l < heap.length && heap[l]![0] < heap[m]![0]) m = l;
        if (r < heap.length && heap[r]![0] < heap[m]![0]) m = r;
        if (m === i) break; [heap[m], heap[i]] = [heap[i]!, heap[m]!]; i = m;
      }
    }
    return top;
  };
  push([0, g0.x, g0.y]);
  const cost = new Map<string, number>([[key(g0.x, g0.y), 0]]);
  const prev = new Map<string, string>();
  const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
  let found = false;
  while (heap.length) {
    const [, x, y] = pop();
    if (Math.abs(x - g1.x) <= 1 && Math.abs(y - g1.y) <= 1) { prev.set('goal', key(x, y)); found = true; break; }
    const c = cost.get(key(x, y))!;
    for (const [dx, dy] of dirs) {
      const nx = x + dx!, ny = y + dy!, k = key(nx, ny);
      if (!free(f, nx * GRID, ny * GRID, o)) continue;
      const nc = c + Math.hypot(dx!, dy!);
      if (nc >= (cost.get(k) ?? Infinity)) continue;
      cost.set(k, nc); prev.set(k, key(x, y));
      push([nc + Math.hypot(nx - g1.x, ny - g1.y), nx, ny]);
    }
    if (cost.size > 60000) break;
  }
  if (!found) throw new Error(`no path f${f} ${from.x|0},${from.y|0} -> ${to.x|0},${to.y|0}`);
  const pts: { x: number; y: number }[] = [goal];
  let k = prev.get('goal')!;
  while (k && k !== key(g0.x, g0.y)) { const [x, y] = k.split(',').map(Number); pts.push({ x: x! * GRID, y: y! * GRID }); k = prev.get(k)!; }
  pts.push(from); pts.reverse();
  const out = [pts[0]!];
  let i = 0;
  while (i < pts.length - 1) {
    let j = pts.length - 1;
    while (j > i + 1 && !segFree(f, pts[i]!, pts[j]!, o)) j--;
    out.push(pts[j]!); i = j;
  }
  return out;
}

