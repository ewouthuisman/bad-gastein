import type { GoogleInfo } from '../features/nav/googleTypes';
import type { Place, SkiGraph } from '../features/nav/types';
import { decodeSkiGraph, type SkiGraphFile } from '../features/nav/graphCodec';

// Shipped with the app and precached by the service worker, so these work offline.
let graphPromise: Promise<SkiGraph> | null = null;
let placesPromise: Promise<Place[]> | null = null;

export function loadGraph(): Promise<SkiGraph> {
  graphPromise ??= fetch('./data/ski-graph.json')
    .then((r) => r.json() as Promise<SkiGraphFile | SkiGraph>)
    .then(decodeSkiGraph);
  return graphPromise;
}

/** Places from the build, with the walking distance from the house (scripts/build-walk-distances.py) filled in. */
export function loadPlaces(): Promise<Place[]> {
  placesPromise ??= Promise.all([
    fetch('./data/places.json').then((r) => r.json() as Promise<Place[]>),
    fetch('./data/walk-from-house.json')
      .then((r): Promise<Record<string, number>> | Record<string, number> => (r.ok ? r.json() : {}))
      .catch((): Record<string, number> => ({})),
  ]).then(([places, walk]) => places.map((p) => (walk[p.id] != null ? { ...p, walkM: walk[p.id] } : p)));
  return placesPromise;
}

let ratingsPromise: Promise<Record<string, GoogleInfo>> | null = null;

/** Google ratings keyed by place id; empty when the file is missing (script not run yet). */
export function loadRatings(): Promise<Record<string, GoogleInfo>> {
  ratingsPromise ??= fetch('./data/place-ratings.json')
    .then((r) => (r.ok ? (r.json() as Promise<Record<string, GoogleInfo>>) : {}))
    .catch(() => ({}));
  return ratingsPromise;
}
