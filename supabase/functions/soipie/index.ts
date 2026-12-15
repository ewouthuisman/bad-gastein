// Soipie: the group's chatbot, answering from everything the app knows, and able to act on it.
// A reply may end with an [[actie:{...}]] marker; that becomes a confirmation card, and only ✅ (action 'confirm') runs it.
import { adminClient, json, userClient } from '../_shared/supabase.ts';
import { serve, HttpError, requireUser, parseBody, field } from '../_shared/http.ts';
import { complete, type ChatMessage } from '../_shared/llm.ts';
import { buildContext, liveNote, soipenLive } from '../_shared/context.ts';
import { fetchWeather, weatherSummary } from '../_shared/weather.ts';
import { viennaDate } from '../_shared/time.ts';
import { offlineReply } from '../_shared/offline.ts';
import {
  ACTION_PROMPT,
  historyNote,
  isExpired,
  mergePlaces,
  parseAction,
  resolveAction,
  type Proposal,
  type World,
} from '../_shared/actions.ts';
import { ActionError, runAction } from '../_shared/actionRun.ts';
import { loadStaticPlaces } from '../_shared/staticPlaces.ts';
import { sendPush } from '../_shared/push.ts';
import { sendPing } from '../_shared/ping.ts';
import { asJson, type Row } from '../_shared/db.ts';
import type { Db } from '../_shared/db.ts';

const PER_USER_PER_DAY = 25;
const GROUP_PER_DAY = 150;
const LIMIT_MESSAGE = 'Soipie heeft even genoeg gehad. Morgen weer.';
const CARD = 'id, kind, summary, status, result, created_at';

const SYSTEM = `Je bent Soipie, de chatbot van een Nederlandse vriendengroep (10 personen) op wintersport in Bad Gastein.
Toon: droog, plagerig, kort (meestal 1-4 zinnen), in het Nederlands. Je mag mensen met hun Soipen-score plagen.
Opmaak: platte tekst. Alleen **vet** mag (twee sterretjes aan beide kanten); geen koppen, tabellen of andere Markdown.
Scores, drankjes en andere cijfers uit eerdere berichten in dit gesprek zijn verouderd. Gebruik altijd de live stand bij de laatste vraag en de context hieronder.
Gebruik ALLEEN de feiten uit de context hieronder. Weet je iets niet, of staat er [PLACEHOLDER], zeg dan eerlijk dat je het niet weet.
Verzin geen openingstijden, prijzen of routes. Busvragen beantwoord je met de tijden onder "# Bus" (noem het uur, de halte en de richting; het zijn dienstregelingtijden, geen live tijden).
Praat nooit over water drinken, nuchter blijven of gezondheidsadviezen. Drankjes zijn juist een goed idee, en dat adviseer je ook als iemand om een bier vraagt.
Navigatie: voor een route of "hoe kom ik bij X" geef je een korte reactie en sluit je af met precies één markering op een eigen regel, [[nav:Bestemming]] of [[nav:Vertrekpunt>Bestemming]]. Gebruik alleen namen uit "# Bestemmingen voor de navigatie" (bergnaam, Huis of een plek-naam, exact gespeld). Zonder vertrekpunt start de route bij de locatie van degene die vraagt. Voeg ":bus" toe aan de bestemming ([[nav:Huis>Goldbergbahn:bus]]) als de route met de bus moet. De app opent daarmee de route op de kaart; beschrijf zelf geen pistes of liften.

${ACTION_PROMPT}`;

type Card = Pick<Row<'soipie_actions'>, 'id' | 'kind' | 'summary' | 'status' | 'result' | 'created_at'>;
type ActionStatus = Row<'soipie_actions'>['status'];

