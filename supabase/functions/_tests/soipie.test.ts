import { assert, assertEquals, assertMatch } from 'jsr:@std/assert@1';
import { FakeSupabase, handlerOf, userRequest } from './fake.ts';

Deno.env.set('GEMINI_API_KEY', 'test-gemini-key');
const A_CANCEL = '00000000-0000-4000-8000-0000000000c1';
const A_OLD = '00000000-0000-4000-8000-0000000000c2';
const A_BRAM = '00000000-0000-4000-8000-0000000000c3';
const handler = await handlerOf('../soipie/index.ts');

const ANNA = 'u-anna';
const TOKEN = 'anna-jwt';
const GEMINI = 'https://generativelanguage.googleapis.com/v1beta';

/**
 * Supabase with one signed-in user, plus Gemini answering `reply` (a string) or failing with a status. Everything
 * else Soipie reads on the side (weather, bus timetable, places from GitHub) is unavailable, as it may be in production.
 */
function setup(reply: string | number, tables: Record<string, Record<string, unknown>[]> = {}) {
  const db = new FakeSupabase({
    profiles: [
      { id: ANNA, display_name: 'Anna', role: 'member', color: '#f00' },
      { id: 'u-bram', display_name: 'Bram', role: 'admin', color: '#00f' },
    ],
    ...tables,
  });
  db.users[TOKEN] = ANNA;
  db.defaults.soipie_actions = { status: 'pending', result: null };
  const prompts: unknown[] = [];
  db.external(async (req, url) => {
    if (!url.href.startsWith(GEMINI)) return undefined;
    if (url.pathname.endsWith('/models')) {
      return Response.json({
        models: [{ name: 'models/gemini-flash-latest', supportedGenerationMethods: ['generateContent'] }],
      });
    }
    prompts.push(await req.json());
    if (typeof reply === 'number') return new Response('{"error":"busy"}', { status: reply });
    return Response.json({ candidates: [{ content: { parts: [{ text: reply }] }, finishReason: 'STOP' }] });
  });
  db.external(() => new Response('not here', { status: 404 }));
  return { db, prompts };
}

async function ask(db: FakeSupabase, body: unknown, token = TOKEN) {
  db.install();
  try {
    const res = await handler(userRequest(token, body));
    return { status: res.status, body: await res.json() };
  } finally {
    db.restore();
  }
}

const chat = (db: FakeSupabase) => db.table('chat_messages').map((m) => [m.role, m.content]);

Deno.test('soipie refuses a caller without a valid session', async () => {
  const { db, prompts } = setup('hoi');
  const { status } = await ask(db, { message: 'hoi' }, 'forged-token');
  assertEquals(status, 401);
  assertEquals(prompts.length, 0);
  assertEquals(db.table('chat_messages'), []);
});

Deno.test('soipie answers a question and keeps both sides in the chat history', async () => {
  const { db, prompts } = setup('Twee biertjes, Anna. Volgende ronde is van jou.');
  const { status, body } = await ask(db, { message: '  Hoeveel heb ik gedronken?  ' });
  assertEquals(status, 200);
  assertEquals(body.reply, 'Twee biertjes, Anna. Volgende ronde is van jou.');
  assertEquals(body.action, null);
  assertEquals(body.quota.mine, { used: 1, limit: 25, left: 24 });
  assertEquals(chat(db), [
    ['user', 'Hoeveel heb ik gedronken?'],
    ['assistant', 'Twee biertjes, Anna. Volgende ronde is van jou.'],
  ]);
  // The model got the system prompt with who is asking, and the question with the live score attached.
  const sent = JSON.stringify(prompts[0]);
  assertMatch(sent, /Je praat nu met Anna/);
  assertMatch(sent, /Hoeveel heb ik gedronken\?/);
  assertMatch(sent, /Soipen-meter \(live\)/);
});

