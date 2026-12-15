// Daily healthcheck (GitHub Actions, or an admin via Beheer): does lift status, push, reminders and Soipie actually work?
// Stores the result in health_checks and pushes the admins when something is off.
import webpush from 'npm:web-push@3.6.7';
import { adminClient, callerId, corsHeaders, isInternal, json, setting } from '../_shared/supabase.ts';
import { sendPush } from '../_shared/push.ts';
import { asJson } from '../_shared/db.ts';
import { complete } from '../_shared/llm.ts';
import { tripDays, viennaDate, viennaTime } from '../_shared/time.ts';
import { parseLiftStatus, STATUS_PAGE } from '../lift-status/parse.ts';
import {
  alertFor,
  checkClientErrors,
  checkHttp,
  checkJobs,
  checkLifts,
  checkPush,
  checkReminders,
  checkSettings,
  checkSoipie,
  type Check,
  type Snapshot,
} from '../_shared/health.ts';

const DAY_AGO = () => new Date(Date.now() - 24 * 3_600_000).toISOString();

/** Runs a check; a check that throws becomes a failure instead of breaking the whole healthcheck. */
async function guarded(name: string, fn: () => Promise<Check>): Promise<Check> {
  try {
    return await fn();
  } catch (e) {
    return { name, level: 'fail', detail: `controle zelf mislukt: ${(e as Error).message}` };
  }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  const db = adminClient();
  if (!(await isInternal(req))) {
    const uid = await callerId(req);
    const { data: me } = uid ? await db.from('profiles').select('role').eq('id', uid).maybeSingle() : { data: null };
    if (me?.role !== 'admin') return json({ error: 'forbidden' }, 403);
  }
  // An admin pressing "Nu controleren" sees the result on screen and needs no push.
  const body = (await req.json().catch(() => ({}))) as { notify?: boolean };
  const notify = body.notify !== false;
  const now = new Date();

  const { data: snap, error: snapError } = await db.rpc('health_snapshot');
  const snapshot = snap as Snapshot | null;

  const checks = await Promise.all([
    guarded('Instellingen', async () => {
      if (!snapshot) throw new Error(snapError?.message ?? 'health_snapshot gaf niets');
      return checkSettings(snapshot, Deno.env.get('SUPABASE_URL')!, Deno.env.get('HOOK_SECRET') ?? null);
    }),
    guarded('Geplande taken', async () => {
      if (!snapshot) throw new Error(snapError?.message ?? 'health_snapshot gaf niets');
      return checkJobs(snapshot.jobs, now);
    }),
    guarded('Functie-aanroepen', async () => {
      if (!snapshot) throw new Error(snapError?.message ?? 'health_snapshot gaf niets');
      return checkHttp(snapshot.http);
    }),
    guarded('Liftstatus', async () => {
      const afterTrip = viennaDate(now) > tripDays().at(-1)!.date;
      const { h, m } = viennaTime(now);
      const minutes = h * 60 + m;
      // A little margin after the first run of the day (07:30).
      const inLiftHours = minutes >= 8 * 60 && minutes <= 17 * 60 + 30;
      const { data } = await db
        .from('lift_status')
        .select('updated_at')
        .order('updated_at', { ascending: false })
        .limit(1);
      let liveItems: number | null = null;
      let liveError: string | null = null;
      if (!afterTrip) {
        try {
          const res = await fetch(STATUS_PAGE, {
            headers: { 'User-Agent': 'bad-gastein-trip-app/1.0' },
            signal: AbortSignal.timeout(15_000),
          });
          if (res.ok) liveItems = parseLiftStatus(await res.text()).length;
          else liveError = `pagina antwoordde ${res.status}`;
        } catch (e) {
          liveError = (e as Error).message;
        }
      }
      return checkLifts(data?.[0]?.updated_at ?? null, inLiftHours, afterTrip, liveItems, liveError, now);
    }),
    guarded('Pushmeldingen', async () => {
      let vapidOk = false;
      let vapidError: string | null = null;
      try {
        const pub = await setting('VAPID_PUBLIC_KEY');
        const priv = await setting('VAPID_PRIVATE_KEY');
        if (!pub || !priv) throw new Error('VAPID_PUBLIC_KEY of VAPID_PRIVATE_KEY ontbreekt');
        webpush.setVapidDetails((await setting('VAPID_SUBJECT')) ?? 'mailto:admin@example.com', pub, priv);
        vapidOk = true;
      } catch (e) {
        vapidError = (e as Error).message;
      }
      const { data: subs } = await db.from('push_subscriptions').select('user_id');
      const { data: admins } = await db.from('profiles').select('id').eq('role', 'admin');
      const adminIds = new Set((admins ?? []).map((a) => a.id));
      return checkPush(
        vapidOk,
        vapidError,
        subs?.length ?? 0,
        (subs ?? []).filter((s) => adminIds.has(s.user_id)).length,
      );
    }),
    guarded('Herinneringen', async () => {
      const { count } = await db
        .from('reminders')
        .select('id', { count: 'exact', head: true })
        .is('sent_at', null)
        .lt('due_at', new Date(now.getTime() - 10 * 60_000).toISOString());
      return checkReminders(count ?? 0);
    }),
    guarded('Soipie', async () => {
      const t0 = Date.now();
      let live: { ok: boolean; ms: number; error?: string };
      try {
        const answer = await complete(
          [{ role: 'user', content: 'Dit is een test. Antwoord alleen met het woord: ok' }],
          {
            maxTokens: 20,
            log: { source: 'healthcheck' },
          },
        );
        live = answer.trim()
          ? { ok: true, ms: Date.now() - t0 }
          : { ok: false, ms: Date.now() - t0, error: 'leeg antwoord' };
      } catch (e) {
        live = { ok: false, ms: Date.now() - t0, error: (e as Error).message.slice(0, 200) };
      }
      const { data } = await db.from('llm_log').select('ok').eq('source', 'soipie').gte('created_at', DAY_AGO());
      return checkSoipie(live, {
        ok: (data ?? []).filter((r) => r.ok).length,
        failed: (data ?? []).filter((r) => !r.ok).length,
      });
    }),
    guarded('App-fouten', async () => {
      const { data, count } = await db
        .from('client_errors')
        .select('message', { count: 'exact' })
        .gte('created_at', DAY_AGO())
        .order('created_at', { ascending: false })
        .limit(1);
      return checkClientErrors(count ?? 0, data?.[0]?.message ?? null);
    }),
  ]);

  const ok = checks.every((c) => c.level !== 'fail');
  await db.from('health_checks').insert({ ok, results: asJson(checks) });
  // Keep a month of history.
  const monthAgo = new Date(now.getTime() - 30 * 24 * 3_600_000).toISOString();
  await db.from('health_checks').delete().lt('created_at', monthAgo);
  await db.from('client_errors').delete().lt('created_at', monthAgo);

  const alert = alertFor(checks);
  let pushed = 0;
  if (alert && notify) {
    const { data: admins } = await db.from('profiles').select('id').eq('role', 'admin');
    pushed = (
      await sendPush(
        db,
        (admins ?? []).map((a) => a.id),
        { ...alert, url: './#/admin' },
      )
    ).sent;
  }
  return json({ ok, checks, pushed });
});
