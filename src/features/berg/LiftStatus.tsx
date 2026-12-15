import { useMemo, useState } from 'react';
import { formatAgo } from '../location/freshness';
import { useLongPress } from '../../lib/useLongPress';
import { targetForEdge, type NavTarget } from '../nav/target';
import type { AreaKey } from '../nav/areas';
import type { Difficulty, SkiGraph } from '../nav/types';
import { buildLiftTable, type Descent, type Destination, type Leg, type LiftRow } from './descents';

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
const AREA_OF_KEY: Record<AreaKey, string> = {
  stubnerkogel: AREA_ORDER[0],
  graukogel: AREA_ORDER[1],
  goldbergbahn: AREA_ORDER[2],
  gibfelbahn: AREA_ORDER[3],
};
const OTHER = 'Overig';
/** Descents shown before "more". */
const FIRST_DESCENTS = 4;

const areaRank = (a: string) => {
  const i = AREA_ORDER.indexOf(a);
  return i === -1 ? AREA_ORDER.length : i;
};

/** Open, closed, or not known (no status for it, or the status is too old to trust). */
type Open = boolean | null;

/** A lift row in the table: from the ski graph, with its status; or only a status (a lift not on the map). */
interface Row {
  key: string;
  name: string;
  open: Open;
  area: string;
  position: number;
  lift?: LiftRow;
}

