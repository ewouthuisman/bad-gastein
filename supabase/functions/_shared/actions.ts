// Soipie as an agent: the model ends a reply with one [[actie:{...}]] marker, this module checks it against what the app
// knows and turns it into a proposal with a Dutch confirmation line. Nothing runs until the person taps ✅ on that card.
// A text marker instead of native function calling, so it works the same on every model we fall back to (Gemma has none).
// Pure: no database, no network. Shared with the app's unit tests.
import { addDays, tripDays, viennaDate, viennaToUtc, weekday } from './time.ts';
import { CHECKED, type Row } from './db.ts';

export type PlaceKind = Row<'places'>['kind'];
export type DrinkKind = Row<'drinks'>['kind'];

export const ACTION_KINDS = ['poll', 'vote', 'reminder', 'ping', 'drink', 'place'] as const;
export type ActionKind = (typeof ACTION_KINDS)[number];

export const POLL_KINDS = [
  'ski_area',
  'ski_time',
  'lunch_place',
  'lunch_time',
  'apres_place',
  'apres_or_spa',
  'dinner_place',
] as const;
export type PollKind = (typeof POLL_KINDS)[number];

export const POLL_LABEL: Record<PollKind, string> = {
  ski_area: 'Skiberg',
  ski_time: 'Skitijd',
  lunch_place: 'Lunch',
  lunch_time: 'Lunchtijd',
  apres_place: 'Après-ski',
  apres_or_spa: 'Après of spa',
  dinner_place: 'Avondeten',
};

/** Polls whose options are places, and the kind a new place gets. */
const PLACE_POLL: Partial<Record<PollKind, PlaceKind>> = {
  lunch_place: 'restaurant',
  apres_place: 'apres',
  dinner_place: 'dinner',
};
const TIME_POLL = new Set<PollKind>(['lunch_time', 'ski_time']);

export const DRINKS: Record<DrinkKind, string> = {
  beer_03: 'Bier 0,3',
  beer_05: 'Bier 0,5',
  jager: 'Jägermeister',
  wine: 'Wijn',
  shot: 'Shot',
  gluhwein: 'Glühwein',
};

const PLACE_KINDS: Partial<Record<PlaceKind, string>> = {
  restaurant: 'restaurant',
  apres: 'après',
  dinner: 'avondeten',
  other: 'overig',
};

export const MAX_POLL_OPTIONS = 5;
export const MAX_DRINKS = 5;
export const MAX_REMINDER_DAYS = 7;
/** A card left unanswered this long can no longer be confirmed: the situation it describes may have changed. */
export const ACTION_TTL_MS = 30 * 60_000;

// ---------------------------------------------------------------------------------------------------------------------
// What the model is told.

export const ACTION_PROMPT = `# Acties
Je kunt ook dingen dóen voor degene met wie je praat. Doe dat alleen als die er duidelijk om vraagt ("zet een stemming klaar", "stem voor mij op X", "herinner me om 16:00", "vraag Bram waar hij is", "log een biertje", "voeg plek X toe").
Sluit dan af met precies één markering op een eigen regel: [[actie:{...}]] met geldige JSON. De app laat een bevestigingskaart zien met ✅/❌; pas na ✅ gebeurt het.
Zeg in je tekst kort wat je klaarzet en dat ze moeten bevestigen. Zeg NOOIT dat het al gedaan is. Eén actie per bericht.
Regels als (App: voorstel "…" — uitgevoerd) in eerdere berichten zet de app erbij; schrijf die zelf nooit, gebruik altijd [[actie:...]].
Dagen: "YYYY-MM-DD", "vandaag", "morgen" of een weekdag ("do"). Soorten stemmingen: ski_area (skiberg), ski_time (skitijd), lunch_place (lunch), lunch_time (lunchtijd), apres_place (après-ski), apres_or_spa (après of spa), dinner_place (avondeten).
- Stemming klaarzetten (opties toevoegen en iedereen een melding): {"type":"stemming","dag":"2027-03-04","soort":"dinner_place","opties":["Plek A","Plek B","Plek C"]}
  Bij lunch, après en avondeten zijn de opties plekken: gebruik exact de namen uit "# Plekken", hooguit ${MAX_POLL_OPTIONS}. Kies 2-4 plekken die het best bij de wens passen (soort, keuken, berg, score). Staat er niets dat precies past (bijvoorbeeld een gerecht dat nergens genoemd wordt), kies dan de meest waarschijnlijke en zeg eerlijk dat het een gok is.
- Stemmen of je stem wijzigen: {"type":"stem","dag":"morgen","soort":"lunch_place","optie":"Wengeralm"}
- Herinnering: {"type":"herinnering","dag":"vandaag","tijd":"16:00","tekst":"Naar de spa","voor":"ik"} — "voor" is "ik", "iedereen" of een lijst namen.
- "Waar ben je?" sturen: {"type":"ping","wie":"Bram"}
- Drankje loggen (alleen voor de vrager zelf): {"type":"drankje","soort":"beer_05","aantal":1} — soorten: ${Object.entries(
  DRINKS,
)
  .map(([k, v]) => `${k} (${v})`)
  .join(', ')}.
- Plek toevoegen: {"type":"plek","naam":"Naam","soort":"restaurant|apres|dinner|other","website":"https://..."} (website mag weg).`;

