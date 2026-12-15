import { assertEquals } from 'jsr:@std/assert@1';
import { FakeSupabase, handlerOf, internalRequest } from './fake.ts';
import type { PushPayload } from '../_shared/push.ts';

const handler = await handlerOf('../send-reminders/index.ts');
// After handlerOf: a static import would run the module before Deno.serve is replaced.
const { deps } = await import('../send-reminders/index.ts');
const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000).toISOString();
const PROFILES = [
  { id: 'u-anna', display_name: 'Anna' },
  { id: 'u-bram', display_name: 'Bram' },
];

/** Runs the function with a recording sendPush. */
async function run(db: FakeSupabase, req = internalRequest()) {
  const sent: { to: string[] | 'all'; payload: PushPayload }[] = [];
  const original = deps.sendPush;
  deps.sendPush = (_db, to, payload) => {
    sent.push({ to, payload });
    return Promise.resolve({ sent: to === 'all' ? 3 : to.length, failed: 0 });
  };
  db.install();
  try {
    const res = await handler(req);
    return { status: res.status, body: await res.json(), sent };
  } finally {
    db.restore();
    deps.sendPush = original;
  }
}

Deno.test('send-reminders refuses a call without the hook secret', async () => {
  const db = new FakeSupabase({ reminders: [{ id: 'r1', due_at: minutesAgo(1), sent_at: null, text: 'x' }] });
  const { status, sent } = await run(db, new Request('http://localhost/', { method: 'POST' }));
  assertEquals(status, 403);
  assertEquals(sent, []);
  assertEquals(db.table('reminders')[0].sent_at, null);
});

Deno.test('send-reminders does nothing when no reminder is due', async () => {
  const db = new FakeSupabase({
    profiles: PROFILES,
    reminders: [
      { id: 'later', created_by: 'u-anna', recipients: null, text: 'Spa', due_at: minutesAgo(-30), sent_at: null },
    ],
  });
  const { body, sent } = await run(db);
  assertEquals(body, { sent: 0 });
  assertEquals(sent, []);
  assertEquals(db.table('reminders')[0].sent_at, null);
});

Deno.test('send-reminders pushes due reminders once, to the right people, with the right title', async () => {
  const db = new FakeSupabase({
    profiles: PROFILES,
    reminders: [
      {
        id: 'self',
        created_by: 'u-anna',
        recipients: ['u-anna'],
        text: 'Naar de spa',
        due_at: minutesAgo(1),
        sent_at: null,
      },
      { id: 'all', created_by: 'u-bram', recipients: null, text: 'Bus om 16:10', due_at: minutesAgo(2), sent_at: null },
      {
        id: 'done',
        created_by: 'u-bram',
        recipients: null,
        text: 'al verstuurd',
        due_at: minutesAgo(5),
        sent_at: minutesAgo(4),
      },
      { id: 'later', created_by: 'u-bram', recipients: null, text: 'straks', due_at: minutesAgo(-10), sent_at: null },
    ],
  });
  const { body, sent } = await run(db);
  assertEquals(body, { reminders: 2, sent: 4 });
  assertEquals(
    sent.map((s) => [s.to, s.payload.title, s.payload.body]),
    [
      [['u-anna'], '⏰ Herinnering', 'Naar de spa'],
      ['all', '⏰ Herinnering van Bram', 'Bus om 16:10'],
    ],
  );
  const byId = Object.fromEntries(db.table('reminders').map((r) => [r.id, r.sent_at]));
  assertEquals(typeof byId.self, 'string');
  assertEquals(typeof byId.all, 'string');
  assertEquals(byId.later, null);

  // A second run (an overlapping pg_cron call) finds them claimed and sends nothing again.
  const again = await run(db);
  assertEquals(again.body, { sent: 0 });
  assertEquals(again.sent, []);
});

Deno.test('send-reminders drops a reminder that is hours late instead of sending it now', async () => {
  const db = new FakeSupabase({
    profiles: PROFILES,
    reminders: [
      {
        id: 'old',
        created_by: 'u-anna',
        recipients: ['u-bram'],
        text: 'Lunch',
        due_at: minutesAgo(180),
        sent_at: null,
      },
    ],
  });
  const { body, sent } = await run(db);
  assertEquals(body, { reminders: 1, sent: 0 });
  assertEquals(sent, []);
  // Claimed all the same, so it is not retried every minute.
  assertEquals(typeof db.table('reminders')[0].sent_at, 'string');
});
