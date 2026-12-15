import { formatAgo } from '../location/freshness';

export interface LiftStatusRow {
  id: string;
  name: string;
  kind: 'lift' | 'piste';
  is_open: boolean;
  updated_at: string;
  area?: string | null;
  position?: number | null;
}

export const OFFICIAL_STATUS_URL = 'https://www.gastein.com/en/ski-mountain/skiing-snowboarding/piste-map/';
const STALE_MS = 60 * 60_000;
/** Same order as gastein.com's area tabs; anything else goes last. */
const AREA_ORDER = ['Schlossalm · Angertal · Stubnerkogel', 'Graukogel', 'Sportgastein', 'Dorfgastein · Großarltal'];
const OTHER = 'Overig';

const areaRank = (a: string) => {
  const i = AREA_ORDER.indexOf(a);
  return i === -1 ? AREA_ORDER.length : i;
};

interface Selectable {
  /** Whether a row can be tapped (it is on the map); tapping calls onSelect. */
  canSelect?: (row: LiftStatusRow) => boolean;
  onSelect?: (row: LiftStatusRow) => void;
}

export function LiftStatus({ items, now, canSelect, onSelect }: { items: LiftStatusRow[]; now: Date } & Selectable) {
  if (!items.length) {
    return (
      <div className="card">
        <h2 style={{ marginTop: 0 }}>Liften & pistes</h2>
        <p className="muted">Liftstatus onbekend — bekijk de officiële status.</p>
        <a className="btn small" href={OFFICIAL_STATUS_URL} target="_blank" rel="noreferrer">
          Officiële status
        </a>
      </div>
    );
  }
  const updated = new Date(
    items
      .map((i) => i.updated_at)
      .sort()
      .at(-1)!,
  );
  const stale = now.getTime() - updated.getTime() > STALE_MS;

  const byArea = new Map<string, LiftStatusRow[]>();
  for (const i of items) {
    const area = i.area || OTHER;
    byArea.set(area, [...(byArea.get(area) ?? []), i]);
  }
  const areas = [...byArea.keys()].sort((a, b) => areaRank(a) - areaRank(b) || a.localeCompare(b, 'nl'));
  const order = (a: LiftStatusRow, b: LiftStatusRow) =>
    (a.position ?? 0) - (b.position ?? 0) || a.name.localeCompare(b.name, 'nl');

  return (
    <div className="card">
      <h2 style={{ marginTop: 0 }}>Liften & pistes</h2>
      {onSelect && <p className="muted">Tik op een lift of piste voor de route erheen.</p>}
      <p className="muted">
        Bijgewerkt {formatAgo(updated, now)}
        {stale ? ' — verouderd, check de officiële status' : ''} ·{' '}
        <a href={OFFICIAL_STATUS_URL} target="_blank" rel="noreferrer">
          Officiële status
        </a>
      </p>
      {areas.map((area) => {
        const rows = byArea.get(area)!;
        const lifts = rows.filter((r) => r.kind === 'lift').sort(order);
        const pistes = rows.filter((r) => r.kind === 'piste').sort(order);
        const openLifts = lifts.filter((l) => l.is_open).length;
        return (
          <section key={area} className="status-area" aria-label={area}>
            <h3>
              {area}{' '}
              {lifts.length > 0 && (
                <span className="muted">
                  · {openLifts}/{lifts.length} liften open
                </span>
              )}
            </h3>
            {lifts.length > 0 && <StatusList rows={lifts} icon="🚡" canSelect={canSelect} onSelect={onSelect} />}
            {pistes.length > 0 && (
              <details>
                <summary className="muted">
                  Pistes ({pistes.filter((p) => p.is_open).length}/{pistes.length} open)
                </summary>
                <StatusList rows={pistes} icon="⛷️" canSelect={canSelect} onSelect={onSelect} />
              </details>
            )}
          </section>
        );
      })}
    </div>
  );
}

function StatusList({ rows, icon, canSelect, onSelect }: { rows: LiftStatusRow[]; icon: string } & Selectable) {
  return (
    <ul className="status-grid">
      {rows.map((i) => (
        <li key={i.id} className={`chip ${i.is_open ? 'open' : 'closed'}`}>
          {onSelect && (canSelect?.(i) ?? true) ? (
            <button type="button" className="status-btn" onClick={() => onSelect(i)}>
              {icon} {i.name}
            </button>
          ) : (
            <>
              {icon} {i.name}
            </>
          )}
        </li>
      ))}
    </ul>
  );
}
