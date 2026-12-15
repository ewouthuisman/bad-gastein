import { haversineM } from '../../lib/geo';
import type { GEdge, GNode, SkiGraph } from './types';

/** Farthest walk between the valley stations of two different ski areas. */
export const AREA_WALK_M = 1500;
/** Straight-line distance understates the way along roads. */
const DETOUR = 1.25;

/** A lift at least this long arrives up the mountain, not at the next station in the village. */
const REAL_LIFT_M = 400;
/** A "(dal)" station this close to the top of such a lift is a mid-station. */
const MID_STATION_M = 150;
/** A valley station lies at most this far above the lowest point of the network around it… */
const VALLEY_RISE_M = 250;
const AROUND_M = 3000;
/** …and no higher than this (Sportgastein, the highest valley floor here, is at about 1590 m). */
const VALLEY_MAX_ELE = 1700;

/**
 * Bottom stations down in the valley. OSM marks the bottom of every lift "(dal)", also where it starts up the
 * mountain (Graukogel II, Reichebenlift): by height when the heights are known, else by lying at the top of
 * another lift.
 */
export function valleyStations(graph: SkiGraph): GNode[] {
  // Graphs are copied as walks and stops are added, but mostly share their node list: work it out once per list.
  const known = cache.get(graph.nodes);
  if (known) return known;
  const found = findValleyStations(graph);
  cache.set(graph.nodes, found);
  return found;
}

const cache = new WeakMap<GNode[], GNode[]>();

function findValleyStations(graph: SkiGraph): GNode[] {
  const stations = graph.nodes.filter((n) => n.label?.endsWith('(dal)'));
  if (graph.nodes.every((n) => n.stop || n.ele !== undefined)) {
    return stations.filter((s) => {
      const low = Math.min(...graph.nodes.filter((n) => !n.stop && haversineM(s, n) <= AROUND_M).map((n) => n.ele!));
      return s.ele! <= VALLEY_MAX_ELE && s.ele! - low <= VALLEY_RISE_M;
    });
  }
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  const tops = graph.edges
    .filter((e) => e.kind === 'lift' && e.lengthM >= REAL_LIFT_M)
    .map((e) => byId.get(e.to))
    .filter((n): n is GNode => !!n);
  return stations.filter((n) => !tops.some((t) => haversineM(n, t) <= MID_STATION_M));
}

/**
 * The ski areas are separate lift networks, but their valley stations lie in the same village. Add the walk
 * between them, so e.g. the way from the house to another mountain is "walk to its lift" rather than no route.
 */
export function withWalks(graph: SkiGraph): SkiGraph {
  const stations = valleyStations(graph).filter((n) => n.area);
  const edges: GEdge[] = [];
  for (const a of stations) {
    for (const b of stations) {
      if (a.id === b.id || a.area === b.area) continue;
      const d = haversineM(a, b);
      if (d > AREA_WALK_M) continue;
      edges.push({
        id: `A:${a.id}:${b.id}`,
        from: a.id,
        to: b.id,
        kind: 'link',
        lengthM: d * DETOUR,
        geometry: [
          [a.lat, a.lng],
          [b.lat, b.lng],
        ],
      });
    }
  }
  return edges.length ? { ...graph, edges: [...graph.edges, ...edges] } : graph;
}
