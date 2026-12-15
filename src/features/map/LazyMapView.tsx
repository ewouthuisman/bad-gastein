import { Suspense } from 'react';
import { lazyNamed } from '../../lib/lazyWithReload';
import type { MapViewProps } from './MapView';

// maplibre-gl is most of the app's JavaScript: load it in its own chunk, so the screen around the map shows first.
const MapViewChunk = lazyNamed(() => import('./MapView'), 'MapView');

export function MapView(props: MapViewProps) {
  return (
    <Suspense fallback={<div className="map map-loading" aria-busy="true" />}>
      <MapViewChunk {...props} />
    </Suspense>
  );
}
