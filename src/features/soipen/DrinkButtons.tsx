import { useEffect, useState } from 'react';
import { supabase } from '../../lib/supabase';
import { cancelQueued, enqueue, useOutbox } from '../../lib/outbox';
import { useAuth } from '../../auth/AuthProvider';
import type { DrinkKind } from './score';

const DRINKS: { kind: DrinkKind; label: string; icon: string }[] = [
  { kind: 'beer_03', label: 'Bier 0,3', icon: '🍺' },
  { kind: 'beer_05', label: 'Bier 0,5', icon: '🍻' },
  { kind: 'jager', label: 'Jägermeister', icon: '🦌' },
  { kind: 'wine', label: 'Wijn', icon: '🍷' },
  { kind: 'shot', label: 'Shot', icon: '🥃' },
  { kind: 'gluhwein', label: 'Glühwein', icon: '♨️' },
];

export function DrinkButtons() {
  const { session } = useAuth();
  const waiting = useOutbox().waiting.filter((w) => w.kind === 'drink').length;
  const [last, setLast] = useState<{ id: string; label: string; queued: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!last) return;
    const t = setTimeout(() => setLast(null), 10_000);
    return () => clearTimeout(t);
  }, [last]);

  // Through the outbox: in the lift without signal it is logged anyway (at the time you tapped) and goes out later.
  async function log(kind: DrinkKind, label: string) {
    const userId = session?.user.id;
    if (!userId) return;
    const r = await enqueue({ kind: 'drink', what: label, drink: kind }, userId);
    if (r.status === 'refused') {
      setError('Niet gelukt, probeer opnieuw');
      return;
    }
    setError(null);
    setLast({ id: r.id, label, queued: r.status === 'queued' });
    navigator.vibrate?.(30);
  }

  async function undo() {
    if (!last) return;
    // Still waiting: take it out of the queue. Sent (also meanwhile): the row has the same id.
    await cancelQueued(last.id);
    await supabase.from('drinks').delete().eq('id', last.id);
    setLast(null);
  }

  return (
    <div>
      <div className="drink-grid">
        {DRINKS.map((d) => (
          <button key={d.kind} type="button" className="btn drink-btn" onClick={() => void log(d.kind, d.label)}>
            <span className="drink-icon" aria-hidden="true">
              {d.icon}
            </span>
            {d.label}
          </button>
        ))}
      </div>
      {last && (
        <div className="toast row">
          <span>
            {last.label} gelogd{last.queued ? '; gaat mee zodra je bereik hebt' : ''}. Proost!
          </span>
          <button type="button" className="btn small" onClick={() => void undo()}>
            Ongedaan maken
          </button>
        </div>
      )}
      {error && <p className="error">{error}</p>}
      {waiting > 0 && !last && (
        <p className="muted small-print">
          📶 {waiting === 1 ? '1 drankje wacht' : `${waiting} drankjes wachten`} op bereik.
        </p>
      )}
    </div>
  );
}
