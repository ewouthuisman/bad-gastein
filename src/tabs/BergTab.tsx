import { useCallback, useEffect, useMemo, useState } from 'react';
import { closedStatus } from '../features/nav/closedStatus';
import { useSearchParams } from 'react-router-dom';
import { MapView } from '../features/map/MapView';
import { usePlaces } from '../features/map/places';
import { usePeople } from '../features/location/usePeople';
import { useMyLocation } from '../features/location/LocationProvider';
import { NavPanel } from '../features/nav/NavPanel';
import { NavScreen, type NavScreenProps } from '../features/nav/NavScreen';
import { endpointByName } from '../features/nav/lookup';
import { useNavData } from '../features/nav/useNavData';
import { loadBus } from '../lib/busData';
import { loadWalkGraph } from '../lib/walkData';
import { StreetRouter } from '../features/nav/streets';
import type { BusData } from '../features/nav/bus';
import { LiftStatus } from '../features/berg/LiftStatus';
import { WeatherCard } from '../features/berg/WeatherCard';
import { PisteMaps } from '../features/berg/PisteMaps';
import { useDecidedArea } from '../features/planning/useTodayArea';
import { useAuth } from '../auth/AuthProvider';
import { supabase } from '../lib/supabase';
import type { GEdge } from '../features/nav/types';
import type { Profile } from '../lib/types';

export function BergTab() {
  const [params] = useSearchParams();
  const { profile, refreshProfile } = useAuth();
  const { position } = useMyLocation();
  const places = usePlaces();
  const todayArea = useDecidedArea();
  const people = usePeople();
  const { graph, notes, status } = useNavData();
  const [bus, setBus] = useState<BusData | null>(null);
  const [streets, setStreets] = useState<StreetRouter | null>(null);
  const [route, setRoute] = useState<GEdge[]>([]);
  const [now, setNow] = useState(() => new Date());
  const [difficulty, setDifficulty] = useState<Profile['max_difficulty']>(profile?.max_difficulty ?? 'intermediate');

  useEffect(() => {
    if (profile) setDifficulty(profile.max_difficulty);
  }, [profile]);
  useEffect(() => {
    void loadBus().then(setBus);
    void loadWalkGraph().then((w) => setStreets(w ? new StreetRouter(w) : null));
  }, []);
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(t);
  }, []);

  const { closed, stale } = useMemo(() => closedStatus(status, now), [status, now]);
  const onRoute = useCallback((edges: GEdge[]) => setRoute(edges), []);
  const named = (key: string) => {
    const name = params.get(key);
    return name ? endpointByName(name, places) : undefined;
  };
  const to = params.get('to') ?? named('naar') ?? (params.get('toPerson') ? `person:${params.get('toPerson')}` : undefined);
  const from = named('van');
  // Navigation sits behind a button; a link with a destination opens it straight away.
  const [navOpen, setNavOpen] = useState(() => !!(to || from));
  useEffect(() => {
    if (to || from) setNavOpen(true);
  }, [to, from]);
  // Kept once opened, so closing and opening again keeps the chosen route.
  const [navMounted, setNavMounted] = useState(navOpen);
  useEffect(() => {
    if (navOpen) setNavMounted(true);
  }, [navOpen]);
  const [navigating, setNavigating] = useState<Pick<NavScreenProps, 'plan' | 'replan'> | null>(null);
  const stopNavigating = useCallback(() => setNavigating(null), []);

  async function changeDifficulty(d: Profile['max_difficulty']) {
    setDifficulty(d);
    if (profile) {
      await supabase.from('profiles').update({ max_difficulty: d }).eq('id', profile.id);
      await refreshProfile();
    }
  }

  return (
    <section className="page">
      <h1>Berg</h1>
      <button
        type="button"
        className={`btn nav-toggle${navOpen ? ' open' : ''}`}
        aria-expanded={navOpen}
        aria-controls="berg-nav"
        onClick={() => setNavOpen((o) => !o)}
      >
        <span>🧭 Navigatie</span>
        <span className="nav-toggle-chev" aria-hidden="true">▾</span>
      </button>
      {navMounted && (
        <div id="berg-nav" hidden={!navOpen}>
          <div className="berg-map">
            <MapView graph={graph} places={places} people={people} route={route} />
          </div>
          {graph ? (
            <NavPanel
              graph={graph}
              places={places}
              people={people}
              position={position}
              closedStatusIds={closed}
              notes={notes}
              maxDifficulty={difficulty}
              onDifficultyChange={(d) => void changeDifficulty(d)}
              onRoute={onRoute}
              initialFrom={from}
              initialTo={to}
              initialBus={params.get('bus') === '1' || undefined}
              initialArea={todayArea}
              bus={bus}
              streets={streets}
              now={now}
              statusNote={stale ? 'Liftstatus is verouderd; de route houdt geen rekening met dichte liften.' : undefined}
              onStart={(plan, replan) => setNavigating({ plan, replan })}
            />
          ) : (
            <div className="card muted">Pistenetwerk laden…</div>
          )}
        </div>
      )}
      {navigating && (
        <NavScreen
          plan={navigating.plan}
          replan={navigating.replan}
          position={position}
          graph={graph}
          places={places}
          people={people}
          now={now}
          onClose={stopNavigating}
        />
      )}
      <LiftStatus items={status} now={now} />
      <WeatherCard />
      <PisteMaps />
    </section>
  );
}
