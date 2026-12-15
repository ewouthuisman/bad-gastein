// Called by pg_cron when a reminder Soipie set is due: pushes it to its recipients (or everyone).
import { adminClient, isInternal, json } from '../_shared/supabase.ts';
import { sendPush } from '../_shared/push.ts';

/** A reminder this late (the job was down) is dropped instead of arriving hours after the fact. */
const STALE_MS = 2 * 3_600_000;

/** What the handler sends with; the Deno tests swap it for a fake. */
export const deps = { sendPush };

Deno.serve(async (req) => {
  if (!(await isInternal(req))) return json({ error: 'forbidden' }, 403);
  const db = adminClient();
  const now = new Date();
  // Claim first, so an overlapping run never sends the same reminder twice.
  const { data: due } = await db
    .from('reminders')
    .update({ sent_at: now.toISOString() })
    .is('sent_at', null)
    .lte('due_at', now.toISOString())
    .select('id, created_by, recipients, text, due_at');
  if (!due?.length) return json({ sent: 0 });

  const { data: profiles } = await db.from('profiles').select('id, display_name');
  const name = new Map((profiles ?? []).map((p) => [p.id, p.display_name as string]));
  let sent = 0;
  for (const r of due) {
    if (now.getTime() - Date.parse(r.due_at) > STALE_MS) continue;
    const self = r.recipients?.length === 1 && r.recipients[0] === r.created_by;
    const res = await deps.sendPush(db, r.recipients ?? 'all', {
      title: self ? '⏰ Herinnering' : `⏰ Herinnering van ${name.get(r.created_by) ?? 'Soipie'}`,
      body: r.text,
      url: './#/ai',
    });
    sent += res.sent;
  }
  return json({ reminders: due.length, sent });
});
