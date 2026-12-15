import { useRef, useState, type MouseEvent, type PointerEvent } from 'react';
import { tally, type TallyVote } from './tally';
import type { AppPlace } from '../map/places';
import type { PlaceKind } from '../nav/types';
import { AREA_LABEL, type AreaKey } from '../nav/areas';
import { safeUrl } from '../../lib/safeUrl';
import { formatRating, formatWalk, groupByCuisine } from './placeList';
import { Overlay } from '../../lib/Overlay';

export type PollKind =
  'lunch_place' | 'apres_place' | 'dinner_place' | 'ski_area' | 'ski_time' | 'lunch_time' | 'apres_or_spa';

export interface Poll {
  id: string;
  day: string;
  kind: PollKind;
  decided_option_id: string | null;
}

export interface PollOption {
  id: string;
  label: string;
  value?: string | null;
  place_id: string | null;
  created_by: string | null;
}

export type Proposal = { place: AppPlace } | { newName: string; link: string } | { text: string };

export interface PollCardProps {
  poll: Poll;
  options: PollOption[];
  votes: TallyVote[];
  names: Map<string, string>;
  myUserId: string;
  isAdmin: boolean;
  places: AppPlace[];
  /** Ski area decided for this day; lunch suggestions are limited to what is reachable there. */
  area?: AreaKey | null;
  /** Rendered inside a PollGroup: no card, no decide/reset controls. */
  embedded?: boolean;
  onVote: (optionId: string) => void;
  onDecide: (optionId: string) => void;
  onUndecide: () => void;
  onReset: () => void;
  onPropose: (p: Proposal) => void;
  onRoute: (placeId: string) => void;
  onRemoveOption: (optionId: string) => void;
}

export const POLL_TITLE: Record<PollKind, string> = {
  ski_area: 'Welke berg?',
  ski_time: 'Hoe laat skiën? (ieder kiest zelf)',
  lunch_place: 'Waar lunchen we?',
  lunch_time: 'Hoe laat lunch?',
  apres_place: 'Welke après-ski?',
  apres_or_spa: 'Après-ski of spa/zwembad?',
  dinner_place: 'Waar eten we vanavond?',
};

const LONG_PRESS_MS = 500;

/** The page a long press on a place offers to open: its own website, else its Google Maps page. */
export const placeSite = (p: AppPlace): string | undefined => safeUrl(p.website) ?? safeUrl(p.google?.mapsUri);

/**
 * Tap proposes a place; holding it ~half a second asks to open its website instead. Moving the finger (scrolling
 * the list) cancels the press, and the click that follows a long press is swallowed so it does not also propose.
 */
function useLongPress(onLong: (p: AppPlace) => void) {
  const timer = useRef<number | undefined>(undefined);
  const start = useRef<{ x: number; y: number } | null>(null);
  const fired = useRef(false);
  const cancel = () => {
    window.clearTimeout(timer.current);
    start.current = null;
  };
  return (p: AppPlace) => ({
    onPointerDown: (e: PointerEvent) => {
      fired.current = false;
      start.current = { x: e.clientX, y: e.clientY };
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => {
        fired.current = true;
        start.current = null;
        onLong(p);
      }, LONG_PRESS_MS);
    },
    onPointerMove: (e: PointerEvent) => {
      if (start.current && Math.hypot(e.clientX - start.current.x, e.clientY - start.current.y) > 10) cancel();
    },
    onPointerUp: cancel,
    onPointerLeave: cancel,
    onPointerCancel: cancel,
    onContextMenu: (e: MouseEvent) => e.preventDefault(),
    /** True when this click ends a long press and must be ignored. */
    wasLong: () => {
      const f = fired.current;
      fired.current = false;
      return f;
    },
  });
}

const PLACE_KIND: Partial<Record<PollKind, PlaceKind>> = {
  lunch_place: 'restaurant',
  apres_place: 'apres',
  dinner_place: 'dinner',
};

