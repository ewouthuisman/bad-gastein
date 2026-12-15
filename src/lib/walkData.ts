import type { WalkGraphData } from '../features/nav/streets';
import { decodeWalkGraph, type WalkGraphFile } from '../features/nav/graphCodec';

// Shipped with the app and precached by the service worker. Without it walks are drawn as straight lines.
let walkPromise: Promise<WalkGraphData | null> | null = null;

export function loadWalkGraph(): Promise<WalkGraphData | null> {
  walkPromise ??= fetch('./data/walk-graph.json')
    .then((r) => (r.ok ? (r.json() as Promise<WalkGraphFile | WalkGraphData>).then(decodeWalkGraph) : null))
    .catch(() => null);
  return walkPromise;
}
