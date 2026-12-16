import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { MapView } from '../map/LazyMapView';
import type { AppPlace } from '../map/places';
import type { MapPerson } from '../map/layers';
import type { MyPosition } from '../location/useLocationSharing';
import { requestCompass, turn, useCompass } from './compass';
import { bearing, cumulative, distanceLabel, guidanceAt, pointAt, progressOn, STEP_ICON } from './guidance';
import type { Plan } from './plan';
import type { SkiGraph } from './types';

export type RoutePlan = Extract<Plan, { route: unknown }>;

export interface NavScreenProps {
  plan: RoutePlan;
  /** The route again from where you are now, for when you leave it. */
  replan: (position: MyPosition) => Plan | null;
  position: MyPosition | null;
  graph: SkiGraph | null;
  places: AppPlace[];
  people: MapPerson[];
  onClose: () => void;
  now?: Date;
}

const VOICE_PREF = 'nav-voice';
const COMPASS_PREF = 'nav-compass';
/** Facing further than this from the way to go: a hint to turn. */
const TURN_HINT_DEG = 50;
/** Further than this from the route (or the GPS accuracy, when worse) counts as off the route. */
const OFF_ROUTE_M = 50;
const REPLAN_EVERY_MS = 15_000;

function pref(key: string): boolean {
  try {
    return localStorage.getItem(key) !== '0';
  } catch {
    return true;
  }
}

function savePref(key: string, on: boolean) {
  try {
    localStorage.setItem(key, on ? '1' : '0');
  } catch {
    /* preference not saved */
  }
}

/** Whether navigation uses the compass (on unless turned off). */
export const compassWanted = () => pref(COMPASS_PREF);

/** Which way to turn, facing `heading`, to face `want`; null when you already face about that way. */
export function turnHint(heading: number, want: number): string | null {
  const d = turn(heading, want);
  if (Math.abs(d) < TURN_HINT_DEG) return null;
  if (Math.abs(d) > 135) return '↩︎ Draai je om';
  return d > 0 ? '↱ Draai naar rechts' : '↰ Draai naar links';
}

