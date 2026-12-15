import { useCallback, useEffect, useState } from 'react';
import { supabase } from '../../lib/supabase';

interface Row {
  id: string;
  created_at: string;
  source: string;
  provider: string;
  model: string | null;
  ok: boolean;
  status: number | null;
  ms: number;
  finish: string | null;
  error: string | null;
}

interface GroupQuota {
  used: number;
  limit: number;
  left: number;
}

const time = (iso: string) =>
  new Date(iso).toLocaleString('nl-NL', {
    timeZone: 'Europe/Vienna',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });

/** Admin-only: today's Soipie quota and the latest LLM attempts (model, speed, errors, cut-offs). */
export function LlmLog() {
  const [rows, setRows] = useState<Row[]>([]);
  const [group, setGroup] = useState<GroupQuota | null>(null);
  const [onlyProblems, setOnlyProblems] = useState(false);

  const load = useCallback(async () => {
    const { data } = await supabase
      .from('llm_log')
      .select('id, created_at, source, provider, model, ok, status, ms, finish, error')
      .order('created_at', { ascending: false })
      .limit(100);
    setRows((data as Row[]) ?? []);
    const status = await supabase.functions.invoke('soipie', { body: { action: 'status' } });
    setGroup((status.data?.quota?.group as GroupQuota) ?? null);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const shown = onlyProblems ? rows.filter((r) => !r.ok || r.finish === 'MAX_TOKENS') : rows;
  const okRows = rows.filter((r) => r.ok);
  const avg = okRows.length ? Math.round(okRows.reduce((t, r) => t + r.ms, 0) / okRows.length) : null;

  return (
    <div className="card">
      <h2 style={{ marginTop: 0 }}>Soipie-log</h2>
      {group && (
        <p>
          Vandaag gebruikt: {group.used} van {group.limit} berichten ({group.left} over voor de groep).
        </p>
      )}
      <p className="muted">
        Laatste {rows.length} AI-pogingen{avg !== null ? ` · gemiddeld ${avg} ms bij succes` : ''} ·{' '}
        {rows.filter((r) => !r.ok).length} mislukt · {rows.filter((r) => r.finish === 'MAX_TOKENS').length} afgekapt
      </p>
      <div className="row">
        <button type="button" className="btn small" onClick={() => void load()}>
          Ververs
        </button>
        <label>
          <input type="checkbox" checked={onlyProblems} onChange={(e) => setOnlyProblems(e.target.checked)} /> Alleen
          problemen
        </label>
      </div>
      <div style={{ overflowX: 'auto' }}>
        <table style={{ width: '100%', fontSize: '0.8rem' }}>
          <thead>
            <tr>
              <th>Tijd</th>
              <th>Bron</th>
              <th>Model</th>
              <th>Status</th>
              <th>ms</th>
              <th>Eind</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => (
              <tr key={r.id} title={r.error ?? undefined}>
                <td>{time(r.created_at)}</td>
                <td>{r.source}</td>
                <td>{r.model ?? r.provider}</td>
                <td>{r.ok ? '✅' : `❌ ${r.status ?? 'timeout'}`}</td>
                <td>{r.ms}</td>
                <td>{r.finish ?? ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {shown.length === 0 && <p className="muted">Nog niets gelogd.</p>}
    </div>
  );
}
