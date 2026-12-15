// The bus timetable as compact Dutch text for Soipie's context: the next departures from the stops that matter.
// Same rules as src/features/nav/bus.ts (holidays run the Sunday timetable, school-day trips, seasonal periods).
import { viennaDate, viennaTime } from './time.ts';

interface Trip {
  line: string;
  we: boolean;
  periods?: [string, string][];
  days?: 'sa' | 'su';
  school?: 'S' | 'F';
  t: Record<string, number>;
}
interface Direction {
  id: string;
  stops: string[];
  ride: number[];
  trips: Trip[];
}
interface Calendar {
  holidays: string[];
  saturdays: string[];
  schoolBreaks: [string, string][];
}

export interface BusData {
  stops: { id: string; name: string }[];
  directions: Direction[];
  calendar?: Calendar;
  source: string;
}

/**
 * The timetable the app itself serves (public/data/bus.json), read from the public repo on GitHub. A new timetable on
 * main reaches Soipie without redeploying the function, and the function stays small enough to deploy by hand.
 */
export const BUS_URL = 'https://raw.githubusercontent.com/ewouthuisman/bad-gastein/main/public/data/bus.json';
const BUS_TTL_MS = 6 * 3_600_000;
let busCache: { data: BusData; at: number } | null = null;

/** The timetable, cached per warm instance. On a failed fetch the last good copy, or null if there never was one. */
export async function loadBus(fetchFn: typeof fetch = fetch, now = Date.now()): Promise<BusData | null> {
  if (busCache && now - busCache.at < BUS_TTL_MS) return busCache.data;
  try {
    const res = await fetchFn(BUS_URL, { signal: AbortSignal.timeout(3_000) });
    if (!res.ok) throw new Error(`bus.json ${res.status}`);
    const data = (await res.json()) as BusData;
    if (!Array.isArray(data?.directions) || !Array.isArray(data?.stops)) throw new Error('bus.json malformed');
    busCache = { data, at: now };
  } catch (e) {
    console.warn('bus timetable unavailable', (e as Error).message);
  }
  return busCache?.data ?? null;
}

/** Stops people use: near the house, the valley stations of the four mountains and the towns. */
const KEY_STOPS = [
  'bad-gastein-bahnhof',
  'bad-gastein-hinterschneeberg',
  'bockstein-sonnblick',
  'sportgastein-goldbergbahn',
  'bad-hofgastein-busterminal',
  'dorfgastein-gipfelbahn-fulseck-talstation',
];
const SHOWN = 6;

const hhmm = (min: number) =>
  `${String(Math.floor(min / 60) % 24).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
const inRange = (day: string, [a, b]: [string, string]) => day >= a && day <= b;

export function tripRuns(trip: Trip, day: string, dow: number, cal?: Calendar): boolean {
  const holiday = !!cal?.holidays.includes(day);
  const saturday = dow === 6 || (dow !== 0 && !holiday && !!cal?.saturdays.includes(day));
  const sunday = dow === 0 || holiday;
  if (trip.we !== (saturday || sunday)) return false;
  if (trip.days === 'sa' && !saturday) return false;
  if (trip.days === 'su' && !sunday) return false;
  if (trip.school) {
    const schoolDay = !(cal?.schoolBreaks.some((r) => inRange(day, r)) ?? false);
    if ((trip.school === 'S') !== schoolDay) return false;
  }
  return !trip.periods || trip.periods.some((r) => inRange(day, r));
}

/** Departures of a stop on a day, earliest first, trips with the same minute counted once. A terminus has none. */
export function departuresAt(dir: Direction, stopIdx: number, day: string, cal?: Calendar): number[] {
  const dow = new Date(`${day}T12:00:00Z`).getUTCDay();
  const minutes = new Set<number>();
  for (const trip of dir.trips) {
    const min = trip.t[stopIdx];
    if (min === undefined || !tripRuns(trip, day, dow, cal)) continue;
    if (!Object.keys(trip.t).some((i) => +i > stopIdx)) continue;
    minutes.add(min);
  }
  return [...minutes].sort((a, b) => a - b);
}

export function busText(now: Date, bus: BusData): string {
  const nameOf = (id: string) => bus.stops.find((s) => s.id === id)?.name ?? id;
  const day = viennaDate(now);
  const { h, m } = viennaTime(now);
  const nowMin = h * 60 + m;
  const lines: string[] = [
    `Lijn 550/553 (Dorfgastein – Bad Hofgastein – Bad Gastein – Böckstein – Sportgastein). Dienstregeling van vandaag (${day}), vanaf nu:`,
  ];
  for (const dir of bus.directions) {
    const last = nameOf(dir.stops[dir.stops.length - 1]);
    for (const id of KEY_STOPS) {
      const i = dir.stops.indexOf(id);
      if (i < 0) continue;
      const all = departuresAt(dir, i, day, bus.calendar);
      if (!all.length) continue;
      const next = all.filter((d) => d >= nowMin);
      lines.push(
        `- ${nameOf(id)} → richting ${last}: ${next.length ? next.slice(0, SHOWN).map(hhmm).join(', ') : `geen bussen meer vandaag (laatste ${hhmm(all[all.length - 1])})`}`,
      );
    }
  }
  // Ride times from the stop nearest the house, to read off the travel time to the other stops.
  for (const dir of bus.directions) {
    const from = dir.stops.indexOf('bad-gastein-bahnhof');
    if (from < 0) continue;
    let t = 0;
    const rides: string[] = [];
    for (let i = from; i < dir.stops.length - 1; i++) {
      t += dir.ride[i];
      if (KEY_STOPS.includes(dir.stops[i + 1])) rides.push(`${nameOf(dir.stops[i + 1])} +${t} min`);
    }
    if (rides.length)
      lines.push(
        `- Rijtijd vanaf Bad Gastein Bahnhof richting ${nameOf(dir.stops[dir.stops.length - 1])}: ${rides.join(', ')}`,
      );
  }
  lines.push(
    'Het huis (Schillerhof/Das Schiller) ligt ± 400 m lopen van halte Bad Gastein Bahnhof. Tijden zijn de dienstregeling, geen live vertrektijden.',
  );
  return lines.join('\n');
}