function speak(text: string) {
  try {
    if (!('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'nl-NL';
    window.speechSynthesis.speak(u);
  } catch {
    /* no voice */
  }
}

const hhmmOf = (d: Date) => d.toLocaleTimeString('nl-NL', { hour: '2-digit', minute: '2-digit' });

/** Turn-by-turn navigation over the full screen: the step to follow on top, time and distance left below. */
export function NavScreen({ plan: initial, replan, position, graph, places, people, onClose, now }: NavScreenProps) {
  const [plan, setPlan] = useState(initial);
  const [follow, setFollow] = useState(true);
  const [voice, setVoice] = useState(() => pref(VOICE_PREF));
  const [compassOn, setCompassOn] = useState(() => pref(COMPASS_PREF));
  const [compassDenied, setCompassDenied] = useState(false);
  const heading = useCompass(compassOn && !compassDenied);
  const [showSteps, setShowSteps] = useState(false);
  const [rerouted, setRerouted] = useState(false);
  const along = useRef(0);
  const offCount = useRef(0);
  const lastReplan = useRef(0);
  const { guide } = plan;
  const cum = useMemo(() => cumulative(guide.line), [guide]);

  // Where you are along the route; without a position, at its start.
  const progress = useMemo(() => {
    if (!position) return null;
    const p = progressOn(guide.line, cum, position, along.current);
    return p;
  }, [position, guide, cum]);
  if (progress && progress.offM <= Math.max(OFF_ROUTE_M, position?.accuracy ?? 0)) along.current = progress.alongM;
  const alongM = along.current;
  const g = guidanceAt(guide, alongM);
  const offRoute = !!progress && progress.offM > Math.max(OFF_ROUTE_M, position?.accuracy ?? 0);

  // Off the route on two fixes in a row: the route again from here, at most every 15 s.
  useEffect(() => {
    if (!position || !progress) return;
    offCount.current = offRoute ? offCount.current + 1 : 0;
    if (offCount.current < 2 || Date.now() - lastReplan.current < REPLAN_EVERY_MS) return;
    lastReplan.current = Date.now();
    const next = replan(position);
    if (next && 'route' in next) {
      along.current = 0;
      offCount.current = 0;
      setPlan(next);
      setRerouted(true);
    }
  }, [position, progress, offRoute, replan]);
  useEffect(() => {
    if (!rerouted) return;
    const t = setTimeout(() => setRerouted(false), 4000);
    return () => clearTimeout(t);
  }, [rerouted]);

  // Speak each new step, and the arrival.
  const spoken = useRef<string | null>(null);
  const say = g.arrived ? 'Je bent er.' : (g.current?.text ?? null);
  useEffect(() => {
    if (!say || spoken.current === say) return;
    spoken.current = say;
    if (voice) speak(say);
  }, [say, voice]);

  // Keep the screen on while navigating.
  useEffect(() => {
    type WakeLock = { release: () => Promise<void> };
    const nav = navigator as Navigator & { wakeLock?: { request: (t: 'screen') => Promise<WakeLock> } };
    let lock: WakeLock | null = null;
    let done = false;
    const acquire = () => {
      if (document.visibilityState !== 'visible' || !nav.wakeLock) return;
      nav.wakeLock
        .request('screen')
        .then((l) => {
          if (done) void l.release();
          else lock = l;
        })
        .catch(() => undefined);
    };
    acquire();
    document.addEventListener('visibilitychange', acquire);
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => {
      done = true;
      void lock?.release().catch(() => undefined);
      document.removeEventListener('visibilitychange', acquire);
      window.removeEventListener('keydown', onKey);
    };
  }, [onClose]);

  // The way to go from here: along the route, or back to it when off it.
  const way = useMemo(() => {
    if (!position || !guide.line.length) return null;
    const here = offRoute ? position : pointAt(guide.line, cum, alongM);
    const ahead = pointAt(guide.line, cum, alongM + 40);
    const from = pointAt(guide.line, cum, Math.max(0, alongM - 5));
    const b = offRoute ? bearing(position, pointAt(guide.line, cum, alongM)) : bearing(from, ahead);
    return { here, bearing: Math.round(b) };
  }, [position, guide, cum, alongM, offRoute]);

  // You on the route (snapped when close), pointing where the phone points; without a compass, the way to go.
  const me = useMemo(
    () => way && { lat: way.here.lat, lng: way.here.lng, bearing: heading ?? way.bearing, compass: heading != null },
    [way, heading],
  );
  const hint =
    way && heading != null && !g.arrived && g.current?.kind !== 'lift' && g.current?.kind !== 'bus'
      ? turnHint(heading, way.bearing)
      : null;

  const share = guide.lengthM ? g.remainingM / guide.lengthM : 0;
  const minutesLeft = Math.max(0, Math.round(plan.route.minutes * share));
  const kmLeft = (plan.route.totalM * share) / 1000;
  const eta = new Date((now ?? new Date()).getTime() + minutesLeft * 60_000);

  // On <body>, over the tab bar: inside the scrolling page iOS would keep it under the tab bar.
  return createPortal(
    <div className="navscreen" role="dialog" aria-label="Navigatie">
      <div className="navscreen-map">
        <MapView
          graph={graph}
          places={places}
          people={people}
          route={plan.drawn}
          me={me}
          follow={follow && !!me}
          onFollowBreak={() => setFollow(false)}
          bare
        />
      </div>

      <div className="nav-top">
        {g.arrived ? (
          <div className="nav-banner arrived">
            <span className="nav-icon" aria-hidden="true">
              🏁
            </span>
            <div className="nav-text">
              <div className="nav-dist">Je bent er!</div>
            </div>
          </div>
        ) : (
          <div className="nav-banner" aria-live="polite">
            <span className="nav-icon" aria-hidden="true">
              {STEP_ICON[g.current?.kind ?? 'walk']}
            </span>
            <div className="nav-text">
              {g.current ? (
                <>
                  <div className="nav-instr">{g.current.text}</div>
                  <div className="nav-dist">
                    {g.next ? `Over ${distanceLabel(g.toNextM)}` : `Nog ${distanceLabel(g.toNextM)}`}
                  </div>
                </>
              ) : (
                <div className="nav-instr">Je bent er al, op een paar stappen na.</div>
              )}
            </div>
          </div>
        )}
        {!g.arrived && g.next && (
          <div className="nav-then">
            Daarna <span aria-hidden="true">{STEP_ICON[g.next.kind]}</span> {g.next.text}
          </div>
        )}
        {!position && <div className="nav-chip">📍 Wachten op je locatie…</div>}
        {offRoute && !rerouted && <div className="nav-chip warn">Je bent van de route af</div>}
        {rerouted && <div className="nav-chip">Route opnieuw berekend</div>}
        {hint && (
          <div className="nav-chip turn" aria-live="polite">
            {hint}
          </div>
        )}
        {compassDenied && <div className="nav-chip">🧭 Kompas niet toegestaan</div>}
      </div>

      {!follow && me && (
        <button type="button" className="nav-recenter" onClick={() => setFollow(true)}>
          ➤ Centreren
        </button>
      )}

      <div className="nav-bottom">
        {showSteps && (
          <ol className="nav-steps" aria-label="Alle stappen">
            {guide.steps.map((s, i) => (
              <li key={i} className={i === g.index ? 'now' : i < g.index ? 'done' : undefined}>
                <span aria-hidden="true">{STEP_ICON[s.kind]}</span> {s.text}
              </li>
            ))}
          </ol>
        )}
        <div className="nav-bottom-row">
          <button type="button" className="nav-round stop" aria-label="Navigatie stoppen" onClick={onClose}>
            ✕
          </button>
          <button
            type="button"
            className="nav-summary"
            onClick={() => setShowSteps((v) => !v)}
            aria-expanded={showSteps}
          >
            <span className="nav-min">{g.arrived ? 'Aangekomen' : `${minutesLeft} min`}</span>
            <span className="muted">
              {kmLeft.toFixed(1).replace('.', ',')} km · aankomst {hhmmOf(eta)}
              {plan.usesBus ? ' · 🚌' : ''}
            </span>
          </button>
          <button
            type="button"
            className="nav-round"
            aria-label={voice ? 'Gesproken aanwijzingen uit' : 'Gesproken aanwijzingen aan'}
            aria-pressed={voice}
            onClick={() => {
              const v = !voice;
              setVoice(v);
              if (!v) {
                try {
                  window.speechSynthesis?.cancel();
                } catch {
                  /* no voice */
                }
              }
              savePref(VOICE_PREF, v);
            }}
          >
            {voice ? '🔊' : '🔇'}
          </button>
          <button
            type="button"
            className="nav-round"
            aria-label={compassOn ? 'Kompas uit' : 'Kompas aan'}
            aria-pressed={compassOn && !compassDenied}
            onClick={() => {
              const v = !(compassOn && !compassDenied);
              setCompassOn(v);
              savePref(COMPASS_PREF, v);
              setCompassDenied(false);
              // Asked straight from the tap: the iPhone only shows its question then.
              if (v) void requestCompass().then((ok) => setCompassDenied(!ok));
            }}
          >
            {compassOn && !compassDenied ? '🧭' : <span className="off">🧭</span>}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