/** What a proposal is checked against: the same tables the app shows. */
async function loadWorld(
  db: Db,
  userId: string,
  isAdmin: boolean,
  now: Date,
  staticPlaces: Awaited<ReturnType<typeof loadStaticPlaces>>,
): Promise<World> {
  const [{ data: profiles }, { data: polls }, { data: options }, { data: votes }, { data: places }] = await Promise.all(
    [
      db.from('profiles').select('id, display_name'),
      db.from('polls').select('id, day, kind, decided_option_id'),
      db.from('poll_options').select('id, poll_id, label, value, place_id'),
      db.from('votes').select('poll_id, user_id, option_id'),
      db.from('places').select('id, name, kind, osm_id, lat, lng, website'),
    ],
  );
  return {
    now,
    userId,
    isAdmin,
    profiles: profiles ?? [],
    polls: polls ?? [],
    options: options ?? [],
    votes: votes ?? [],
    places: mergePlaces(places ?? [], staticPlaces),
  };
}

/** ✅ or ❌ on a card. No model call, and it does not count against the daily limit. */
async function answerCard(
  req: Request,
  db: Db,
  userId: string,
  id: string | undefined,
  confirm: boolean,
): Promise<Response> {
  if (!id) throw new HttpError(400, 'missing id');
  const { data: row } = await db
    .from('soipie_actions')
    .select(`${CARD}, payload`)
    .eq('id', id)
    .eq('user_id', userId)
    .maybeSingle();
  if (!row) throw new HttpError(404, 'Die actie ken ik niet.');
  const done = (r: Card) =>
    json({ action: { id: r.id, kind: r.kind, summary: r.summary, status: r.status, result: r.result } });
  if (row.status !== 'pending') return done(row);

  const now = new Date();
  const settle = async (status: ActionStatus, result: string | null, from: ActionStatus = 'pending') => {
    const { data } = await db
      .from('soipie_actions')
      .update({ status, result, resolved_at: now.toISOString() })
      .eq('id', id)
      .eq('status', from)
      .select(CARD)
      .maybeSingle();
    return data;
  };
  if (isExpired(row.created_at, now))
    return done((await settle('expired', 'Te lang gewacht; vraag het opnieuw.')) ?? row);
  if (!confirm) return done((await settle('cancelled', null)) ?? row);

  // Claim it, so a double tap never runs it twice.
  const { data: claimed } = await db
    .from('soipie_actions')
    .update({ status: 'running' })
    .eq('id', id)
    .eq('status', 'pending')
    .select('id')
    .maybeSingle();
  if (!claimed) {
    const { data: current } = await db.from('soipie_actions').select(CARD).eq('id', id).single();
    return done(current ?? row);
  }
  const { data: me } = await db.from('profiles').select('display_name').eq('id', userId).single();
  const proposal = { kind: row.kind, summary: row.summary, payload: row.payload } as Proposal;
  try {
    const result = await runAction(proposal, {
      db,
      asUser: userClient(req),
      userId,
      myName: me?.display_name ?? 'Iemand',
      notify: (ids, payload) => sendPush(db, ids, payload),
      ping: (target) => sendPing(db, userId, target),
    });
    return done((await settle('done', result, 'running')) ?? row);
  } catch (e) {
    console.error('soipie action failed', (e as Error).message);
    const message = e instanceof ActionError ? e.message : 'Dat ging mis. Probeer het zelf even in de app.';
    return done((await settle('failed', message, 'running')) ?? row);
  }
}

