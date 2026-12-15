// Builds public/data/walk-graph.json (streets and paths for walking routes) from data/walk-segments.json.
// Usage: npx tsx scripts/build-walk-graph.ts   (fetch a fresh snapshot first with scripts/fetch-walk-network.py)
//
// Segments meet where they share a point. Points that are not a junction are thinned out (Douglas-Peucker),
// and only the parts of the network within reach of the valley (bus stops, valley stations, the house,
// restaurants and bars) are kept, so the file stays small enough to ship with the app.
import { readFileSync, writeFileSync } from 'node:fs';
import { haversineM, type LatLng } from '../src/lib/geo';
import type { BusData } from '../src/features/nav/bus';
import type { Place, SkiGraph } from '../src/features/nav/types';
import type { WalkGraphData } from '../src/features/nav/streets';
import { decodeSkiGraph, encodeWalkGraph } from '../src/features/nav/graphCodec';

type Segment = [cls: string, coords: [number, number][], connectors: [number, number][]];
const snapshot = JSON.parse(readFileSync('data/walk-segments.json', 'utf8')) as { source: string; segments: Segment[] };
const graph: SkiGraph = decodeSkiGraph(JSON.parse(readFileSync('public/data/ski-graph.json', 'utf8')));
const bus = JSON.parse(readFileSync('public/data/bus.json', 'utf8')) as BusData;
const places = JSON.parse(readFileSync('public/data/places.json', 'utf8')) as Place[];

/** Keep streets and paths this close to a valley spot; farther up the mountain nobody walks. */
const REACH_M = 1200;
const SIMPLIFY_M = 3;
const TRAILS = new Set(['path', 'track', 'bridleway', 'unknown']);

const anchors: LatLng[] = [
  ...graph.nodes.filter((n) => n.area && n.label?.endsWith('(dal)')),
  ...bus.stops,
  ...places.filter((p) => p.kind !== 'restaurant' || !p.nodeId),
];

const keyOf = ([lat, lng]: [number, number]) => `${lat.toFixed(6)},${lng.toFixed(6)}`;
const pt = ([lat, lng]: [number, number]): LatLng => ({ lat, lng });

// A point is a junction when two segments share it, or it ends a segment.
const uses = new Map<string, number>();
for (const [, coords] of snapshot.segments) {
  coords.forEach((c, i) => {
    const k = keyOf(c);
    uses.set(k, (uses.get(k) ?? 0) + (i === 0 || i === coords.length - 1 ? 2 : 1));
  });
}
const isJunction = (c: [number, number]) => (uses.get(keyOf(c)) ?? 0) > 1;

function perpendicularM(p: [number, number], a: [number, number], b: [number, number]): number {
  const k = Math.cos((a[0] * Math.PI) / 180);
  const [px, py] = [(p[1] - a[1]) * k, p[0] - a[0]];
  const [bx, by] = [(b[1] - a[1]) * k, b[0] - a[0]];
  const len2 = bx * bx + by * by;
  const t = len2 ? Math.max(0, Math.min(1, (px * bx + py * by) / len2)) : 0;
  const [dx, dy] = [px - t * bx, py - t * by];
  return Math.sqrt(dx * dx + dy * dy) * 111_320;
}

function simplify(points: [number, number][]): [number, number][] {
  if (points.length < 3) return points;
  let worst = 0;
  let at = 0;
  for (let i = 1; i < points.length - 1; i++) {
    const d = perpendicularM(points[i], points[0], points[points.length - 1]);
    if (d > worst) [worst, at] = [d, i];
  }
  if (worst <= SIMPLIFY_M) return [points[0], points[points.length - 1]];
  return [...simplify(points.slice(0, at + 1)).slice(0, -1), ...simplify(points.slice(at))];
}

const near = (c: [number, number]) => anchors.some((a) => haversineM(a, pt(c)) <= REACH_M);

// Split each segment at its junctions; thin out each piece.
const pieces: { trail: boolean; coords: [number, number][] }[] = [];
for (const [cls, coords] of snapshot.segments) {
  if (!coords.some(near)) continue;
  let start = 0;
  for (let i = 1; i < coords.length; i++) {
    if (i === coords.length - 1 || isJunction(coords[i])) {
      pieces.push({ trail: TRAILS.has(cls), coords: simplify(coords.slice(start, i + 1)) });
      start = i;
    }
  }
}

// Number the points; keep only the network's connected parts that reach a valley spot.
const index = new Map<string, number>();
const nodes: [number, number][] = [];
const id = (c: [number, number]) => {
  const k = keyOf(c);
  if (!index.has(k)) {
    index.set(k, nodes.length);
    nodes.push(c);
  }
  return index.get(k)!;
};
const ways = pieces.map((p) => ({ trail: p.trail, ids: p.coords.map(id) }));

const parent = nodes.map((_, i) => i);
const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
for (const w of ways) for (let k = 1; k < w.ids.length; k++) parent[find(w.ids[k])] = find(w.ids[0]);
const size = new Map<number, number>();
for (let i = 0; i < nodes.length; i++) size.set(find(i), (size.get(find(i)) ?? 0) + 1);
const kept = ways.filter((w) => (size.get(find(w.ids[0])) ?? 0) >= 50);

// Renumber densely.
const remap = new Map<number, number>();
const out: number[] = [];
const outWays = kept.map((w) => [
  w.trail ? 1 : 0,
  ...w.ids.map((i) => {
    if (!remap.has(i)) {
      remap.set(i, out.length / 2);
      out.push(Math.round(nodes[i][0] * 1e5), Math.round(nodes[i][1] * 1e5));
    }
    return remap.get(i)!;
  }),
]);

const data: WalkGraphData = {
  version: new Date().toISOString().slice(0, 10),
  source: snapshot.source,
  n: out,
  w: outWays,
};
const file = JSON.stringify(encodeWalkGraph(data));
writeFileSync('public/data/walk-graph.json', file);
console.log(
  `${out.length / 2} nodes, ${outWays.length} ways (${outWays.filter((w) => w[0] === 1).length} paths/tracks), ${(file.length / 1024).toFixed(0)} KiB`,
);
