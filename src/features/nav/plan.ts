import { polylineLengthM, type LatLng } from '../../lib/geo';
import { DIFFICULTY_LABELS, type Profile } from '../../lib/types';
import type { MyPosition } from '../location/useLocationSharing';
import type { MapPerson } from '../map/layers';
import type { AppPlace } from '../map/places';
import { AREAS } from './areas';
import { stopNode, withBus, type BusData } from './bus';
import { describeRouteSteps, type StepKind } from './describe';
import { avoidingBus, directWalk, fallbackAccess, withValleyWalks, type Spot } from './fallback';
import { WALK_MPS, withClimbs } from './graph';
import { withWalks } from './walk';
import { withStreets } from './streets';
import { accessPoints, findFallbackRoute, findRoute, type Access, type RouteResult } from './route';
import type { StreetRouter } from './streets';
import type { GEdge, SkiGraph } from './types';

/** The piste network with the walks between the mountains, along the streets, with heights. */
export const walkGraph = (base: SkiGraph, streets: StreetRouter | null) =>
  withClimbs(withStreets(withWalks(base), streets));

/** The same with the bus: its stops, the walks to them and the rides from `now`. */
export const busGraph = (walkable: SkiGraph, bus: BusData, now: Date, streets: StreetRouter | null) =>
  withClimbs(withStreets(withBus(walkable, bus, now), streets));

/**
 * The graph for when no ordinary route exists: every valley station and stop joined on foot, and the bus (when
 * there is one) always in, though with the switch off only where it saves a lot of walking.
 */
export function fallbackGraphOf(
  graph: SkiGraph,
  walkable: SkiGraph,
  o: { useBus: boolean; bus?: BusData | null; now: Date; streets: StreetRouter | null },
) {
  const base = o.useBus || !o.bus ? graph : avoidingBus(busGraph(walkable, o.bus, o.now, o.streets));
  return withClimbs(withValleyWalks(base));
}

export interface PlanInput {
  /** Endpoint values: 'here', 'node:<id>[|<id>…]', 'area:<key>', 'person:<id>', or a place id. */
  from: string;
  to: string;
  graph: SkiGraph;
  /** The graph for when no ordinary route exists (see fallback.ts); built on first use. */
  fallbackGraph: () => SkiGraph;
  /** The "met de bus" switch. */
  useBus: boolean;
  /** Whether there is a bus at all (timetable loaded), for the message when nothing gets there. */
  hasBus?: boolean;
  places: AppPlace[];
  people: MapPerson[];
  position: MyPosition | null;
  closedStatusIds: Set<string>;
  notes: Map<string, string>;
  maxDifficulty: Profile['max_difficulty'];
  streets: StreetRouter | null;
  /** What to call an endpoint value in the route (e.g. the end of a piste), instead of its node's name. */
  names?: Record<string, string>;
}

export type Plan =
  | { error: string }
  | {
      route: { totalM: number; minutes: number };
      /** Everything to draw on the map, the walks along the streets included. */
      drawn: GEdge[];
      usesBus: boolean;
      steps: string[];
      /** The same steps placed along the route, for turn-by-turn navigation. */
      guide: Guide;
      /** Why this is not an ordinary route, when it is not. */
      notes: string[];
      note?: string;
    };

/** One step of the route, and how far along the drawn line (in metres) it starts. */
export interface GuideStep {
  text: string;
  kind: StepKind;
  startM: number;
}

/** The whole route as one line, with the steps placed along it. */
export interface Guide {
  /** [lat, lng] from start to end. */
  line: [number, number][];
  lengthM: number;
  steps: GuideStep[];
}

/**
 * Joins the drawn edges into one line and places each step at the start of its first edge. `at` counts in the
 * route's own edges, which sit in `drawn` after `shift` walks onto the network.
 */
export function buildGuide(
  drawn: GEdge[],
  steps: { text: string; kind: StepKind; at: number }[],
  shift: number,
): Guide {
  const line: [number, number][] = [];
  const offsets: number[] = [];
  let total = 0;
  for (const e of drawn) {
    offsets.push(total);
    const g = e.geometry;
    const last = line[line.length - 1];
    const join = last && g[0] && last[0] === g[0][0] && last[1] === g[0][1] ? g.slice(1) : g;
    if (last && join[0]) total += polylineLengthM([last, join[0]]);
    total += polylineLengthM(join);
    line.push(...join);
  }
  const startOf = (at: number) => (at < 0 ? 0 : (offsets[at + shift] ?? total));
  return { line, lengthM: total, steps: steps.map((s) => ({ text: s.text, kind: s.kind, startM: startOf(s.at) })) };
}

const FAR_FROM_PISTE_M = 400;

/**
 * Where an endpoint is: the access points onto the piste network (none for a place in the village), the actual
 * spot, and what to call it.
 */