// ---------------------------------------------------------------------------------------------------------------------
// Parsing the reply.

const MARK = /\[\[actie:\s*(\{[\s\S]*?\})\s*\]\]/i;

/** Splits the action marker off a reply. `raw` is the parsed JSON, or `invalid` when the marker is there but broken. */
export function parseAction(reply: string): { text: string; raw?: Record<string, unknown>; invalid?: boolean } {
  const m = MARK.exec(reply);
  if (!m) return { text: reply };
  const text = reply
    .replace(new RegExp(MARK, 'gi'), '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  try {
    const raw = JSON.parse(m[1]);
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) return { text, raw };
  } catch {
    /* fall through */
  }
  return { text, invalid: true };
}

// ---------------------------------------------------------------------------------------------------------------------
// What the app knows, to check a proposal against.

export interface PlaceRef {
  name: string;
  kind: PlaceKind;
  /** Row in the places table; absent for map places nobody has used yet. */
  dbId?: string;
  osmId?: string;
  lat?: number;
  lng?: number;
  website?: string;
}

export interface World {
  now: Date;
  userId: string;
  isAdmin: boolean;
  profiles: { id: string; display_name: string }[];
  polls: { id: string; day: string; kind: string; decided_option_id: string | null }[];
  options: { id: string; poll_id: string; label: string; value: string | null; place_id: string | null }[];
  votes: { poll_id: string; user_id: string; option_id: string }[];
  places: PlaceRef[];
}

export interface NewOption {
  label: string;
  value?: string;
  placeId?: string;
  /** A map place that has no database row yet: created when the action runs. */
  place?: PlaceRef;
}

export type Proposal =
  | {
      kind: 'poll';
      summary: string;
      payload: {
        pollId: string | null;
        day: string;
        pollKind: PollKind;
        title: string;
        add: NewOption[];
        labels: string[];
      };
    }
  | { kind: 'vote'; summary: string; payload: { pollId: string; optionId: string; label: string; title: string } }
  | { kind: 'reminder'; summary: string; payload: { dueAt: string; text: string; recipients: string[] | null } }
  | { kind: 'ping'; summary: string; payload: { targetId: string; name: string } }
  | { kind: 'drink'; summary: string; payload: { drink: DrinkKind; count: number } }
  | { kind: 'place'; summary: string; payload: { name: string; placeKind: PlaceKind; website: string | null } };

export type Resolved = { ok: true; proposal: Proposal } | { ok: false; error: string };

// ---------------------------------------------------------------------------------------------------------------------
// Helpers.

