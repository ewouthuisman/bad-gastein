import { useCallback, useEffect, useState } from 'react';
import { supabase } from '../../lib/supabase';

type Level = 'ok' | 'warn' | 'fail';
interface Check {
  name: string;
  level: Level;
  detail: string;
}
interface HealthRow {
  created_at: string;
  ok: boolean;
  results: Check[];
}
interface ErrorRow {
  id: string;
  created_at: string;
  source: string;
  message: string;
  stack: string | null;
  build: string | null;
  user_agent: string | null;
  profiles: { display_name: string } | null;
}

const ICON: Record<Level, string> = { ok: '✅', warn: '⚠️', fail: '❌' };
const time = (iso: string) =>
  new Date(iso).toLocaleString('nl-NL', {
    timeZone: 'Europe/Vienna',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });

/** Admin-only: the last healthcheck (lift status, push, reminders, Soipie) and crashes reported by phones. */
export function Health() {
  const [last, setLast] = useState<HealthRow | null>(null);
  const [errors, setErrors] = useState<ErrorRow[]>([]);
  const [running, setRunning] = useState(false);
  const [runError, setRunError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const { data } = await supabase
      .from('health_checks')
      .select('created_at, ok, results')
      .order('created_at', { ascending: false })
      .limit(1);
    const row = (data ?? [])[0];
    // results is jsonb, written only by the healthcheck function as Check[].
    setLast(row ? { ...row, results: row.results as unknown as Check[] } : null);
    const errs = await supabase
      .from('client_errors')
      .select('id, created_at, source, message, stack, build, user_agent, profiles(display_name)')
      .order('created_at', { ascending: false })
      .limit(30);
    setErrors(errs.data ?? []);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  async function runNow() {
    setRunning(true);
    setRunError(null);
    const { error } = await supabase.functions.invoke('healthcheck', { body: { notify: false } });
    if (error) setRunError('Controle mislukt: ' + error.message);
    await load();
    setRunning(false);
  }

  return (
    <div className="card">
      <h2 style={{ marginTop: 0 }}>Gezondheid</h2>
      {last ? (
        <>
          <p>
            {last.ok ? '✅ Alles werkt' : '❌ Er is iets mis'} · gecontroleerd {time(last.created_at)}
          </p>
          <ul style={{ paddingLeft: 18 }}>
            {last.results.map((c) => (
              <li key={c.name}>
                {ICON[c.level]} <strong>{c.name}</strong>: {c.detail}
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p className="muted">Nog geen controle gedaan. Elke dag draait er een (GitHub Actions → Healthcheck).</p>
      )}
      <div className="row">
        <button type="button" className="btn small primary" disabled={running} onClick={() => void runNow()}>
          {running ? 'Bezig…' : 'Nu controleren'}
        </button>
        <button type="button" className="btn small" onClick={() => void load()}>
          Ververs
        </button>
        {runError && <span className="muted">{runError}</span>}
      </div>

      <h3>App-fouten</h3>
      {errors.length === 0 ? (
        <p className="muted">Geen fouten gemeld.</p>
      ) : (
        <ul style={{ paddingLeft: 0, listStyle: 'none', fontSize: '0.85rem' }}>
          {errors.map((e) => (
            <li key={e.id} style={{ marginBottom: 8 }}>
              <details>
                <summary>
                  {time(e.created_at)} · {e.source} · {e.profiles?.display_name ?? '?'}: {e.message}
                </summary>
                <pre style={{ whiteSpace: 'pre-wrap', fontSize: '0.75rem' }}>
                  {`Versie ${e.build ?? '?'}\n${e.user_agent ?? ''}\n\n${e.stack ?? ''}`}
                </pre>
              </details>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
