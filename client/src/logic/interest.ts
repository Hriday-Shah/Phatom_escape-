/**
 * Who may learn an exact pose (stage 3 interest, in the dark). Nobody has
 * ambient light. Same floor is always required, and then:
 * - anyone inside the viewer's dark-vision radius (faint silhouettes; no wall ray,
 *   so a doorway does not hide someone standing right there),
 * - a player inside a teammate's lit flashlight cone, with a clear line of sight,
 * - any player whose own flashlight is on, within BEAM_SEEN_RANGE, when the
 *   viewer can see the bulb or a point along the beam.
 * A player receives a Phantom pose in search and chase only when she is on the
 * same floor and inside that player's dim radius, or inside their lit flashlight
 * cone with line of sight. Players wait out hiding, so nothing is sent then.
 * A Phantom receives player poses only in the chase, and only by the rules above:
 * a player with the flashlight off is invisible to her outside her dark vision.
 * The minimap wire is a bearing sector only (no x, no y, no distance).
 */
import {
  BEAM_PROBE, BEAM_SEEN_RANGE, FLASHLIGHT_RANGE, darkVisionRadius, hasFlashlight, inFlashCone,
} from '../config/lightConfig';
import type { RoundPhase, RoundRole } from './roundPhase';
import { isWaiting } from './roundPhase';

/** Eight compass steps. Coarse on purpose: a precise angle plus motion can be triangulated. */
export const BEARING_SECTORS = 8;

export interface InterestActor {
  id: string;
  role: RoundRole;
  x: number;
  y: number;
  f: number;
  d?: number;
  m?: number;
  /** Flashlight on (1) or off (0). Missing means on. A Phantom has none. */
  l?: number;
  /** Facing in whole degrees, 0 = east, clockwise. Missing falls back to `d`. */
  a?: number;
}

export interface InterestPhase {
  phase: RoundPhase;
  roles: readonly { id: string; role: RoundRole }[];
}

/** [id, x, y, dir, moving, floor, flashlight, facingDeg]. Floor is always present on the wire. */
export type WirePose = [string, number, number, number, number, number, number, number];

/** Clear line of sight on floor `f` (walls and locked doors). The server passes the real one. */
export type LosFn = (f: number, ax: number, ay: number, bx: number, by: number) => boolean;
const ALWAYS: LosFn = () => true;

/** Body radius used to widen the cone test (a shoulder in the beam counts). */
const BODY = 16;

export function flashlightOn(a: InterestActor): boolean {
  return hasFlashlight(a.role) && a.l !== 0;
}

export function facingOf(a: InterestActor): number {
  if (typeof a.a === 'number' && Number.isFinite(a.a)) return a.a;
  return [90, 180, 0, 270][a.d ?? 0] ?? 90;
}

/** Point BEAM_PROBE along a lit beam. */
export function beamProbe(a: InterestActor): { x: number; y: number } {
  const r = facingOf(a) * Math.PI / 180;
  return { x: a.x + Math.cos(r) * BEAM_PROBE, y: a.y + Math.sin(r) * BEAM_PROBE };
}

/** Viewer can make out `subject` in the dark (same floor assumed). */
export function seesInDark(viewer: InterestActor, subject: InterestActor, los: LosFn = ALWAYS, slack = 0): boolean {
  const dist = Math.hypot(subject.x - viewer.x, subject.y - viewer.y);
  if (dist <= darkVisionRadius(viewer.role) + slack) return true;
  const f = viewer.f ?? 0;
  if (flashlightOn(viewer)) {
    const ang = dist > 1 ? Math.atan(BODY / dist) : 0;
    if (inFlashCone(viewer.x, viewer.y, facingOf(viewer), subject.x, subject.y, ang + (slack ? 0.1 : 0), FLASHLIGHT_RANGE + BODY + slack)
      && los(f, viewer.x, viewer.y, subject.x, subject.y)) return true;
  }
  if (flashlightOn(subject) && dist <= BEAM_SEEN_RANGE + slack) {
    if (los(f, viewer.x, viewer.y, subject.x, subject.y)) return true;
    const p = beamProbe(subject);
    if (los(f, subject.x, subject.y, p.x, p.y) && los(f, viewer.x, viewer.y, p.x, p.y)) return true;
  }
  return false;
}

