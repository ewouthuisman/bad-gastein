/**
 * Compact file formats for the two shipped graphs (public/data/ski-graph.json and walk-graph.json).
 *
 * The app works with the plain shapes (SkiGraph, WalkGraphData); on disk they are stored smaller:
 * coordinates as whole numbers of 1e-5 degree (about a metre), delta-encoded so most numbers have one or two
 * digits, short keys, node references by index instead of by id. Gzip squeezes the result much further than
 * the plain JSON. The build scripts write with encode*, the app, the scripts and the tests read with decode*.
 * decode* also accepts the old plain format, so an old file in a cache or a checkout still works.
 */
import type { GEdge, GNode, SkiGraph } from './types';
import type { WalkGraphData } from './streets';

const SCALE = 1e5;
const q = (v: number) => Math.round(v * SCALE);

/** [[lat, lng], …] → [lat0, lng0, dlat1, dlng1, …] in 1e-5 degree. */
function encodeLine(points: [number, number][]): number[] {
  const out: number[] = [];
  let pa = 0;
  let pb = 0;
  for (const [a, b] of points) {
    const ia = q(a);
    const ib = q(b);
    out.push(ia - pa, ib - pb);
    pa = ia;
    pb = ib;
  }
  return out;
}

function decodeLine(d: number[]): [number, number][] {
  const out: [number, number][] = [];
  let a = 0;
  let b = 0;
  for (let i = 0; i < d.length; i += 2) {
    a += d[i];
    b += d[i + 1];
    out.push([a / SCALE, b / SCALE]);
  }
  return out;
}

const KINDS: GEdge['kind'][] = ['piste', 'lift', 'link', 'bus'];

/** Edge fields copied as they are (short ones, or ones that are rare). */
const PLAIN = [
  'ref',
  'name',
  'difficulty',
  'liftType',
  'occupancy',
  'statusId',
  'seconds',
  'busRole',
  'penaltyS',
  'departures',
  'climbM',
  'descentM',
] as const;

interface PackedEdge {
  /** id */
  i: string;
  /** from, to: node index */
  f: number;
  t: number;
  /** kind, index in KINDS */
  k: number;
  /** length in metres, to the decimetre */
  l: number;
  /** geometry, see encodeLine */
  g: number[];
  /** osmId: 1 when it is "way/" + the id up to the colon, else the osmId itself */
  o?: string | 1;
  [field: string]: unknown;
}

export interface SkiGraphFile {
  format: 2;
  version: string;
  /** node ids */
  ni: string[];
  /** node positions, see encodeLine (all nodes as one line) */
  nc: number[];
  /** node heights in metres (null when unknown) */
  ne: (number | null)[];
  /** node labels and areas, by node index (sparse) */
  nl: Record<string, string>;
  na: (string | null)[];
  e: PackedEdge[];
}

const derivedOsmId = (id: string) => `way/${id.split(':')[0]}`;

export function encodeSkiGraph(g: SkiGraph): SkiGraphFile {
  const index = new Map(g.nodes.map((n, i) => [n.id, i]));
  const nl: Record<string, string> = {};
  g.nodes.forEach((n, i) => {
    if (n.label != null) nl[i] = n.label;
  });
  const e = g.edges.map((edge): PackedEdge => {
    const f = index.get(edge.from);
    const t = index.get(edge.to);
    if (f == null || t == null) throw new Error(`edge ${edge.id} points to an unknown node`);
    const p: PackedEdge = {
      i: edge.id,
      f,
      t,
      k: KINDS.indexOf(edge.kind),
      l: Math.round(edge.lengthM * 10) / 10,
      g: encodeLine(edge.geometry),
    };
    if (edge.osmId != null) p.o = edge.osmId === derivedOsmId(edge.id) ? 1 : edge.osmId;
    for (const key of PLAIN) if (edge[key] != null) p[key] = edge[key];
    return p;
  });
  return {
    format: 2,
    version: g.version,
    ni: g.nodes.map((n) => n.id),
    nc: encodeLine(g.nodes.map((n) => [n.lat, n.lng])),
    ne: g.nodes.map((n) => (n.ele == null ? null : Math.round(n.ele))),
    nl,
    na: g.nodes.map((n) => n.area ?? null),
    e,
  };
}

export function decodeSkiGraph(data: SkiGraphFile | SkiGraph): SkiGraph {
  if (!('format' in data)) return data;
  const pos = decodeLine(data.nc);
  const nodes = data.ni.map((id, i): GNode => {
    const n: GNode = { id, lat: pos[i][0], lng: pos[i][1] };
    if (data.nl[i] != null) n.label = data.nl[i];
    if (data.na[i] != null) n.area = data.na[i] as GNode['area'];
    if (data.ne[i] != null) n.ele = data.ne[i]!;
    return n;
  });
  const edges = data.e.map((p): GEdge => {
    const edge: GEdge = {
      id: p.i,
      from: data.ni[p.f],
      to: data.ni[p.t],
      kind: KINDS[p.k],
      lengthM: p.l,
      geometry: decodeLine(p.g),
    };
    if (p.o != null) edge.osmId = p.o === 1 ? derivedOsmId(p.i) : p.o;
    for (const key of PLAIN) if (p[key] != null) (edge as unknown as Record<string, unknown>)[key] = p[key];
    return edge;
  });
  return { version: data.version, nodes, edges };
}

export interface WalkGraphFile {
  format: 2;
  version: string;
  source: string;
  /** node positions, see encodeLine (all nodes as one line) */
  n: number[];
  /** per way: [trail (0/1), first node index, then the step to each next node index] */
  w: number[][];
}

/** Ways visit nodes mostly in the order they were numbered, so each step is usually +1. */
export function encodeWalkGraph(g: WalkGraphData): WalkGraphFile {
  const pts: [number, number][] = [];
  for (let i = 0; i < g.n.length; i += 2) pts.push([g.n[i] / SCALE, g.n[i + 1] / SCALE]);
  return {
    format: 2,
    version: g.version,
    source: g.source,
    n: encodeLine(pts),
    w: g.w.map(([trail, ...ids]) => [trail, ...ids.map((id, k) => (k === 0 ? id : id - ids[k - 1]))]),
  };
}

export function decodeWalkGraph(data: WalkGraphFile | WalkGraphData): WalkGraphData {
  if (!('format' in data)) return data;
  const n = new Array<number>(data.n.length);
  let a = 0;
  let b = 0;
  for (let i = 0; i < data.n.length; i += 2) {
    a += data.n[i];
    b += data.n[i + 1];
    n[i] = a;
    n[i + 1] = b;
  }
  const w = data.w.map(([trail, ...steps]) => {
    const ids = [trail];
    let id = 0;
    steps.forEach((s, k) => ids.push((id = k === 0 ? s : id + s)));
    return ids;
  });
  return { version: data.version, source: data.source, n, w };
}