export function LiftStatus({
  items,
  now,
  graph,
  onRoute,
  onShowDescent,
}: {
  items: LiftStatusRow[];
  now: Date;
  graph?: SkiGraph | null;
  /** Called with a lift or piste to route to (tap the route icon, or press and hold its row). */
  onRoute?: (target: NavTarget, open: Open) => void;
  /** Called with a descent that was tapped, to show the whole way down on a map. */
  onShowDescent?: (descent: Descent, title: string) => void;
}) {
  const table = useMemo(() => (graph ? buildLiftTable(graph) : []), [graph]);
  const [expanded, setExpanded] = useState<string | null>(null);

  const newest = items.length
    ? new Date(
        items
          .map((i) => i.updated_at)
          .sort()
          .at(-1)!,
      )
    : null;
  const stale = !!newest && now.getTime() - newest.getTime() > STALE_MS;

  const status = useMemo(() => {
    const m = new Map<string, LiftStatusRow>();
    for (const i of items) m.set(i.id, i);
    return m;
  }, [items]);
  const openOf = (id: string): Open => {
    const s = status.get(id);
    return s && !stale ? s.is_open : null;
  };
  const statusName = (statusId?: string) => (statusId ? status.get(`lift:${statusId}`)?.name : undefined);

  if (!items.length && !table.length) {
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

  const rows: Row[] = [];
  const shown = new Set<string>();
  for (const lift of table) {
    const s = lift.statusId ? status.get(`lift:${lift.statusId}`) : undefined;
    if (s) shown.add(s.id);
    rows.push({
      key: lift.key,
      name: s?.name ?? lift.name,
      open: s ? openOf(s.id) : null,
      area: s?.area || AREA_OF_KEY[lift.area],
      position: s?.position ?? Number.MAX_SAFE_INTEGER,
      lift,
    });
  }
  for (const s of items)
    if (s.kind === 'lift' && !shown.has(s.id))
      rows.push({
        key: s.id,
        name: s.name,
        open: openOf(s.id),
        area: s.area || OTHER,
        position: s.position ?? Number.MAX_SAFE_INTEGER,
      });

  const pisteOpen = (leg: Leg): Open => {
    const known = leg.statusIds.map((id) => openOf(`piste:${id}`)).filter((o): o is boolean => o != null);
    return known.length ? known.some(Boolean) : null;
  };
  const descentOpen = (d: Descent): Open => {
    const legs = d.legs.map(pisteOpen);
    if (legs.includes(false)) return false;
    return legs.includes(true) ? true : null;
  };
  // The longest descent you can ski now: every piste on it open (or without a status).
  const longest = (lift?: LiftRow) => lift?.descents.find((d) => descentOpen(d) !== false) ?? null;
  const maxM = Math.max(1, ...table.map((l) => l.descents[0]?.lengthM ?? 0));

  const byArea = new Map<string, Row[]>();
  for (const r of rows) byArea.set(r.area, [...(byArea.get(r.area) ?? []), r]);
  const areas = [...byArea.keys()].sort((a, b) => areaRank(a) - areaRank(b) || a.localeCompare(b, 'nl'));

  const ctx: Ctx = { graph: graph ?? null, onRoute, onShowDescent, pisteOpen, descentOpen, openOf, statusName };

  return (
    <div className="card">
      <h2 style={{ marginTop: 0 }}>Liften & pistes</h2>
      <p className="muted">
        {newest ? (
          <>
            Bijgewerkt {formatAgo(newest, now)}
            {stale ? ' — verouderd, check de officiële status' : ''} ·{' '}
          </>
        ) : (
          'Liftstatus onbekend · '
        )}
        <a href={OFFICIAL_STATUS_URL} target="_blank" rel="noreferrer">
          Officiële status
        </a>
      </p>
      {table.length > 0 && (
        <p className="muted lift-hint">
          Tik op een lift voor de afdalingen vanaf boven. Langste afdaling: de langste die nu open is.
          {onShowDescent && ' Tik op een afdaling om hem op de kaart te zien.'}
          {onRoute && ' Route erheen: het pijltje, of houd de rij vast.'}
        </p>
      )}
      {areas.map((area) => {
        const list = byArea.get(area)!.sort((a, b) => a.position - b.position || a.name.localeCompare(b.name, 'nl'));
        const openCount = list.filter((r) => r.open).length;
        return (
          <section key={area} className="status-area" aria-label={area}>
            <h3>
              {area}{' '}
              {!stale && items.length > 0 && (
                <span className="muted">
                  · {openCount}/{list.length} liften open
                </span>
              )}
            </h3>
            <table className="lift-table">
              <thead>
                <tr>
                  <th aria-label="Type" />
                  <th>Lift</th>
                  <th title="Personen per stoel of cabine" aria-label="Personen">
                    <PersonIcon />
                  </th>
                  <th title="Hoogte dalstation">Dal</th>
                  <th title="Hoogte bergstation">Berg</th>
                  <th title="Langste afdaling die nu open is">Langste</th>
                  <th aria-label="Route" />
                </tr>
              </thead>
              <tbody>
                {list.map((r) => (
                  <LiftTableRow
                    key={r.key}
                    row={r}
                    best={longest(r.lift)}
                    maxM={maxM}
                    expanded={expanded === r.key}
                    onToggle={() => setExpanded((k) => (k === r.key ? null : r.key))}
                    ctx={ctx}
                  />
                ))}
              </tbody>
            </table>
          </section>
        );
      })}
    </div>
  );
}

interface Ctx {
  graph: SkiGraph | null;
  onRoute?: (target: NavTarget, open: Open) => void;
  onShowDescent?: (descent: Descent, title: string) => void;
  pisteOpen: (leg: Leg) => Open;
  descentOpen: (d: Descent) => Open;
  openOf: (id: string) => Open;
  statusName: (statusId?: string) => string | undefined;
}

const accent = (open: Open) => (open === true ? 'is-open' : open === false ? 'is-closed' : '');

function LiftTableRow({
  row,
  best,
  maxM,
  expanded,
  onToggle,
  ctx,
}: {
  row: Row;
  best: Descent | null;
  maxM: number;
  expanded: boolean;
  onToggle: () => void;
  ctx: Ctx;
}) {
  const { lift } = row;
  const target = lift && ctx.graph && ctx.onRoute ? targetForEdge(ctx.graph, lift.edgeId) : null;
  const route = target ? () => ctx.onRoute!(target, row.open) : null;
  const press = useLongPress(() => route?.());
  const canExpand = !!lift?.descents.length;
  return (
    <>
      <tr
        className={`lift-row ${accent(row.open)}${expanded ? ' expanded' : ''}${canExpand ? ' can-expand' : ''}`}
        {...(route ? press.handlers : {})}
        onClick={() => !press.fired() && canExpand && onToggle()}
      >
        <td className="lt-type">
          <LiftIcon type={lift?.liftType} />
        </td>
        <td className="lt-name">
          {canExpand ? (
            <button type="button" className="lt-toggle" aria-expanded={expanded} onClick={(e) => e.preventDefault()}>
              <span className="chev" aria-hidden="true">
                ›
              </span>
              {row.name}
            </button>
          ) : (
            <span className="lt-toggle">{row.name}</span>
          )}
          {row.open === false && <span className="sr-only"> (dicht)</span>}
        </td>
        <td className="num">{lift?.occupancy ?? ''}</td>
        <td className="num">{lift?.valleyEle ?? ''}</td>
        <td className="num">{lift?.topEle ?? ''}</td>
        <td className="lt-best">
          {best ? (
            <>
              <span className="km">{formatLength(best.lengthM)}</span>
              <span className="bar" aria-hidden="true">
                <span style={{ width: `${Math.max(6, (100 * best.lengthM) / maxM)}%` }} />
              </span>
            </>
          ) : lift?.descents.length ? (
            <span className="muted">dicht</span>
          ) : null}
        </td>
        <td className="lt-go">{route && <RouteButton label={`Route naar ${row.name}`} onClick={route} />}</td>
      </tr>
      {expanded && lift && (
        <tr className="descents-row">
          <td colSpan={7}>
            <Descents lift={lift} liftName={row.name} ctx={ctx} />
          </td>
        </tr>
      )}
    </>
  );
}

function Descents({ lift, liftName, ctx }: { lift: LiftRow; liftName: string; ctx: Ctx }) {
  const [all, setAll] = useState(false);
  const list = all ? lift.descents : lift.descents.slice(0, FIRST_DESCENTS);
  return (
    <div className="descents">
      {list.map((d, i) => (
        <table
          key={i}
          className={`descent ${accent(ctx.descentOpen(d))}${ctx.onShowDescent ? ' can-show' : ''}`}
          aria-label={`Afdaling naar ${destText(d.to, ctx)}`}
          onClick={() => ctx.onShowDescent?.(d, `${liftName} → ${destText(d.to, ctx)}`)}
        >
          <colgroup>
            <col className="c-piste" />
            <col className="c-len" />
            <col className="c-drop" />
            <col />
            <col className="c-go" />
          </colgroup>
          {i === 0 && (
            <thead>
              <tr>
                <th>#</th>
                <th>Lengte</th>
                <th>Hoogte</th>
                <th>Naar</th>
                <th aria-label="Route" />
              </tr>
            </thead>
          )}
          <tbody>
            {d.legs.map((leg, j) => (
              <LegRow key={j} leg={leg} next={d.legs[j + 1]} to={d.to} ctx={ctx} />
            ))}
          </tbody>
          {d.legs.length > 1 && (
            <tfoot>
              <tr>
                <td>Totaal</td>
                <td className="num">{formatLength(d.lengthM)}</td>
                <td className="num">↓ {d.dropM} m</td>
                <td>
                  <DestinationLabel to={d.to} ctx={ctx} />
                </td>
                <td />
              </tr>
            </tfoot>
          )}
        </table>
      ))}
      {lift.descents.length > FIRST_DESCENTS && (
        <button type="button" className="btn small more-descents" onClick={() => setAll((a) => !a)}>
          {all ? 'Minder afdalingen' : `Nog ${lift.descents.length - FIRST_DESCENTS} afdalingen`}
        </button>
      )}
    </div>
  );
}

function LegRow({ leg, next, to, ctx }: { leg: Leg; next?: Leg; to: Destination; ctx: Ctx }) {
  const open = ctx.pisteOpen(leg);
  const target = ctx.graph && ctx.onRoute ? targetForEdge(ctx.graph, leg.edgeId) : null;
  const route = target ? () => ctx.onRoute!(target, open) : null;
  const press = useLongPress(() => route?.());
  return (
    <tr
      className={`leg-row ${accent(open)}`}
      {...(route ? press.handlers : {})}
      // A long press routes to this piste; it is no tap on the descent.
      onClickCapture={(e) => press.fired() && e.stopPropagation()}
    >
      <td className="leg-piste">
        <PisteSign leg={leg} open={open} />
        {leg.name && leg.name !== leg.ref && <span className="leg-name">{leg.name}</span>}
      </td>
      <td className="num">{formatLength(leg.lengthM)}</td>
      <td className="num">{leg.dropM >= 0 ? `↓ ${leg.dropM}` : `↑ ${-leg.dropM}`} m</td>
      <td>
        {next ? <PisteSign leg={next} open={ctx.pisteOpen(next)} small /> : <DestinationLabel to={to} ctx={ctx} />}
      </td>
      <td className="lt-go">
        {route && (
          <RouteButton label={`Route naar ${leg.ref ? `piste ${leg.ref}` : (leg.name ?? 'piste')}`} onClick={route} />
        )}
      </td>
    </tr>
  );
}

const DIFFICULTY_CLASS: Record<Difficulty, string> = {
  novice: 'blue',
  easy: 'blue',
  intermediate: 'red',
  advanced: 'black',
  expert: 'black',
  freeride: 'route',
};
const DIFFICULTY_NAME: Record<string, string> = {
  blue: 'blauw',
  red: 'rood',
  black: 'zwart',
  route: 'skiroute',
};

/** A piste number as on a piste sign: bold, in a thick frame of its colour, with a dot for open or closed. */
function PisteSign({ leg, open, small }: { leg: Leg; open: Open; small?: boolean }) {
  // Without a tag a piste counts as red (as in routing): never show a beginner a blue that is not.
  const colour = DIFFICULTY_CLASS[leg.difficulty ?? 'intermediate'];
  const label = leg.ref ? leg.ref.replace(/;/g, '/') : '–';
  const what = `${leg.ref ? `Piste ${leg.ref}` : (leg.name ?? 'Verbinding')}, ${DIFFICULTY_NAME[colour]}${
    open === true ? ', open' : open === false ? ', dicht' : ''
  }`;
  return (
    <span className={`piste-sign ${colour}${small ? ' small' : ''}`} title={what} aria-label={what} role="img">
      {label}
      {open != null && <span className={`dot ${open ? 'on' : 'off'}`} aria-hidden="true" />}
    </span>
  );
}

function destText(to: Destination, ctx: Ctx): string {
  return to.kind === 'valley' ? to.name : to.names.map((n, i) => ctx.statusName(to.statusIds[i]) ?? n).join(' / ');
}

/** Where a descent ends: at a lift (with its status) or in the valley. */
function DestinationLabel({ to, ctx }: { to: Destination; ctx: Ctx }) {
  if (to.kind === 'valley')
    return (
      <span className="dest valley">
        <ValleyIcon /> {to.name}
      </span>
    );
  return (
    <span className="dest lifts">
      {to.names.map((n, i) => {
        const id = to.statusIds[i];
        const open = id ? ctx.openOf(`lift:${id}`) : null;
        return (
          <span key={n} className={`dest-lift ${accent(open)}`}>
            <LiftIcon type="chair_lift" small /> {ctx.statusName(id) ?? n}
          </span>
        );
      })}
    </span>
  );
}

function RouteButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      className="route-btn"
      aria-label={label}
      title={label}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
    >
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M12 2.5 4.6 20.6l.8.8L12 18.4l6.6 3 .8-.8z" fill="currentColor" />
      </svg>
    </button>
  );
}

