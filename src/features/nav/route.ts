import { haversineM } from '../../lib/geo';
import { DIFFICULTY_RANK, WALK_MPS, edgeRank, edgeSeconds, outgoing } from './graph';
import type { Difficulty, GEdge, SkiGraph } from './types';

export interface RouteOpts {
  maxDifficulty: Difficulty;
  closedStatusIds: Set<string>;
}

/** How far people will walk (or skate) from a hut or their position to a piste point. */
export const ACCESS_M = 150;
/** Fallback reach, used only when no route exists from or to the points within ACCESS_M. */
export const WIDE_ACCESS_M = 300;

export type RouteResult =
  | {
      ok: true;
      edges: GEdge[];
      totalM: number;
      minutes: number;
      startWalkM: number;
      endWalkM: number;
      /** Found by the fallback search: with long walks or the bus through the valley. */
      fallback?: boolean;
      /** What the search weighed the route at, in seconds (penalties included). */
      costS?: number;
    }
  | { ok: false; reason: 'no-route' }
  // closedLifts: the closed lifts on the way that would be taken if they were open
  | { ok: false; reason: 'closed'; closedLifts?: string[] }
  // needs: the lowest level with an open route, when there is one
  | { ok: false; reason: 'difficulty'; needs?: Difficulty };

class MinHeap {
  private items: [number, string][] = [];
  get size() {
    return this.items.length;
  }
  push(item: [number, string]) {
    const a = this.items;
    a.push(item);
    let i = a.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (a[p][0] <= a[i][0]) break;
      [a[p], a[i]] = [a[i], a[p]];
      i = p;
    }
  }
  pop(): [number, string] {
    const a = this.items;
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

/** A way onto or off the piste network: a graph node plus the walk between it and the actual spot. */
export interface Access {
  nodeId: string;
  walkM: number;
  /** How long the walk takes, when not simply its length at walking pace (uphill, say). */
  seconds?: number;
  /** What the walk counts as when choosing, when it is more of a slog than its time says. */
  costS?: number;
}

export type Endpoint = string | string[] | Access[];

const toAccess = (x: Endpoint): Access[] =>
  (typeof x === 'string' ? [x] : x).map((a) => (typeof a === 'string' ? { nodeId: a, walkM: 0 } : a));

const walkSeconds = (m: number) => m / WALK_MPS;

type Walk = { cost: number; seconds: number; walkM: number };

/** Per node, the cheapest way to walk onto (or off) it: what it counts as, how long it takes and how far it is. */
function cheapestWalk(points: Access[]): Map<string, Walk> {
  const m = new Map<string, Walk>();
  for (const a of points) {
    const seconds = a.seconds ?? walkSeconds(a.walkM);
    const cost = a.costS ?? seconds;
    if (cost < (m.get(a.nodeId)?.cost ?? Infinity)) m.set(a.nodeId, { cost, seconds, walkM: a.walkM });
  }
  return m;
}

interface Path {
  edges: GEdge[];
  startWalkM: number;
  endWalkM: number;
  /** Seconds of the walks onto and off the network. */
  walkS: number;
  costS: number;
}

/** Seconds an edge counts as when choosing a route; null when it may not be used. */
type Cost = (e: GEdge) => number | null;

const plainCost =
  (allowed: (e: GEdge) => boolean): Cost =>
  (e) =>
    allowed(e) ? edgeSeconds(e) + (e.penaltyS ?? 0) : null;

/** Cheapest path from any start to any end, counting the walk onto the first and off the last node. */
function dijkstra(g: SkiGraph, from: Access[], to: Access[], cost: Cost): Path | null {
  const adj = outgoing(g);
  const startWalk = cheapestWalk(from);
  const endWalk = cheapestWalk(to);
  const dist = new Map<string, number>();
  const via = new Map<string, GEdge>();
  const heap = new MinHeap();
  for (const [id, w] of startWalk) {
    dist.set(id, w.cost);
    heap.push([w.cost, id]);
  }
  let best = Infinity;
  let reached: string | null = null;
  while (heap.size) {
    const [d, node] = heap.pop();
    if (d >= best) break;
    if (d > (dist.get(node) ?? Infinity)) continue;
    const end = endWalk.get(node);
    if (end !== undefined && d + end.cost < best) {
      best = d + end.cost;
      reached = node;
    }
    for (const e of adj.get(node) ?? []) {
      const c = cost(e);
      if (c === null) continue;
      const nd = d + c;
      if (nd < (dist.get(e.to) ?? Infinity)) {
        dist.set(e.to, nd);
        via.set(e.to, e);
        heap.push([nd, e.to]);
      }
    }
  }
  if (reached === null) return null;
  const edges: GEdge[] = [];
  let n = reached;
  while (via.has(n)) {
    const e = via.get(n)!;
    edges.unshift(e);
    n = e.from;
  }
  const [start, end] = [startWalk.get(n)!, endWalk.get(reached)!];
  return { edges, startWalkM: start.walkM, endWalkM: end.walkM, walkS: start.seconds + end.seconds, costS: best };
}

function result(path: Path, fallback?: boolean): RouteResult {
  const walkM = path.startWalkM + path.endWalkM;
  const s = path.edges.reduce((t, e) => t + edgeSeconds(e), 0) + path.walkS;
  return {
    ok: true,
    edges: path.edges,
    totalM: Math.round(path.edges.reduce((t, e) => t + e.lengthM, 0) + walkM),
    minutes: Math.round(s / 60),
    startWalkM: Math.round(path.startWalkM),
    endWalkM: Math.round(path.endWalkM),
    ...(fallback && { fallback: true, costS: path.costS }),
  };
}

function route(g: SkiGraph, starts: Access[], ends: Access[], opts: RouteOpts, fallback?: boolean): RouteResult {
  const cap = DIFFICULTY_RANK[opts.maxDifficulty];
  const withinCap = (e: GEdge) => edgeRank(e) <= cap;
  const isOpen = (e: GEdge) => !(e.statusId && opts.closedStatusIds.has(e.statusId));
  // Expert and freeride terrain is never routed, whatever the cap.
  const notOffPiste = (e: GEdge) => edgeRank(e) <= DIFFICULTY_RANK.advanced;
  const search = (allowed: (e: GEdge) => boolean) => dijkstra(g, starts, ends, plainCost(allowed));

  const path = search((e) => withinCap(e) && isOpen(e));
  if (path) return result(path, fallback);
  const viaClosed = search(withinCap);
  if (viaClosed) {
    const lifts = viaClosed.edges.filter((e) => !isOpen(e) && e.kind === 'lift' && e.name).map((e) => e.name!);
    return { ok: false, reason: 'closed', closedLifts: [...new Set(lifts)] };
  }
  if (search((e) => notOffPiste(e) && isOpen(e))) {
    const needs = (['easy', 'intermediate', 'advanced'] as const).find(
      (d) => DIFFICULTY_RANK[d] > cap && search((e) => edgeRank(e) <= DIFFICULTY_RANK[d] && isOpen(e)),
    );
    return { ok: false, reason: 'difficulty', needs };
  }
  if (search(() => true)) return { ok: false, reason: 'difficulty' };
  return { ok: false, reason: 'no-route' };
}

const nearby = (points: Access[]) => {
  const near = points.filter((a) => a.walkM <= ACCESS_M);
  return near.length ? near : points.slice(0, 1);
};

/**
 * Route between two spots. Each end is a node, or several nodes to choose from (e.g. every piste point
 * beside a hut) with the walk to reach each one; the fastest combination wins. Points within ACCESS_M
 * are tried first; farther ones only when those give no route.
 */
export function findRoute(g: SkiGraph, from: Endpoint, to: Endpoint, opts: RouteOpts): RouteResult {
  const starts = toAccess(from);
  const ends = toAccess(to);
  const first = route(g, nearby(starts), nearby(ends), opts);
  if (first.ok || (starts.length === nearby(starts).length && ends.length === nearby(ends).length)) return first;
  const wide = route(g, starts, ends, opts);
  return wide.ok ? wide : first;
}

/**
 * The way when there is no ordinary route, over a graph with every walk and bus ride through the valley added
 * (fallback.ts): still only open lifts and pistes within the level, but from and to any point, however far
 * the walk. Without a way it says why, as findRoute does.
 */
export function findFallbackRoute(g: SkiGraph, from: Access[], to: Access[], opts: RouteOpts): RouteResult {
  return route(g, from, to, opts, true);
}

/** Piste points within walking reach of a spot, nearest first; the single nearest one when none is that close. */
export function accessPoints(g: SkiGraph, lat: number, lng: number, reachM = WIDE_ACCESS_M): Access[] {
  const all = g.nodes
    .map((n) => ({ nodeId: n.id, walkM: haversineM({ lat, lng }, n) }))
    .sort((a, b) => a.walkM - b.walkM);
  const near = all.filter((a) => a.walkM <= reachM);
  return near.length ? near : all.slice(0, 1);
}

export function nearestNode(g: SkiGraph, lat: number, lng: number): { nodeId: string; distM: number } {
  let best = { nodeId: '', distM: Infinity };
  for (const n of g.nodes) {
    const d = haversineM({ lat, lng }, n);
    if (d < best.distM) best = { nodeId: n.id, distM: d };
  }
  return best;
}
