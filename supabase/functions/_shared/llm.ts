// Free-tier LLM access: Google Gemini first, an OpenRouter ":free" model as fallback.
import { setting } from './supabase.ts';
import { rankFlashModels } from './models.ts';

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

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

/** Cuts a reply that hit the token limit back to its last complete sentence, so it never ends mid-sentence. */
export function trimToSentence(text: string): string {
  const end = Math.max(text.lastIndexOf('. '), text.lastIndexOf('! '), text.lastIndexOf('? '), text.search(/[.!?]["')]?$/));
  const cut = /[.!?]["')]?$/.test(text) ? text.length : end + 1;
  return cut > text.length * 0.3 ? text.slice(0, cut).trim() : text.trim();
}

/** Tries each model in turn: a 429 (quota) or 404/5xx/timeout on one model must not take the chatbot down. */
async function gemini(messages: ChatMessage[], maxTokens: number): Promise<string> {
  const key = await setting('GEMINI_API_KEY');
  if (!key) throw new Error('no gemini key');
  const configured = await setting('GEMINI_MODEL');
  const models = [...(configured ? [configured] : []), ...(candidates ??= await discoverModels(key).catch(() => ['gemini-flash-latest', 'gemini-flash-lite-latest']))];
  const errors: string[] = [];
  for (const model of [...new Set(models)].slice(0, 4)) {
    try {
      let res = await geminiCall(key, model, messages, maxTokens, true);
      // Some models reject thinkingConfig: retry once without it.
      if (res.status === 400) res = await geminiCall(key, model, messages, maxTokens, false);
      if (!res.ok) {
        errors.push(`${model} ${res.status} ${(await res.text()).slice(0, 160).replace(/\s+/g, ' ')}`);
        if (res.status === 404) candidates = null;
        continue;
      }
      const data = await res.json();
      const cand = data?.candidates?.[0];
      const text = (cand?.content?.parts ?? []).filter((p: { thought?: boolean }) => !p.thought).map((p: { text?: string }) => p.text ?? '').join('').trim();
      if (!text) {
        errors.push(`${model} empty`);
        continue;
      }
      return cand?.finishReason === 'MAX_TOKENS' ? trimToSentence(text) : text;
    } catch (e) {
      errors.push(`${model} ${(e as Error).name === 'TimeoutError' ? 'timeout' : (e as Error).message}`);
    }
  }
  throw new Error(`gemini: ${errors.join(' | ')}`);
}

function geminiCall(key: string, model: string, messages: ChatMessage[], maxTokens: number, noThinking: boolean): Promise<Response> {
  const system = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n');
  return fetch(`${GEMINI}/models/${model}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
    signal: AbortSignal.timeout(CALL_TIMEOUT_MS),
    body: JSON.stringify({
      systemInstruction: system ? { parts: [{ text: system }] } : undefined,
      contents: messages
        .filter((m) => m.role !== 'system')
        .map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] })),
      // Thinking tokens count against maxOutputTokens: they made replies slow and cut them off mid-sentence.
      generationConfig: { maxOutputTokens: maxTokens, temperature: 0.9, ...(noThinking ? { thinkingConfig: { thinkingBudget: 0 } } : {}) },
    }),
  });
}

async function openRouter(messages: ChatMessage[], maxTokens: number): Promise<string> {
  const key = await setting('OPENROUTER_API_KEY');
  if (!key) throw new Error('no openrouter key');
  const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
    signal: AbortSignal.timeout(CALL_TIMEOUT_MS),
    body: JSON.stringify({ model: (await setting('OPENROUTER_MODEL')) ?? 'openrouter/free', messages, max_tokens: maxTokens }),
  });
  if (!res.ok) throw new Error(`openrouter ${res.status}`);
  const data = await res.json();
  const text = data?.choices?.[0]?.message?.content ?? '';
  if (!text.trim()) throw new Error('openrouter empty');
  return data?.choices?.[0]?.finish_reason === 'length' ? trimToSentence(text.trim()) : text.trim();
}

export async function complete(messages: ChatMessage[], opts: { maxTokens?: number } = {}): Promise<string> {
  const maxTokens = opts.maxTokens ?? 600;
  try {
    return await gemini(messages, maxTokens);
  } catch (e) {
    console.warn('gemini failed, trying openrouter:', (e as Error).message);
    return await openRouter(messages, maxTokens);
  }
}
