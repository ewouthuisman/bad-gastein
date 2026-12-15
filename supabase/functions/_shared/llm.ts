// Free-tier LLM access: Google Gemini first, an OpenRouter ":free" model as fallback.
import { adminClient, setting } from './supabase.ts';
import {
  cooldownsFromLog,
  geminiBody,
  orderModels,
  provenModels,
  rankFlashModels,
  type Prefer,
  type RecentAttempt,
} from './models.ts';

import type { ChatMessage } from './models.ts';
export type { ChatMessage };

export const GEMINI = 'https://generativelanguage.googleapis.com/v1beta';
let candidates: string[] | null = null;

/** Asks Google which models this key can use, best Flash first. */
async function discoverModels(key: string): Promise<string[]> {
  const res = await fetch(`${GEMINI}/models?pageSize=200`, { headers: { 'x-goog-api-key': key } });
  if (!res.ok) throw new Error(`gemini models ${res.status}`);
  const data = await res.json();
  const names = (data?.models ?? [])
    .filter((m: { supportedGenerationMethods?: string[] }) => m.supportedGenerationMethods?.includes('generateContent'))
    .map((m: { name: string }) => m.name.replace(/^models\//, ''));
  return rankFlashModels(names);
}

/** One model gets this long. A healthy reply takes ~1 s; a slow one up to ~9 s. */
const CALL_TIMEOUT_MS = 10_000;
/** Total time we spend on Gemini per reply. */
const GEMINI_BUDGET_MS = 22_000;
/**
 * No answer after this long: start the next model as well, and take whichever answers first.
 * Every model started counts against its own daily quota, even when it loses the race and is cancelled,
 * so hedge only on a reply that is clearly slow (a healthy one takes ~1 s).
 */
const HEDGE_MS = 4_000;
/**
 * At most this many models in flight at once. A failed model (429/503/timeout) frees its slot straight away, so this
 * bounds what a slow-but-working model can cost: at most 2 counted requests per chat message (it used to be 4).
 */
const MAX_PARALLEL = 2;
/** How far back the log is read to decide which models are healthy right now. */
const HEALTH_WINDOW_MS = 15 * 60_000;
const FALLBACK_MODELS = ['gemini-flash-latest', 'gemini-flash-lite-latest', 'gemma-3-27b-it', 'gemma-3-12b-it'];

export interface LogCtx {
  source: string;
  userId?: string | null;
}

export interface Attempt {
  provider: 'gemini' | 'openrouter';
  model?: string;
  ok: boolean;
  status?: number;
  ms: number;
  finish?: string;
  error?: string;
}

/** Best-effort: a failing log write must never break a reply. Visible to admins in Beheer. */
export function logAttempt(ctx: LogCtx | undefined, a: Attempt): void {
  if (!ctx) return;
  const write = (async () => {
    await adminClient()
      .from('llm_log')
      .insert({
        source: ctx.source,
        user_id: ctx.userId ?? null,
        provider: a.provider,
        model: a.model ?? null,
        ok: a.ok,
        status: a.status ?? null,
        ms: a.ms,
        finish: a.finish ?? null,
        error: a.error?.slice(0, 300) ?? null,
      });
  })().catch((e) => console.warn('llm_log insert failed', (e as Error).message));
  // Do not hold the reply up for the log write, but keep the instance alive until it is done.
  (globalThis as { EdgeRuntime?: { waitUntil(p: Promise<unknown>): void } }).EdgeRuntime?.waitUntil(write);
}

/** Recent attempts of every function, so a cold instance also knows which models are busy or out of quota. */
async function recentAttempts(): Promise<RecentAttempt[]> {
  try {
    const query = adminClient()
      .from('llm_log')
      .select('model, source, ok, status, created_at')
      .eq('provider', 'gemini')
      .gte('created_at', new Date(Date.now() - HEALTH_WINDOW_MS).toISOString())
      .order('created_at', { ascending: false })
      .limit(300)
      .abortSignal(AbortSignal.timeout(1_500));
    const { data } = await query;
    // Rows from before a model was chosen (or with none at all) say nothing about a model's health.
    return (data ?? []).flatMap((r) =>
      r.model === null
        ? []
        : [
            {
              model: r.model,
              source: r.source,
              ok: r.ok,
              status: r.status,
              at: Date.parse(r.created_at),
            },
          ],
    );
  } catch {
    return [];
  }
}

/** Cuts a reply that hit the token limit back to its last complete sentence, so it never ends mid-sentence. */
export function trimToSentence(text: string): string {
  const end = Math.max(
    text.lastIndexOf('. '),
    text.lastIndexOf('! '),
    text.lastIndexOf('? '),
    text.search(/[.!?]["')]?$/),
  );
  const cut = /[.!?]["')]?$/.test(text) ? text.length : end + 1;
  return cut > text.length * 0.3 ? text.slice(0, cut).trim() : text.trim();
}

type Outcome = { ok: true; text: string } | { ok: false };

/** One model, one try. Never throws; logs every outcome except being cancelled because another model won. */
async function tryModel(
  key: string,
  model: string,
  messages: ChatMessage[],
  maxTokens: number,
  timeoutMs: number,
  cancel: AbortSignal,
  ctx?: LogCtx,
): Promise<Outcome & { error?: string }> {
  const t0 = Date.now();
  const signal = AbortSignal.any([cancel, AbortSignal.timeout(Math.max(1_000, timeoutMs))]);
  const fail = (status: number | undefined, error: string, finish?: string) => {
    logAttempt(ctx, { provider: 'gemini', model, ok: false, status, ms: Date.now() - t0, error, finish });
    return { ok: false as const, error };
  };
  try {
    let res = await geminiCall(key, model, messages, maxTokens, true, signal);
    // Some models reject thinkingConfig: retry once without it.
    if (res.status === 400) res = await geminiCall(key, model, messages, maxTokens, false, signal);
    if (!res.ok) {
      if (res.status === 404) candidates = null;
      return fail(res.status, `${model} ${res.status} ${(await res.text()).slice(0, 160).replace(/\s+/g, ' ')}`);
    }
    const data = await res.json();
    const cand = data?.candidates?.[0];
    const text = (cand?.content?.parts ?? [])
      .filter((p: { thought?: boolean }) => !p.thought)
      .map((p: { text?: string }) => p.text ?? '')
      .join('')
      .trim();
    if (!text) return fail(200, 'empty', cand?.finishReason);
    logAttempt(ctx, {
      provider: 'gemini',
      model,
      ok: true,
      status: 200,
      ms: Date.now() - t0,
      finish: cand?.finishReason,
    });
    return { ok: true, text: cand?.finishReason === 'MAX_TOKENS' ? trimToSentence(text) : text };
  } catch (e) {
    if (cancel.aborted) return { ok: false };
    return fail(undefined, `${model} ${(e as Error).name === 'TimeoutError' ? 'timeout' : (e as Error).message}`);
  }
}

/**
 * Races the models: the healthiest goes first, and whenever one fails or stays silent for HEDGE_MS the next one starts too.
 * The first answer wins and the rest are cancelled. On the free tier a model is often overloaded (503) or hangs for
 * seconds; trying them one after the other with long timeouts is what used to run out the clock.
 */
async function gemini(
  messages: ChatMessage[],
  maxTokens: number,
  ctx?: LogCtx,
  prefer: Prefer = 'best',
  t: Timing = {},
): Promise<string> {
  const callTimeout = t.callTimeoutMs ?? CALL_TIMEOUT_MS;
  const hedgeMs = t.hedgeMs ?? HEDGE_MS;
  const [key, configured, recent] = await Promise.all([
    setting('GEMINI_API_KEY'),
    setting('GEMINI_MODEL'),
    recentAttempts(),
  ]);
  if (!key) throw new Error('no gemini key');
  const discovered = (candidates ??= await discoverModels(key).catch(() => FALLBACK_MODELS));
  const now = Date.now();
  const cooling = cooldownsFromLog(recent);
  const proven = provenModels(recent, ctx?.source ?? '', now - HEALTH_WINDOW_MS);
  const models = orderModels(
    [...new Set([...(configured ? [configured] : []), ...discovered])],
    prefer,
    cooling,
    now,
    proven,
  );

  const deadline = now + (t.budgetMs ?? GEMINI_BUDGET_MS);
  const cancel = new AbortController();
  const errors: string[] = [];
  return await new Promise<string>((resolve, reject) => {
    let next = 0;
    let running = 0;
    let done = false;
    let hedge: ReturnType<typeof setTimeout> | undefined;
    const finish = (fn: () => void) => {
      if (done) return;
      done = true;
      clearTimeout(hedge);
      cancel.abort();
      fn();
    };
    const launch = () => {
      if (done) return;
      clearTimeout(hedge);
      const left = deadline - Date.now();
      if (next >= models.length || left < 1_500) {
        if (running === 0) finish(() => reject(new Error(`gemini: ${errors.join(' | ') || 'no time left'}`)));
        return;
      }
      if (running >= MAX_PARALLEL) return;
      const model = models[next++];
      running++;
      tryModel(key, model, messages, maxTokens, Math.min(callTimeout, left), cancel.signal, ctx).then((r) => {
        running--;
        if (r.ok) return finish(() => resolve(r.text));
        if (r.error) errors.push(r.error);
        launch();
      });
      hedge = setTimeout(launch, hedgeMs);
    };
    launch();
  });
}

function geminiCall(
  key: string,
  model: string,
  messages: ChatMessage[],
  maxTokens: number,
  noThinking: boolean,
  signal: AbortSignal,
): Promise<Response> {
  return fetch(`${GEMINI}/models/${model}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
    signal,
    body: JSON.stringify(geminiBody(model, messages, maxTokens, noThinking)),
  });
}

async function openRouter(messages: ChatMessage[], maxTokens: number, ctx?: LogCtx): Promise<string> {
  const key = await setting('OPENROUTER_API_KEY');
  if (!key) throw new Error('no openrouter key');
  const model = (await setting('OPENROUTER_MODEL')) ?? 'openrouter/free';
  const t0 = Date.now();
  let status: number | undefined;
  try {
    const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(CALL_TIMEOUT_MS),
      body: JSON.stringify({ model, messages, max_tokens: maxTokens }),
    });
    status = res.status;
    if (!res.ok) throw new Error(`openrouter ${res.status}`);
    const data = await res.json();
    const text = data?.choices?.[0]?.message?.content ?? '';
    if (!text.trim()) throw new Error('openrouter empty');
    const finish = data?.choices?.[0]?.finish_reason;
    logAttempt(ctx, { provider: 'openrouter', model, ok: true, status, ms: Date.now() - t0, finish });
    return finish === 'length' ? trimToSentence(text.trim()) : text.trim();
  } catch (e) {
    logAttempt(ctx, {
      provider: 'openrouter',
      model,
      ok: false,
      status,
      ms: Date.now() - t0,
      error: (e as Error).message,
    });
    throw e;
  }
}

/** Overrides for long background generations; the chat uses the defaults above. */
export interface Timing {
  callTimeoutMs?: number;
  budgetMs?: number;
  hedgeMs?: number;
}

export async function complete(
  messages: ChatMessage[],
  opts: { maxTokens?: number; log?: LogCtx; prefer?: Prefer; timing?: Timing } = {},
): Promise<string> {
  const maxTokens = opts.maxTokens ?? 600;
  try {
    return await gemini(messages, maxTokens, opts.log, opts.prefer, opts.timing);
  } catch (e) {
    console.warn('gemini failed, trying openrouter:', (e as Error).message);
    return await openRouter(messages, maxTokens, opts.log);
  }
}
