import { useCallback, useEffect, useMemo, useState } from 'react';
import { closedStatus } from './closedStatus';
import { NavPanel } from './NavPanel';
import { compassWanted, NavScreen, type NavScreenProps } from './NavScreen';
import { requestCompass } from './compass';
import { StreetRouter } from './streets';
import type { BusData } from './bus';
import type { GEdge, SkiGraph } from './types';
import type { AppPlace } from '../map/places';
import type { MapPerson } from '../map/layers';
import type { LiftStatusRow } from '../berg/LiftStatus';
import { useMyLocation } from '../location/LocationProvider';
import { useDecidedArea } from '../planning/useTodayArea';
import { useAuth } from '../../auth/AuthProvider';
import { supabase } from '../../lib/supabase';
import { loadBus } from '../../lib/busData';
import { loadWalkGraph } from '../../lib/walkData';
import type { Profile } from '../../lib/types';

export interface NavSheetProps {
  graph: SkiGraph | null;
  notes: Map<string, string>;
  status: LiftStatusRow[];
  places: AppPlace[];
  people: MapPerson[];
  from?: string;
  to?: string;
  bus?: boolean;
  /** How to show `to` in the list, and call it in the route, when it is not a place or lift station of its own. */
  toLabel?: string;
  toName?: string;
  /** Hidden while another sheet is open; the route stays on the map. */
  hidden?: boolean;
  onRoute: (edges: GEdge[]) => void;
  onClose: () => void;
}

/** Route planning over the map, opened from a lift, piste or place; "Start route" goes turn by turn. */
export function NavSheet(p: NavSheetProps) {
  const { profile, refreshProfile } = useAuth();
  const { position } = useMyLocation();
  const todayArea = useDecidedArea();
  const [bus, setBus] = useState<BusData | null>(null);
  const [streets, setStreets] = useState<StreetRouter | null>(null);
  const [now, setNow] = useState(() => new Date());
  const [difficulty, setDifficulty] = useState<Profile['max_difficulty']>(profile?.max_difficulty ?? 'intermediate');
  const [navigating, setNavigating] = useState<Pick<NavScreenProps, 'plan' | 'replan'> | null>(null);

  useEffect(() => {
    if (profile) setDifficulty(profile.max_difficulty);
  }, [profile]);
  useEffect(() => {
    void loadBus().then(setBus);
    void loadWalkGraph().then((w) => setStreets(w ? new StreetRouter(w) : null));
    const t = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(t);
  }, []);

  const { closed, stale } = useMemo(() => closedStatus(p.status, now), [p.status, now]);
  const stopNavigating = useCallback(() => setNavigating(null), []);
  const names = useMemo(() => (p.to && p.toName ? { [p.to]: p.toName } : undefined), [p.to, p.toName]);

  async function changeDifficulty(d: Profile['max_difficulty']) {
    setDifficulty(d);
    if (profile) {
      await supabase.from('profiles').update({ max_difficulty: d }).eq('id', profile.id);
      await refreshProfile();
    }
  }

  return (
    <>
      <div className="sheet nav-sheet" role="dialog" aria-label="Route" hidden={p.hidden}>
        <button type="button" className="sheet-close" aria-label="Route sluiten" onClick={p.onClose}>
          ×
        </button>
        <h2 style={{ marginTop: 0 }}>🧭 Route</h2>
        {p.graph ? (
          <NavPanel
            graph={p.graph}
            places={p.places}
            people={p.people}
            position={position}
            closedStatusIds={closed}
            notes={p.notes}
            maxDifficulty={difficulty}
            onDifficultyChange={(d) => void changeDifficulty(d)}
            onRoute={p.onRoute}
            initialFrom={p.from}
            initialTo={p.to}
            toLabel={p.toLabel}
            names={names}
            initialBus={p.bus || undefined}
            initialArea={todayArea}
            bus={bus}
            streets={streets}
            now={now}
            statusNote={stale ? 'Liftstatus is verouderd; de route houdt geen rekening met dichte liften.' : undefined}
            onStart={(plan, replan) => {
              // From the tap on "Start route": the only moment the iPhone asks for the compass.
              if (compassWanted()) void requestCompass();
              setNavigating({ plan, replan });
            }}
          />
        ) : (
          <p className="muted">Pistenetwerk laden…</p>
        )}
      </div>
      {navigating && (
        <NavScreen
          plan={navigating.plan}
          replan={navigating.replan}
          position={position}
          graph={p.graph}
          places={p.places}
          people={p.people}
          now={now}
          onClose={stopNavigating}
        />
      )}
    </>
  );
}