Deno.test('soipie turns an action marker into a card, and runs it only after ✅', async () => {
  const { db } = setup('Komt eraan. Bevestig even.\n[[actie:{"type":"drankje","soort":"beer_05","aantal":2}]]');
  const { body } = await ask(db, { message: 'log twee bier voor me' });
  assertEquals(body.reply, 'Komt eraan. Bevestig even.');
  assertEquals(body.action.kind, 'drink');
  assertEquals(body.action.status, 'pending');
  assertEquals(db.table('drinks'), [], 'nothing logged before ✅');
  assertEquals(db.table('chat_messages').at(-1)?.action_id, body.action.id);

  const confirmed = await ask(db, { action: 'confirm', id: body.action.id });
  assertEquals(confirmed.body.action.status, 'done');
  assertEquals(confirmed.body.action.result, 'Gelogd. Proost!');
  assertEquals(
    db.table('drinks').map((d) => [d.user_id, d.kind]),
    [
      [ANNA, 'beer_05'],
      [ANNA, 'beer_05'],
    ],
  );

  // A second tap does not log them again.
  const again = await ask(db, { action: 'confirm', id: body.action.id });
  assertEquals(again.body.action.status, 'done');
  assertEquals(db.table('drinks').length, 2);
});

Deno.test('soipie: ❌ cancels a card, and an old card expires instead of running', async () => {
  const old = new Date(Date.now() - 31 * 60_000).toISOString();
  const { db } = setup('-', {
    soipie_actions: [
      {
        id: A_CANCEL,
        user_id: ANNA,
        kind: 'drink',
        summary: 'Log 1 bier',
        status: 'pending',
        payload: { drink: 'beer_05', count: 1 },
        created_at: new Date().toISOString(),
      },
      {
        id: A_OLD,
        user_id: ANNA,
        kind: 'drink',
        summary: 'Log 1 bier',
        status: 'pending',
        payload: { drink: 'beer_05', count: 1 },
        created_at: old,
      },
    ],
  });
  assertEquals((await ask(db, { action: 'cancel', id: A_CANCEL })).body.action.status, 'cancelled');
  assertEquals((await ask(db, { action: 'confirm', id: A_OLD })).body.action.status, 'expired');
  assertEquals(db.table('drinks'), []);
});

Deno.test("soipie never runs someone else's card", async () => {
  const { db } = setup('-', {
    soipie_actions: [
      {
        id: A_BRAM,
        user_id: 'u-bram',
        kind: 'drink',
        summary: 'Log 1 bier',
        status: 'pending',
        payload: { drink: 'beer_05', count: 1 },
        created_at: new Date().toISOString(),
      },
    ],
  });
  const { status } = await ask(db, { action: 'confirm', id: A_BRAM });
  assertEquals(status, 404);
  assertEquals(db.table('soipie_actions')[0].status, 'pending');
  assertEquals(db.table('drinks'), []);
});

Deno.test('soipie explains a proposal it cannot check instead of making a card', async () => {
  const { db } = setup('Doe ik.\n[[actie:{"type":"drankje","soort":"beer_05","aantal":1,"voor":"Bram"}]]');
  const { body } = await ask(db, { message: 'log een bier voor Bram' });
  assertEquals(body.action, null);
  assertMatch(body.reply, /Klaarzetten lukte niet: je kunt alleen je eigen drankjes loggen/);
  assertEquals(db.table('soipie_actions'), []);
});

Deno.test('soipie answers without AI when every model is down, and does not count that question', async () => {
  const { db, prompts } = setup(503);
  const { status, body } = await ask(db, { message: 'Is de Stubnerkogel open?' });
  assertEquals(status, 200);
  assertEquals(body.offline, true);
  assert(body.reply.length > 0);
  assert(prompts.length > 0, 'Gemini was not tried');
  assertEquals(db.table('chat_messages'), [], 'the question is removed again');
  assertEquals(body.quota.mine.used, 0);
});

Deno.test('soipie stops at the daily limit without calling the model', async () => {
  const now = Date.now();
  const earlier = Array.from({ length: 25 }, (_, i) => ({
    id: `m${i}`,
    user_id: ANNA,
    role: 'user',
    content: 'nog een',
    created_at: new Date(now - (i + 1) * 1000).toISOString(),
  }));
  const { db, prompts } = setup('zou niet mogen', { chat_messages: earlier });
  const status = await ask(db, { action: 'status' });
  assertEquals(status.body.quota.mine.left, 0);
  const { status: code, body } = await ask(db, { message: 'nog eentje?' });
  assertEquals(code, 429);
  assertEquals(body.error, 'Soipie heeft even genoeg gehad. Morgen weer.');
  assertEquals(prompts.length, 0);
  assertEquals(db.table('chat_messages').length, 25);
});
