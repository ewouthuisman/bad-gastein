import { useCallback, useEffect, useMemo, useState } from 'react';
import { supabase } from '../../lib/supabase';
import { soipenMode } from '../soipen/score';
import {
  fillName,
  missingPercentages,
  PERCENTAGES,
  TARGET,
  type LineKind,
} from '../../../supabase/functions/_shared/soipenLines.ts';

interface Line {
  id: string;
  pct: number;
  kind: LineKind;
  text: string;
}

/** The API returns at most 1000 rows per request; the full pool is ~1000 lines. */
async function loadAll(): Promise<Line[]> {
  const out: Line[] = [];
  for (let from = 0; ; from += 1000) {
    const { data } = await supabase
      .from('soipen_lines')
      .select('id, pct, kind, text')
      .order('pct')
      .order('kind')
      .range(from, from + 999);
    out.push(...((data as Line[]) ?? []));
    if (!data || data.length < 1000) return out;
  }
}

/** Admin-only: read the Soipen commentary generated in advance, per percentage, and delete lines you do not like. */
export function SoipenLines() {
  const [lines, setLines] = useState<Line[]>([]);
  const [pct, setPct] = useState(50);
  const [name, setName] = useState('Anna');
  const [all, setAll] = useState(false);

  const load = useCallback(async () => setLines(await loadAll()), []);
  useEffect(() => {
    void load();
  }, [load]);

  const missing = useMemo(() => missingPercentages(lines), [lines]);
  async function remove(id: string) {
    await supabase.from('soipen_lines').delete().eq('id', id);
    setLines((ls) => ls.filter((l) => l.id !== id));
  }

  const block = (p: number) => {
    const at = lines.filter((l) => l.pct === p);
    const list = (kind: LineKind) => at.filter((l) => l.kind === kind);
    return (
      <div key={p} style={{ marginBottom: '0.75rem' }}>
        <strong>
          {p}% · {soipenMode(p).label}
        </strong>
        {(['group', 'person'] as LineKind[]).map((kind) => (
          <div key={kind}>
            <div className="muted">
              {kind === 'group' ? 'Groep' : 'Persoonlijk'} ({list(kind).length}/{TARGET[kind]})
            </div>
            <ul style={{ margin: '0.25rem 0', paddingLeft: '1.2rem' }}>
              {list(kind).map((l) => (
                <li key={l.id}>
                  {kind === 'person' ? fillName(l.text, name) : l.text}{' '}
                  <button
                    type="button"
                    className="btn small"
                    aria-label="Verwijder zin"
                    onClick={() => void remove(l.id)}
                  >
                    ✕
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    );
  };

  return (
    <div className="card">
      <h2 style={{ marginTop: 0 }}>Soipen-commentaar (vooraf gemaakt)</h2>
      <p className="muted">
        {lines.length} zinnen · {PERCENTAGES.length - missing.length} van {PERCENTAGES.length} percentages vol
        {missing.length ? ` · nog bezig (o.a. ${missing.slice(0, 8).join(', ')}%)` : ' · klaar'}
      </p>
      <div className="row">
        <button type="button" className="btn small" onClick={() => void load()}>
          Ververs
        </button>
        <label>
          Naam <input value={name} onChange={(e) => setName(e.target.value)} style={{ width: '7rem' }} />
        </label>
        <label>
          <input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> Alles tonen
        </label>
      </div>
      {!all && (
        <div className="row">
          <button type="button" className="btn small" onClick={() => setPct((p) => Math.max(0, p - 1))}>
            −
          </button>
          <input
            type="range"
            min={0}
            max={100}
            value={pct}
            onChange={(e) => setPct(Number(e.target.value))}
            aria-label="Percentage"
          />
          <button type="button" className="btn small" onClick={() => setPct((p) => Math.min(100, p + 1))}>
            +
          </button>
        </div>
      )}
      {all ? PERCENTAGES.map(block) : block(pct)}
    </div>
  );
}
