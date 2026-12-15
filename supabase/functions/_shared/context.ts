// Everything Soipie knows, as compact Dutch text for the system prompt.
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';
import { tripDays, viennaDate, viennaTime } from './time.ts';
import { loadSoipenRows } from './soipenData.ts';
import { computeSnapshot } from './soipenCompute.ts';
import { busText, loadBus } from './busText.ts';
import type { StaticPlace } from './staticPlaces.ts';
import { standings, type C88Participant, type C88Submission, type C88Task } from './crazy88.ts';

export const MAX_CONTEXT_CHARS = 24_000;
const MENU_CHARS = 600;
const NAV_AREAS = 'Stubnerkogel, Graukogel, Gibfelbahn, Goldbergbahn';

const POLL_TITLE: Record<string, string> = {
  ski_area: 'Skiberg',
  ski_time: 'Skitijd (ieder kiest zelf)',
  lunch_place: 'Lunchplek (samen met lunchtijd één besluit)',
  lunch_time: 'Lunchtijd',
  apres_place: 'Après-ski plek',
  apres_or_spa: 'Après-ski of spa',
  dinner_place: 'Avondeten',
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- untyped database rows
type Row = Record<string, any>;

function ago(iso: string, now: Date): string {
  const min = Math.round((now.getTime() - new Date(iso).getTime()) / 60_000);
  return min < 60 ? `${min} min geleden` : `${Math.floor(min / 60)} u ${min % 60} min geleden`;
}

/** The Soipen-meter as it stands right now: computed from the drinks and bar visits at the moment of the question. */
export async function soipenLive(db: SupabaseClient, now: Date): Promise<string> {
  const snap = computeSnapshot(await loadSoipenRows(db, now), now);
  return [
    `Groep: ${snap.group}% (${snap.mode.label})`,
    ...snap.people.map(
      (p) =>
        `- ${p.name}: ${p.score}%, ${p.drinksToday} drankjes vandaag${p.lastBar ? `, laatst in ${p.lastBar}` : ''}`,
    ),
  ].join('\n');
}

/** Live facts that go with the question itself, so they outweigh anything older Soipie said in the conversation. */
export function liveNote(now: Date, soipen: string): string {
  const { h, m } = viennaTime(now);
  return `[Live stand om ${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}. Dit gaat vóór alles wat eerder in dit gesprek staat; oudere scores zijn verouderd.]\n# Soipen-meter (live)\n${soipen}`;
}

/** The Crazy 88 standings and the latest approved tasks, compact. */
export function crazy88Text(
  tasks: Row[],
  subs: Row[],
  parts: Row[],
  profiles: Row[],
  name: Map<string, string>,
): string {
  if (!tasks.length) return 'Nog niet gestart.';
  const rank = standings(
    tasks as C88Task[],
    subs as C88Submission[],
    parts as C88Participant[],
    profiles as { id: string; display_name: string }[],
  );
  const title = new Map(tasks.map((t: Row) => [t.id, `#${t.id} ${t.title}`]));
  const recent = subs
    .filter((s: Row) => s.status === 'approved')
    .sort((a: Row, b: Row) => String(b.created_at).localeCompare(String(a.created_at)))
    .slice(0, 5)
    .map((s: Row) => {
      const who = parts.filter((p: Row) => p.submission_id === s.id).map((p: Row) => name.get(p.user_id) ?? '?');
      return `- ${title.get(s.task_id) ?? s.task_id}: ${who.join(', ')}`;
    });
  const waiting = subs.filter((s: Row) => s.status === 'pending').length;
  return [
    `Klassement: ${rank.map((r) => `${r.rank}. ${r.name} ${r.points} pt (${r.tasks} opdr.)`).join('; ')}.`,
    waiting ? `${waiting} inzending(en) wachten op beoordeling.` : '',
    recent.length ? `Laatst goedgekeurd:\n${recent.join('\n')}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

export async function buildContext(
  db: SupabaseClient,
  now: Date,
  opts: { weather?: string; staticPlaces?: StaticPlace[]; soipen?: string } = {},
): Promise<string> {
  const [
    { data: profiles },
    { data: polls },
    { data: options },
    { data: votes },
    { data: house },
    { data: places },
    { data: lifts },
    { data: locations },
    { data: c88Tasks },
    { data: c88Subs },
    { data: c88Parts },
    bus,
  ] = await Promise.all([
    db.from('profiles').select('id, display_name'),
    db.from('polls').select('id, day, kind, decided_option_id').order('day'),
    db.from('poll_options').select('id, poll_id, label, place_id, value'),
    db.from('votes').select('poll_id, user_id, option_id'),
    db.from('house_info').select('section, title, markdown, sort').order('sort'),
    db.from('places').select('id, name, kind, menu_text, menu_url, lat, lng, osm_id'),
    db.from('lift_status').select('id, name, kind, is_open, updated_at, area, position'),
    db.from('locations').select('user_id, lat, lng, updated_at'),
    db.from('crazy88_tasks').select('id, title, points, kind, min_people').order('id'),
    db.from('crazy88_submissions').select('id, task_id, submitted_by, status, created_at'),
    db.from('crazy88_participants').select('submission_id, user_id'),
    loadBus(),
  ]);
  const name = new Map((profiles ?? []).map((p: Row) => [p.id, p.display_name]));
  const { h, m } = viennaTime(now);
  const today = viennaDate(now);

  const planning: string[] = [];
  for (const d of tripDays()) {
    const dayPolls = (polls ?? []).filter((p: Row) => p.day === d.date);
    if (!dayPolls.length) continue;
    planning.push(`${d.label}${d.date === today ? ' (vandaag)' : ''}:`);
    for (const p of dayPolls) {
      const opts = (options ?? []).filter((o: Row) => o.poll_id === p.id);
      const decided = opts.find((o: Row) => o.id === p.decided_option_id);
      if (decided) {
        planning.push(`- ${POLL_TITLE[p.kind] ?? p.kind}: BESLOTEN → ${decided.label}`);
        continue;
      }
      const tally = opts
        .map((o: Row) => {
          const who = (votes ?? [])
            .filter((v: Row) => v.option_id === o.id)
            .map((v: Row) => name.get(v.user_id) ?? '?');
          return `${o.label} (${who.length}${who.length ? `: ${who.join(', ')}` : ''})`;
        })
        .join('; ');
      planning.push(`- ${POLL_TITLE[p.kind] ?? p.kind}: nog open — ${tally || 'geen opties'}`);
    }
  }

  const houseText = (house ?? []).map((s: Row) => `### ${s.title}\n${s.markdown}`).join('\n\n');
  const closed = (lifts ?? []).filter((l: Row) => !l.is_open);
  const liftUpdated = (lifts ?? [])
    .map((l: Row) => l.updated_at)
    .sort()
    .pop();
  const liftText = lifts?.length
    ? `Laatst bijgewerkt ${liftUpdated ? ago(liftUpdated, now) : 'onbekend'}. Dicht: ${closed.map((l: Row) => l.name).join(', ') || 'niets'}.`
    : 'Liftstatus onbekend.';

  const c88Text = crazy88Text(c88Tasks ?? [], c88Subs ?? [], c88Parts ?? [], profiles ?? [], name);

  const soipenText = opts.soipen ?? (await soipenLive(db, now));

  const locText = (locations ?? [])
    .map(
      (l: Row) =>
        `- ${name.get(l.user_id) ?? '?'}: ${l.lat.toFixed(4)}, ${l.lng.toFixed(4)} (${ago(l.updated_at, now)})`,
    )
    .join('\n');

  // Database places carry menus; map places (OpenStreetMap + Google) carry cuisine, mountain and score.
  const dbPlaces = (places ?? []).filter((p: Row) => p.kind !== 'house');
  const inDb = new Set(dbPlaces.flatMap((p: Row) => [p.osm_id, String(p.name).toLowerCase()]).filter(Boolean));
  const mapOnly = (opts.staticPlaces ?? []).filter((p) => !inDb.has(p.osmId) && !inDb.has(p.name.toLowerCase()));
  const byOsm = new Map((opts.staticPlaces ?? []).filter((p) => p.osmId).map((p) => [p.osmId, p]));
  const facts = (p: Partial<StaticPlace> | undefined, kind: string) =>
    [kind, p?.area, p?.cuisine?.replace(/;/g, '/'), p?.rating != null ? `★${p.rating}` : ''].filter(Boolean).join(', ');
  const placesText = (menuChars: number) =>
    [
      ...dbPlaces.map((p: Row) => {
        const menu =
          p.menu_text && menuChars > 0
            ? `\n  Menu: ${String(p.menu_text).slice(0, menuChars)}`
            : p.menu_url
              ? ` (menu: ${p.menu_url})`
              : '';
        return `- ${p.name} [${facts(byOsm.get(p.osm_id), p.kind)}]${menu}`;
      }),
      ...mapOnly.map((p) => `- ${p.name} [${facts(p, p.kind)}]`),
    ].join('\n');

  const assemble = (menuChars: number) =>
    [
      `# Nu\n${today}, ${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')} in Bad Gastein. Reis: zo 28 feb – za 6 mrt 2027, 10 personen, Panorama Spa Lodges (Das Schiller), Kötschachtaler Straße 5.\nDagen: ${tripDays()
        .map((d) => `${d.label} = ${d.date}`)
        .join(', ')}.`,
      `# Planning\n${planning.join('\n') || 'Nog niets gepland.'}`,
      `# Huis\n${houseText}`,
      `# Liften\n${liftText}`,
      `# Weer\n${opts.weather || 'Onbekend.'}`,
      `# Bus\n${bus ? busText(now, bus) : 'Dienstregeling nu niet beschikbaar: verwijs naar de Berg-tab.'}`,
      `# Bestemmingen voor de navigatie\nBergen: ${NAV_AREAS}. Verder: Huis, en de plekken hieronder.`,
      `# Soipen-meter\n${soipenText}`,
      `# Crazy 88 (fotospel: opdrachten in de Crazy 88-tab, punten voor iedereen op een goedgekeurde foto)\n${c88Text}`,
      `# Laatst bekende locaties\n${locText || 'Niemand deelt zijn locatie.'}`,
      `# Plekken (naam [soort, berg, keuken, Google-score])\n${placesText(menuChars)}`,
    ].join('\n\n');

  for (const menuChars of [MENU_CHARS, 200, 0]) {
    const text = assemble(menuChars);
    if (text.length <= MAX_CONTEXT_CHARS) return text;
  }
  return assemble(0).slice(0, MAX_CONTEXT_CHARS);
}