type Resolved = { points: Access[]; spot: Spot; name: string; note?: string } | { error: string };

/** Endpoint values: 'here', 'node:<id>', 'person:<id>', or a place id. */
function resolve(value: string, p: Pick<PlanInput, 'graph' | 'places' | 'people' | 'position' | 'names'>): Resolved {
  if (value === 'here') {
    if (!p.position) return { error: 'Je locatie is nog onbekend. Kies een startpunt of deel je locatie.' };
    const points = accessPoints(p.graph, p.position.lat, p.position.lng);
    const spot = { lat: p.position.lat, lng: p.position.lng };
    const name = 'je locatie';
    return points[0].walkM > FAR_FROM_PISTE_M
      ? {
          points,
          spot,
          name,
          note: `Je bent ${Math.round(points[0].walkM)} m van de piste; de route begint bij het dichtstbijzijnde punt.`,
        }
      : { points, spot, name };
  }
  if (value.startsWith('node:')) {
    // Several ids when one lift is drawn as more than one node (e.g. the conveyor belts).
    const points = value
      .slice(5)
      .split('|')
      .flatMap((id) =>
        // Standing at a stop you can board there, or walk off from it.
        id.startsWith(stopNode(''))
          ? [
              { nodeId: id, walkM: 0 },
              { nodeId: `off:${id.slice(4)}`, walkM: 0 },
            ]
          : [{ nodeId: id, walkM: 0 }],
      );
    const node = p.graph.nodes.find((n) => n.id === points[0]?.nodeId);
    if (!node) return { error: 'Die plek bestaat niet meer.' };
    return {
      points,
      spot: node,
      name: p.names?.[value] ?? node.label?.replace(/ \((dal|berg)\)$/, '').replace(/^Halte /, 'halte ') ?? 'de lift',
    };
  }
  if (value.startsWith('area:')) {
    // A whole mountain: its valley station.
    const area = AREAS.find((a) => a.key === value.slice(5));
    const station = p.graph.nodes.filter((n) => area && n.area === area.key && n.label === `${area.anchorLift} (dal)`);
    return station.length
      ? {
          points: station.map((n) => ({ nodeId: n.id, walkM: 0 })),
          spot: station[0],
          name: `dalstation ${area!.anchorLift}`,
        }
      : { error: 'Van die berg is geen dalstation bekend.' };
  }
  if (value.startsWith('person:')) {
    const person = p.people.find((x) => x.id === value.slice(7));
    if (!person || person.lat == null || person.lng == null)
      return { error: 'Van die persoon is geen locatie bekend.' };
    return {
      points: accessPoints(p.graph, person.lat, person.lng),
      spot: { lat: person.lat, lng: person.lng },
      name: person.name,
    };
  }
  const place = p.places.find((x) => x.id === value);
  if (!place) return { error: 'Kies een bestemming.' };
  const spot = { lat: place.lat, lng: place.lng, ele: place.ele };
  const name = place.kind === 'house' ? 'het huis' : place.name;
  // In the village: no piste points, the way there is a walk or the bus.
  if (!place.nodeId) return { points: [], spot, name };
  // Every piste point beside the place counts: the nearest one may sit on a piste that only goes the wrong way.
  return { points: accessPoints(p.graph, place.lat, place.lng), spot, name };
}

/** Why there is no way, even with any walk or bus ride through the valley. */
function failure(r: RouteResult & { ok: false }, hasBus?: boolean): string {
  if (r.reason === 'closed') {
    const lifts = r.closedLifts ?? [];
    return lifts.length
      ? `Nu niet bereikbaar: ${lifts.join(' en ')} ${lifts.length > 1 ? 'zijn' : 'is'} dicht.`
      : 'Nu niet bereikbaar: er is een lift of piste dicht op de weg.';
  }
  if (r.reason === 'difficulty') {
    const needs = r.needs ? DIFFICULTY_LABELS[r.needs as Profile['max_difficulty']] : null;
    return needs
      ? `Geen route op dit niveau — wel op ${needs.toLowerCase()}. Of neem een lift naar beneden.`
      : 'Geen route op dit niveau — probeer een hoger niveau of neem een lift naar beneden.';
  }
  return hasBus ? 'Geen route over de piste, lopend of met de bus.' : 'Geen route over de piste of lopend.';
}

/**
 * The route between two endpoints, as the route sheet on the map shows it. When the pistes alone do not lead there (another
 * valley, a place in the village, a closed lift with a way round through the valley) the fallback walks or
 * takes the bus as far as needed, over open lifts and pistes within the level only. Without any such way it
 * says why: which lift is closed, or which level it would take.
 */