/**
 * Exact x,y of `subject` may be sent to `viewer`. Own pose is always allowed
 * (the phone is already standing there). `slack` (world px) relaxes the
 * distance checks for the phone's own defence-in-depth filter.
 */
export function mayShareExactPose(viewer: InterestActor, subject: InterestActor, phase: RoundPhase, los: LosFn = ALWAYS, slack = 0): boolean {
  if (viewer.id === subject.id) return true;
  if (isWaiting(viewer.role, phase) || isWaiting(subject.role, phase)) return false;
  if ((viewer.f ?? 0) !== (subject.f ?? 0)) return false;
  if (viewer.role === 'player' && subject.role === 'phantom' && phase !== 'search' && phase !== 'chase') return false;
  if (viewer.role === 'phantom' && subject.role === 'player' && phase !== 'chase') return false;
  return seesInDark(viewer, subject, los, slack);
}

/** Sector 0 is east (+x), then clockwise in screen space (y grows down). Null when there is no direction. */
export function bearingSector(dx: number, dy: number, sectors = BEARING_SECTORS): number | null {
  if (dx === 0 && dy === 0) return null;
  const step = (Math.PI * 2) / sectors;
  let s = Math.round(Math.atan2(dy, dx) / step);
  s = ((s % sectors) + sectors) % sectors;
  return s;
}

/**
 * Bearings toward other players on this floor. Phantoms get none. No coordinates.
 * People on another floor are omitted. Opposite roles are omitted.
 */
export function teammateBearings(viewer: InterestActor, others: readonly InterestActor[], phase: RoundPhase): [string, number][] {
  if (viewer.role !== 'player') return [];
  if (isWaiting(viewer.role, phase)) return [];
  const out: [string, number][] = [];
  for (const s of others) {
    if (s.id === viewer.id) continue;
    if (s.role !== 'player') continue;
    if (isWaiting(s.role, phase)) continue;
    if ((s.f ?? 0) !== (viewer.f ?? 0)) continue;
    const sector = bearingSector(s.x - viewer.x, s.y - viewer.y);
    if (sector == null) continue;
    out.push([s.id, sector]);
  }
  out.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  return out;
}

export function interestSignature(poses: readonly WirePose[]): string {
  return poses.map((row) => row.join(',')).sort().join('|');
}

export function wirePose(a: InterestActor): WirePose {
  return [a.id, a.x, a.y, a.d ?? 0, a.m ?? 0, a.f ?? 0, flashlightOn(a) ? 1 : 0, Math.round(facingOf(a))];
}

export function posesForViewer(viewer: InterestActor, actors: readonly InterestActor[], phase: RoundPhase, los: LosFn = ALWAYS): WirePose[] {
  return actors.filter((a) => mayShareExactPose(viewer, a, phase, los)).map(wirePose);
}

/** Pose broadcast. `drop` is ids to forget, never coordinates. */
export function poseWire(p: readonly WirePose[], drop: readonly string[]): { p: WirePose[]; drop?: string[] } {
  const msg: { p: WirePose[]; drop?: string[] } = { p: p.map((row) => [row[0], row[1], row[2], row[3], row[4], row[5], row[6], row[7]]) };
  if (drop.length) msg.drop = [...drop];
  return msg;
}

/** Minimap broadcast. Sectors only. */
export function minimapWire(bearings: readonly [string, number][]): { b: [string, number][] } {
  return { b: bearings.map(([id, sector]) => [id, sector]) };
}

export function liveMessages(poses: readonly WirePose[], drop: readonly string[], bearings: readonly [string, number][]): {
  poses: { p: WirePose[]; drop?: string[] };
  map: { b: [string, number][] };
} {
  return { poses: poseWire(poses, drop), map: minimapWire(bearings) };
}

