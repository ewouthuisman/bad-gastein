import { haversineM, type LatLng } from '../../lib/geo';
import type { GEdge, SkiGraph } from './types';

/**
 * Streets and footpaths of the valley (public/data/walk-graph.json, built by scripts/build-walk-graph.ts).
 * Nodes are [lat, lng] × 1e5 as integers, flattened. Each way is a polyline of node indices; the first
 * number says whether it is a path or track (1, slower in winter) or a street or footway (0).
 */
export interface WalkGraphData {
  version: string;
  source: string;
  n: number[];
  w: number[][];
}

export interface StreetPath {
  lengthM: number;
  geometry: [number, number][];
}

/** How far a spot may lie from the nearest street or path to still use the network. */
export const SNAP_M = 150;
/** Paths and tracks are often snowed under: count them as this much longer when choosing. */
const TRAIL_COST = 1.5;
/** A way along the streets longer than this many times the straight line is not believed. */
const MAX_DETOUR = 4;
const CELL = 0.002; // degrees, roughly 150-220 m

class Heap {
  private a: [number, number][] = [];
  get size() {
    return this.a.length;
  }
  push(x: [number, number]) {
    const a = this.a;
    a.push(x);
    let i = a.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (a[p][0] <= a[i][0]) break;
      [a[p], a[i]] = [a[i], a[p]];
      i = p;
    }
  }
  pop(): [number, number] {
    const a = this.a;
    const top = a[0];
    const last = a.pop()!;
    if (a.length) {
      a[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < a.length && a[l][0] < a[m][0]) m = l;
        if (r < a.length && a[r][0] < a[m][0]) m = r;
        if (m === i) break;
        [a[m], a[i]] = [a[i], a[m]];
        i = m;
      }
    }
    return top;
  }
}

export class StreetRouter {
  private lat: Float64Array;
  private lng: Float64Array;
  /** Per node: [neighbour, metres, cost] triples. */
  private adj: number[][];
  private grid = new Map<string, number[]>();
  private cache = new Map<string, StreetPath | null>();

  constructor(data: WalkGraphData) {
    const count = data.n.length / 2;
    this.lat = new Float64Array(count);
    this.lng = new Float64Array(count);
    for (let i = 0; i < count; i++) {
      this.lat[i] = data.n[2 * i] / 1e5;
      this.lng[i] = data.n[2 * i + 1] / 1e5;
    }
    this.adj = Array.from({ length: count }, () => []);
    for (const way of data.w) {
      const factor = way[0] === 1 ? TRAIL_COST : 1;
      for (let k = 2; k < way.length; k++) {
        const a = way[k - 1];
        const b = way[k];
        const m = haversineM(this.at(a), this.at(b));
        this.adj[a].push(b, m, m * factor);
        this.adj[b].push(a, m, m * factor);
      }
    }
    for (let i = 0; i < count; i++) {
      if (!this.adj[i].length) continue;
      const key = this.cell(this.lat[i], this.lng[i]);
      (this.grid.get(key) ?? this.grid.set(key, []).get(key)!).push(i);
    }
  }

  private at(i: number): LatLng {
    return { lat: this.lat[i], lng: this.lng[i] };
  }

  private cell(lat: number, lng: number, dy = 0, dx = 0): string {
    return `${Math.floor(lat / CELL) + dy}:${Math.floor(lng / CELL) + dx}`;
  }

  /** The nearest node on the network, within SNAP_M. */
  nearest(p: LatLng): { node: number; distM: number } | null {
    let best: { node: number; distM: number } | null = null;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        for (const i of this.grid.get(this.cell(p.lat, p.lng, dy, dx)) ?? []) {
          const d = haversineM(p, this.at(i));
          if (d <= SNAP_M && (!best || d < best.distM)) best = { node: i, distM: d };
        }
      }
    }
    return best;
  }

  /**
   * The walk from a to b along streets and paths, from spot to spot (the bits onto the network included).
   * Null when either spot is off the network or the way round is implausibly long.
   */
  path(a: LatLng, b: LatLng): StreetPath | null {
    const key = `${a.lat.toFixed(5)},${a.lng.toFixed(5)}>${b.lat.toFixed(5)},${b.lng.toFixed(5)}`;
    if (this.cache.has(key)) return this.cache.get(key)!;
    const result = this.search(a, b);
    this.cache.set(key, result);
    return result;
  }

  private search(a: LatLng, b: LatLng): StreetPath | null {
    const straight = haversineM(a, b);
    const s = this.nearest(a);
    const t = this.nearest(b);
    if (!s || !t) return null;
    const goal = this.at(t.node);
    const limit = Math.max(straight * MAX_DETOUR, 500);
    // A*: the straight line to the goal never overestimates.
    const cost = new Map<number, number>([[s.node, 0]]);
    const via = new Map<number, number>();
    const heap = new Heap();
    heap.push([haversineM(this.at(s.node), goal), s.node]);
    let found = false;
    while (heap.size) {
      const [f, n] = heap.pop();
      if (n === t.node) {
        found = true;
        break;
      }
      const g = cost.get(n)!;
      if (f - haversineM(this.at(n), goal) > g + 1e-6) continue; // stale entry
      if (g > limit * TRAIL_COST) break;
      const out = this.adj[n];
      for (let k = 0; k < out.length; k += 3) {
        const m = out[k];
        const ng = g + out[k + 2];
        if (ng < (cost.get(m) ?? Infinity)) {
          cost.set(m, ng);
          via.set(m, n);
          heap.push([ng + haversineM(this.at(m), goal), m]);
        }
      }
    }
    if (!found) return null;
    const nodes = [t.node];
    while (nodes[0] !== s.node) nodes.unshift(via.get(nodes[0])!);
    const geometry: [number, number][] = [
      [a.lat, a.lng],
      ...nodes.map((i): [number, number] => [this.lat[i], this.lng[i]]),
      [b.lat, b.lng],
    ];
    let lengthM = 0;
    for (let i = 1; i < geometry.length; i++) {
      lengthM += haversineM(
        { lat: geometry[i - 1][0], lng: geometry[i - 1][1] },
        { lat: geometry[i][0], lng: geometry[i][1] },
      );
    }
    if (lengthM > limit) return null;
    return { lengthM, geometry };
  }
}

/** Walks shorter than this stay a straight line: a few steps across a square. */
const MIN_STREET_M = 60;
/**
 * Walks through the village: between the valley stations of two areas (A:, walk.ts), from the bottom of a
 * piste to a lift (V:, the graph build) and to or from a bus stop (W:, bus.ts). The short skating links
 * between pistes on the mountain (L:) stay straight.
 */
const VALLEY_WALK = /^(A|V|W):/;

/**
 * Lay every straight walk through the valley along the streets and paths instead, when both ends lie by the
 * network. Walks away from any street or path keep their straight line.
 */
export function withStreets(graph: SkiGraph, router: StreetRouter | null): SkiGraph {
  if (!router) return graph;
  let changed = false;
  const edges = graph.edges.map((e): GEdge => {
    if (e.kind !== 'link' || !VALLEY_WALK.test(e.id) || e.geometry.length !== 2 || e.lengthM < MIN_STREET_M) return e;
    const [[aLat, aLng], [bLat, bLng]] = e.geometry;
    const p = router.path({ lat: aLat, lng: aLng }, { lat: bLat, lng: bLng });
    if (!p) return e;
    changed = true;
    return { ...e, lengthM: p.lengthM, geometry: p.geometry };
  });
  return changed ? { ...graph, edges } : graph;
}
