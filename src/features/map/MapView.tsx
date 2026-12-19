import { useEffect, useRef, useState } from 'react';
import * as maplibregl from 'maplibre-gl';
import type { GeoJSONSource, Map as MlMap } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { haversineM, type LatLng } from '../../lib/geo';
import type { GEdge, SkiGraph } from '../nav/types';
import type { AppPlace } from './places';
import { HOUSE_CENTER, peopleGeoJson, pisteGeoJson, placesGeoJson, routeGeoJson, type MapPerson } from './layers';

export type MapFilter = 'people' | 'restaurant' | 'apres' | 'lifts';

export interface MapViewProps {
  graph: SkiGraph | null;
  places: AppPlace[];
  people: MapPerson[];
  route?: GEdge[];
  filters?: Set<MapFilter>;
  onSelectPlace?: (id: string) => void;
  onSelectPerson?: (id: string) => void;
  /** A piste or lift tapped on the map, by edge id. */
  onSelectEdge?: (id: string) => void;
  /**
   * Navigation: an arrow for you, pointing where you are heading. With `compass` the bearing is where the phone
   * points, shown with a beam.
   */
  me?: { lat: number; lng: number; bearing: number; compass?: boolean } | null;
  /** Keep the map on `me`, turned to its heading and tilted, instead of on the whole route. */
  follow?: boolean;
  /** The user moved the map by hand while following. */
  onFollowBreak?: () => void;
  /** Leave out the map's own buttons (zoom, locate). */
  bare?: boolean;
}

maplibregl.setWorkerUrl(new URL('maplibre/maplibre-gl-worker.mjs', document.baseURI).href);

const STYLE = 'https://tiles.openfreemap.org/styles/liberty';
const ALL: Set<MapFilter> = new Set(['people', 'restaurant', 'apres', 'lifts']);
/**
 * How far the start or end of the route must move before the map fits it again. The route is worked out anew on
 * every GPS fix (its start is then the raw position, which drifts) and every minute with the bus on; fitting each
 * time would snap back anyone panning the map.
 */
const REFIT_M = 200;

function endpoints(route: GEdge[]): { start: LatLng; end: LatLng } | null {
  const first = route[0]?.geometry[0];
  const lastEdge = route[route.length - 1]?.geometry;
  const last = lastEdge?.[lastEdge.length - 1];
  if (!first || !last) return null;
  return { start: { lat: first[0], lng: first[1] }, end: { lat: last[0], lng: last[1] } };
}

function webglAvailable(): boolean {
  try {
    const c = document.createElement('canvas');
    return typeof WebGLRenderingContext !== 'undefined' && !!(c.getContext('webgl2') || c.getContext('webgl'));
  } catch {
    return false;
  }
}

