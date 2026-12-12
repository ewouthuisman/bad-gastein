// Free-tier LLM access: Google Gemini first, an OpenRouter ":free" model as fallback.
import { adminClient, setting } from './supabase.ts';
import { geminiBody, orderModels, rankFlashModels, type Prefer } from './models.ts';

import type { ChatMessage } from './models.ts';
export type { ChatMessage };

const GEMINI = 'https://generativelanguage.googleapis.com/v1beta';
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

const CALL_TIMEOUT_MS = 12_000;
/** Total time we spend on Gemini per reply, however many models we try. A 429 costs ~60 ms, a timeout 12 s. */
const GEMINI_BUDGET_MS = 30_000;
/** A model that answered 429 is tried last for this long (per warm function instance). */
const COOLDOWN_MS = 10 * 60_000;
const coolingUntil = new Map<string, number>();
const FALLBACK_MODELS = ['gemini-flash-latest', 'gemini-flash-lite-latest', 'gemma-3-27b-it', 'gemma-3-12b-it'];


export interface LogCtx {
  source: string;
  userId?: string | null;
}

interface Attempt {
  provider: 'gemini' | 'openrouter';
  model?: string;
  ok: boolean;
  status?: number;
  ms: number;
  finish?: string;
  error?: string;
}

/** Best-effort: a failing log write must never break a reply. Visible to admins in Beheer. */
async function logAttempt(ctx: LogCtx | undefined, a: Attempt): Promise<void> {
  if (!ctx) return;
  try {
    await adminClient().from('llm_log').insert({
      source: ctx.source, user_id: ctx.userId ?? null, provider: a.provider, model: a.model ?? null,
      ok: a.ok, status: a.status ?? null, ms: a.ms, finish: a.finish ?? null, error: a.error?.slice(0, 300) ?? null,
    });
  } catch (e) {
    console.warn('llm_log insert failed', (e as Error).message);
  }
}

/** Cuts a reply that hit the token limit back to its last complete sentence, so it never ends mid-sentence. */
export function trimToSentence(text: string): string {
  const end = Math.max(text.lastIndexOf('. '), text.lastIndexOf('! '), text.lastIndexOf('? '), text.search(/[.!?]["')]?$/));
  const cut = /[.!?]["')]?$/.test(text) ? text.length : end + 1;
  return cut > text.length * 0.3 ? text.slice(0, cut).trim() : text.trim();
}

/** Tries every model in turn: a 429 (quota) or 404/5xx/timeout on one model must not take the chatbot down. */
async function gemini(messages: ChatMessage[], maxTokens: number, ctx?: LogCtx, prefer: Prefer = 'best'): Promise<string> {
  const key = await setting('GEMINI_API_KEY');
  if (!key) throw new Error('no gemini key');
  const configured = await setting('GEMINI_MODEL');
  const discovered = (candidates ??= await discoverModels(key).catch(() => FALLBACK_MODELS));
  const models = orderModels([...new Set([...(configured ? [configured] : []), ...discovered])], prefer, coolingUntil);
  const deadline = Date.now() + GEMINI_BUDGET_MS;
  const errors: string[] = [];
  for (const model of models) {
    const left = deadline - Date.now();
    if (left < 1_500) break;
    const timeout = Math.min(CALL_TIMEOUT_MS, left);
    const t0 = Date.now();
    try {
      let res = await geminiCall(key, model, messages, maxTokens, true, timeout);
      // Some models reject thinkingConfig: retry once without it.
      if (res.status === 400) res = await geminiCall(key, model, messages, maxTokens, false, Math.min(timeout, deadline - Date.now()));
      if (!res.ok) {
        const msg = `${model} ${res.status} ${(await res.text()).slice(0, 160).replace(/\s+/g, ' ')}`;
        errors.push(msg);
        await logAttempt(ctx, { provider: 'gemini', model, ok: false, status: res.status, ms: Date.now() - t0, error: msg });
        if (res.status === 429) coolingUntil.set(model, Date.now() + COOLDOWN_MS);
        if (res.status === 404) candidates = null;
        continue;
      }
      const data = await res.json();
      const cand = data?.candidates?.[0];
      const text = (cand?.content?.parts ?? []).filter((p: { thought?: boolean }) => !p.thought).map((p: { text?: string }) => p.text ?? '').join('').trim();
      if (!text) {
        errors.push(`${model} empty`);
        await logAttempt(ctx, { provider: 'gemini', model, ok: false, status: 200, ms: Date.now() - t0, finish: cand?.finishReason, error: 'empty' });
        continue;
      }
      coolingUntil.delete(model);
      await logAttempt(ctx, { provider: 'gemini', model, ok: true, status: 200, ms: Date.now() - t0, finish: cand?.finishReason });
      return cand?.finishReason === 'MAX_TOKENS' ? trimToSentence(text) : text;
    } catch (e) {
      const msg = `${model} ${(e as Error).name === 'TimeoutError' ? 'timeout' : (e as Error).message}`;
      errors.push(msg);
      await logAttempt(ctx, { provider: 'gemini', model, ok: false, ms: Date.now() - t0, error: msg });
    }
  }
  throw new Error(`gemini: ${errors.join(' | ') || 'no time left'}`);
}

function geminiCall(key: string, model: string, messages: ChatMessage[], maxTokens: number, noThinking: boolean, timeoutMs: number): Promise<Response> {
  return fetch(`${GEMINI}/models/${model}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
    signal: AbortSignal.timeout(Math.max(1_000, timeoutMs)),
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
    await logAttempt(ctx, { provider: 'openrouter', model, ok: true, status, ms: Date.now() - t0, finish });
    return finish === 'length' ? trimToSentence(text.trim()) : text.trim();
  } catch (e) {
    await logAttempt(ctx, { provider: 'openrouter', model, ok: false, status, ms: Date.now() - t0, error: (e as Error).message });
    throw e;
  }
}

export async function complete(messages: ChatMessage[], opts: { maxTokens?: number; log?: LogCtx; prefer?: Prefer } = {}): Promise<string> {
  const maxTokens = opts.maxTokens ?? 600;
  try {
    return await gemini(messages, maxTokens, opts.log, opts.prefer);
  } catch (e) {
    console.warn('gemini failed, trying openrouter:', (e as Error).message);
    return await openRouter(messages, maxTokens, opts.log);
  }
}
