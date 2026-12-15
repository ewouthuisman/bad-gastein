/**
 * The lift table on the Berg tab: every lift of the four areas with the descents you can ski from its top
 * station. A descent is a chain of pistes that run into each other (a leg per piste) down to the bottom station
 * of a lift, or to the valley. Built once from the ski graph; the live status is laid over it when shown.
 */
import { haversineM } from '../../lib/geo';
import type { AreaKey } from '../nav/areas';
import type { Difficulty, GEdge, GNode, SkiGraph } from '../nav/types';

export interface Leg {
  /** Piste number as on the sign (B3, D1a, 4), if it has one. */
  ref?: string;
  name?: string;
  difficulty?: Difficulty;
  /** Matching lift_status ids (without the "piste:" prefix); a piste with two numbers has two. */
  statusIds: string[];
  /** The first piste edge of the leg, to open its route on the map. */
  edgeId: string;
  lengthM: number;
  /** Metres down from the start to the end of the leg (negative when it ends higher). */
  dropM: number;
}

export type Destination = { kind: 'lift'; names: string[]; statusIds: string[] } | { kind: 'valley'; name: string };

export interface Descent {
  legs: Leg[];
  lengthM: number;
  dropM: number;
  to: Destination;
  /** Every edge of the way down, top to bottom (skating links included), to draw it on a map. */
  edgeIds: string[];
}

export interface LiftRow {
  /** Unique: the lift's status id (or OSM id) and area. */
  key: string;
  name: string;
  /** lift_status id without the "lift:" prefix. */
  statusId?: string;
  liftType?: string;
  /** People per chair or cabin. */
  occupancy?: number;
  area: AreaKey;
  valleyEle?: number;
  topEle?: number;
  lengthM: number;
  /** A lift edge, to open its route on the map. */
  edgeId: string;
  /** Longest first. */
  descents: Descent[];
}

/** gastein.com area codes, used in the status ids of numbered ski routes ("SAS-4"). */
const AREA_CODE: Record<AreaKey, string> = {
  stubnerkogel: 'SAS',
  graukogel: 'GK',
  goldbergbahn: 'SG',
  gibfelbahn: 'DG',
};

/** The village at a valley station, to name where a run ends in the valley away from a lift. */
const VALLEY_TOWN: [RegExp, string][] = [
  [/^schlossalm i$/, 'Bad Hofgastein'],
  [/^(stubnerkogel i|graukogel i|bucheben)$/, 'Bad Gastein'],
  [/^(angertal|kasereben|sender i)$/, 'Angertal'],
  [/^(gipfel fulseck i|muhlwinkl)$/, 'Dorfgastein'],
  [/^(6er panorama gro arltal i|10er kieserl i)$/, 'Großarl'],
  [/^goldberg i$/, 'Sportgastein'],
];

/** Status ids of a piste number: bare numbers repeat between areas, so only Großarltal (DG) keeps them plain. */
export function pisteStatusIds(ref: string | undefined, area: AreaKey | undefined): string[] {
  if (!ref) return [];
  return ref
    .split(/[;,]/)
    .map((r) => r.trim())
    .filter(Boolean)
    .map((r) => (/^\d/.test(r) && area && area !== 'gibfelbahn' ? `${AREA_CODE[area]}-${r}` : r));
}

/** Most a piste edge (a traverse, a small counter-slope) and a skating link may climb, in metres. */
const PISTE_CLIMB_M = 30;
const LINK_CLIMB_M = 12;
/** A piste you only touch for this long, between two stretches of another, belongs to that other. */
const DETOUR_M = 350;
/** Named pistes shorter than this, and unnamed stretches shorter than UNNAMED_M, fold into a neighbour. */
const TOUCH_M = 120;
const UNNAMED_M = 500;
/** Descents shorter than this are not worth a line. */
const MIN_DESCENT_M = 150;
const MIN_DROP_M = 30;
/** A run that ends at most this far above a valley station ends in the valley of its village. */
const VALLEY_ABOVE_M = 200;
/** Two descents over the same pistes that end this close together are one, to both places. */
const SAME_END_M = 600;

/** Practice lifts and conveyor belts: rows of their own, but not worth naming as where a descent ends. */
const minorLift = (l: GEdge) =>
  l.liftType === 'magic_carpet' ||
  l.liftType === 'rope_tow' ||
  /übungslift|förderb/i.test(l.name ?? '') ||
  (l.liftType === 'platter' && l.lengthM < 450);

interface Best {
  lengthM: number;
  edge: GEdge | null;
  rest: Best | null;
  key: string;
  to: Destination;
  end: string;
}

interface RawLeg extends Leg {
  id: string;
  from: string;
  to: string;
}

