import { assertEquals, assertStringIncludes } from 'jsr:@std/assert@1';
import { FakeSupabase, handlerOf, internalRequest } from './fake.ts';
import type { PushPayload } from '../_shared/push.ts';
import type { Verdict } from '../_shared/crazy88.ts';

const S1 = '00000000-0000-4000-8000-0000000000a1';
const handler = await handlerOf('../crazy88/index.ts');
// After handlerOf: a static import would run the module before Deno.serve is replaced.
const { deps } = await import('../crazy88/index.ts');

const PROFILES = [
  { id: 'u-anna', display_name: 'Anna', role: 'member' },
  { id: 'u-bram', display_name: 'Bram', role: 'member' },
  { id: 'u-sjoerd', display_name: 'Sjoerd', role: 'admin' },
];
const TASK = { id: 86, title: 'Deel met z’n tweeën een kaasfondue', points: 2, kind: 'group', min_people: 2 };

function world(mode: string, status = 'pending', reviewed_by: string | null = null) {
  return new FakeSupabase({
    profiles: PROFILES,
    app_config: [{ key: 'crazy88_review', value: mode }],
    crazy88_tasks: [TASK],
    crazy88_submissions: [
      {
        id: S1,
        task_id: 86,
        submitted_by: 'u-anna',
        photo_path: 'u-anna/86.jpg',
        note: 'Bij Hofgastein',
        status,
        review_note: null,
        reviewed_by,
        ai_note: null,
      },
    ],
    crazy88_participants: [
      { submission_id: S1, user_id: 'u-anna' },
      { submission_id: S1, user_id: 'u-bram' },
    ],
  });
}

/** Runs the function with a recording sendPush and a fixed AI verdict. */
async function run(db: FakeSupabase, body: unknown, verdict: Verdict | null = null, req?: Request) {
  const sent: { to: string[] | 'all'; payload: PushPayload }[] = [];
  const asked: string[] = [];
  const original = { ...deps };
  deps.sendPush = (_db, to, payload) => {
    sent.push({ to, payload });
    return Promise.resolve({ sent: 1, failed: 0 });
  };
  deps.loadPhoto = () => Promise.resolve({ data: 'AAAA', mime: 'image/jpeg' });
  deps.judge = (prompt) => {
    asked.push(prompt);
    return Promise.resolve(verdict);
  };
  db.install();
  try {
    const res = await handler(req ?? internalRequest('http://localhost/', body));
    return { status: res.status, body: await res.json(), sent, asked };
  } finally {
    db.restore();
    Object.assign(deps, original);
  }
}

Deno.test('crazy88 refuses a call without the hook secret', async () => {
  const db = world('manual');
  const req = new Request('http://localhost/', { method: 'POST', body: JSON.stringify({ id: S1, event: 'new' }) });
  const { status, sent } = await run(db, null, null, req);
  assertEquals(status, 403);
  assertEquals(sent, []);
});

Deno.test('crazy88 in manual mode tells the admins and leaves the AI alone', async () => {
  const db = world('manual');
  const { sent, asked } = await run(db, { id: S1, event: 'new' });
  assertEquals(asked, []);
  assertEquals(sent.length, 1);
  assertEquals(sent[0].to, ['u-sjoerd']);
  assertStringIncludes(sent[0].payload.body, 'Anna: #86');
  assertEquals(db.table('crazy88_submissions')[0].status, 'pending');
});

Deno.test('crazy88 in AI mode approves a sure yes, and leaves the push to the status event', async () => {
  const db = world('ai');
  const { body, sent, asked } = await run(
    db,
    { id: S1, event: 'new' },
    { approved: true, confidence: 0.9, reason: 'Twee mensen, één fondue.' },
  );
  assertEquals(body, { ai: 'approved' });
  assertStringIncludes(asked[0], 'Anna, Bram');
  assertStringIncludes(asked[0], 'Bij Hofgastein');
  assertEquals(sent, []);
  const s = db.table('crazy88_submissions')[0];
  assertEquals(s.status, 'approved');
  assertEquals(s.ai_note, 'Twee mensen, één fondue. (90% zeker)');
});