function jsonHasNumber(text: string, n: number): boolean {
  const body = String(n).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?<![\\d.-])${body}(?![\\d.])`).test(text);
}

/** True when both coordinates appear as JSON numbers anywhere in the payload. */
export function messageLeaksPoint(payload: unknown, x: number, y: number): boolean {
  const text = JSON.stringify(payload);
  return jsonHasNumber(text, x) && jsonHasNumber(text, y);
}

/**
 * Keep a bearing list and nothing else. Extra numbers on a row (a hidden x,y
 * tacked on by mistake) are discarded, not stored.
 */
export function readBearings(raw: unknown): [string, number][] {
  const rows = raw && typeof raw === 'object' && Array.isArray((raw as { b?: unknown }).b)
    ? (raw as { b: unknown[] }).b
    : [];
  const out: [string, number][] = [];
  for (const row of rows) {
    if (!Array.isArray(row) || typeof row[0] !== 'string') continue;
    const sector = row[1];
    if (typeof sector !== 'number' || !Number.isInteger(sector) || sector < 0 || sector >= BEARING_SECTORS) continue;
    out.push([row[0], sector]);
  }
  return out;
}

type LoosePose = readonly [string, number, number, number?, number?, number?, number?, number?];

function asWire(row: LoosePose): WirePose {
  const d = row[3] ?? 0;
  return [row[0], row[1], row[2], d, row[4] ?? 0, row[5] ?? 0, row[6] ?? 1, row[7] ?? ([90, 180, 0, 270][d] ?? 90)];
}

function actorOf(row: LoosePose, id: string, role: RoundRole): InterestActor {
  const w = asWire(row);
  return { id, role, x: w[1], y: w[2], d: w[3], f: w[5], l: w[6], a: w[7] };
}

/** Phones re-check with no wall rays and this much slack: the server already ran the strict test. */
const CLIENT_SLACK = 24;

/** Drop poses this phone must not remember. Own pose is kept. */
export function filterIncomingPoses(
  rows: readonly LoosePose[],
  selfId: string,
  phase: InterestPhase | null,
): WirePose[] {
  const self = rows.find((r) => r[0] === selfId);
  const kept: WirePose[] = [];
  for (const row of rows) {
    if (row[0] === selfId) { kept.push(asWire(row)); continue; }
    if (!self || !phase) continue;
    const myRole = phase.roles.find((r) => r.id === selfId)?.role;
    const theirRole = phase.roles.find((r) => r.id === row[0])?.role;
    if (!myRole || !theirRole) continue;
    const viewer = actorOf(self, selfId, myRole);
    const subject = actorOf(row, row[0], theirRole);
    if (!mayShareExactPose(viewer, subject, phase.phase, ALWAYS, CLIENT_SLACK)) continue;
    kept.push(asWire(row));
  }
  return kept;
}

/**
 * Client pose memory after one server message. A snapshot that includes this
 * phone replaces every other id: anyone omitted is forgotten, coordinates and all.
 */
export function authoritativePoseMap(
  prev: ReadonlyMap<string, WirePose>,
  msg: { p?: readonly LoosePose[]; drop?: readonly string[] },
  selfId: string,
  phase: InterestPhase | null,
): Map<string, WirePose> {
  const next = new Map(prev);
  for (const id of msg.drop ?? []) if (id !== selfId) next.delete(id);
  const rows = msg.p ?? [];
  const allowed = filterIncomingPoses(rows, selfId, phase);
  const hasSelf = rows.some((r) => r[0] === selfId);
  if (hasSelf) {
    const keep = new Set(allowed.map((r) => r[0]));
    for (const id of [...next.keys()]) if (id !== selfId && !keep.has(id)) next.delete(id);
  }
  for (const row of allowed) next.set(row[0], row);
  return next;
}

/** Phase payload for one phone: entrance coordinates are only that phone's. */
export function phaseEntriesFor<T extends { entries?: { id: string }[] }>(viewerId: string, view: T): T {
  if (!view.entries?.length) return view;
  const mine = viewerId ? view.entries.filter((e) => e.id === viewerId) : [];
  if (!mine.length) {
    const copy = { ...view };
    delete copy.entries;
    return copy;
  }
  return { ...view, entries: mine };
}
