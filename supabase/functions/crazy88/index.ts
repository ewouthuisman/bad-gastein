// Called by a database trigger on every new Crazy 88 submission and every change of its status.
// New: in review mode 'ai' Gemini looks at the photo (and approves or rejects it when it is sure); whatever stays pending is
// announced to the admins. Status: the people on the submission hear that it was approved, the submitter that it was not.
import { adminClient, json, setting } from '../_shared/supabase.ts';
import { serve, requireInternal, parseBody, field } from '../_shared/http.ts';
import { sendPush } from '../_shared/push.ts';
import { GEMINI, logAttempt } from '../_shared/llm.ts';
import { aiDecision, parseVerdict, reviewMode, verdictPrompt, type C88Task, type Verdict } from '../_shared/crazy88.ts';
import type { Db } from '../_shared/db.ts';

const URL_TAB = './#/crazy88';
const VISION_MODELS = ['gemini-flash-latest', 'gemini-flash-lite-latest'];
const CALL_TIMEOUT_MS = 25_000;

function toBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

async function loadPhoto(db: Db, path: string): Promise<{ data: string; mime: string } | null> {
  const { data, error } = await db.storage.from('crazy88').download(path);
  if (error || !data) return null;
  return { data: toBase64(new Uint8Array(await data.arrayBuffer())), mime: data.type || 'image/jpeg' };
}

