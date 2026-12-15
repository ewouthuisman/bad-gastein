import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useNavData } from '../features/nav/useNavData';
import { EndChooser } from '../features/nav/EndChooser';
import { targetHref, type NavTarget } from '../features/nav/target';
import { LiftStatus, formatLength } from '../features/berg/LiftStatus';
import type { Descent } from '../features/berg/descents';
import { MapView } from '../features/map/LazyMapView';
import type { MapFilter } from '../features/map/MapView';
import type { GEdge } from '../features/nav/types';
import { WeatherCard } from '../features/berg/WeatherCard';
import { PisteMaps } from '../features/berg/PisteMaps';
import { Overlay } from '../lib/Overlay';

/** On the descent map: the pistes and lifts, no people or restaurants. */
const LIFTS_ONLY: Set<MapFilter> = new Set(['lifts']);

export function BergTab() {
  const navigate = useNavigate();
  const { graph, status } = useNavData();
  const [now, setNow] = useState(() => new Date());
  const [picked, setPicked] = useState<{ target: NavTarget; open: boolean | null } | null>(null);
  const [shown, setShown] = useState<{ descent: Descent; title: string } | null>(null);
  const edgeById = useMemo(() => new Map(graph?.edges.map((e) => [e.id, e]) ?? []), [graph]);
  const shownRoute = useMemo(
    () => shown?.descent.edgeIds.map((id) => edgeById.get(id)).filter((e): e is GEdge => !!e) ?? [],
    [shown, edgeById],
  );

  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(t);
  }, []);

  return (
    <section className="page">
      <h1>Berg</h1>
      {/* A lift or piste: berg or dal, then the route on the Kaart tab. */}
      <LiftStatus
        items={status}
        now={now}
        graph={graph}
        onRoute={(target, open) => setPicked({ target, open })}
        onShowDescent={(descent, title) => setShown({ descent, title })}
      />
      <WeatherCard />
      <PisteMaps />
      {shown && (
        <Overlay onClose={() => setShown(null)}>
          <div className="card descent-map-card" role="dialog" aria-label={shown.title}>
            <button type="button" className="sheet-close" aria-label="Sluiten" onClick={() => setShown(null)}>
              ×
            </button>
            <h2>{shown.title}</h2>
            <p className="muted">
              {shown.descent.legs.map((l) => l.ref ?? l.name ?? 'verbinding').join(' → ')} ·{' '}
              {formatLength(shown.descent.lengthM)} · ↓ {shown.descent.dropM} m
            </p>
            <div className="descent-map">
              <MapView graph={graph} places={[]} people={[]} route={shownRoute} filters={LIFTS_ONLY} />
            </div>
          </div>
        </Overlay>
      )}
      {picked && (
        <Overlay onClose={() => setPicked(null)}>
          <div className="card" role="dialog" aria-label={picked.target.title} style={{ position: 'relative' }}>
            <button type="button" className="sheet-close" aria-label="Sluiten" onClick={() => setPicked(null)}>
              ×
            </button>
            <EndChooser
              target={picked.target}
              open={picked.open ?? undefined}
              onPick={(end) => navigate(targetHref(picked.target, end))}
            />
          </div>
        </Overlay>
      )}
    </section>
  );
}