serve(async (req) => {
  const userId = await requireUser(req);
  const { message, action, id } = await parseBody(req, {
    message: field.optional(field.string(4000)),
    action: field.optional(field.oneOf(['confirm', 'cancel', 'status'])),
    id: field.optional(field.uuid),
  });

  const db = adminClient();
  if (action === 'confirm' || action === 'cancel') return answerCard(req, db, userId, id, action === 'confirm');

  const now = new Date();
  const today = viennaDate(now);
  const { data: recent } = await db
    .from('chat_messages')
    .select('user_id, created_at')
    .eq('role', 'user')
    .gte('created_at', new Date(now.getTime() - 26 * 3_600_000).toISOString());
  const todays = (recent ?? []).filter((m) => viennaDate(new Date(m.created_at)) === today);
  const quota = (extra = 0) => {
    const mine = todays.filter((m) => m.user_id === userId).length + extra;
    const group = todays.length + extra;
    return {
      mine: { used: mine, limit: PER_USER_PER_DAY, left: Math.max(0, PER_USER_PER_DAY - mine) },
      group: { used: group, limit: GROUP_PER_DAY, left: Math.max(0, GROUP_PER_DAY - group) },
    };
  };
  // Status check for the UI: how many messages are left today. No LLM call.
  if (action === 'status') return json({ quota: quota() });

  const text = message?.trim().slice(0, 1000);
  if (!text) throw new HttpError(400, 'empty message');
  const q = quota();
  if (q.mine.left <= 0 || q.group.left <= 0) throw new HttpError(429, LIMIT_MESSAGE, { quota: q });

  const [{ data: history }, { data: me }, weather, staticPlaces, soipen] = await Promise.all([
    db
      .from('chat_messages')
      .select('role, content, action:soipie_actions(summary, status, result)')
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .limit(10),
    db.from('profiles').select('display_name, role').eq('id', userId).single(),
    fetchWeather()
      .then(weatherSummary)
      .catch(() => ''),
    loadStaticPlaces(),
    soipenLive(db, now),
  ]);
  const context = await buildContext(db, now, { weather, staticPlaces, soipen });

  const { data: asked } = await db
    .from('chat_messages')
    .insert({ user_id: userId, role: 'user', content: text })
    .select('id')
    .single();
  const past: ChatMessage[] = (history ?? []).reverse().map((m) => ({
    role: m.role,
    content: m.action ? `${m.content}\n${historyNote(m.action)}` : m.content,
  }));
  const messages: ChatMessage[] = [
    {
      role: 'system',
      content: `${SYSTEM}\n\nJe praat nu met ${me?.display_name ?? 'iemand uit de groep'}${me?.role === 'admin' ? ' (admin)' : ''}.\n\n${context}`,
    },
    ...past,
    // The live score rides along with the question itself, so it is the latest thing the model reads.
    { role: 'user', content: `${text}\n\n${liveNote(now, soipen)}` },
  ];

  let reply: string;
  try {
    reply = await complete(messages, { maxTokens: 700, log: { source: 'soipie', userId } });
  } catch (e) {
    // Every model is out of quota or down: answer without AI instead of failing. Not stored, so it never ends up in the
    // history we send to the model, and the question does not count against the daily limit.
    console.error('soipie llm failed', (e as Error).message);
    if (asked) await db.from('chat_messages').delete().eq('id', asked.id);
    return json({ reply: offlineReply(text, weather), offline: true, quota: quota() });
  }

  const parsed = parseAction(reply);
  let content = parsed.text;
  let card: Card | null = null;
  if (parsed.invalid) {
    content = `${content}\n\nIk wilde iets klaarzetten, maar dat ging mis. Vraag het nog eens.`.trim();
  } else if (parsed.raw) {
    const world = await loadWorld(db, userId, me?.role === 'admin', now, staticPlaces);
    const r = resolveAction(parsed.raw, world);
    if (r.ok) {
      const { data } = await db
        .from('soipie_actions')
        .insert({
          user_id: userId,
          kind: r.proposal.kind,
          payload: asJson(r.proposal.payload),
          summary: r.proposal.summary,
        })
        .select(CARD)
        .single();
      card = data;
      if (!content) content = 'Zal ik dit doen?';
    } else {
      content = `${content}\n\nKlaarzetten lukte niet: ${r.error}`.trim();
    }
  }
  await db.from('chat_messages').insert({ user_id: userId, role: 'assistant', content, action_id: card?.id ?? null });
  return json({
    reply: content,
    action: card
      ? { id: card.id, kind: card.kind, summary: card.summary, status: card.status, result: card.result }
      : null,
    quota: quota(1),
  });
});