/** Asks Gemini about the photo; the first model that gives a readable verdict wins. Null when none did. */
async function judge(prompt: string, photo: { data: string; mime: string }, userId: string): Promise<Verdict | null> {
  const key = await setting('GEMINI_API_KEY');
  if (!key) return null;
  const configured = await setting('CRAZY88_MODEL');
  for (const model of configured ? [configured, ...VISION_MODELS] : VISION_MODELS) {
    const t0 = Date.now();
    const log = { source: 'crazy88', userId };
    try {
      const res = await fetch(`${GEMINI}/models/${model}:generateContent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
        signal: AbortSignal.timeout(CALL_TIMEOUT_MS),
        body: JSON.stringify({
          contents: [
            { role: 'user', parts: [{ text: prompt }, { inline_data: { mime_type: photo.mime, data: photo.data } }] },
          ],
          generationConfig: { maxOutputTokens: 300, temperature: 0.2, responseMimeType: 'application/json' },
        }),
      });
      if (!res.ok) {
        const error = `${model} ${res.status} ${(await res.text()).slice(0, 160).replace(/\s+/g, ' ')}`;
        logAttempt(log, { provider: 'gemini', model, ok: false, status: res.status, ms: Date.now() - t0, error });
        continue;
      }
      const data = await res.json();
      const cand = data?.candidates?.[0];
      const text = (cand?.content?.parts ?? [])
        .filter((p: { thought?: boolean }) => !p.thought)
        .map((p: { text?: string }) => p.text ?? '')
        .join('');
      const verdict = parseVerdict(text);
      logAttempt(log, {
        provider: 'gemini',
        model,
        ok: !!verdict,
        status: 200,
        ms: Date.now() - t0,
        finish: cand?.finishReason,
        error: verdict ? undefined : `unreadable: ${text.slice(0, 120)}`,
      });
      if (verdict) return verdict;
    } catch (e) {
      logAttempt(log, { provider: 'gemini', model, ok: false, ms: Date.now() - t0, error: (e as Error).message });
    }
  }
  return null;
}

/** What the handler uses to reach the outside world; the Deno tests swap these for fakes. */
export const deps = { sendPush, loadPhoto, judge };

const pts = (n: number) => `${n} ${n === 1 ? 'punt' : 'punten'}`;

serve(async (req) => {
  await requireInternal(req);
  const { id, event } = await parseBody(req, {
    id: field.uuid,
    event: field.optional(field.oneOf(['new', 'status'])),
  });
  const db = adminClient();
  const { data: sub } = await db
    .from('crazy88_submissions')
    .select('id, task_id, submitted_by, photo_path, note, status, review_note, reviewed_by, ai_note')
    .eq('id', id)
    .maybeSingle();
  if (!sub) return json({ skipped: 'gone' });
  const [{ data: task }, { data: parts }, { data: profiles }] = await Promise.all([
    db.from('crazy88_tasks').select('id, title, points, kind, min_people').eq('id', sub.task_id).single(),
    db.from('crazy88_participants').select('user_id').eq('submission_id', id),
    db.from('profiles').select('id, display_name, role'),
  ]);
  if (!task) return json({ skipped: 'no task' });
  const name = new Map((profiles ?? []).map((p) => [p.id, p.display_name as string]));
  const people: string[] = (parts ?? []).map((p) => p.user_id);
  const who = name.get(sub.submitted_by) ?? 'Iemand';
  const label = `#${task.id} ${task.title}`;

  // In review mode 'trust' a submission is approved from the start; an admin who was quicker than this call has
  // already set off a status event of their own.
  if (event === 'new' && sub.status !== 'pending' && sub.reviewed_by) return json({ skipped: 'already reviewed' });
  if (event === 'status' || sub.status !== 'pending') {
    if (sub.status === 'approved') {
      const res = await deps.sendPush(db, people, {
        title: `📸 Crazy 88: +${pts(task.points)}`,
        body: `${label} is goedgekeurd.`,
        url: URL_TAB,
      });
      return json({ notified: 'approved', ...res });
    }
    if (sub.status === 'rejected') {
      // Rejected by the AI (no reviewer): its explanation is the reason, and an admin can still turn it round.
      const byAi = !sub.reviewed_by && !!sub.ai_note;
      const reason = sub.review_note ?? (byAi ? sub.ai_note : null);
      const res = await deps.sendPush(db, [sub.submitted_by], {
        title: byAi ? '📸 Crazy 88: afgekeurd door de AI' : '📸 Crazy 88: afgekeurd',
        body: `${label}${reason ? ` — ${reason}` : ''}${byAi ? ' Klopt dat niet? Vraag een admin.' : ''}`,
        url: URL_TAB,
      });
      return json({ notified: 'rejected', ...res });
    }
    return json({ skipped: 'pending' });
  }

  // A new submission, waiting for a verdict.
  const { data: cfg } = await db.from('app_config').select('value').eq('key', 'crazy88_review').maybeSingle();
  let aiNote: string | null = null;
  if (reviewMode(cfg?.value) === 'ai') {
    const photo = await deps.loadPhoto(db, sub.photo_path);
    const verdict = photo
      ? await deps.judge(
          verdictPrompt(
            task as C88Task,
            people.map((p) => name.get(p) ?? '?'),
            sub.note,
          ),
          photo,
          sub.submitted_by,
        )
      : null;
    aiNote = verdict
      ? `${verdict.reason || (verdict.approved ? 'Ziet er goed uit.' : 'Twijfel.')} (${Math.round(verdict.confidence * 100)}% zeker)`
      : 'De AI kon de foto niet beoordelen.';
    const decision = aiDecision(verdict);
    // Only while still pending: an admin may have been quicker. reviewed_by stays empty: that is how the app tells
    // an AI decision from an admin's, and shows it to the admins to overrule.
    await db
      .from('crazy88_submissions')
      .update({
        ai_note: aiNote,
        ...(decision ? { status: decision, reviewed_at: new Date().toISOString() } : {}),
      })
      .eq('id', id)
      .eq('status', 'pending');
    // The status change calls this function again, which tells the people on it.
    if (decision) return json({ ai: decision });
  }

  const admins = (profiles ?? []).filter((p) => p.role === 'admin').map((p) => p.id as string);
  const res = await deps.sendPush(db, admins, {
    title: '📸 Crazy 88: beoordelen',
    body: `${who}: ${label}${aiNote ? ` (AI: ${aiNote})` : ''}`,
    url: URL_TAB,
  });
  return json({ notified: 'admins', ai: aiNote ? 'pending' : undefined, ...res });
});