export function planRoute(p: PlanInput): Plan {
  const { from, to, graph, places, useBus } = p;
  const a = resolve(from, p);
  if ('error' in a) return { error: a.error };
  const b = resolve(to, p);
  if ('error' in b) return { error: b.error };
  const opts = { maxDifficulty: p.maxDifficulty, closedStatusIds: p.closedStatusIds };
  const destination = places.find((x) => x.id === to);
  const straight = (x: LatLng, y: LatLng): [number, number][] => [
    [x.lat, x.lng],
    [y.lat, y.lng],
  ];
  const streetPath = (x?: LatLng, y?: LatLng) => (x && y ? (p.streets?.path(x, y) ?? null) : null);

  let r: RouteResult | null = a.points.length && b.points.length ? findRoute(graph, a.points, b.points, opts) : null;
  let g = graph;
  const notes: string[] = [];
  if (!r?.ok) {
    // No ordinary route: still only open lifts and pistes within the level, but with any walk or bus ride
    // through the valley to reach them.
    g = p.fallbackGraph();
    const fb = findFallbackRoute(
      g,
      fallbackAccess(g, a.spot, a.points, 'from'),
      fallbackAccess(g, b.spot, b.points, 'to'),
      opts,
    );
    const direct = directWalk(g, a.spot, b.spot);
    if (direct && (!fb.ok || !fb.edges.length || direct.costS < (fb.costS ?? Infinity))) {
      // Simply walk there, through the village.
      const street = streetPath(a.spot, b.spot);
      const walkM = Math.round(street?.lengthM ?? direct.walkM);
      const minutes = Math.round((direct.seconds * walkM) / direct.walkM / 60);
      const drawn: GEdge[] = [
        {
          id: 'S:direct',
          from: 'S:direct',
          to: 'S:direct',
          kind: 'link',
          lengthM: walkM,
          geometry: street?.geometry ?? straight(a.spot, b.spot),
        },
      ];
      const walkStep = {
        text: `Loop ongeveer ${Math.round(walkM / 10) * 10} m naar ${b.name}`,
        kind: 'walk' as const,
        at: 0,
      };
      const steps = walkM < 30 ? [] : [walkStep.text];
      const guide = buildGuide(drawn, walkM < 30 ? [] : [walkStep], 0);
      return { route: { totalM: walkM, minutes }, drawn, usesBus: false, steps, guide, notes: [], note: a.note };
    }
    if (!fb.ok) return { error: failure(fb, p.hasBus) };
    r = fb;
    if (!useBus && fb.edges.some((e) => e.busRole === 'board'))
      notes.push('Lopen duurt hier te lang, daarom gaat deze route met de bus.');
  }
  // Long valley walks of the fallback follow the streets where they lead.
  let extraM = 0;
  const edges = r.edges.map((e) => {
    if (!e.id.startsWith('F:') || e.lengthM < 60) return e;
    const [[aLat, aLng], [bLat, bLng]] = e.geometry;
    const street = streetPath({ lat: aLat, lng: aLng }, { lat: bLat, lng: bLng });
    if (!street) return e;
    extraM += street.lengthM - e.lengthM;
    return { ...e, lengthM: street.lengthM, geometry: street.geometry };
  });
  // The walk from the actual spot onto the network and off it again, along the streets where they lead.
  const byId = new Map(g.nodes.map((n) => [n.id, n]));
  const startNode = byId.get(edges[0]?.from ?? '');
  const endNode = byId.get(edges[edges.length - 1]?.to ?? '');
  const streetWalk = (x?: LatLng, y?: LatLng, straightM = 0) => (straightM >= 30 ? streetPath(x, y) : null);
  const startWalk = streetWalk(a.spot, startNode, r.startWalkM);
  const endWalk = streetWalk(endNode, b.spot, r.endWalkM);
  const startWalkM = startWalk ? Math.round(startWalk.lengthM) : r.startWalkM;
  const endWalkM = endWalk ? Math.round(endWalk.lengthM) : r.endWalkM;
  extraM += startWalkM - r.startWalkM + (endWalkM - r.endWalkM);
  const walkEdge = (id: string, w: { lengthM: number; geometry: [number, number][] }): GEdge => ({
    id,
    from: id,
    to: id,
    kind: 'link',
    lengthM: w.lengthM,
    geometry: w.geometry,
  });
  const drawn = [
    ...(startWalk ? [walkEdge('S:start', startWalk)] : []),
    ...edges,
    ...(endWalk ? [walkEdge('S:end', endWalk)] : []),
  ];
  const route = { totalM: Math.round(r.totalM + extraM), minutes: Math.round(r.minutes + extraM / WALK_MPS / 60) };
  const usesBus = edges.some((x) => x.kind === 'bus');
  const routeSteps = describeRouteSteps(edges, {
    graph: g,
    destination,
    destinationName: b.name,
    notes: p.notes,
    startWalkM,
    endWalkM,
  });
  const guide = buildGuide(drawn, routeSteps, startWalk ? 1 : 0);
  return { route, drawn, usesBus, steps: routeSteps.map((s) => s.text), guide, notes, note: a.note };
}