export function PollCard(props: PollCardProps) {
  const { poll, options, votes, names, myUserId, isAdmin, places, area, embedded } = props;
  const [picking, setPicking] = useState(false);
  const [text, setText] = useState('');
  const [newName, setNewName] = useState('');
  const [link, setLink] = useState('');
  const [query, setQuery] = useState('');
  const [siteOf, setSiteOf] = useState<AppPlace | null>(null);
  const press = useLongPress((p) => setSiteOf(p));
  const placeKind = PLACE_KIND[poll.kind];
  const rows = tally(options, votes, names);
  const resetBtn = isAdmin && !embedded && (
    <button
      type="button"
      className="reset-poll"
      aria-label="Stemming resetten"
      title="Stemming resetten"
      onClick={() => window.confirm('Alle stemmen en het besluit van deze stemming wissen?') && props.onReset()}
    >
      ↺
    </button>
  );
  const mine = votes.find((v) => v.user_id === myUserId)?.option_id;
  const decided = options.find((o) => o.id === poll.decided_option_id);
  const leader = rows[0]?.count ? rows[0].optionId : null;
  const byId = new Map(options.map((o) => [o.id, o]));
  const candidates = placeKind
    ? places
        .filter((p) => p.kind === placeKind || (placeKind === 'dinner' && p.kind === 'restaurant' && !p.nodeId))
        .filter((p) => poll.kind !== 'lunch_place' || (!!area && p.area === area))
        .filter((p) => !options.some((o) => o.label === p.name))
        .filter((p) => p.name.toLowerCase().includes(query.toLowerCase()))
    : [];
  const groups =
    picking && placeKind
      ? groupByCuisine(
          candidates,
          places.find((p) => p.kind === 'house'),
        )
      : [];
  const placeOf = (o: PollOption) => places.find((p) => p.dbId === o.place_id || p.id === o.place_id);

  if (decided && !embedded) {
    const place = placeOf(decided);
    return (
      <div className="card poll decided">
        {resetBtn}
        <h3>{POLL_TITLE[poll.kind]}</h3>
        <p>
          <strong>Besloten: {decided.label}</strong>
        </p>
        {place && (place.menuText || place.menuUrl) && (
          <details>
            <summary>Menukaart</summary>
            {place.menuText && <pre className="menu-text">{place.menuText}</pre>}
            {safeUrl(place.menuUrl) && (
              <a href={safeUrl(place.menuUrl)} target="_blank" rel="noreferrer">
                Menukaart openen
              </a>
            )}
          </details>
        )}
        <div className="row">
          {decided.place_id && (
            <button type="button" className="btn small primary" onClick={() => props.onRoute(decided.place_id!)}>
              Route
            </button>
          )}
          {isAdmin && (
            <button type="button" className="btn small" onClick={props.onUndecide}>
              Besluit terugdraaien
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className={embedded ? 'subpoll' : 'card poll'}>
      {resetBtn}
      {embedded ? <h4>{POLL_TITLE[poll.kind]}</h4> : <h3>{POLL_TITLE[poll.kind]}</h3>}
      {poll.kind === 'lunch_place' &&
        (area ? (
          <p className="muted">Alleen plekken die je op de piste bereikt vanaf {AREA_LABEL[area]}.</p>
        ) : (
          <p className="muted">Kies eerst bij Skiën welke berg, dan zie je welke lunchplekken daar bereikbaar zijn.</p>
        ))}
      <div className="options">
        {rows.map((r) => {
          const o = byId.get(r.optionId)!;
          return (
            <div key={o.id} className="option">
              <button
                type="button"
                className={`btn option-btn ${mine === o.id ? 'primary' : ''}`}
                onClick={() => props.onVote(o.id)}
              >
                {o.label} <span className="count">{r.count}</span>
              </button>
              {(isAdmin || o.created_by === myUserId) && (
                <button
                  type="button"
                  className="remove-option"
                  aria-label={`Verwijder ${o.label}`}
                  onClick={() => props.onRemoveOption(o.id)}
                >
                  ✕
                </button>
              )}
              {r.voters.length > 0 && <div className="voters muted">{r.voters.join(', ')}</div>}
            </div>
          );
        })}
        {!options.length && <p className="muted">Nog geen opties. Stel er een voor!</p>}
      </div>
      <div className="row">
        <button type="button" className="btn small" onClick={() => setPicking(true)}>
          {placeKind ? 'Plek voorstellen' : 'Optie voorstellen'}
        </button>
        {isAdmin && !embedded && poll.kind !== 'ski_time' && (
          <button
            type="button"
            className="btn small primary"
            disabled={!leader}
            onClick={() => leader && props.onDecide(leader)}
          >
            Besluit
          </button>
        )}
      </div>

      {picking && !placeKind && (
        <Overlay onClose={() => setPicking(false)}>
          <div className="card" role="dialog" aria-label="Optie voorstellen">
            <h2>Optie voorstellen</h2>
            <label className="field">
              {POLL_TITLE[poll.kind]}
              <input
                value={text}
                type={poll.kind === 'ski_time' || poll.kind === 'lunch_time' ? 'time' : 'text'}
                onChange={(e) => setText(e.target.value)}
              />
            </label>
            <div className="row">
              <button
                type="button"
                className="btn primary"
                disabled={!text.trim()}
                onClick={() => {
                  props.onPropose({ text: text.trim() });
                  setText('');
                  setPicking(false);
                }}
              >
                Toevoegen
              </button>
              <button type="button" className="btn" onClick={() => setPicking(false)}>
                Annuleren
              </button>
            </div>
          </div>
        </Overlay>
      )}

      {picking && placeKind && (
        <Overlay onClose={() => setPicking(false)}>
          <div className="card" role="dialog" aria-label="Plek voorstellen">
            <h2>Plek voorstellen</h2>
            <input
              className="search"
              placeholder="Zoeken…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              aria-label="Zoeken"
            />
            {groups.length > 0 && (
              <div className="place-head muted" aria-hidden="true">
                <span />
                <span>Google</span>
                <span>Lopen vanaf huis</span>
              </div>
            )}
            <div className="place-list">
              {groups.map((g) => (
                <section key={g.cuisine} aria-label={g.cuisine}>
                  <h3>{g.cuisine}</h3>
                  {g.places.map(({ place: p, walk }) => {
                    const { wasLong, ...handlers } = press(p);
                    return (
                      <button
                        key={p.id}
                        type="button"
                        className="place-row"
                        aria-label={p.name}
                        {...handlers}
                        onClick={() => {
                          if (wasLong()) return;
                          props.onPropose({ place: p });
                          setPicking(false);
                        }}
                      >
                        <span className="name">{p.name}</span>
                        <span className="rating">{formatRating(p)}</span>
                        <span className="walk">{walk ? formatWalk(walk) : '–'}</span>
                      </button>
                    );
                  })}
                </section>
              ))}
              {!groups.length && <p className="muted">Geen plekken gevonden.</p>}
            </div>
            {groups.length > 0 && (
              <p className="muted small-hint">Tik om voor te stellen, houd vast voor de website.</p>
            )}
            <label className="field">
              Nieuwe plek
              <input value={newName} onChange={(e) => setNewName(e.target.value)} />
            </label>
            <label className="field">
              Link (optioneel)
              <input value={link} onChange={(e) => setLink(e.target.value)} inputMode="url" />
            </label>
            <div className="row">
              <button
                type="button"
                className="btn primary"
                disabled={!newName.trim()}
                onClick={() => {
                  props.onPropose({ newName: newName.trim(), link: safeUrl(link) ?? '' });
                  setPicking(false);
                }}
              >
                Toevoegen
              </button>
              <button type="button" className="btn" onClick={() => setPicking(false)}>
                Annuleren
              </button>
            </div>
          </div>
        </Overlay>
      )}

      {siteOf && (
        <Overlay onClose={() => setSiteOf(null)}>
          <div className="card" role="dialog" aria-label="Naar de website">
            <h2>{siteOf.name}</h2>
            {placeSite(siteOf) ? (
              <>
                <p>
                  {safeUrl(siteOf.website)
                    ? 'Wil je naar de website?'
                    : 'Geen eigen website bekend. Wil je naar Google Maps?'}
                </p>
                <div className="row">
                  <a
                    className="btn primary"
                    href={placeSite(siteOf)}
                    target="_blank"
                    rel="noreferrer"
                    onClick={() => setSiteOf(null)}
                  >
                    {safeUrl(siteOf.website) ? 'Naar de website' : 'Naar Google Maps'}
                  </a>
                  <button type="button" className="btn" onClick={() => setSiteOf(null)}>
                    Annuleren
                  </button>
                </div>
              </>
            ) : (
              <>
                <p className="muted">Van deze plek is geen website bekend.</p>
                <div className="row">
                  <button type="button" className="btn" onClick={() => setSiteOf(null)}>
                    Sluiten
                  </button>
                </div>
              </>
            )}
          </div>
        </Overlay>
      )}
    </div>
  );
}