export function norm(s: string): string {
  return s
    .toLowerCase()
    .replace(/ß/g, 'ss')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

type Match<T> = { one: T } | { many: T[] } | { none: true };

/** Exact (normalised) name first; otherwise a unique partial match. */
export function matchName<T>(query: string, items: T[], nameOf: (t: T) => string): Match<T> {
  const q = norm(query);
  if (!q) return { none: true };
  const exact = items.filter((i) => norm(nameOf(i)) === q);
  if (exact.length) return { one: exact[0] };
  const partial = items.filter((i) => {
    const n = norm(nameOf(i));
    return n.includes(q) || (n.length >= 4 && q.includes(n)) || n.split(' ')[0] === q;
  });
  if (partial.length === 1) return { one: partial[0] };
  return partial.length ? { many: partial } : { none: true };
}

const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '');
const fail = (error: string): Resolved => ({ ok: false, error });
const list = (names: string[]) =>
  names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} en ${names[names.length - 1]}`;

const WEEKDAYS: Record<string, number> = {
  zo: 0,
  zondag: 0,
  ma: 1,
  maandag: 1,
  di: 2,
  dinsdag: 2,
  wo: 3,
  woensdag: 3,
  do: 4,
  donderdag: 4,
  vr: 5,
  vrijdag: 5,
  za: 6,
  zaterdag: 6,
};

/** "morgen", "do", "donderdag 4 maart" or "2027-03-04" as a date. Weekdays mean the trip day (or the next one from today). */
export function parseDay(v: unknown, now: Date): string | null {
  const s = str(v);
  const today = viennaDate(now);
  if (!s) return today;
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const n = norm(s);
  if (n === 'vandaag' || n === 'vanavond') return today;
  if (n === 'morgen' || n === 'morgenavond') return addDays(today, 1);
  if (n === 'overmorgen') return addDays(today, 2);
  const wd = WEEKDAYS[n.split(' ')[0]];
  if (wd === undefined) return null;
  const trip = tripDays()
    .map((d) => d.date)
    .filter((d) => weekday(d) === wd);
  const upcoming = trip.find((d) => d >= today) ?? trip[0];
  if (upcoming) return upcoming;
  for (let i = 0; i < 7; i++) if (weekday(addDays(today, i)) === wd) return addDays(today, i);
  return null;
}

const ALIASES: Record<string, PollKind> = {
  skiberg: 'ski_area',
  berg: 'ski_area',
  skitijd: 'ski_time',
  lunch: 'lunch_place',
  lunchplek: 'lunch_place',
  lunchtijd: 'lunch_time',
  apres: 'apres_place',
  apres_ski: 'apres_place',
  apresski: 'apres_place',
  apres_of_spa: 'apres_or_spa',
  avondeten: 'dinner_place',
  diner: 'dinner_place',
  eten: 'dinner_place',
  dinner: 'dinner_place',
};

export function parsePollKind(v: unknown): PollKind | null {
  const s = norm(str(v)).replace(/ /g, '_');
  if ((POLL_KINDS as readonly string[]).includes(s)) return s as PollKind;
  return ALIASES[s] ?? null;
}

export function dayLabel(date: string): string {
  return tripDays().find((d) => d.date === date)?.label ?? date.split('-').reverse().slice(0, 2).join('-');
}

const pollTitle = (kind: PollKind, day: string) => `${POLL_LABEL[kind]} ${dayLabel(day)}`;

function hhmm(v: unknown): string | null {
  const m = /^(\d{1,2})[:.u]?(\d{2})?$/.exec(str(v).replace(/\s*uur$/, ''));
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2] ?? '0');
  return h < 24 && min < 60 ? `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}` : null;
}

function optionName(o: World['options'][number]): string {
  return o.label;
}

// ---------------------------------------------------------------------------------------------------------------------
// Each action.

function resolvePoll(raw: Record<string, unknown>, w: World): Resolved {
  const kind = parsePollKind(raw.soort ?? raw.kind);
  if (!kind) return fail('welke stemming? (lunch, après, avondeten, …)');
  const day = parseDay(raw.dag ?? raw.day, w.now);
  if (!day || !tripDays().some((d) => d.date === day))
    return fail(
      `stemmingen zijn er alleen voor de dagen van de reis (${tripDays()[0].label} – ${tripDays().at(-1)!.label}).`,
    );
  const title = pollTitle(kind, day);
  const poll = w.polls.find((p) => p.day === day && p.kind === kind);
  if (poll?.decided_option_id) return fail(`'${title}' is al besloten.`);
  if (!poll && !w.isAdmin) return fail(`er is geen stemming '${title}', en alleen een admin kan die aanmaken.`);
  const existing = poll ? w.options.filter((o) => o.poll_id === poll.id) : [];

  const wanted = (Array.isArray(raw.opties ?? raw.options) ? ((raw.opties ?? raw.options) as unknown[]) : [])
    .map(str)
    .filter(Boolean);
  if (wanted.length > MAX_POLL_OPTIONS) return fail(`hooguit ${MAX_POLL_OPTIONS} opties tegelijk.`);
  const add: NewOption[] = [];
  const labels: string[] = [];
  const placeKind = PLACE_POLL[kind];
  for (const want of wanted) {
    const have = matchName(want, existing, optionName);
    if ('one' in have) {
      labels.push(have.one.label);
      continue;
    }
    if (placeKind) {
      const p = matchName(want, w.places, (x) => x.name);
      if ('many' in p) return fail(`'${want}' kan van alles zijn: ${list(p.many.slice(0, 4).map((x) => x.name))}.`);
      if ('none' in p)
        return fail(`'${want}' ken ik niet als plek. Voeg hem eerst toe, of kies een plek van de kaart.`);
      if (add.some((a) => a.label === p.one.name) || existing.some((o) => o.place_id && o.place_id === p.one.dbId))
        continue;
      add.push(p.one.dbId ? { label: p.one.name, placeId: p.one.dbId } : { label: p.one.name, place: p.one });
      labels.push(p.one.name);
    } else if (TIME_POLL.has(kind) && hhmm(want)) {
      const t = hhmm(want)!;
      if (existing.some((o) => o.value === t)) continue;
      add.push({ label: t, value: t });
      labels.push(t);
    } else {
      return fail(`'${want}' is geen optie bij ${POLL_LABEL[kind]}. Wel: ${list(existing.map((o) => o.label))}.`);
    }
  }
  if (!wanted.length && poll) labels.push(...existing.map((o) => o.label));

  const verb = poll ? (add.length ? 'klaarzetten' : 'opnieuw onder de aandacht brengen') : 'aanmaken';
  const opts = add.length
    ? ` met ${add.length === 1 ? '1 nieuwe optie' : `${add.length} ${poll ? 'nieuwe ' : ''}opties`}: ${list(add.map((a) => a.label))}`
    : '';
  return {
    ok: true,
    proposal: {
      kind: 'poll',
      summary: `Stemming '${title}' ${verb}${opts}? Iedereen krijgt een melding.`,
      payload: { pollId: poll?.id ?? null, day, pollKind: kind, title, add, labels },
    },
  };
}

function resolveVote(raw: Record<string, unknown>, w: World): Resolved {
  const kind = parsePollKind(raw.soort ?? raw.kind);
  if (!kind) return fail('op welke stemming? (lunch, après, avondeten, …)');
  const day = parseDay(raw.dag ?? raw.day, w.now);
  if (!day) return fail('voor welke dag?');
  const title = pollTitle(kind, day);
  const poll = w.polls.find((p) => p.day === day && p.kind === kind);
  if (!poll) return fail(`er is geen stemming '${title}'.`);
  if (poll.decided_option_id) return fail(`'${title}' is al besloten; stemmen kan niet meer.`);
  const options = w.options.filter((o) => o.poll_id === poll.id);
  const want = str(raw.optie ?? raw.option);
  const byLabel = matchName(want, options, optionName);
  const hit =
    'one' in byLabel
      ? byLabel
      : matchName(
          want,
          options.filter((o) => o.value),
          (o) => o.value!,
        );
  if ('many' in hit) return fail(`'${want}' past op meer opties: ${list(hit.many.map((o) => o.label))}.`);
  if ('none' in hit)
    return fail(`'${want}' staat niet in '${title}'. Opties: ${list(options.map((o) => o.label)) || 'nog geen'}.`);
  const mine = w.votes.find((v) => v.poll_id === poll.id && v.user_id === w.userId);
  if (mine?.option_id === hit.one.id) return fail(`je stemt al op '${hit.one.label}' bij '${title}'.`);
  const before = mine && options.find((o) => o.id === mine.option_id);
  const summary = before
    ? `Je stem bij '${title}' wijzigen van '${before.label}' naar '${hit.one.label}'?`
    : `Stemmen op '${hit.one.label}' bij '${title}'?`;
  return {
    ok: true,
    proposal: {
      kind: 'vote',
      summary,
      payload: { pollId: poll.id, optionId: hit.one.id, label: hit.one.label, title },
    },
  };
}

function resolveReminder(raw: Record<string, unknown>, w: World): Resolved {
  const time = hhmm(raw.tijd ?? raw.time);
  if (!time) return fail('hoe laat? (bijvoorbeeld 16:00)');
  const text = str(raw.tekst ?? raw.text).slice(0, 200);
  if (!text) return fail('waaraan moet ik herinneren?');
  const explicitDay = str(raw.dag ?? raw.day);
  let day = parseDay(explicitDay, w.now);
  if (!day) return fail('voor welke dag?');
  let due = viennaToUtc(day, time);
  // "om 9 uur" said in the evening means tomorrow morning.
  if (!explicitDay && due.getTime() <= w.now.getTime()) {
    day = addDays(day, 1);
    due = viennaToUtc(day, time);
  }
  if (due.getTime() <= w.now.getTime()) return fail(`${time} is al geweest.`);
  if (due.getTime() - w.now.getTime() > MAX_REMINDER_DAYS * 86_400_000)
    return fail(`hooguit ${MAX_REMINDER_DAYS} dagen vooruit.`);

  const voor = raw.voor ?? raw.to ?? 'ik';
  const names = (Array.isArray(voor) ? voor : [voor]).map(str).filter(Boolean);
  let recipients: string[] | null = [];
  let who: string;
  if (names.some((n) => ['iedereen', 'allemaal', 'groep', 'de groep', 'all'].includes(norm(n)))) {
    recipients = null;
    who = 'iedereen';
  } else {
    const people: string[] = [];
    for (const n of names.length ? names : ['ik']) {
      if (['ik', 'mij', 'me', 'mezelf', 'zelf'].includes(norm(n))) {
        recipients.push(w.userId);
        people.push('jou');
        continue;
      }
      const p = matchName(n, w.profiles, (x) => x.display_name);
      if (!('one' in p)) return fail(`'${n}' ken ik niet in de groep.`);
      recipients.push(p.one.id);
      people.push(p.one.id === w.userId ? 'jou' : p.one.display_name);
    }
    recipients = [...new Set(recipients)];
    who = list([...new Set(people)]);
  }
  const today = viennaDate(w.now);
  const when =
    day === today ? `vandaag ${time}` : day === addDays(today, 1) ? `morgen ${time}` : `${dayLabel(day)} ${time}`;
  return {
    ok: true,
    proposal: {
      kind: 'reminder',
      summary: `Herinnering voor ${who}, ${when}: '${text}'?`,
      payload: { dueAt: due.toISOString(), text, recipients },
    },
  };
}

function resolvePing(raw: Record<string, unknown>, w: World): Resolved {
  const name = str(raw.wie ?? raw.who);
  if (!name) return fail('wie moet ik zoeken?');
  const p = matchName(name, w.profiles, (x) => x.display_name);
  if ('many' in p) return fail(`welke ${name}? ${list(p.many.map((x) => x.display_name))}.`);
  if ('none' in p) return fail(`'${name}' ken ik niet in de groep.`);
  if (p.one.id === w.userId) return fail('jezelf pingen heeft weinig zin.');
  return {
    ok: true,
    proposal: {
      kind: 'ping',
      summary: `${p.one.display_name} een 'Waar ben je?' sturen?`,
      payload: { targetId: p.one.id, name: p.one.display_name },
    },
  };
}

function resolveDrink(raw: Record<string, unknown>, w: World): Resolved {
  const who = str(raw.voor ?? raw.wie ?? '');
  if (who && !['ik', 'mij', 'me'].includes(norm(who))) {
    const p = matchName(who, w.profiles, (x) => x.display_name);
    if (!('one' in p) || p.one.id !== w.userId) return fail('je kunt alleen je eigen drankjes loggen.');
  }
  const s = norm(str(raw.soort ?? raw.kind)).replace(/ /g, '_');
  const drink = (Object.keys(DRINKS) as DrinkKind[]).find(
    (k) => k === s || norm(DRINKS[k]) === norm(str(raw.soort ?? raw.kind)),
  );
  if (!drink) return fail(`welk drankje? (${Object.values(DRINKS).join(', ')})`);
  const count = Math.round(Number(raw.aantal ?? raw.count ?? 1));
  if (!Number.isFinite(count) || count < 1) return fail('hoeveel?');
  if (count > MAX_DRINKS) return fail(`hooguit ${MAX_DRINKS} tegelijk. Rustig aan met loggen, niet met drinken.`);
  return {
    ok: true,
    proposal: { kind: 'drink', summary: `${count}× ${DRINKS[drink]} loggen voor jou?`, payload: { drink, count } },
  };
}

function resolvePlace(raw: Record<string, unknown>, w: World): Resolved {
  const name = str(raw.naam ?? raw.name).slice(0, 80);
  if (!name) return fail('hoe heet de plek?');
  const kind =
    norm(str(raw.soort ?? raw.kind))
      .replace(/ /g, '_')
      .replace(/^apres_ski$/, 'apres')
      .replace(/^avondeten$/, 'dinner') || 'restaurant';
  if (!isPlaceKind(kind) || !PLACE_KINDS[kind]) return fail('wat voor plek? (restaurant, après, avondeten of overig)');
  if (w.places.some((p) => norm(p.name) === norm(name))) return fail(`'${name}' staat al op de kaart.`);
  const site = str(raw.website ?? raw.url);
  const website = /^https?:\/\/[^\s]+$/i.test(site) ? site : null;
  return {
    ok: true,
    proposal: {
      kind: 'place',
      summary: `Plek '${name}' (${PLACE_KINDS[kind]}) toevoegen?`,
      payload: { name, placeKind: kind, website },
    },
  };
}

const TYPES: Record<string, (raw: Record<string, unknown>, w: World) => Resolved> = {
  stemming: resolvePoll,
  poll: resolvePoll,
  stem: resolveVote,
  vote: resolveVote,
  herinnering: resolveReminder,
  reminder: resolveReminder,
  ping: resolvePing,
  waar_ben_je: resolvePing,
  drankje: resolveDrink,
  drink: resolveDrink,
  plek: resolvePlace,
  place: resolvePlace,
};

/** Checks a proposed action against the app's data. Never throws: a bad proposal becomes a Dutch error. */
export function resolveAction(raw: Record<string, unknown>, w: World): Resolved {
  const type = norm(str(raw.type)).replace(/ /g, '_');
  const fn = TYPES[type];
  if (!fn) return fail(`'${str(raw.type)}' kan ik (nog) niet.`);
  try {
    return fn(raw, w);
  } catch (e) {
    return fail(`dat snapte ik niet (${(e as Error).message}).`);
  }
}

/** True when a card can no longer be confirmed. */
export const isExpired = (createdAt: string, now: Date) => now.getTime() - Date.parse(createdAt) > ACTION_TTL_MS;

const isPlaceKind = (k: string): k is PlaceKind => (CHECKED.places.kind as readonly string[]).includes(k);

/** Database places first (they carry ids), then map places nobody has used yet. */
export function mergePlaces(
  db: {
    id: string;
    name: string;
    kind: PlaceKind;
    osm_id?: string | null;
    lat?: number | null;
    lng?: number | null;
    website?: string | null;
  }[],
  map: { name: string; kind: string; osmId?: string; lat: number; lng: number; website?: string }[],
): PlaceRef[] {
  const rows: PlaceRef[] = db
    .filter((p) => p.kind !== 'house')
    .map((p) => ({
      name: p.name,
      kind: p.kind,
      dbId: p.id,
      osmId: p.osm_id ?? undefined,
      lat: p.lat ?? undefined,
      lng: p.lng ?? undefined,
      website: p.website ?? undefined,
    }));
  const osm = new Set(rows.map((r) => r.osmId).filter(Boolean));
  const names = new Set(rows.map((r) => norm(r.name)));
  for (const p of map) {
    if ((p.osmId && osm.has(p.osmId)) || names.has(norm(p.name))) continue;
    rows.push({
      name: p.name,
      kind: isPlaceKind(p.kind) ? p.kind : 'other',
      osmId: p.osmId,
      lat: p.lat,
      lng: p.lng,
      website: p.website,
    });
    names.add(norm(p.name));
  }
  return rows;
}

/** Short status for the model's history, so it knows what happened to what it proposed. */
export function historyNote(a: { summary: string; status: string; result?: string | null }): string {
  const status: Record<string, string> = {
    pending: 'wacht op bevestiging',
    running: 'bezig',
    done: 'uitgevoerd',
    cancelled: 'geannuleerd',
    failed: 'mislukt',
    expired: 'verlopen',
  };
  return `(App: voorstel "${a.summary}" — ${status[a.status] ?? a.status}${a.result ? `: ${a.result}` : ''})`;
}
