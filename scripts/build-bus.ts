// Builds public/data/bus.json from the Postbus line 550/553 timetable PDF (needs `pdftotext`, from poppler).
// Usage: tsx scripts/build-bus.ts [pdf]   (defaults to data/linie-550-winter-2026-27.pdf)
//
// The PDF has no coordinates. Stops that sit at a lift station take that station's position from the ski
// graph; every other stop is placed between the nearest anchors, in proportion to the bus time, along the
// road between them (public/data/walk-graph.json). They are approximations: good enough for "walk from here
// to the stop", not for surveying.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { addElevation } from './lib/elevation';
import { parsePage, parseWords, type ParsedTrip } from './lib/parse-timetable';
import type { SkiGraph } from '../src/features/nav/types';
import { StreetRouter, type StreetPath } from '../src/features/nav/streets';
import { haversineM } from '../src/lib/geo';
import { decodeSkiGraph, decodeWalkGraph } from '../src/features/nav/graphCodec';
import type { BusCalendar, BusData, BusDirection, BusStop, BusTrip } from '../src/features/nav/bus';

const pdf = process.argv[2] ?? 'data/linie-550-winter-2026-27.pdf';
const graph: SkiGraph = decodeSkiGraph(JSON.parse(readFileSync('public/data/ski-graph.json', 'utf8')));
const liftNode = (label: string) => {
  const n = graph.nodes.find((x) => x.label === label);
  if (!n) throw new Error(`lift station ${label} not in the ski graph`);
  return { lat: n.lat, lng: n.lng };
};

// North-to-south along the valley. The first stop is where this network starts; earlier ones are dropped.
const ANCHORS: Record<string, { lat: number; lng: number }> = {
  // The village valley station (867 m); the Gipfelexpress starts higher up, at the middle station.
  'Dorfgastein Gipfelbahn Fulseck Talstation': liftNode('Gipfelbahn Fulseck I (dal)'),
  // In the village (Overture Maps places / OpenStreetMap): the 553 shuttle calls here on its way from the lift.
  'Dorfgastein Gemeindeamt': { lat: 47.24097, lng: 13.10667 },
  // Where the Dorfstraße meets the B167: line 550 serves Dorfgastein here, not at the lift (about 600 m away).
  'Dorfgastein Dorfstraße': { lat: 47.24318, lng: 13.1031 },
  // On the B167 where the road to the station turns off, one stop on each side of the road.
  'Dorfgastein Abzw Bahnhof (A / B167)': { lat: 47.23984, lng: 13.1045 },
  'Dorfgastein Abzw Bahnhof (B / B167)': { lat: 47.23984, lng: 13.1045 },
  // The winter timetable calls it plain "Busterminal"; it sits beside the Schlossalmbahn valley station.
  'Bad Hofgastein Busterminal': liftNode('Schlossalmbahn I (dal)'),
  'Bad Gastein Bahnhof': { lat: 47.11625, lng: 13.13365 },
  // On the main road through the village (about 1120 m).
  'Böckstein Ortsmitte': { lat: 47.0875, lng: 13.1197 },
  'Sportgastein Goldbergbahn': liftNode('Goldbergbahn I (dal)'),
};

