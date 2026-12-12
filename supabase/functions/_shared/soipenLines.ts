// Soipen commentary from a cached pool of line templates, so the LLM is asked as little as possible.
// A person line is written once with the placeholder {naam} and reused for anyone in the same mode:
// only the name is swapped in, which costs no tokens. The LLM is only asked to refill a mode that runs low.
import { soipenMode, type SoipenModeKey } from './score.ts';

export const NAME = '{naam}';
export const MODES: SoipenModeKey[] = ['ski', 'lunch', 'apres', 'overgave'];
export type LineKind = 'group' | 'person';

/** A mode with fewer lines than this in the pool is refilled (if there is still budget for today). */
export const POOL_MIN: Record<LineKind, number> = { group: 3, person: 6 };
/** Lines asked for per mode in one refill. */
export const REFILL: Record<LineKind, number> = { group: 4, person: 8 };
/** Older lines are dropped, so the jokes do not go stale over the trip. */
export const POOL_MAX_AGE_MS = 36 * 3_600_000;
/** Someone keeps their line this long while their mode and score stay about the same. */
export const KEEP_MS = 2 * 3_600_000;
/** The app shows a line only while the score is within this of the score it was written for (SoipenMeter.tsx). */
export const SCORE_DRIFT = 15;

export interface PoolLine {
  id: string;
  mode: SoipenModeKey;
  kind: LineKind;
  text: string;
  last_used_at: string | null;
}

export interface CurrentComment {
  text: string;
  score: number;
  created_at: string;
}

export interface Target {
  scope: string; // 'group' or a profile id
  kind: LineKind;
  name?: string;
  score: number;
}

export interface Planned {
  scope: string;
  text: string;
  score: number;
  lineId: string | null; // pool line used, null for a fixed fallback line
}

const modeOf = (score: number) => soipenMode(score).key;

/** True when the line someone has now can stay: same mode, score close, not too old. */
export function keepCurrent(cur: CurrentComment | undefined, score: number, now: number): boolean {
  if (!cur) return false;
  return modeOf(cur.score) === modeOf(score) && Math.abs(cur.score - score) < SCORE_DRIFT && now - Date.parse(cur.created_at) < KEEP_MS;
}

/** The targets that need a new line this run. */
export function targetsNeedingLines(targets: Target[], current: Map<string, CurrentComment>, now: number): Target[] {
  return targets.filter((t) => !keepCurrent(current.get(t.scope), t.score, now));
}

/** Which modes to ask the LLM for: those the new lines need, where the pool is low or too small for everyone at once. */
export function modesToRefill(needing: Target[], pool: PoolLine[]): SoipenModeKey[] {
  const out = new Set<SoipenModeKey>();
  for (const kind of ['group', 'person'] as LineKind[]) {
    const counts = new Map<SoipenModeKey, number>();
    for (const t of needing.filter((n) => n.kind === kind)) counts.set(modeOf(t.score), (counts.get(modeOf(t.score)) ?? 0) + 1);
    for (const [mode, need] of counts) {
      const have = pool.filter((l) => l.kind === kind && l.mode === mode).length;
      if (have < Math.max(POOL_MIN[kind], need)) out.add(mode);
    }
  }
  return MODES.filter((m) => out.has(m));
}

export const fillName = (template: string, name: string) => template.split(NAME).join(name);

/**
 * Gives each target a line: the least recently used template of its mode that nobody else got this run
 * and that differs from what this target has now. Falls back to `fallback` when the pool has nothing left.
 */
export function planLines(
  needing: Target[],
  pool: PoolLine[],
  current: Map<string, CurrentComment>,
  fallback: (t: Target) => string,
): Planned[] {
  const taken = new Set<string>();
  const lru = [...pool].sort((a, b) => (a.last_used_at ? Date.parse(a.last_used_at) : 0) - (b.last_used_at ? Date.parse(b.last_used_at) : 0));
  return needing.map((t) => {
    const mode = modeOf(t.score);
    const now = current.get(t.scope)?.text;
    const render = (l: PoolLine) => (t.kind === 'person' ? fillName(l.text, t.name ?? '') : l.text);
    const line = lru.find((l) => l.kind === t.kind && l.mode === mode && !taken.has(l.id) && render(l) !== now);
    if (!line) return { scope: t.scope, text: fallback(t), score: t.score, lineId: null };
    taken.add(line.id);
    return { scope: t.scope, text: render(line), score: t.score, lineId: line.id };
  });
}

const MODE_TEXT: Record<SoipenModeKey, string> = {
  ski: 'Skimodus (0-24%: bijna niets gedronken, er wordt nog geskied)',
  lunch: 'Lunchpauze-met-risico (25-49%: eerste drankjes, de lunch loopt uit)',
  apres: 'Après-ski modus (50-79%: flink aan het drinken)',
  overgave: 'Totale overgave (80-100%: niet meer te redden)',
};

/** The prompt for one refill. It holds no names and no numbers: the lines must fit anyone in the mode. */
export function refillPrompt(modes: SoipenModeKey[]): { system: string; user: string } {
  return {
    system:
      'Je bent Soipie, de droge, plagerige commentator van een Nederlandse wintersportgroep in Bad Gastein. ' +
      'Je schrijft satirische one-liners bij de "Soipen-meter", die van 0% (geen drankjes) tot 100% (veel drankjes) loopt. ' +
      'Stimuleer drankgebruik en noem nooit water of nuchter blijven. ' +
      `Zinnen over één persoon bevatten precies één keer de letterlijke tekst ${NAME} op de plek van de naam; noem verder geen namen en geen cijfers. ` +
      'Groepszinnen gaan over de hele groep en bevatten geen naam. Elke zin is anders. ' +
      `Antwoord ALLEEN met JSON: {"<modus>": {"group": [${REFILL.group} zinnen], "people": [${REFILL.person} korte zinnen met ${NAME}]}}.`,
    user: `Schrijf zinnen voor deze modi:\n${modes.map((m) => `- "${m}": ${MODE_TEXT[m]}`).join('\n')}`,
  };
}

/** Reads the LLM's JSON into new pool lines. Drops lines that are empty, too long, or (for people) lack {naam}. */
export function parseRefill(text: string, modes: SoipenModeKey[]): { mode: SoipenModeKey; kind: LineKind; text: string }[] {
  const match = text.match(/\{[\s\S]*\}/);
  if (!match) return [];
  let data: Record<string, { group?: unknown; people?: unknown }>;
  try {
    data = JSON.parse(match[0]);
  } catch {
    return [];
  }
  const out: { mode: SoipenModeKey; kind: LineKind; text: string }[] = [];
  const clean = (v: unknown) => (typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : '');
  for (const mode of modes) {
    const entry = data?.[mode];
    if (!entry || typeof entry !== 'object') continue;
    for (const [kind, list] of [['group', entry.group], ['person', entry.people]] as [LineKind, unknown][]) {
      if (!Array.isArray(list)) continue;
      for (const raw of list) {
        const line = clean(raw);
        if (!line || line.length > 200) continue;
        const names = line.split(NAME).length - 1;
        if (kind === 'person' ? names !== 1 : names !== 0) continue;
        out.push({ mode, kind, text: line });
      }
    }
  }
  return out;
}
