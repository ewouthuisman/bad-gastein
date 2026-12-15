import { haversineM, type LatLng } from '../../lib/geo';
import { WALK_MPS, hikeSeconds } from './graph';
import { ACCESS_M, WIDE_ACCESS_M, type Access } from './route';
import type { GEdge, GNode, SkiGraph } from './types';
import { valleyStations } from './walk';

/** Straight-line distance understates the way along roads. */
export const DETOUR = 1.25;
/** A long walk through the valley counts as this much longer when choosing, so a lift or bus wins where one helps. */
const LONG_WALK_COST = 1.5;
/** Boarding a bus with the bus switched off counts as this much extra: walk unless the bus saves real time. */
const BUS_AVOID_S = 20 * 60;
/** A spot this close to a valley station or a bus stop is in the valley. */
const VALLEY_M = 300;

/** A spot, with its height when known. */
export type Spot = LatLng & { ele?: number };

/** Valley points you can walk away from: valley stations, and stops once you are off the bus. */
const leaveId = (n: GNode) => (n.stop ? `off:${n.id.slice(4)}` : n.id);

function valleyNodes(g: SkiGraph): GNode[] {
  return [...valleyStations(g), ...g.nodes.filter((n) => n.stop)];
}

/** Time on foot from a to b (DETOUR × straight line), uphill and downhill counted when both heights are known. */
function walkTime(a: Spot, b: Spot, walkM: number): number {
  if (a.ele === undefined || b.ele === undefined) return walkM / WALK_MPS;
  return hikeSeconds(walkM, Math.max(0, b.ele - a.ele), Math.max(0, a.ele - b.ele));
}

/**
 * Walks between every pair of valley stations and bus stops, whatever the distance (F: links), so the valley
 * is one network on foot. Only for the fallback search; run withClimbs afterwards for the heights.
 */
export function withValleyWalks(g: SkiGraph): SkiGraph {
  const valley = valleyNodes(g);
  const edges: GEdge[] = [];
  for (const a of valley) {
    for (const b of valley) {
      if (a.id === b.id) continue;
      const lengthM = haversineM(a, b) * DETOUR;
      const penaltyS = lengthM > WIDE_ACCESS_M ? walkTime(a, b, lengthM) * (LONG_WALK_COST - 1) : 0;
      edges.push({
        id: `F:${a.id}:${b.id}`,
        from: leaveId(a),
        to: b.id,
        kind: 'link',
        lengthM,
        penaltyS,
        geometry: [
          [a.lat, a.lng],
          [b.lat, b.lng],
        ],
      });
    }
  }
  return { ...g, edges: [...g.edges, ...edges] };
}

/** With the bus switched off it is still there, but only when it beats walking by a long way. */
export function avoidingBus(g: SkiGraph): SkiGraph {
  return {
    ...g,
    edges: g.edges.map((e) => (e.busRole === 'board' ? { ...e, penaltyS: (e.penaltyS ?? 0) + BUS_AVOID_S } : e)),
  };
}

/** Is a spot down in the valley (by a valley station or a bus stop, or away from every piste)? */
export function inValley(g: SkiGraph, spot: LatLng): boolean {
  if (valleyNodes(g).some((n) => haversineM(spot, n) <= VALLEY_M)) return true;
  return !g.nodes.some((n) => !n.stop && haversineM(spot, n) <= ACCESS_M);
}

/**
 * Ways onto (dir 'from') or off ('to') the network for the fallback search: the points beside the spot, and
 * from a spot in the valley every valley station and stop, however far, as a walk.
 */
export function fallbackAccess(g: SkiGraph, spot: Spot, near: Access[], dir: 'from' | 'to'): Access[] {
  const nearby = g.nodes
    .filter((n) => !n.stop)
    .map((n) => ({ nodeId: n.id, walkM: haversineM(spot, n) }))
    .filter((a) => a.walkM <= WIDE_ACCESS_M);
  const out: Access[] = [...near, ...nearby];
  if (inValley(g, spot)) {
    for (const n of valleyNodes(g)) {
      const walkM = haversineM(spot, n) * DETOUR;
      const seconds = dir === 'from' ? walkTime(spot, n, walkM) : walkTime(n, spot, walkM);
      // On foot you reach a stop where you board, and leave from where you get off.
      const nodeId = dir === 'from' ? n.id : leaveId(n);
      out.push({ nodeId, walkM, seconds, costS: walkM > WIDE_ACCESS_M ? seconds * LONG_WALK_COST : seconds });
    }
  }
  return out;
}

/** The plain walk through the valley from spot to spot; null when either end is up the mountain. */
export function directWalk(g: SkiGraph, a: Spot, b: Spot): { walkM: number; seconds: number; costS: number } | null {
  if (!inValley(g, a) || !inValley(g, b)) return null;
  const walkM = haversineM(a, b) * DETOUR;
  const seconds = walkTime(a, b, walkM);
  return { walkM, seconds, costS: seconds * (walkM > WIDE_ACCESS_M ? LONG_WALK_COST : 1) };
}
