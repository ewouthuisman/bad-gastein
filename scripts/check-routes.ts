// Route coverage report, routed exactly the way the app does it (planRoute): from the house to every place,
// and between every two places, with red as the maximum, every lift open and the bus switch off (it is still
// taken where walking would take far too long). Writes docs/route-check.md.
import { readFileSync, writeFileSync } from 'node:fs';
import { fallbackGraphOf, planRoute, walkGraph, type Plan } from '../src/features/nav/plan';
import { StreetRouter } from '../src/features/nav/streets';
import { decodeSkiGraph, decodeWalkGraph } from '../src/features/nav/graphCodec';
import type { BusData } from '../src/features/nav/bus';
import type { Place, SkiGraph } from '../src/features/nav/types';
import type { AppPlace } from '../src/features/map/places';

const base: SkiGraph = decodeSkiGraph(JSON.parse(readFileSync('public/data/ski-graph.json', 'utf8')));
const places = JSON.parse(readFileSync('public/data/places.json', 'utf8')) as Place[];
const bus = JSON.parse(readFileSync('public/data/bus.json', 'utf8')) as BusData;
const streets = new StreetRouter(decodeWalkGraph(JSON.parse(readFileSync('public/data/walk-graph.json', 'utf8'))));
// A Monday morning in our week, so the buses run.
const now = new Date('2027-03-01T10:00:00');
const graph = walkGraph(base, streets);
let fallback: SkiGraph | null = null;
const fallbackGraph = () => (fallback ??= fallbackGraphOf(graph, graph, { useBus: false, bus, now, streets }));

const plan = (from: Place, to: Place): Plan =>
  planRoute({
    from: from.id,
    to: to.id,
    graph,
    fallbackGraph,
    useBus: false,
    hasBus: true,
    places: places as AppPlace[],
    people: [],
    position: null,
    closedStatusIds: new Set(),
    notes: new Map(),
    maxDifficulty: 'intermediate',
    streets,
  });

const lines: string[] = [
  '# Route-check',
  '',
  `Graaf ${base.version}: ${base.nodes.length} knopen, ${base.edges.length} verbindingen.`,
  '',
];

const house = places.find((p) => p.kind === 'house');
if (house) {
  lines.push('## Vanaf het huis (rood, alles open, bus uit)', '');
  for (const p of places) {
    if (p === house) continue;
    const r = plan(house, p);
    lines.push(`- ${p.name}: ${'error' in r ? r.error : `${r.route.minutes} min${r.usesBus ? ', met de bus' : ''}`}`);
  }
}

const failures: string[] = [];
let ok = 0;
for (const a of places) {
  for (const b of places) {
    if (a === b) continue;
    const r = plan(a, b);
    if ('error' in r) failures.push(`- ${a.name} → ${b.name}: ${r.error}`);
    else ok++;
  }
}

lines.push('', `## Plek → plek: ${ok} ok, ${failures.length} mislukt`, '', ...failures.slice(0, 300));
writeFileSync('docs/route-check.md', lines.join('\n') + '\n');
console.log(`ok ${ok}, failed ${failures.length}`);
