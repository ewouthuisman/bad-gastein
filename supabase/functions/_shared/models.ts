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

/**
 * 'best': the chat. Flash first, then Flash-Lite, then Gemma.
 * 'cheap': reversed, Gemma first.
 * 'gemma': Gemma only. For background jobs (Soipen commentary): they must never spend the Flash quota the chat lives on.
 */
export type Prefer = 'best' | 'cheap' | 'gemma';

/** Used when the key's model list has no Gemma model (or could not be read). */
export const GEMMA_FALLBACK = ['gemma-3-27b-it', 'gemma-3-12b-it'];

/** One earlier attempt, as read back from llm_log. Shared by every function instance, unlike in-memory state. */
export interface RecentAttempt {
  model: string;
  source: string;
  ok: boolean;
  status: number | null;
  at: number;
}

/** A model out of quota (429) stays at the back this long. */
export const QUOTA_COOLDOWN_MS = 10 * 60_000;
/** A model that was overloaded (503), timed out or answered empty stays at the back this long. */
export const BUSY_COOLDOWN_MS = 3 * 60_000;

/**
 * Until when each model should be tried last, from the recent log. A success after a failure clears it.
 * Overload and timeouts are the usual failure on the free tier, not quota: Google drops free-tier requests first when busy.
 */
export function cooldownsFromLog(rows: RecentAttempt[]): Map<string, number> {
  const until = new Map<string, number>();
  for (const r of [...rows].sort((a, b) => a.at - b.at)) {
    if (r.ok) until.delete(r.model);
    else
      until.set(
        r.model,
        r.at +
          (r.status === 429
            ? QUOTA_COOLDOWN_MS
            : r.status === 404 || r.status === 400
              ? 60 * 60_000
              : BUSY_COOLDOWN_MS),
      );
  }
  return until;
}

/** Models that recently answered for this source, most recent first: they go to the front of the queue. */
export function provenModels(rows: RecentAttempt[], source: string, since: number): string[] {
  return [
    ...new Set(
      rows
        .filter((r) => r.ok && r.source === source && r.at >= since)
        .sort((a, b) => b.at - a.at)
        .map((r) => r.model),
    ),
  ];
}

/**
 * Orders models for one call. 'cheap' (background jobs) starts at the end of the list, so it leaves the best quota to the chat.
 * Models that answered recently go first; models still cooling down go last instead of being skipped: they may be back.
 */
export function orderModels(
  models: string[],
  prefer: Prefer,
  coolingUntil: Map<string, number>,
  now = Date.now(),
  proven: string[] = [],
): string[] {
  const gemma = models.filter(isGemma);
  const base =
    prefer === 'gemma'
      ? gemma.length
        ? gemma
        : GEMMA_FALLBACK
      : prefer === 'cheap'
        ? [...models].reverse()
        : [...models];
  const list = [...new Set([...proven.filter((m) => base.includes(m)), ...base])];
  const cooling = (m: string) => (coolingUntil.get(m) ?? 0) > now;
  return [...list.filter((m) => !cooling(m)), ...list.filter(cooling)];
}

/** Builds the generateContent body. Gemma accepts no system instruction and no thinking config, so the system text goes into the first user turn. */
export function geminiBody(model: string, messages: ChatMessage[], maxTokens: number, noThinking: boolean) {
  const system = messages
    .filter((m) => m.role === 'system')
    .map((m) => m.content)
    .join('\n\n');
  const contents = messages
    .filter((m) => m.role !== 'system')
    .map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] }));
  const gemma = isGemma(model);
  if (gemma && system) {
    if (contents[0]?.role === 'user')
      contents[0] = { role: 'user', parts: [{ text: `${system}\n\n${contents[0].parts[0].text}` }] };
    else contents.unshift({ role: 'user', parts: [{ text: system }] });
  }
  return {
    systemInstruction: system && !gemma ? { parts: [{ text: system }] } : undefined,
    contents,
    // Thinking tokens count against maxOutputTokens: they made replies slow and cut them off mid-sentence.
    generationConfig: {
      maxOutputTokens: maxTokens,
      temperature: 0.9,
      ...(noThinking && !gemma ? { thinkingConfig: { thinkingBudget: 0 } } : {}),
    },
  };
}
