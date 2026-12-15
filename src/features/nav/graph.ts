import type { Difficulty, GEdge, SkiGraph } from './types';

export const DIFFICULTY_RANK: Record<Difficulty, number> = {
  novice: 0,
  easy: 1,
  intermediate: 2,
  advanced: 3,
  expert: 4,
  freeride: 5,
};

// Pistes without a difficulty tag are treated as red so beginners are never sent down them blind.
export const edgeRank = (e: GEdge) => (e.kind === 'piste' ? DIFFICULTY_RANK[e.difficulty ?? 'intermediate'] : 0);

const PISTE_MPS = 25 / 3.6;
const LIFT_MPS = 5;
const LIFT_BOARDING_S = 120;
export const WALK_MPS = 4 / 3.6;

/**
 * Walking time on a slope (DIN 33466): 4 km/h on the flat, 300 m an hour up, 500 m an hour down; the
 * smaller of the flat and the climbing time counts half.
 */
export function hikeSeconds(distM: number, upM = 0, downM = 0): number {
  const flat = distM / WALK_MPS;
  const vertical = upM * 12 + downM * 7.2;
  return Math.max(flat, vertical) + Math.min(flat, vertical) / 2;
}

export function edgeSeconds(e: GEdge): number {
  if (e.seconds !== undefined) return e.seconds;
  if (e.kind === 'lift') return e.lengthM / LIFT_MPS + LIFT_BOARDING_S;
  if (e.kind === 'link')
    return e.climbM !== undefined ? hikeSeconds(e.lengthM, e.climbM, e.descentM) : e.lengthM / WALK_MPS;
  return e.lengthM / PISTE_MPS;
}

/** Walks through the valley and on foot to it (see walk.ts, bus.ts, fallback.ts); not the short skating links. */
const WALK_ID = /^(A|V|W|F):/;

/**
 * The climb and descent of every walk, lift and piste whose ends have a height, so a walk up to a station
 * takes as long as it does, and a closed lift can be walked up.
 */
export function withClimbs(g: SkiGraph): SkiGraph {
  const ele = new Map(g.nodes.filter((n) => n.ele !== undefined).map((n) => [n.id, n.ele!]));
  return {
    ...g,
    edges: g.edges.map((e) => {
      if (e.climbM !== undefined || (e.kind === 'link' && !WALK_ID.test(e.id)) || e.kind === 'bus') return e;
      // Off the bus (off:) you stand at the same stop as where you board (bus:).
      const at = (id: string) => ele.get(id) ?? ele.get(id.replace(/^off:/, 'bus:'));
      const a = at(e.from);
      const b = at(e.to);
      if (a === undefined || b === undefined) return e;
      return { ...e, climbM: Math.max(0, b - a), descentM: Math.max(0, a - b) };
    }),
  };
}

export function outgoing(g: SkiGraph): Map<string, GEdge[]> {
  const out = new Map<string, GEdge[]>();
  for (const e of g.edges) {
    const list = out.get(e.from);
    if (list) list.push(e);
    else out.set(e.from, [e]);
  }
  return out;
}
