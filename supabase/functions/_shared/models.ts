// Google retires Gemini model ids regularly; pick the newest stable Flash model the key can use.

const EXCLUDE = /lite|image|tts|audio|live|preview|exp|thinking|embedding/i;
const NOT_CHAT = /image|tts|audio|live|preview|exp|thinking|embedding|vision|n-e\d/i;

const version = (name: string) => Number(name.match(/(?:gemini|gemma)-(\d+(?:\.\d+)?)/)?.[1] ?? 0);
const size = (name: string) => Number(name.match(/-(\d+)b-/)?.[1] ?? 0);

export const isGemma = (model: string) => /^gemma/i.test(model);

export function chooseFlashModel(names: string[]): string {
  const flash = names.filter((n) => /flash/i.test(n) && !EXCLUDE.test(n)).sort((a, b) => version(b) - version(a));
  return flash[0] ?? 'gemini-flash-latest';
}

/**
 * Every usable chat model, best first: Flash, then Flash-Lite, then Gemma.
 * Each model has its own free-tier quota, so this is also the order to fall back in.
 * Gemma has by far the largest free daily quota, which is why it is the last line of defence.
 */
export function rankFlashModels(names: string[]): string[] {
  const flash = names.filter((n) => /flash/i.test(n) && !NOT_CHAT.test(n));
  const rank = (n: string) => version(n) * 10 - (/lite/i.test(n) ? 5 : 0);
  const sortedFlash = flash.sort((a, b) => rank(b) - rank(a));
  const gemma = names
    .filter((n) => isGemma(n) && /-it$/i.test(n) && !NOT_CHAT.test(n))
    .sort((a, b) => version(b) - version(a) || size(b) - size(a));
  return [...new Set([...sortedFlash, 'gemini-flash-latest', 'gemini-flash-lite-latest', ...gemma])];
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export type Prefer = 'best' | 'cheap';

/**
 * Orders models for one call. 'cheap' (background jobs) starts at the end of the list, so it leaves the best quota to the chat.
 * Models still cooling down after a 429 go last instead of being skipped: their quota may be back.
 */
export function orderModels(models: string[], prefer: Prefer, coolingUntil: Map<string, number>, now = Date.now()): string[] {
  const list = prefer === 'cheap' ? [...models].reverse() : [...models];
  const cooling = (m: string) => (coolingUntil.get(m) ?? 0) > now;
  return [...list.filter((m) => !cooling(m)), ...list.filter(cooling)];
}

/** Builds the generateContent body. Gemma accepts no system instruction and no thinking config, so the system text goes into the first user turn. */
export function geminiBody(model: string, messages: ChatMessage[], maxTokens: number, noThinking: boolean) {
  const system = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n');
  const contents = messages
    .filter((m) => m.role !== 'system')
    .map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] }));
  const gemma = isGemma(model);
  if (gemma && system) {
    if (contents[0]?.role === 'user') contents[0] = { role: 'user', parts: [{ text: `${system}\n\n${contents[0].parts[0].text}` }] };
    else contents.unshift({ role: 'user', parts: [{ text: system }] });
  }
  return {
    systemInstruction: system && !gemma ? { parts: [{ text: system }] } : undefined,
    contents,
    // Thinking tokens count against maxOutputTokens: they made replies slow and cut them off mid-sentence.
    generationConfig: { maxOutputTokens: maxTokens, temperature: 0.9, ...(noThinking && !gemma ? { thinkingConfig: { thinkingBudget: 0 } } : {}) },
  };
}
