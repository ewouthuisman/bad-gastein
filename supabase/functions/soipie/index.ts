// Soipie: the group's chatbot, answering from everything the app knows.
import { adminClient, callerId, corsHeaders, json } from '../_shared/supabase.ts';
import { complete, type ChatMessage } from '../_shared/llm.ts';
import { buildContext } from '../_shared/context.ts';
import { fetchWeather, weatherSummary } from '../_shared/weather.ts';
import { viennaDate } from '../_shared/time.ts';
import { offlineReply } from '../_shared/offline.ts';

const PER_USER_PER_DAY = 25;
const GROUP_PER_DAY = 150;
const LIMIT_MESSAGE = 'Soipie heeft even genoeg gehad. Morgen weer.';

const SYSTEM = `Je bent Soipie, de chatbot van een Nederlandse vriendengroep (10 personen) op wintersport in Bad Gastein.
Toon: droog, plagerig, kort (meestal 1-4 zinnen), in het Nederlands. Je mag mensen met hun Soipen-score plagen.
Gebruik ALLEEN de feiten uit de context hieronder. Weet je iets niet, of staat er [PLACEHOLDER], zeg dan eerlijk dat je het niet weet.
Verzin geen openingstijden, prijzen of routes. Busvragen beantwoord je met de tijden onder "# Bus" (noem het uur, de halte en de richting; het zijn dienstregelingtijden, geen live tijden).
Praat nooit over water drinken, nuchter blijven of gezondheidsadviezen. Drankjes zijn juist een goed idee, en dat adviseer je ook als iemand om een bier vraagt.
Navigatie: voor een route of "hoe kom ik bij X" geef je een korte reactie en sluit je af met precies één markering op een eigen regel, [[nav:Bestemming]] of [[nav:Vertrekpunt>Bestemming]]. Gebruik alleen namen uit "# Bestemmingen voor de navigatie" (bergnaam, Huis of een plek-naam, exact gespeld). Zonder vertrekpunt start de route bij de locatie van degene die vraagt. Voeg ":bus" toe aan de bestemming ([[nav:Huis>Goldbergbahn:bus]]) als de route met de bus moet. De app opent daarmee de Berg-tab met de route; beschrijf zelf geen pistes of liften.`;

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  const userId = await callerId(req);
  if (!userId) return json({ error: 'unauthorized' }, 401);
  const { message, action } = (await req.json()) as { message?: string; action?: string };

  const db = adminClient();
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
  if (!text) return json({ error: 'empty message' }, 400);
  const q = quota();
  if (q.mine.left <= 0 || q.group.left <= 0) return json({ error: LIMIT_MESSAGE, quota: q }, 429);

  const [{ data: history }, { data: me }, weather] = await Promise.all([
    db.from('chat_messages').select('role, content').eq('user_id', userId).order('created_at', { ascending: false }).limit(10),
    db.from('profiles').select('display_name').eq('id', userId).single(),
    fetchWeather().then(weatherSummary).catch(() => ''),
  ]);
  const context = await buildContext(db, now, { weather });

  const { data: asked } = await db.from('chat_messages').insert({ user_id: userId, role: 'user', content: text }).select('id').single();
  const messages: ChatMessage[] = [
    { role: 'system', content: `${SYSTEM}\n\nJe praat nu met ${me?.display_name ?? 'iemand uit de groep'}.\n\n${context}` },
    ...((history ?? []).reverse() as ChatMessage[]),
    { role: 'user', content: text },
  ];

  let reply: string;
  try {
    reply = await complete(messages, { maxTokens: 600, log: { source: 'soipie', userId } });
  } catch (e) {
    // Every model is out of quota or down: answer without AI instead of failing. Not stored, so it never ends up in the
    // history we send to the model, and the question does not count against the daily limit.
    console.error('soipie llm failed', (e as Error).message);
    if (asked) await db.from('chat_messages').delete().eq('id', asked.id);
    return json({ reply: offlineReply(text, weather), offline: true, quota: quota() });
  }
  await db.from('chat_messages').insert({ user_id: userId, role: 'assistant', content: reply });
  return json({ reply, quota: quota(1) });
});
