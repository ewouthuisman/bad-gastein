// Writes Soipie's one-liners for the Soipen-meter (group + per person).
// Triggered by pg_cron every 30 minutes and on demand from the app, but only during the trip and not at night.
//
// Quota: the lines come from a cached pool (soipen_lines, see _shared/soipenLines.ts). A person line is a template with
// {naam} and is reused for anyone in the same mode, so most runs make no LLM call at all. A refill uses Gemma only,
// never Flash: the Flash quota is kept for the Soipie chat.
import { adminClient, callerId, corsHeaders, isInternal, json } from '../_shared/supabase.ts';
import { complete } from '../_shared/llm.ts';
import { fallbackLine } from '../_shared/fallbackLines.ts';
import { soipenMode } from '../_shared/score.ts';
import { soipenSnapshot } from '../_shared/soipenData.ts';
import { inTrip, viennaTime } from '../_shared/time.ts';
import {
  modesToRefill, parseRefill, planLines, POOL_MAX_AGE_MS, refillPrompt, targetsNeedingLines,
  type CurrentComment, type PoolLine, type Target,
} from '../_shared/soipenLines.ts';

/** A new line for someone at most this often (the app asks on every tab open). */
const MIN_INTERVAL_MS = 5 * 60_000;
/** LLM attempts for commentary per day (Vienna), whatever happens: the pool and fixed lines cover the rest. */
const MAX_LLM_ATTEMPTS_PER_DAY = 12;

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  const internal = await isInternal(req);
  if (!internal && !(await callerId(req))) return json({ error: 'unauthorized' }, 401);

  const now = new Date();
  const force = internal && new URL(req.url).searchParams.get('force') === '1';
  // Nights out last until 02:00, so the trip's last evening still counts.
  if (!force && !inTrip(now, { dayStartsAtH: 2 })) return json({ skipped: 'outside the trip' });
  const { h } = viennaTime(now);
  if (!force && h >= 2 && h < 10) return json({ skipped: 'night' });

  const db = adminClient();
  const { data: rows } = await db.from('soipen_comments').select('scope, text, score, created_at');
  const current = new Map<string, CurrentComment>((rows ?? []).map((r) => [r.scope, r]));
  const newest = Math.max(0, ...(rows ?? []).map((r) => Date.parse(r.created_at)));
  if (!force && now.getTime() - newest < MIN_INTERVAL_MS) return json({ skipped: 'recent' });

  const snap = await soipenSnapshot(db, now);
  const targets: Target[] = [
    { scope: 'group', kind: 'group', score: snap.group },
    ...snap.people.map((p) => ({ scope: p.id, kind: 'person' as const, name: p.name, score: p.score })),
  ];
  const needing = targetsNeedingLines(targets, current, now.getTime());
  if (!needing.length) return json({ group: snap.group, updated: 0 });

  await db.from('soipen_lines').delete().lt('created_at', new Date(now.getTime() - POOL_MAX_AGE_MS).toISOString());
  let pool = await loadPool(db);

  const modes = modesToRefill(needing, pool);
  let refilled = 0;
  if (modes.length && (await attemptsToday(db, now)) < MAX_LLM_ATTEMPTS_PER_DAY) {
    try {
      const { system, user } = refillPrompt(modes);
      const text = await complete(
        [{ role: 'system', content: system }, { role: 'user', content: user }],
        { maxTokens: 350 * modes.length, log: { source: 'soipen-comment' }, prefer: 'gemma' },
      );
      const lines = parseRefill(text, modes);
      if (lines.length) {
        await db.from('soipen_lines').insert(lines);
        refilled = lines.length;
        pool = await loadPool(db);
      }
    } catch (e) {
      console.warn('soipen refill failed, using the pool and fixed lines:', (e as Error).message);
    }
  }

  const planned = planLines(needing, pool, current, (t) =>
    fallbackLine(soipenMode(t.score).key, now.getTime() + (t.name?.length ?? 0) * 600_000),
  );
  const stamp = now.toISOString();
  await db.from('soipen_comments').upsert(planned.map((p) => ({ scope: p.scope, text: p.text, score: p.score, created_at: stamp })));
  const used = planned.map((p) => p.lineId).filter((id): id is string => !!id);
  if (used.length) await db.from('soipen_lines').update({ last_used_at: stamp }).in('id', used);
  return json({ group: snap.group, updated: planned.length, fromPool: used.length, refilled });
});

async function loadPool(db: ReturnType<typeof adminClient>): Promise<PoolLine[]> {
  const { data } = await db.from('soipen_lines').select('id, mode, kind, text, last_used_at');
  return (data ?? []) as PoolLine[];
}

/** Gemini/OpenRouter attempts for commentary since midnight in Vienna (from llm_log, shared by all instances). */
async function attemptsToday(db: ReturnType<typeof adminClient>, now: Date): Promise<number> {
  const { h, m } = viennaTime(now);
  const since = new Date(now.getTime() - (h * 60 + m + 1) * 60_000).toISOString();
  const { count } = await db.from('llm_log').select('id', { count: 'exact', head: true }).eq('source', 'soipen-comment').gte('created_at', since);
  return count ?? 0;
}