Deno.test('crazy88 in AI mode rejects a sure no, and leaves the push to the status event', async () => {
  const db = world('ai');
  const { body, sent } = await run(
    db,
    { id: S1, event: 'new' },
    { approved: false, confidence: 0.95, reason: 'Dit is een screenshot.' },
  );
  assertEquals(body, { ai: 'rejected' });
  assertEquals(sent, []);
  const s = db.table('crazy88_submissions')[0];
  assertEquals(s.status, 'rejected');
  assertEquals(s.reviewed_by, null);
  assertEquals(s.ai_note, 'Dit is een screenshot. (95% zeker)');
});

Deno.test('crazy88 tells the submitter an AI rejection with its reason, and that an admin can overrule', async () => {
  const db = world('ai', 'rejected');
  db.table('crazy88_submissions')[0].ai_note = 'Dit is een screenshot. (95% zeker)';
  const { sent } = await run(db, { id: S1, event: 'status' });
  assertEquals(sent[0].to, ['u-anna']);
  assertEquals(sent[0].payload.title, '📸 Crazy 88: afgekeurd door de AI');
  assertStringIncludes(sent[0].payload.body, 'Dit is een screenshot.');
  assertStringIncludes(sent[0].payload.body, 'admin');
});

Deno.test('crazy88 in AI mode sends doubt to the admins, without rejecting', async () => {
  const db = world('ai');
  const { sent } = await run(
    db,
    { id: S1, event: 'new' },
    { approved: false, confidence: 0.8, reason: 'Geen fondue.' },
  );
  assertEquals(db.table('crazy88_submissions')[0].status, 'pending');
  assertEquals(db.table('crazy88_submissions')[0].ai_note, 'Geen fondue. (80% zeker)');
  assertEquals(sent[0].to, ['u-sjoerd']);
  assertStringIncludes(sent[0].payload.body, 'AI: Geen fondue.');
});

Deno.test('crazy88 in AI mode without an answer still goes to the admins', async () => {
  const db = world('ai');
  const { sent } = await run(db, { id: S1, event: 'new' }, null);
  assertEquals(db.table('crazy88_submissions')[0].ai_note, 'De AI kon de foto niet beoordelen.');
  assertEquals(sent[0].to, ['u-sjoerd']);
});

Deno.test('crazy88 tells everyone on an approved submission their points', async () => {
  const db = world('manual', 'approved', 'u-sjoerd');
  const { sent } = await run(db, { id: S1, event: 'status' });
  assertEquals(sent.length, 1);
  assertEquals(sent[0].to, ['u-anna', 'u-bram']);
  assertEquals(sent[0].payload.title, '📸 Crazy 88: +2 punten');
});

Deno.test('crazy88 in trust mode announces the points on the new submission itself', async () => {
  const db = world('trust', 'approved');
  const { sent } = await run(db, { id: S1, event: 'new' });
  assertEquals(sent[0].to, ['u-anna', 'u-bram']);
});

Deno.test('crazy88 skips a new event an admin already reviewed', async () => {
  const db = world('manual', 'approved', 'u-sjoerd');
  const { body, sent } = await run(db, { id: S1, event: 'new' });
  assertEquals(body, { skipped: 'already reviewed' });
  assertEquals(sent, []);
});

Deno.test('crazy88 tells only the submitter about a rejection, with the reason', async () => {
  const db = world('manual', 'rejected', 'u-sjoerd');
  db.table('crazy88_submissions')[0].review_note = 'Dit is een stockfoto';
  const { sent } = await run(db, { id: S1, event: 'status' });
  assertEquals(sent[0].to, ['u-anna']);
  assertStringIncludes(sent[0].payload.body, 'Dit is een stockfoto');
});
