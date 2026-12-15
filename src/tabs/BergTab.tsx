import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useNavData } from '../features/nav/useNavData';
import { EndChooser } from '../features/nav/EndChooser';
import { targetHref, type NavTarget } from '../features/nav/target';
import { LiftStatus } from '../features/berg/LiftStatus';
import { WeatherCard } from '../features/berg/WeatherCard';
import { PisteMaps } from '../features/berg/PisteMaps';
import { Overlay } from '../lib/Overlay';

export function BergTab() {
  const navigate = useNavigate();
  const { graph, status } = useNavData();
  const [now, setNow] = useState(() => new Date());
  const [picked, setPicked] = useState<{ target: NavTarget; open: boolean | null } | null>(null);

  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(t);
  }, []);

  return (
    <section className="page">
      <h1>Berg</h1>
      {/* A lift or piste: berg or dal, then the route on the Kaart tab. */}
      <LiftStatus items={status} now={now} graph={graph} onRoute={(target, open) => setPicked({ target, open })} />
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
              open={picked.open ?? undefined}
              onPick={(end) => navigate(targetHref(picked.target, end))}
            />
          </div>
        </Overlay>
      )}
    </section>
  );
}
