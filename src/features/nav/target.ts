import type { GEdge, GNode, SkiGraph } from './types';

export type End = 'berg' | 'dal';

/** A lift or piste picked on the map or in the status list, with its top and bottom as NavPanel endpoint values. */
export interface NavTarget {
  kind: 'lift' | 'piste';
  title: string;
  statusId?: string;
  ends: Record<End, { value: string; label: string; name: string }>;
}

const pisteTitle = (e: GEdge) =>
  e.ref ? `Piste ${e.ref}${e.name ? ` ${e.name}` : ''}` : e.name ? `Piste ${e.name}` : 'Piste';

function build(graph: SkiGraph, edges: GEdge[]): NavTarget | null {
  const first = edges[0];
  if (!first) return null;
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  const ids = [...new Set(edges.flatMap((e) => [e.from, e.to]))];
  const nodes = ids.map((id) => byId.get(id)).filter((n): n is GNode => !!n);
  if (!nodes.length) return null;
  let top: GNode;
  let bottom: GNode;
  if (nodes.every((n) => n.ele != null)) {
    top = nodes.reduce((a, b) => (b.ele! > a.ele! ? b : a));
    bottom = nodes.reduce((a, b) => (b.ele! < a.ele! ? b : a));
  } else {
    // Without heights: a lift goes up, a piste goes down.
    const [up, down] = first.kind === 'lift' ? [first.to, first.from] : [first.from, first.to];
    top = byId.get(up) ?? nodes[0];
    bottom = byId.get(down) ?? nodes[0];
  }
  // A lift station is listed by its name in NavPanel (every node with that name, as one value).
  const valueOf = (n: GNode) =>
    n.label
      ? `node:${graph.nodes
          .filter((x) => x.label === n.label && x.area === n.area)
          .map((x) => x.id)
          .join('|')}`
      : `node:${n.id}`;
  if (first.kind === 'lift') {
    const name = first.name ?? 'de lift';
    return {
      kind: 'lift',
      title: name,
      statusId: first.statusId,
      ends: {
        berg: { value: valueOf(top), label: `${name} (berg)`, name: `bergstation ${name}` },
        dal: { value: valueOf(bottom), label: `${name} (dal)`, name: `dalstation ${name}` },
      },
    };
  }
  const title = pisteTitle(first);
  const short = title.replace(/^Piste/, 'piste');
  return {
    kind: 'piste',
    title,
    statusId: first.statusId,
    ends: {
      berg: { value: `node:${top.id}`, label: `${title}: begin (berg)`, name: `het begin van ${short}` },
      dal: { value: `node:${bottom.id}`, label: `${title}: einde (dal)`, name: `het einde van ${short}` },
    },
  };
}

const areaOf = (graph: SkiGraph, e: GEdge) => graph.nodes.find((n) => n.id === e.from)?.area;

/**
 * The lift or piste an edge on the map belongs to: every edge with the same status id (or the same OSM way) on
 * that mountain. Two-way pistes are drawn once, under the id without the trailing "r".
 */
export function targetForEdge(graph: SkiGraph, edgeId: string): NavTarget | null {
  const e = graph.edges.find((x) => x.id === edgeId || x.id === `${edgeId}r`);
  if (!e || (e.kind !== 'lift' && e.kind !== 'piste')) return null;
  const area = areaOf(graph, e);
  const same = (x: GEdge) =>
    x.kind === e.kind &&
    (e.statusId
      ? x.statusId === e.statusId
      : e.osmId
        ? x.osmId === e.osmId
        : x.id.replace(/r$/, '') === e.id.replace(/r$/, '')) &&
    areaOf(graph, x) === area;
  return build(graph, graph.edges.filter(same));
}

/**
 * The lift or piste behind a row of the lift status list, on the mountain where most of it lies. Row ids carry a
 * "lift:" or "piste:" prefix that the graph's status ids do not.
 */
export function targetForStatus(graph: SkiGraph, rowId: string): NavTarget | null {
  const statusId = rowId.replace(/^(lift|piste):/, '');
  const edges = graph.edges.filter((x) => x.statusId === statusId && (x.kind === 'lift' || x.kind === 'piste'));
  if (!edges.length) return null;
  const count = new Map<string | undefined, number>();
  for (const x of edges) {
    const a = areaOf(graph, x);
    count.set(a, (count.get(a) ?? 0) + 1);
  }
  const area = [...count.entries()].sort((a, b) => b[1] - a[1])[0][0];
  return build(
    graph,
    edges.filter((x) => areaOf(graph, x) === area),
  );
}

/** Link to the map with the route to one end of a lift or piste. */
export function targetHref(t: NavTarget, end: End): string {
  const q = new URLSearchParams({ to: t.ends[end].value, label: t.ends[end].label, naam: t.ends[end].name });
  return `/kaart?${q}`;
}
