import { haversineM, type LatLng } from '../../lib/geo';
import type { Guide, GuideStep } from './plan';

/** Metres along the line at each of its points. */
export function cumulative(line: [number, number][]): number[] {
  const out = [0];
  for (let i = 1; i < line.length; i++) {
    out.push(
      out[i - 1] + haversineM({ lat: line[i - 1][0], lng: line[i - 1][1] }, { lat: line[i][0], lng: line[i][1] }),
    );
  }
  return out;
}

/** Compass bearing in degrees from a to b. */
export function bearing(a: LatLng, b: LatLng): number {
  const r = Math.PI / 180;
  const y = Math.sin((b.lng - a.lng) * r) * Math.cos(b.lat * r);
  const x =
    Math.cos(a.lat * r) * Math.sin(b.lat * r) -
    Math.sin(a.lat * r) * Math.cos(b.lat * r) * Math.cos((b.lng - a.lng) * r);
  return (Math.atan2(y, x) / r + 360) % 360;
}

/** The point `m` metres along the line. */
export function pointAt(line: [number, number][], cum: number[], m: number): LatLng {
  if (!line.length) return { lat: 0, lng: 0 };
  const d = Math.max(0, Math.min(m, cum[cum.length - 1]));
  let i = 1;
  while (i < cum.length - 1 && cum[i] < d) i++;
  const seg = cum[i] - cum[i - 1] || 1;
  const t = Math.max(0, Math.min(1, (d - cum[i - 1]) / seg));
  const [aLat, aLng] = line[i - 1] ?? line[0];
  const [bLat, bLng] = line[i] ?? line[0];
  return { lat: aLat + (bLat - aLat) * t, lng: aLng + (bLng - aLng) * t };
}

export interface Progress {
  /** Metres along the route to the point nearest you. */
  alongM: number;
  /** How far you are from the route. */
  offM: number;
}

/**
 * Where you are along the route. Lifts and pistes run side by side and a route can pass the same spot twice, so
 * it looks a little back and further ahead from where you were (`fromM`) first, and only searches the whole
 * line when you are far from that stretch.
 */
export function progressOn(line: [number, number][], cum: number[], pos: LatLng, fromM = 0): Progress {
  if (line.length < 2)
    return { alongM: 0, offM: line[0] ? haversineM(pos, { lat: line[0][0], lng: line[0][1] }) : Infinity };
  const k = Math.cos((pos.lat * Math.PI) / 180);
  const best = (lo: number, hi: number): Progress => {
    let res: Progress = { alongM: 0, offM: Infinity };
    for (let i = 1; i < line.length; i++) {
      if (cum[i] < lo || cum[i - 1] > hi) continue;
      const [aLat, aLng] = line[i - 1];
      const [bLat, bLng] = line[i];
      const dx = (bLng - aLng) * k;
      const dy = bLat - aLat;
      const px = (pos.lng - aLng) * k;
      const py = pos.lat - aLat;
      const len2 = dx * dx + dy * dy;
      const t = len2 ? Math.max(0, Math.min(1, (px * dx + py * dy) / len2)) : 0;
      const p = { lat: aLat + dy * t, lng: aLng + (bLng - aLng) * t };
      const off = haversineM(pos, p);
      if (off < res.offM) res = { alongM: cum[i - 1] + (cum[i] - cum[i - 1]) * t, offM: off };
    }
    return res;
  };
  const near = best(fromM - 100, fromM + 2000);
  if (near.offM <= 60) return near;
  const all = best(-Infinity, Infinity);
  return all.offM < near.offM ? all : near;
}

export interface Guidance {
  index: number;
  current: GuideStep | null;
  next: GuideStep | null;
  /** Metres to the start of the next step, or to the end when this is the last. */
  toNextM: number;
  remainingM: number;
  arrived: boolean;
}

/** Within this many metres of a step's start, that step is the one to follow. */
const AHEAD_M = 25;
const ARRIVED_M = 30;

export function guidanceAt(guide: Guide, alongM: number): Guidance {
  const { steps, lengthM } = guide;
  let index = 0;
  for (let i = 0; i < steps.length; i++) if (steps[i].startM <= alongM + AHEAD_M) index = i;
  const current = steps[index] ?? null;
  const next = steps[index + 1] ?? null;
  const remainingM = Math.max(0, lengthM - alongM);
  return {
    index,
    current,
    next,
    toNextM: Math.max(0, (next?.startM ?? lengthM) - alongM),
    remainingM,
    arrived: remainingM <= ARRIVED_M,
  };
}

/** "350 m", "1,2 km": rounded the way a navigator says it. */
export function distanceLabel(m: number): string {
  if (m >= 1000) return `${(m / 1000).toFixed(1).replace('.', ',')} km`;
  if (m >= 100) return `${Math.round(m / 50) * 50} m`;
  return `${Math.max(10, Math.round(m / 10) * 10)} m`;
}

export const STEP_ICON: Record<GuideStep['kind'], string> = {
  walk: '🚶',
  lift: '🚡',
  piste: '⛷️',
  bus: '🚌',
  arrive: '🏁',
};
