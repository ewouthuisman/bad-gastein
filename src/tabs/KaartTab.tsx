import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { MapView } from '../features/map/LazyMapView';
import type { MapFilter } from '../features/map/MapView';
import { usePlaces } from '../features/map/places';
import { usePeople } from '../features/location/usePeople';
import { useMyLocation } from '../features/location/LocationProvider';
import { formatAgo, locationFreshness } from '../features/location/freshness';
import { supabase } from '../lib/supabase';
import { useAuth } from '../auth/AuthProvider';
import type { GEdge } from '../features/nav/types';
import { PlaceDetails } from '../features/map/PlaceDetails';
import { useNavData } from '../features/nav/useNavData';
import { NavSheet } from '../features/nav/NavSheet';
import { EndChooser } from '../features/nav/EndChooser';
import { endpointByName } from '../features/nav/lookup';
import { targetForEdge, targetHref, type End, type NavTarget } from '../features/nav/target';

const FILTERS: { key: MapFilter; label: string }[] = [
  { key: 'people', label: 'Mensen' },
  { key: 'restaurant', label: 'Restaurants' },
  { key: 'apres', label: 'Après' },
  { key: 'lifts', label: 'Liften' },
];

export function KaartTab() {
  const [params, setParams] = useSearchParams();
  const { session } = useAuth();
  const { shareNow } = useMyLocation();
  const places = usePlaces();
  const people = usePeople();
  const { graph, notes, status: statusRows } = useNavData();
  const [filters, setFilters] = useState<Set<MapFilter>>(new Set(['people', 'restaurant', 'apres', 'lifts']));
  const [placeId, setPlaceId] = useState<string | null>(null);
  const [personId, setPersonId] = useState<string | null>(null);
  const [target, setTarget] = useState<NavTarget | null>(null);
  const [route, setRoute] = useState<GEdge[]>([]);
  const [pingState, setPingState] = useState<string | null>(null);
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 30_000);
    // Opened from a "waar ben je?" notification: share straight away.
    if (window.location.hash.includes('share=1')) void shareNow();
    return () => clearInterval(t);
  }, [shareNow]);

  // Navigation: a link with a destination (from a lift, piste, place, person or Soipie) opens the route sheet.
  const named = (key: string) => {
    const name = params.get(key);
    return name ? endpointByName(name, places) : undefined;
  };
  const to =
    params.get('to') ?? named('naar') ?? (params.get('toPerson') ? `person:${params.get('toPerson')}` : undefined);
  const from = named('van');
  const navOpen = !!(to || from);
  const onRoute = useCallback((edges: GEdge[]) => setRoute(edges), []);
  const closeNav = useCallback(() => {
    setRoute([]);
    setParams({}, { replace: true });
  }, [setParams]);
  const routeTo = (search: string) => {
    setPlaceId(null);
    setPersonId(null);
    setTarget(null);
    setParams(new URLSearchParams(search));
  };
  const status = (t: NavTarget) => (t.statusId ? statusRows.find((r) => r.id === t.statusId)?.is_open : undefined);
  const pickEnd = (t: NavTarget, end: End) => routeTo(targetHref(t, end).split('?')[1]);

  const place = places.find((p) => p.id === placeId);
  const person = people.find((p) => p.id === personId);
  const others = useMemo(() => people.filter((p) => p.id !== session?.user.id), [people, session]);

  function toggle(f: MapFilter) {
    const next = new Set(filters);
    if (next.has(f)) next.delete(f);
    else next.add(f);
    setFilters(next);
  }

  async function ping(targetUserId: string) {
    setPingState('Versturen…');
    const { data, error: err } = await supabase.functions.invoke('ping-user', { body: { targetUserId } });
    if (err) setPingState('Kon geen melding sturen (misschien vroeg je het net al).');
    else if (!data?.sent) setPingState('Die persoon heeft meldingen nog niet aangezet.');
    else setPingState('Gevraagd! Je ziet de locatie zodra die persoon de app opent.');
  }

  return (
    <section className="page full">
      <h1 className="visually-hidden">Kaart</h1>
      <MapView
        graph={graph}
        places={places}
        people={people}
        filters={filters}
        route={navOpen ? route : undefined}
        onSelectPlace={(id) => {
          setPersonId(null);
          setTarget(null);
          setPlaceId(id);
        }}
        onSelectPerson={(id) => {
          setPlaceId(null);
          setTarget(null);
          setPingState(null);
          setPersonId(id);
        }}
        onSelectEdge={(id) => {
          const t = graph && targetForEdge(graph, id);
          if (!t) return;
          setPlaceId(null);
          setPersonId(null);
          setTarget(t);
        }}
      />
      <div className="map-top">
        <div className="row">
          {FILTERS.map((f) => (
            <button
              key={f.key}
              type="button"
              className={`chip ${filters.has(f.key) ? 'on' : ''}`}
              onClick={() => toggle(f.key)}
            >
              {f.label}
            </button>
          ))}
        </div>
        <div className="row people-row">
          {others.map((p) => {
            const fresh = p.updatedAt ? locationFreshness(p.updatedAt, now) : 'hidden';
            return (
              <button
                key={p.id}
                type="button"
                className="chip person-chip"
                style={{ borderColor: p.color, opacity: fresh === 'fresh' ? 1 : 0.55 }}
                onClick={() => {
                  setPlaceId(null);
                  setTarget(null);
                  setPingState(null);
                  setPersonId(p.id);
                }}
              >
                {p.name}
              </button>
            );
          })}
        </div>
      </div>

      {person && (
        <div className="sheet" role="dialog" aria-label={person.name}>
          <button type="button" className="sheet-close" aria-label="Sluiten" onClick={() => setPersonId(null)}>
            ×
          </button>
          <h2 style={{ marginTop: 0 }}>
            <span className="dot" style={{ background: person.color }} /> {person.name}
          </h2>
          <p className="muted">
            {person.updatedAt ? `Laatst gezien ${formatAgo(person.updatedAt, now)}` : 'Nog geen locatie gedeeld'}
          </p>
          <div className="row">
            <button type="button" className="btn primary" onClick={() => void ping(person.id)}>
              Waar ben je?
            </button>
            {person.lat != null && (
              <button type="button" className="btn" onClick={() => routeTo(`toPerson=${person.id}`)}>
                Route naar {person.name}
              </button>
            )}
          </div>
          {pingState && <p className="muted">{pingState}</p>}
        </div>
      )}

      {place && (
        <div className="sheet" role="dialog" aria-label={place.name}>
          <button type="button" className="sheet-close" aria-label="Sluiten" onClick={() => setPlaceId(null)}>
            ×
          </button>
          <PlaceDetails place={place} />
          {/* Every place: off the pistes the route walks or takes the bus. */}
          <div className="row sheet-actions">
            <button type="button" className="btn primary" onClick={() => routeTo(`to=${encodeURIComponent(place.id)}`)}>
              Route hierheen
            </button>
          </div>
        </div>
      )}

      {target && (
        <div className="sheet" role="dialog" aria-label={target.title}>
          <button type="button" className="sheet-close" aria-label="Sluiten" onClick={() => setTarget(null)}>
            ×
          </button>
          <EndChooser target={target} open={status(target)} onPick={(end) => pickEnd(target, end)} />
        </div>
      )}

      {navOpen && (
        <NavSheet
          // A new destination starts a fresh panel, with that destination filled in.
          key={params.toString()}
          graph={graph}
          notes={notes}
          status={statusRows}
          places={places}
          people={people}
          from={from}
          to={to}
          bus={params.get('bus') === '1'}
          toLabel={params.get('label') ?? undefined}
          toName={params.get('naam') ?? undefined}
          hidden={!!(place || person || target)}
          onRoute={onRoute}
          onClose={closeNav}
        />
      )}
    </section>
  );
}
