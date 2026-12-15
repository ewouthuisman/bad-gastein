import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { BusData } from './bus';
import type { StreetRouter } from './streets';
import { busGraph, fallbackGraphOf, planRoute, walkGraph, type Plan, type PlanInput } from './plan';
import type { GEdge, SkiGraph } from './types';
import type { AppPlace } from '../map/places';
import type { MapPerson } from '../map/layers';
import type { MyPosition } from '../location/useLocationSharing';
import type { Profile } from '../../lib/types';
import { DIFFICULTY_LABELS } from '../../auth/ProfileSheet';
import { AREAS, type AreaKey } from './areas';

export interface NavPanelProps {
  graph: SkiGraph;
  places: AppPlace[];
  people: MapPerson[];
  position: MyPosition | null;
  closedStatusIds: Set<string>;
  notes: Map<string, string>;
  maxDifficulty: Profile['max_difficulty'];
  onDifficultyChange: (d: Profile['max_difficulty']) => void;
  onRoute: (edges: GEdge[]) => void;
  initialFrom?: string;
  initialTo?: string;
  /** How to list a destination that is a point of its own (the end of a piste) rather than a place or lift station. */
  toLabel?: string;
  /** What to call endpoint values in the route; see PlanInput. */
  names?: Record<string, string>;
  /** Switch "met de bus" on when arriving from a link that asks for it. */
  initialBus?: boolean;
  /** Ski area to start in (the one the group decided on); the user can still switch. */
  initialArea?: AreaKey | null;
  statusNote?: string;
  /** Bus network and timetable; the "met de bus" switch only shows when this is given. */
  bus?: BusData | null;
  /** The current time, for the bus wait; defaults to now. */
  now?: Date;
  /** Streets and paths; walks follow them instead of the straight line when given. */
  streets?: StreetRouter | null;
  /**
   * Shows "Start route" under a route: starts turn-by-turn navigation with it, and a way to work it out again
   * from where you are when you leave it.
   */
  onStart?: (plan: Extract<Plan, { route: unknown }>, replan: (position: MyPosition) => Plan | null) => void;
}

const BUS_PREF = 'nav-bus';

function savedBusPref(): boolean {
  try {
    return localStorage.getItem(BUS_PREF) === '1';
  } catch {
    return false;
  }
}

/** First choice in Van/Naar: where you are or where you go, broadly. */
type Scope = 'here' | `area:${AreaKey}` | 'dorp' | 'mensen' | '';

/** The scope an endpoint value belongs to, so a preset value shows up in the right lists. */
function scopeOf(value: string, p: NavPanelProps): Scope {
  if (!value) return '';
  if (value === 'here') return 'here';
  if (value.startsWith('area:')) return value as Scope;
  if (value.startsWith('person:')) return 'mensen';
  if (value.startsWith('node:')) {
    const area = p.graph.nodes.find((n) => n.id === value.slice(5).split('|')[0])?.area;
    return area ? `area:${area}` : 'dorp';
  }
  const area = p.places.find((x) => x.id === value)?.area;
  return area ? `area:${area}` : 'dorp';
}

