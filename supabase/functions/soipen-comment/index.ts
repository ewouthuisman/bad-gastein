// Writes Soipie's one-liners for the Soipen-meter (group + per person).
// Triggered by pg_cron every 30 minutes and on demand from the app, but only during the trip and not at night.
//
// No AI calls: every line comes from soipen_lines, which soipen-prewarm fills in advance for every percentage.
// A random line for the exact percentage is taken; person lines get the name swapped in for {naam}.
import { adminClient, callerId, corsHeaders, isInternal, json } from '../_shared/supabase.ts';
import { fallbackLine } from '../_shared/fallbackLines.ts';
import { soipenMode } from '../_shared/score.ts';
import { soipenSnapshot } from '../_shared/soipenData.ts';
import { inTrip, viennaTime } from '../_shared/time.ts';
import {
  planLines,
  targetsNeedingLines,
  type CurrentComment,
  type PoolLine,
  type Target,
} from '../_shared/soipenLines.ts';

/** New lines at most this often (the app asks on every tab open). */
const MIN_INTERVAL_MS = 5 * 60_000;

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

  // Only the percentages needed now (the whole pool is ~1000 lines).
  const pcts = [...new Set(needing.map((t) => t.score))];
  const { data: pool } = await db.from('soipen_lines').select('id, pct, kind, text').in('pct', nearby(pcts));
  const planned = planLines(needing, (pool ?? []) as PoolLine[], current, (t) =>
    fallbackLine(soipenMode(t.score).key, now.getTime() + (t.name?.length ?? 0) * 600_000),
  );
  const stamp = now.toISOString();
  await db
    .from('soipen_comments')
    .upsert(planned.map((p) => ({ scope: p.scope, text: p.text, score: p.score, created_at: stamp })));
  return json({ group: snap.group, updated: planned.length, fromPool: planned.filter((p) => p.lineId).length });
});

/** The percentages needed plus a few either side, for when one of them has run out of unused lines. */
function nearby(pcts: number[]): number[] {
  return [...new Set(pcts.flatMap((p) => [-3, -2, -1, 0, 1, 2, 3].map((d) => p + d)))].filter(
    (p) => p >= 0 && p <= 100,
  );
}