export function buildLiftTable(graph: SkiGraph): LiftRow[] {
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  const ele = (id: string) => byId.get(id)?.ele;
  const lifts = graph.edges.filter((e) => e.kind === 'lift');
  const areaOf = (e: GEdge) => byId.get(e.from)?.area;
  const liftKey = (e: GEdge) => `${e.statusId ?? e.osmId ?? e.id}@${areaOf(e) ?? ''}`;

  // Where each lift can be boarded: its bottom point, and anything a short skating link joins to it.
  const boardAt = new Map<string, GEdge[]>();
  const addBoard = (node: string, lift: GEdge) => {
    const list = boardAt.get(node) ?? [];
    if (!list.some((l) => liftKey(l) === liftKey(lift))) list.push(lift);
    boardAt.set(node, list);
  };
  const boardable = lifts.filter((l) => l.name && !minorLift(l));
  for (const l of boardable) addBoard(l.from, l);
  for (const e of graph.edges)
    if (e.kind === 'link' && e.id.startsWith('L:')) for (const l of boardable) if (l.from === e.to) addBoard(e.from, l);

  // Pistes downhill, and the short skating links between them (not the walks through the valley, not the bus).
  const out = new Map<string, GEdge[]>();
  for (const e of graph.edges) {
    const skate = e.kind === 'link' && !/^(A|V|W|F|bus|off):/.test(e.id);
    if (e.kind !== 'piste' && !skate) continue;
    const a = ele(e.from);
    const b = ele(e.to);
    if (a != null && b != null && b - a > (e.kind === 'piste' ? PISTE_CLIMB_M : LINK_CLIMB_M)) continue;
    (out.get(e.from) ?? out.set(e.from, []).get(e.from)!).push(e);
  }

  const towns = lifts.flatMap((l) => {
    const town = VALLEY_TOWN.find(([re]) => re.test(l.statusId ?? ''))?.[1];
    const n = byId.get(l.from);
    return town && n ? [{ town, node: n }] : [];
  });
  /** Where a piste ends away from any lift: the valley of the nearest village, or null for a gap in the map. */
  const valleyEnd = (n: GNode): Destination | null => {
    const near = towns.map((t) => ({ ...t, d: haversineM(n, t.node) })).sort((a, b) => a.d - b.d)[0];
    const low = !!near && (n.ele == null || near.node.ele == null || n.ele - near.node.ele < VALLEY_ABOVE_M);
    return low && near.d < 4000 ? { kind: 'valley', name: `${near.town} dal` } : null;
  };

  // Longest way from a lift's top to every place you can stop: a lift to board, or the valley. The pistes run
  // downhill, so this is nearly a DAG; flat skating links and two-way pistes can loop, so a point already on the
  // way down is skipped. Each lift gets a fresh memo, so its own top is always answered in full.
  let memo = new Map<string, Map<string, Best>>();
  const onWay = new Set<string>();
  const solve = (node: string): Map<string, Best> => {
    const done = memo.get(node);
    if (done) return done;
    const res = new Map<string, Best>();
    onWay.add(node);
    for (const l of boardAt.get(node) ?? []) {
      const key = `lift:${liftKey(l)}`;
      const to: Destination = { kind: 'lift', names: [l.name!], statusIds: l.statusId ? [l.statusId] : [] };
      res.set(key, { lengthM: 0, edge: null, rest: null, key, to, end: node });
    }
    const next = out.get(node) ?? [];
    let onward = false;
    for (const e of next) {
      if (onWay.has(e.to)) continue;
      for (const [k, b] of solve(e.to)) {
        onward = true;
        const lengthM = b.lengthM + e.lengthM;
        const cur = res.get(k);
        if (!cur || lengthM > cur.lengthM) res.set(k, { ...b, lengthM, edge: e, rest: b });
      }
    }
    if (!onward && !next.some((e) => e.kind === 'piste') && !boardAt.has(node)) {
      const n = byId.get(node);
      const to = n && valleyEnd(n);
      if (to) {
        const key = `valley:${to.kind === 'valley' ? to.name : ''}`;
        res.set(key, { lengthM: 0, edge: null, rest: null, key, to, end: node });
      }
    }
    onWay.delete(node);
    memo.set(node, res);
    return res;
  };

  const legId = (l: { ref?: string; name?: string }) => l.ref ?? l.name ?? '';
  const merge = (a: RawLeg, b: RawLeg): RawLeg => ({ ...a, lengthM: a.lengthM + b.lengthM, to: b.to });

  // Cut a way into legs, one per piste, folding in what you only pass on the way.
  const toLegs = (edges: GEdge[], area: AreaKey): RawLeg[] => {
    let legs: RawLeg[] = [];
    let carry = 0;
    for (const e of edges) {
      const last = legs.at(-1);
      if (e.kind !== 'piste') {
        if (last) {
          last.lengthM += e.lengthM;
          last.to = e.to;
        } else carry += e.lengthM;
        continue;
      }
      if (last && legId(last) === legId(e)) {
        last.lengthM += e.lengthM;
        last.to = e.to;
        continue;
      }
      legs.push({
        id: legId(e),
        ref: e.ref,
        name: e.name,
        difficulty: e.difficulty,
        statusIds: pisteStatusIds(e.ref, byId.get(e.from)?.area ?? area),
        edgeId: e.id,
        lengthM: e.lengthM + carry,
        dropM: 0,
        from: e.from,
        to: e.to,
      });
      carry = 0;
    }
    for (let changed = true; changed && legs.length > 1;) {
      changed = false;
      for (let i = 0; i < legs.length; i++) {
        const [prev, l, next] = [legs[i - 1], legs[i], legs[i + 1]];
        // A, x, A: a detour onto x and back is just A.
        if (prev && next && legId(prev) === legId(next) && l.lengthM < DETOUR_M) {
          legs.splice(i - 1, 3, merge(merge(prev, l), next));
          changed = true;
          break;
        }
        if (prev && legId(prev) === legId(l)) {
          legs.splice(i - 1, 2, merge(prev, l));
          changed = true;
          break;
        }
        if (l.lengthM < (l.ref ? TOUCH_M : UNNAMED_M)) {
          if (prev) legs.splice(i - 1, 2, merge(prev, l));
          else legs.splice(i, 2, { ...next, lengthM: l.lengthM + next.lengthM, from: l.from });
          changed = true;
          break;
        }
      }
    }
    legs = legs.map((l) => {
      const a = ele(l.from);
      const b = ele(l.to);
      return { ...l, lengthM: Math.round(l.lengthM), dropM: a != null && b != null ? Math.round(a - b) : 0 };
    });
    return legs;
  };

  const descentsFrom = (lift: GEdge, area: AreaKey): Descent[] => {
    const found: (Descent & { end: string; id: string })[] = [];
    memo = new Map();
    for (const b of solve(lift.to).values()) {
      const edges: GEdge[] = [];
      for (let x: Best | null = b; x?.edge; x = x.rest) edges.push(x.edge);
      const legs = toLegs(edges, area);
      const lengthM = legs.reduce((s, l) => s + l.lengthM, 0);
      const dropM = legs.reduce((s, l) => s + l.dropM, 0);
      if (!legs.length || lengthM < MIN_DESCENT_M || dropM < MIN_DROP_M) continue;
      const strip = ({ id: _i, from: _f, to: _t, ...l }: RawLeg): Leg => l;
      // A copy: the destination is shared through the memo with other lifts, and twins below add to it.
      const to: Destination =
        b.to.kind === 'lift' ? { ...b.to, names: [...b.to.names], statusIds: [...b.to.statusIds] } : { ...b.to };
      found.push({
        legs: legs.map(strip),
        lengthM,
        dropM,
        to,
        edgeIds: edges.map((e) => e.id),
        end: b.end,
        id: legs.map((l) => l.id).join('>'),
      });
    }
    found.sort((a, b) => b.lengthM - a.lengthM);
    // The same pistes to two stations side by side (or a station and the valley next to it), perhaps with a short
    // last stretch more: one descent, to both.
    const kept: typeof found = [];
    for (const d of found) {
      const twin = kept.find(
        (k) =>
          (k.id === d.id || k.id.startsWith(`${d.id}>`)) &&
          haversineM(byId.get(k.end)!, byId.get(d.end)!) <= SAME_END_M,
      );
      if (!twin) {
        kept.push(d);
        continue;
      }
      if (twin.to.kind === 'valley' && d.to.kind === 'lift') twin.to = d.to;
      else if (twin.to.kind === 'lift' && d.to.kind === 'lift') {
        const t = twin.to;
        for (const n of d.to.names) if (!t.names.includes(n)) t.names.push(n);
        for (const s of d.to.statusIds) if (!t.statusIds.includes(s)) t.statusIds.push(s);
      }
    }
    return kept.map(({ end: _e, id: _i, ...d }) => d);
  };

  const rows = new Map<string, LiftRow>();
  for (const l of lifts) {
    const from = byId.get(l.from);
    if (!l.name || !from?.area) continue;
    const key = liftKey(l);
    const row: LiftRow = {
      key,
      name: l.name,
      statusId: l.statusId,
      liftType: l.liftType,
      occupancy: l.occupancy,
      area: from.area,
      valleyEle: from.ele,
      topEle: byId.get(l.to)?.ele,
      lengthM: Math.round(l.lengthM),
      edgeId: l.id,
      descents: descentsFrom(l, from.area),
    };
    const prev = rows.get(key);
    // A lift drawn as several pieces (the Angertal conveyor belts): keep the piece with the most to ski.
    if (!prev || row.descents.length > prev.descents.length) rows.set(key, row);
  }
  return [...rows.values()];
}
