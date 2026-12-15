import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useNavData } from '../features/nav/useNavData';
import { EndChooser } from '../features/nav/EndChooser';
import { targetForStatus, targetHref, type NavTarget } from '../features/nav/target';
import { LiftStatus, type LiftStatusRow } from '../features/berg/LiftStatus';
import { WeatherCard } from '../features/berg/WeatherCard';
import { PisteMaps } from '../features/berg/PisteMaps';
import { Overlay } from '../lib/Overlay';

export function BergTab() {
  const navigate = useNavigate();
  const { graph, status } = useNavData();
  const [now, setNow] = useState(() => new Date());
  const [picked, setPicked] = useState<{ target: NavTarget; row: LiftStatusRow } | null>(null);

  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(t);
  }, []);

  // Lifts and pistes that are on the map can be tapped: berg or dal, then the route on the Kaart tab.
  const targets = useMemo(() => {
    const m = new Map<string, NavTarget>();
    if (!graph) return m;
    for (const row of status) {
      const t = targetForStatus(graph, row.id);
      if (t) m.set(row.id, t);
    }
    return m;
  }, [graph, status]);

  return (
    <section className="page">
      <h1>Berg</h1>
      <LiftStatus
        items={status}
        now={now}
        canSelect={(row) => targets.has(row.id)}
        onSelect={(row) => setPicked({ target: targets.get(row.id)!, row })}
      />
      <WeatherCard />
      <PisteMaps />
      {picked && (
        <Overlay onClose={() => setPicked(null)}>
          <div className="card" role="dialog" aria-label={picked.target.title} style={{ position: 'relative' }}>
            <button type="button" className="sheet-close" aria-label="Sluiten" onClick={() => setPicked(null)}>
              ×
            </button>
            <EndChooser
              target={picked.target}
              open={picked.row.is_open}
              onPick={(end) => navigate(targetHref(picked.target, end))}
            />
          </div>
        </Overlay>
      )}
    </section>
  );
}