export function MapView({
  graph,
  places,
  people,
  route,
  filters = ALL,
  onSelectPlace,
  onSelectPerson,
  onSelectEdge,
  me,
  follow = false,
  onFollowBreak,
  bare,
}: MapViewProps) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<MlMap | null>(null);
  const [ready, setReady] = useState(false);
  const [supported] = useState(webglAvailable);
  const fitted = useRef<{ start: LatLng; end: LatLng } | null>(null);
  const handlers = useRef({ onSelectPlace, onSelectPerson, onSelectEdge, onFollowBreak });
  handlers.current = { onSelectPlace, onSelectPerson, onSelectEdge, onFollowBreak };
  const marker = useRef<maplibregl.Marker | null>(null);
  const lastAt = useRef<{ lat: number; lng: number; follow: boolean } | null>(null);
  const following = follow && !!me;

  useEffect(() => {
    if (!supported || !el.current) return;
    const m = new maplibregl.Map({
      container: el.current,
      style: STYLE,
      center: HOUSE_CENTER,
      zoom: 12,
      attributionControl: { compact: true },
    });
    if (!bare) {
      m.addControl(new maplibregl.NavigationControl({ showCompass: true }), 'bottom-right');
      m.addControl(
        new maplibregl.GeolocateControl({ positionOptions: { enableHighAccuracy: true }, trackUserLocation: true }),
        'bottom-right',
      );
    }
    // A drag or pinch by hand (not our own easeTo) ends following.
    for (const ev of ['dragstart', 'zoomstart', 'rotatestart', 'pitchstart'] as const) {
      m.on(ev, (e: { originalEvent?: Event }) => {
        if (e.originalEvent) handlers.current.onFollowBreak?.();
      });
    }
    m.on('load', () => {
      const empty = { type: 'FeatureCollection', features: [] } as GeoJSON.FeatureCollection;
      for (const id of ['pistes', 'lifts', 'route', 'places', 'people'])
        m.addSource(id, { type: 'geojson', data: empty });
      m.addLayer({
        id: 'pistes',
        type: 'line',
        source: 'pistes',
        paint: {
          'line-color': ['get', 'color'],
          'line-width': ['interpolate', ['linear'], ['zoom'], 11, 1.5, 15, 4],
          'line-opacity': 0.85,
        },
      });
      // Piste numbers, only once zoomed in: small, in the piste's colour, along the line.
      m.addLayer({
        id: 'piste-labels',
        type: 'symbol',
        source: 'pistes',
        minzoom: 14,
        filter: ['!=', ['get', 'ref'], ''],
        layout: {
          'symbol-placement': 'line',
          'symbol-spacing': 250,
          'text-field': ['get', 'ref'],
          'text-size': ['interpolate', ['linear'], ['zoom'], 14, 10, 17, 13],
          'text-font': ['Noto Sans Bold'],
          'text-rotation-alignment': 'viewport',
          'text-keep-upright': true,
          'text-padding': 8,
        },
        paint: {
          'text-color': ['get', 'color'],
          'text-halo-color': '#fff',
          'text-halo-width': 1.6,
          'text-opacity': ['interpolate', ['linear'], ['zoom'], 14, 0.6, 15.5, 0.9],
        },
      });
      m.addLayer({
        id: 'lifts',
        type: 'line',
        source: 'lifts',
        paint: { 'line-color': '#111', 'line-width': 2, 'line-dasharray': [2, 1] },
      });
      // Wide, invisible copies of the pistes and lifts, so a finger can hit the thin lines.
      for (const id of ['pistes', 'lifts']) {
        m.addLayer({ id: `${id}-hit`, type: 'line', source: id, paint: { 'line-width': 18, 'line-opacity': 0 } });
      }
      m.addLayer({
        id: 'route',
        type: 'line',
        source: 'route',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': ['match', ['get', 'kind'], 'bus', '#4aa3ff', '#ffb547'],
          'line-width': 7,
          'line-opacity': 0.9,
        },
      });
      m.addLayer({
        id: 'places',
        type: 'circle',
        source: 'places',
        paint: {
          'circle-radius': 7,
          'circle-color': ['get', 'color'],
          'circle-stroke-width': 2,
          'circle-stroke-color': '#fff',
        },
      });
      m.addLayer({
        id: 'place-labels',
        type: 'symbol',
        source: 'places',
        minzoom: 13,
        layout: {
          'text-field': ['get', 'name'],
          'text-size': 12,
          'text-offset': [0, 1.2],
          'text-anchor': 'top',
          'text-font': ['Noto Sans Regular'],
        },
        paint: { 'text-color': '#111', 'text-halo-color': '#fff', 'text-halo-width': 1.5 },
      });
      m.addLayer({
        id: 'people',
        type: 'circle',
        source: 'people',
        paint: {
          'circle-radius': 14,
          'circle-color': ['get', 'color'],
          'circle-opacity': ['get', 'opacity'],
          'circle-stroke-width': 3,
          'circle-stroke-color': '#fff',
          'circle-stroke-opacity': ['get', 'opacity'],
        },
      });
      m.addLayer({
        id: 'people-labels',
        type: 'symbol',
        source: 'people',
        layout: {
          'text-field': ['get', 'initials'],
          'text-size': 12,
          'text-font': ['Noto Sans Bold'],
          'text-allow-overlap': true,
        },
        paint: { 'text-color': '#111' },
      });
      // One tap selects one thing: a person over a place over a lift over a piste.
      const tappable = ['people', 'places', 'lifts-hit', 'pistes-hit'];
      m.on('click', (e) => {
        const present = tappable.filter((l) => m.getLayer(l));
        const hits = m.queryRenderedFeatures(e.point, { layers: present });
        for (const layer of tappable) {
          const id = hits.find((f) => f.layer.id === layer)?.properties?.id;
          if (!id) continue;
          if (layer === 'people') handlers.current.onSelectPerson?.(id);
          else if (layer === 'places') handlers.current.onSelectPlace?.(id);
          else handlers.current.onSelectEdge?.(id);
          return;
        }
      });
      for (const layer of tappable) {
        m.on('mouseenter', layer, () => {
          const h = handlers.current;
          if (layer.endsWith('-hit') ? h.onSelectEdge : layer === 'people' ? h.onSelectPerson : h.onSelectPlace)
            m.getCanvas().style.cursor = 'pointer';
        });
        m.on('mouseleave', layer, () => (m.getCanvas().style.cursor = ''));
      }
      setReady(true);
    });
    map.current = m;
    return () => {
      m.remove();
      map.current = null;
    };
    // The map is built once; `bare` only matters for that first build.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [supported]);

  useEffect(() => {
    const m = map.current;
    if (!ready || !m) return;
    if (!me) {
      marker.current?.remove();
      marker.current = null;
      return;
    }
    if (!marker.current) {
      const dot = document.createElement('div');
      dot.className = 'nav-me';
      dot.innerHTML =
        '<svg viewBox="0 0 80 80" width="80" height="80" aria-hidden="true">' +
        '<defs><radialGradient id="nav-beam" cx="40" cy="40" r="40" gradientUnits="userSpaceOnUse">' +
        '<stop offset="0.3" stop-color="#1a73e8" stop-opacity="0.55"/><stop offset="1" stop-color="#1a73e8" stop-opacity="0"/>' +
        '</radialGradient></defs>' +
        '<path class="nav-me-beam" d="M40 40 L24 2 A40 40 0 0 1 56 2 Z" fill="url(#nav-beam)"/>' +
        '<circle cx="40" cy="40" r="17" fill="#fff"/><path d="M40 27 L50 51 L40 45 L30 51 Z" fill="#1a73e8"/></svg>';
      marker.current = new maplibregl.Marker({ element: dot, rotationAlignment: 'map', pitchAlignment: 'map' })
        .setLngLat([me.lng, me.lat])
        .addTo(m);
    }
    marker.current.setLngLat([me.lng, me.lat]).setRotation(me.bearing);
    marker.current.getElement().classList.toggle('compass', !!me.compass);
    // Only the phone turned: a short, even turn, as the compass sends many small ones.
    const prev = lastAt.current;
    const turnedOnly = !!prev && prev.follow === follow && prev.lat === me.lat && prev.lng === me.lng;
    lastAt.current = { lat: me.lat, lng: me.lng, follow };
    if (follow)
      m.easeTo({
        center: [me.lng, me.lat],
        bearing: me.bearing,
        zoom: Math.max(m.getZoom(), 16),
        pitch: 50,
        duration: turnedOnly ? 200 : 900,
        // Leave `easing` out rather than undefined: maplibre copies the key over its default and then calls it
        // ("this._easeOptions.easing is not a function").
        ...(turnedOnly ? { easing: (t: number) => t } : {}),
        offset: [0, 90],
      });
    // Only a new position, heading or follow mode moves the marker, not a new `me` object with the same values.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, me?.lat, me?.lng, me?.bearing, me?.compass, follow]);

  useEffect(
    () => () => {
      marker.current?.remove();
      marker.current = null;
    },
    [],
  );

  useEffect(() => {
    const m = map.current;
    if (!ready || !m || !graph) return;
    const { pistes, lifts } = pisteGeoJson(graph);
    (m.getSource('pistes') as GeoJSONSource).setData(pistes);
    (m.getSource('lifts') as GeoJSONSource).setData(
      filters.has('lifts') ? lifts : { type: 'FeatureCollection', features: [] },
    );
  }, [ready, graph, filters]);

  useEffect(() => {
    const m = map.current;
    if (!ready || !m) return;
    (m.getSource('places') as GeoJSONSource).setData(placesGeoJson(places, filters));
  }, [ready, places, filters]);

  useEffect(() => {
    const m = map.current;
    if (!ready || !m) return;
    (m.getSource('people') as GeoJSONSource).setData(
      filters.has('people') ? peopleGeoJson(people, new Date()) : { type: 'FeatureCollection', features: [] },
    );
  }, [ready, people, filters]);

  useEffect(() => {
    const m = map.current;
    if (!ready || !m) return;
    const data = routeGeoJson(route ?? []);
    (m.getSource('route') as GeoJSONSource).setData(data);
    const ends = endpoints(route ?? []);
    if (!ends) {
      fitted.current = null;
      return;
    }
    // Following you: the map stays on you, not on the whole trip (nor jumps to it when you pan away).
    if (following) {
      fitted.current = ends;
      return;
    }
    // Only fit a new trip: a start or end that moved, not the same trip worked out again.
    const prev = fitted.current;
    if (prev && haversineM(prev.start, ends.start) < REFIT_M && haversineM(prev.end, ends.end) < REFIT_M) return;
    fitted.current = ends;
    const b = new maplibregl.LngLatBounds();
    for (const e of route!) for (const [lat, lng] of e.geometry) b.extend([lng, lat]);
    m.fitBounds(b, { padding: 60, maxZoom: 15 });
  }, [ready, route, following]);

  if (!supported) {
    return <div className="map-fallback muted">De kaart heeft WebGL nodig en werkt niet in deze browser.</div>;
  }
  return <div ref={el} className="map" />;
}