/** A dropdown of restaurants and bars, split by kind. */
const placeGroups = (list: AppPlace[]) =>
  (
    [
      ['restaurant', 'Restaurants'],
      ['apres', 'Après'],
      ['dinner', 'Diner'],
    ] as const
  ).map(([kind, label]) => {
    const items = list.filter((p) => p.kind === kind).sort((a, b) => a.name.localeCompare(b.name, 'nl'));
    return items.length ? (
      <optgroup key={kind} label={label}>
        {items.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </optgroup>
    ) : null;
  });

export function NavPanel(props: NavPanelProps) {
  const { places, people, onRoute } = props;
  const [from, setFrom] = useState(props.initialFrom ?? 'here');
  const [to, setTo] = useState(props.initialTo ?? '');
  const [fromScope, setFromScope] = useState<Scope>(() => scopeOf(props.initialFrom ?? 'here', props));
  const [toScope, setToScope] = useState<Scope>(() =>
    props.initialTo ? scopeOf(props.initialTo, props) : props.initialArea ? `area:${props.initialArea}` : '',
  );
  useEffect(() => {
    if (props.initialFrom) {
      setFrom(props.initialFrom);
      setFromScope(scopeOf(props.initialFrom, props));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.initialFrom]);
  useEffect(() => {
    if (!props.initialTo) return;
    setTo(props.initialTo);
    setToScope(scopeOf(props.initialTo, props));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.initialTo]);
  useEffect(() => {
    // The group decided on a mountain: offer it as the place to go, unless a destination is already set.
    if (props.initialArea && !to) setToScope(`area:${props.initialArea}`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.initialArea]);
  const [byBus, setByBus] = useState(() => props.initialBus || savedBusPref());
  const useBus = byBus && !!props.bus;
  const minute = Math.floor((props.now ?? new Date()).getTime() / 60_000);
  // With the bus switched on, its stops and rides join the graph; the router then picks bus or walking by time.
  // Walks through the village then follow the streets and paths instead of the straight line.
  const walkable = useMemo(() => walkGraph(props.graph, props.streets ?? null), [props.graph, props.streets]);
  const graph = useMemo(
    () => (useBus ? busGraph(walkable, props.bus!, new Date(minute * 60_000), props.streets ?? null) : walkable),
    [useBus, walkable, props.bus, minute, props.streets],
  );
  // Only built when an ordinary route fails.
  const fallbackGraph = useMemo(() => {
    let built: SkiGraph | null = null;
    return () =>
      (built ??= fallbackGraphOf(graph, walkable, {
        useBus,
        bus: props.bus,
        now: new Date(minute * 60_000),
        streets: props.streets ?? null,
      }));
  }, [graph, useBus, walkable, props.bus, minute, props.streets]);

  const stops = useMemo(
    () => graph.nodes.filter((n) => n.stop).sort((a, b) => a.label!.localeCompare(b.label!, 'nl')),
    [graph],
  );
  // One entry per name: a lift drawn as several nodes (the Angertal conveyor belts) is listed once.
  const liftsIn = useMemo(() => {
    const byArea = new Map<string, { label: string; value: string }[]>();
    const byLabel = new Map<string, { area: string; ids: string[] }>();
    for (const n of graph.nodes) {
      if (!n.label || n.stop) continue;
      const k = `${n.area ?? ''}|${n.label}`;
      const entry = byLabel.get(k) ?? byLabel.set(k, { area: n.area ?? '', ids: [] }).get(k)!;
      entry.ids.push(n.id);
    }
    for (const [k, { area, ids }] of byLabel) {
      const list = byArea.get(area) ?? byArea.set(area, []).get(area)!;
      list.push({ label: k.slice(k.indexOf('|') + 1), value: `node:${ids.join('|')}` });
    }
    for (const list of byArea.values()) list.sort((a, b) => a.label.localeCompare(b.label, 'nl'));
    return (area: string) => byArea.get(area) ?? [];
  }, [graph]);
  const house = places.find((p) => p.kind === 'house');
  const located = people.filter((p) => p.lat != null);

  const input: PlanInput | null = to
    ? {
        from,
        to,
        graph,
        fallbackGraph,
        useBus,
        hasBus: !!props.bus,
        places,
        people,
        position: props.position,
        closedStatusIds: props.closedStatusIds,
        notes: props.notes,
        maxDifficulty: props.maxDifficulty,
        streets: props.streets ?? null,
        names: props.names,
      }
    : null;
  const result = useMemo(
    () => (input ? planRoute(input) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      from,
      to,
      graph,
      fallbackGraph,
      useBus,
      props.maxDifficulty,
      props.closedStatusIds,
      props.position,
      places,
      people,
      props.notes,
      props.streets,
      props.names,
    ],
  );
  // Rerouting during navigation uses whatever is current then (closed lifts, the bus at that minute).
  const latest = useRef(input);
  latest.current = input;
  const replan = useCallback((position: MyPosition): Plan | null => {
    const i = latest.current;
    return i ? planRoute({ ...i, from: 'here', position }) : null;
  }, []);

  useEffect(() => {
    onRoute(result && 'drawn' in result && result.drawn ? result.drawn : []);
  }, [result, onRoute]);

  const scopes = (isFrom: boolean) => (
    <>
      {isFrom ? <option value="here">📍 Huidige locatie</option> : <option value="">Kies een bestemming…</option>}
      <optgroup label="Bergen">
        {AREAS.map((a) => (
          <option key={a.key} value={`area:${a.key}`}>
            ⛰ {a.label}
          </option>
        ))}
      </optgroup>
      <optgroup label="Dal">
        <option value="dorp">🏘 Huis, dorp en bushaltes</option>
        {located.length > 0 && <option value="mensen">👥 Iemand uit de groep</option>}
      </optgroup>
    </>
  );

  /** The second choice: a spot within the chosen mountain, the valley, or the group. */
  const spots = (scope: Scope) => {
    if (scope.startsWith('area:')) {
      const area = scope.slice(5);
      const lifts = liftsIn(area);
      const label = AREAS.find((a) => a.key === area)?.anchorLift;
      return (
        <>
          <option value={scope}>Dalstation{label ? ` (${label})` : ''}</option>
          {props.toLabel &&
            props.initialTo?.startsWith('node:') &&
            scopeOf(props.initialTo, props) === scope &&
            !lifts.some((l) => l.value === props.initialTo) && <option value={props.initialTo}>{props.toLabel}</option>}
          {lifts.length > 0 && (
            <optgroup label="Liften">
              {lifts.map((l) => (
                <option key={l.value} value={l.value}>
                  {l.label}
                </option>
              ))}
            </optgroup>
          )}
          {placeGroups(places.filter((p) => p.area === area))}
        </>
      );
    }
    if (scope === 'mensen') {
      return (
        <>
          <option value="">Kies iemand…</option>
          {located.map((p) => (
            <option key={p.id} value={`person:${p.id}`}>
              {p.name}
            </option>
          ))}
        </>
      );
    }
    return (
      <>
        <option value="">Kies een plek…</option>
        {house && <option value={house.id}>🏠 Huis</option>}
        {stops.length > 0 && (
          <optgroup label="Bushaltes">
            {stops.map((n) => (
              <option key={n.id} value={`node:${n.id}`}>
                {n.label!.replace(/^Halte /, '')}
              </option>
            ))}
          </optgroup>
        )}
        {placeGroups(places.filter((p) => !p.area && p.kind !== 'house'))}
      </>
    );
  };

  // Choosing a mountain goes to its valley station straight away; the list below narrows it down.
  const pickScope = (scope: Scope, set: (v: string) => void, setScope: (s: Scope) => void) => {
    setScope(scope);
    set(scope === 'here' || scope.startsWith('area:') ? scope : '');
  };

  return (
    <div className="card nav">
      <div className="nav-endpoint">
        <label className="field">
          Van
          <select value={fromScope} onChange={(e) => pickScope(e.target.value as Scope, setFrom, setFromScope)}>
            {scopes(true)}
          </select>
        </label>
        {fromScope !== 'here' && (
          <select aria-label="Van: plek" className="nav-spot" value={from} onChange={(e) => setFrom(e.target.value)}>
            {spots(fromScope)}
          </select>
        )}
      </div>
      <div className="nav-endpoint">
        <label className="field">
          Naar
          <select value={toScope} onChange={(e) => pickScope(e.target.value as Scope, setTo, setToScope)}>
            {scopes(false)}
          </select>
        </label>
        {toScope && (
          <select aria-label="Naar: plek" className="nav-spot" value={to} onChange={(e) => setTo(e.target.value)}>
            {toScope.startsWith('area:') && !to && <option value="">Kies een plek…</option>}
            {spots(toScope)}
          </select>
        )}
      </div>
      <label className="field">
        Max. niveau
        <select
          value={props.maxDifficulty}
          onChange={(e) => props.onDifficultyChange(e.target.value as Profile['max_difficulty'])}
        >
          {Object.entries(DIFFICULTY_LABELS).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
      </label>
      {props.bus && (
        <label className="switch">
          <input
            type="checkbox"
            checked={byBus}
            onChange={(e) => {
              setByBus(e.target.checked);
              try {
                localStorage.setItem(BUS_PREF, e.target.checked ? '1' : '0');
              } catch {
                /* preference not saved */
              }
            }}
          />
          🚌 Met de bus in plaats van lopen
        </label>
      )}
      {props.statusNote && <p className="muted">{props.statusNote}</p>}
      {result && 'error' in result && result.error && <p className="error">{result.error}</p>}
      {result && 'route' in result && result.route && (
        <>
          {result.note && <p className="muted">{result.note}</p>}
          {result.notes.map((n) => (
            <p key={n} className="muted">
              {n}
            </p>
          ))}
          {result.usesBus && props.bus && (
            <p className="muted">
              🚌 {props.bus.source}. De wachttijd is een schatting; de haltes liggen bij benadering.
            </p>
          )}
          <p className="muted">
            ± {result.route.minutes} min · {(result.route.totalM / 1000).toFixed(1)} km
          </p>
          {result.steps.length ? (
            <ol className="steps" aria-label="Route">
              {result.steps.map((s, i) => (
                <li key={i}>{s}</li>
              ))}
            </ol>
          ) : (
            <p>Je bent er al, op een paar stappen na.</p>
          )}
          {props.onStart && (
            <button type="button" className="btn primary nav-start" onClick={() => props.onStart!(result, replan)}>
              ▶ Start route
            </button>
          )}
        </>
      )}
    </div>
  );
}