export function formatLength(m: number): string {
  if (m < 1000) return `${Math.round(m / 10) * 10} m`;
  return `${(m / 1000).toLocaleString('nl-NL', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} km`;
}

const kindOf = (type?: string) =>
  type === 'gondola' || type === 'cable_car' || type === 'mixed_lift'
    ? 'gondola'
    : type === 'chair_lift'
      ? 'chair'
      : type === 'magic_carpet'
        ? 'carpet'
        : type
          ? 'drag'
          : 'unknown';

const KIND_NAME = {
  gondola: 'Gondel',
  chair: 'Stoeltjeslift',
  drag: 'Sleeplift',
  carpet: 'Lopende band',
  unknown: 'Lift',
};

/** The kind of lift, drawn small: a cabin on a cable, a chair, a T-bar, a conveyor belt. */
function LiftIcon({ type, small }: { type?: string; small?: boolean }) {
  const kind = kindOf(type);
  const s = small ? 12 : 20;
  return (
    <svg
      viewBox="0 0 24 24"
      width={s}
      height={s}
      className="lift-icon"
      role={small ? undefined : 'img'}
      aria-hidden={small ? true : undefined}
      aria-label={small ? undefined : KIND_NAME[kind]}
    >
      <title>{KIND_NAME[kind]}</title>
      <path d="M2 5 22 2" stroke="currentColor" strokeWidth="1.6" fill="none" />
      {kind === 'gondola' && (
        <>
          <path d="M12 3.5V8" stroke="currentColor" strokeWidth="1.6" />
          <rect x="6" y="8" width="12" height="12" rx="3" fill="currentColor" />
          <rect x="8" y="10.5" width="3.3" height="3.5" rx="0.6" fill="var(--surface)" />
          <rect x="12.7" y="10.5" width="3.3" height="3.5" rx="0.6" fill="var(--surface)" />
        </>
      )}
      {kind === 'chair' && (
        <path
          d="M12 3.5V11M7 11h10M7 11v6h10M7 17l-1 3M17 17l1 3"
          stroke="currentColor"
          strokeWidth="1.8"
          fill="none"
          strokeLinecap="round"
        />
      )}
      {kind === 'drag' && (
        <path
          d="M12 3.5V16M7 16h10M7 16v2M17 16v2"
          stroke="currentColor"
          strokeWidth="1.8"
          fill="none"
          strokeLinecap="round"
        />
      )}
      {kind === 'carpet' && (
        <>
          <rect x="3" y="14" width="18" height="5" rx="2.5" fill="none" stroke="currentColor" strokeWidth="1.6" />
          <path d="M8 16.5h8" stroke="currentColor" strokeWidth="1.6" />
        </>
      )}
      {kind === 'unknown' && <circle cx="12" cy="13" r="5" fill="currentColor" />}
    </svg>
  );
}

function PersonIcon() {
  return (
    <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true">
      <circle cx="12" cy="7" r="4" fill="currentColor" />
      <path d="M4 21c0-4.4 3.6-8 8-8s8 3.6 8 8z" fill="currentColor" />
    </svg>
  );
}

function ValleyIcon() {
  return (
    <svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true">
      <path d="M2 19 9 8l4 6 3-4 6 9z" fill="currentColor" />
    </svg>
  );
}
