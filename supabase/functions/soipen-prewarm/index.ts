// TEMPORARY. Fills soipen_lines in advance: for every percentage 0-100, TARGET.person person lines (with {naam}) and
// TARGET.group group lines, so soipen-comment needs no AI during the trip. Runs every 5 minutes from pg_cron and
// unschedules itself (stop_soipen_prewarm) once every percentage is full, or when it hits its attempt cap.
// Gemma only: it never touches the Flash quota the Soipie chat lives on. Remove this function after the trip.
import { adminClient, isInternal, json } from '../_shared/supabase.ts';
import { complete } from '../_shared/llm.ts';
import {
  BATCH_PCTS,
  missingPercentages,
  parsePrewarm,
  prewarmPrompt,
  shortfall,
  type LineKind,
} from '../_shared/soipenLines.ts';

/** AI calls per run. Each may take up to 45 s, and an edge function gets 150 s. */
const BATCHES_PER_RUN = 2;
/** Logged attempts after which the job gives up for good, so a model that keeps failing cannot run forever. */
const MAX_ATTEMPTS = 200;

Deno.serve(async (req) => {
  if (!(await isInternal(req))) return json({ error: 'forbidden' }, 403);
  const db = adminClient();

  const { count: attempts } = await db
    .from('llm_log')
    .select('id', { count: 'exact', head: true })
    .eq('source', 'soipen-prewarm');
  if ((attempts ?? 0) >= MAX_ATTEMPTS) {
    await db.rpc('stop_soipen_prewarm');
    return json({ stopped: 'attempt cap reached', attempts });
  }

  let written = 0;
  for (let i = 0; i < BATCHES_PER_RUN; i++) {
    const { data } = await db.from('soipen_lines').select('pct, kind');
    const pool = (data ?? []) as { pct: number; kind: LineKind }[];
    const missing = missingPercentages(pool);
    if (!missing.length) {
      await db.rpc('stop_soipen_prewarm');
      return json({ done: true, written, lines: pool.length });
    }
    // A random batch, so a percentage the model keeps getting wrong does not block the rest.
    const batch = [...missing]
      .sort(() => Math.random() - 0.5)
      .slice(0, BATCH_PCTS)
      .sort((a, b) => a - b);
    const needs = batch.map((pct) => ({ pct, ...shortfall(pool, pct) }));
    try {
      const { system, user } = prewarmPrompt(needs);
      const text = await complete(
        [
          { role: 'system', content: system },
          { role: 'user', content: user },
        ],
        {
          maxTokens: 2_000,
          log: { source: 'soipen-prewarm' },
          prefer: 'gemma',
          // A batch is ~30 lines: give one model time to finish instead of racing a second one against it.
          timing: { callTimeoutMs: 40_000, budgetMs: 45_000, hedgeMs: 45_000 },
        },
      );
      // Never more than a percentage still needs, even if the model wrote extra.
      const left = new Map(needs.map((n) => [n.pct, { group: n.group, person: n.person }]));
      const rows = parsePrewarm(text, batch).filter((l) => {
        const need = left.get(l.pct)!;
        if (need[l.kind] <= 0) return false;
        need[l.kind]--;
        return true;
      });
      if (rows.length) await db.from('soipen_lines').insert(rows);
      written += rows.length;
    } catch (e) {
      console.warn('soipen prewarm batch failed:', (e as Error).message);
      break; // try again on the next run
    }
  }
  const { count } = await db.from('soipen_lines').select('id', { count: 'exact', head: true });
  return json({ done: false, written, lines: count });
});
