// Adds the height (ele, metres) to every point of the piste network, every place and every bus stop, from
// the public AWS terrain tiles. Walking times use it: climbing to a hut takes longer than the flat distance says.
// Both build scripts already do this; run it on its own to add or refresh the heights without rebuilding:
// npx tsx scripts/add-elevation.ts
import { readFileSync, writeFileSync } from 'node:fs';
import { addElevation } from './lib/elevation';
import { decodeSkiGraph, encodeSkiGraph } from '../src/features/nav/graphCodec';

type Point = { lat: number; lng: number; ele?: number };

const graph = decodeSkiGraph(JSON.parse(readFileSync('public/data/ski-graph.json', 'utf8')));
const places = JSON.parse(readFileSync('public/data/places.json', 'utf8')) as Point[];
const bus = JSON.parse(readFileSync('public/data/bus.json', 'utf8')) as { stops: Point[] };
await addElevation(graph.nodes);
await addElevation(places);
await addElevation(bus.stops);
// Keep each file's own layout so the diff stays readable.
writeFileSync('public/data/ski-graph.json', JSON.stringify(encodeSkiGraph(graph)));
writeFileSync('public/data/places.json', JSON.stringify(places, null, 1));
writeFileSync('public/data/bus.json', JSON.stringify(bus));
const eles = graph.nodes.map((n) => n.ele!);
console.log(
  `nodes ${graph.nodes.length} (${Math.min(...eles)}–${Math.max(...eles)} m), places ${places.length}, stops ${bus.stops.length}`,
);