const html = execFileSync('pdftotext', ['-bbox', pdf, '-'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
const pages = parseWords(html)
  .map(parsePage)
  .filter((p) => p !== null);

const isUp = (stops: string[]) =>
  stops.findIndex((s) => s.startsWith('Bad Hofgastein Busterminal')) < stops.indexOf('Bad Gastein Bahnhof');

/**
 * Merge the stop lists of several pages (each a subsequence of the full route) into one order. The base is
 * the longest page that names no stop twice; pages with detours list some stops again, out of order.
 */
function mergeOrder(lists: string[][]): string[] {
  const unique = lists.filter((l) => new Set(l).size === l.length);
  const out = [...(unique.length ? unique : lists).reduce((a, b) => (b.length > a.length ? b : a))];
  for (const list of lists) {
    let prev: string | null = null;
    for (const name of list) {
      if (!out.includes(name)) out.splice(prev ? out.indexOf(prev) + 1 : 0, 0, name);
      prev = name;
    }
  }
  return out;
}

// Footnotes of the winter timetable 2026/27 (valid 13.12.2026 to 11.12.2027). Update these with a new PDF.
const PERIODS: Record<string, [string, string][]> = {
  '22': [['2026-12-19', '2027-02-26']],
  '50': [['2027-05-15', '2027-09-19']],
  '51': [
    ['2026-12-13', '2027-05-14'],
    ['2027-09-20', '2027-12-11'],
  ],
};
const DAYS: Record<string, 'sa' | 'su'> = { SA: 'sa', SoF: 'su' };
// "S nur Montag bis Freitag, wenn Schultag in Salzburg", "F ... wenn schulfreier Werktag".
const SCHOOL: Record<string, 'S' | 'F'> = { S: 'S', F: 'F' };
const calendar: BusCalendar = {
  // Austrian public holidays in the validity period (Easter 2027 is 28 March).
  holidays: [
    '2026-12-25',
    '2026-12-26',
    '2027-01-01',
    '2027-01-06',
    '2027-03-29',
    '2027-05-01',
    '2027-05-06',
    '2027-05-17',
    '2027-05-27',
    '2027-08-15',
    '2027-10-26',
    '2027-11-01',
    '2027-12-08',
  ],
  // "Am 24.12. und 31.12. (sofern nicht Sonntag) gilt der Samstag-Fahrplan"
  saturdays: ['2026-12-24', '2026-12-31'],
  // "Ferien im Bundesland Salzburg" from the footer.
  schoolBreaks: [
    ['2026-12-24', '2027-01-06'],
    ['2027-02-15', '2027-02-21'],
    ['2027-03-20', '2027-03-29'],
    ['2027-07-10', '2027-09-12'],
    ['2027-09-24', '2027-09-24'],
    ['2027-10-27', '2027-11-02'],
  ],
};

const slug = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
const median = (xs: number[]) => (xs.length ? [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] : undefined);

const toTrip = (t: ParsedTrip, weekend: boolean, index: Map<string, number>): BusTrip => {
  const unknown = t.codes.filter((c) => !PERIODS[c] && !DAYS[c] && !SCHOOL[c]);
  if (unknown.length) throw new Error(`unknown footnote ${unknown.join(', ')}: add it to build-bus.ts`);
  const periods = t.codes.map((c) => PERIODS[c]).find(Boolean);
  const days = t.codes.map((c) => DAYS[c]).find(Boolean);
  const school = t.codes.map((c) => SCHOOL[c]).find(Boolean);
  const times: Record<number, number> = {};
  for (const [name, min] of t.times) if (index.has(name)) times[index.get(name)!] = min;
  // Where the bus arrives earlier than it leaves (it waits at a terminal), for the ride time to that stop.
  const arrivals: Record<number, number> = {};
  for (const [name, min] of t.arrivals)
    if (index.has(name) && times[index.get(name)!] !== undefined && times[index.get(name)!] !== min)
      arrivals[index.get(name)!] = min;
  // Two columns close together can swap a cell; drop a time that comes later than the stop after it.
  let latest = Infinity;
  for (const i of Object.keys(times)
    .map(Number)
    .sort((a, b) => b - a)) {
    if (times[i] > latest) delete times[i];
    else latest = times[i];
  }
  for (const i of Object.keys(arrivals)) if (times[+i] === undefined) delete arrivals[+i];
  const a = Object.keys(arrivals).length ? { a: arrivals } : {};
  return {
    line: t.line,
    we: weekend,
    ...(periods && { periods }),
    ...(days && { days }),
    ...(school && { school }),
    t: times,
    ...a,
  };
};

const directions: BusDirection[] = [];
const names = new Map<string, string[]>();
for (const dir of ['up', 'down'] as const) {
  const mine = pages.filter((p) => isUp(p.stops) === (dir === 'up'));
  const order = mergeOrder(mine.map((p) => p.stops));
  const trips = mine.flatMap((p) => p.trips.map((t) => ({ t, weekend: p.weekend })));
  // Keep the stops from the first anchor onwards that enough trips call at (drops one-off detours).
  const calls = (n: string) => trips.filter(({ t }) => t.times.has(n)).length;
  const firstAnchor = order.findIndex((n) => n in ANCHORS);
  const lastAnchor = order.length - 1 - [...order].reverse().findIndex((n) => n in ANCHORS);
  const kept = order.filter((n, i) => i >= firstAnchor && i <= lastAnchor && calls(n) >= trips.length * 0.1);
  const index = new Map(kept.map((n, i) => [n, i]));
  const ride = kept.slice(1).map((n, i) => {
    // Arrive, not depart: at a terminal the bus may wait before it goes on.
    const diffs = trips.flatMap(({ t }) => {
      const arrive = t.arrivals.get(n) ?? t.times.get(n);
      return arrive !== undefined && t.times.has(kept[i]) ? [arrive - t.times.get(kept[i])!] : [];
    });
    return Math.max(1, median(diffs) ?? 1);
  });
  names.set(dir, kept);
  directions.push({
    id: dir,
    stops: kept.map(slug),
    ride,
    trips: trips.map(({ t, weekend }) => toTrip(t, weekend, index)).filter((t) => Object.keys(t.t).length > 1),
  });
}

const streets = new StreetRouter(decodeWalkGraph(JSON.parse(readFileSync('public/data/walk-graph.json', 'utf8'))));
const roads = new Map<string, StreetPath | null>();
/** The point a fraction f of the way from A to B: along the road when the street network has one, else straight. */
function along(A: { lat: number; lng: number }, B: { lat: number; lng: number }, f: number) {
  const key = `${A.lat},${A.lng}>${B.lat},${B.lng}`;
  if (!roads.has(key)) roads.set(key, streets.path(A, B));
  const road = roads.get(key);
  if (!road) return { lat: A.lat + (B.lat - A.lat) * f, lng: A.lng + (B.lng - A.lng) * f };
  let left = road.lengthM * f;
  for (let i = 1; i < road.geometry.length; i++) {
    const [aLat, aLng] = road.geometry[i - 1];
    const [bLat, bLng] = road.geometry[i];
    const d = haversineM({ lat: aLat, lng: aLng }, { lat: bLat, lng: bLng });
    if (left <= d)
      return { lat: aLat + ((bLat - aLat) * left) / (d || 1), lng: aLng + ((bLng - aLng) * left) / (d || 1) };
    left -= d;
  }
  return B;
}

// Position every stop: anchors as given, the rest in proportion to the bus time between the anchors around it.
const coords = new Map<string, { lat: number; lng: number; approx: boolean }>();
for (const dir of ['up', 'down'] as const) {
  const kept = names.get(dir)!;
  const ride = directions.find((d) => d.id === dir)!.ride;
  const at = [0];
  ride.forEach((r, i) => at.push(at[i] + r));
  const anchored = kept.flatMap((n, i) => (n in ANCHORS ? [i] : []));
  kept.forEach((n, i) => {
    if (coords.has(n)) return;
    if (n in ANCHORS) return void coords.set(n, { ...ANCHORS[n], approx: false });
    const a = [...anchored].reverse().find((x) => x < i)!;
    const b = anchored.find((x) => x > i)!;
    const f = (at[i] - at[a]) / (at[b] - at[a] || 1);
    const A = ANCHORS[kept[a]];
    const B = ANCHORS[kept[b]];
    coords.set(n, { ...along(A, B, f), approx: true });
  });
}

const stops: BusStop[] = [...coords].map(([name, c]) => ({
  id: slug(name),
  name,
  lat: +c.lat.toFixed(5),
  lng: +c.lng.toFixed(5),
  ...(c.approx && { approx: true }),
}));

const data: BusData = {
  version: new Date().toISOString().slice(0, 10),
  source:
    'Postbus lijn 550/553, dienstregeling vanaf 13-12-2026 (betaald tarief; lijn 553 rijdt alleen 19-12 t/m 26-02)',
  calendar,
  stops,
  directions,
};
// Heights, for walking times uphill (needs the network: public AWS terrain tiles).
await addElevation(stops);
writeFileSync('public/data/bus.json', JSON.stringify(data));
for (const d of directions) {
  console.log(
    `${d.id}: ${d.stops.length} stops, ${d.trips.length} trips (${d.trips.filter((t) => t.we).length} weekend)`,
  );
}
console.log(`stops ${stops.length}, ${stops.filter((s) => s.approx).length} approximate`);
