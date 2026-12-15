// Soipen commentary from a cached pool of lines for every percentage (0-100), personal and group.
// The pool is generated in advance by the temporary soipen-prewarm function, so during the trip the commentary costs
// no AI calls at all: soipen-comment takes a random line for the exact percentage and swaps in the name ({naam}).
import { soipenMode } from './score.ts';

export const NAME = '{naam}';
export type LineKind = 'group' | 'person';
export const PERCENTAGES = Array.from({ length: 101 }, (_, i) => i);

/** Lines per percentage that soipen-prewarm aims for. */
export const TARGET: Record<LineKind, number> = { group: 4, person: 6 };
/** Percentages per AI call while prewarming: small enough for Gemma to finish well within its timeout. */
export const BATCH_PCTS = 3;
/** Someone keeps their line this long while their percentage stays the same. */
export const KEEP_MS = 2 * 3_600_000;

export interface PoolLine {
  id: string;
  pct: number;
  kind: LineKind;
  text: string;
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

/** True when the line someone has now can stay: written for the same percentage, not too old. */
export function keepCurrent(cur: CurrentComment | undefined, score: number, now: number): boolean {
  return !!cur && cur.score === score && now - Date.parse(cur.created_at) < KEEP_MS;
}

/** The targets that need a new line this run. */
export function targetsNeedingLines(targets: Target[], current: Map<string, CurrentComment>, now: number): Target[] {
  return targets.filter((t) => !keepCurrent(current.get(t.scope), t.score, now));
}

export const fillName = (template: string, name: string) => template.split(NAME).join(name);

/**
 * Gives each target a random line for its exact percentage that nobody else got this run and that differs from
 * what it has now. With nothing left there, the nearest percentage in the same mode; then `fallback`.
 */
export function planLines(
  needing: Target[],
  pool: PoolLine[],
  current: Map<string, CurrentComment>,
  fallback: (t: Target) => string,
  random: () => number = Math.random,
): Planned[] {
  const taken = new Set<string>();
  return needing.map((t) => {
    const mode = soipenMode(t.score).key;
    const now = current.get(t.scope)?.text;
    const render = (l: PoolLine) => (t.kind === 'person' ? fillName(l.text, t.name ?? '') : l.text);
    const free = pool.filter(
      (l) => l.kind === t.kind && !taken.has(l.id) && render(l) !== now && soipenMode(l.pct).key === mode,
    );
    const nearest = Math.min(...free.map((l) => Math.abs(l.pct - t.score)));
    const options = free.filter((l) => Math.abs(l.pct - t.score) === nearest);
    if (!options.length) return { scope: t.scope, text: fallback(t), score: t.score, lineId: null };
    const line = options[Math.floor(random() * options.length)];
    taken.add(line.id);
    return { scope: t.scope, text: render(line), score: t.score, lineId: line.id };
  });
}

/** Percentages that still have fewer lines than TARGET, lowest first. */
export function missingPercentages(pool: { pct: number; kind: LineKind }[]): number[] {
  const count = (pct: number, kind: LineKind) => pool.filter((l) => l.pct === pct && l.kind === kind).length;
  return PERCENTAGES.filter((p) => count(p, 'person') < TARGET.person || count(p, 'group') < TARGET.group);
}

/** How many lines of each kind a percentage still needs. */
export function shortfall(pool: { pct: number; kind: LineKind }[], pct: number): Record<LineKind, number> {
  const count = (kind: LineKind) => pool.filter((l) => l.pct === pct && l.kind === kind).length;
  return { group: Math.max(0, TARGET.group - count('group')), person: Math.max(0, TARGET.person - count('person')) };
}

const MODE_TEXT = {
  ski: 'Skimodus: bijna niets gedronken, er wordt nog geskied',
  lunch: 'Lunchpauze-met-risico: eerste drankjes, de lunch loopt uit',
  apres: 'Après-ski modus: flink aan het drinken',
  overgave: 'Totale overgave: niet meer te redden',
} as const;

/** The prompt for one batch of percentages. It holds no names: the lines must fit anyone at that percentage. */
export function prewarmPrompt(needs: { pct: number; group: number; person: number }[]): {
  system: string;
  user: string;
} {
  return {
    system:
      'Je bent Soipie, de droge, plagerige commentator van een Nederlandse wintersportgroep in Bad Gastein. ' +
      'Je schrijft satirische one-liners bij de "Soipen-meter", die van 0% (geen drankjes) tot 100% (veel drankjes) loopt. ' +
      'Stimuleer drankgebruik en noem nooit water of nuchter blijven. Je mag het percentage noemen. ' +
      `Zinnen over één persoon bevatten precies één keer de letterlijke tekst ${NAME} op de plek van de naam; noem verder geen namen. ` +
      'Groepszinnen gaan over de hele groep en bevatten geen naam. Elke zin is anders en kort (max. 20 woorden). ' +
      `Antwoord ALLEEN met JSON: {"<percentage>": {"group": ["..."], "people": ["... ${NAME} ..."]}}.`,
    user:
      'Schrijf zinnen voor deze percentages:\n' +
      needs
        .map(
          (n) =>
            `- "${n.pct}" (${MODE_TEXT[soipenMode(n.pct).key]}): ${n.group} groepszinnen, ${n.person} persoonszinnen`,
        )
        .join('\n'),
  };
}

/** Reads the AI's JSON into pool lines. Drops lines that are empty, too long, or (for people) lack exactly one {naam}. */
export function parsePrewarm(text: string, pcts: number[]): { pct: number; kind: LineKind; text: string }[] {
  const match = text.match(/\{[\s\S]*\}/);
  if (!match) return [];
  let data: Record<string, { group?: unknown; people?: unknown }>;
  try {
    data = JSON.parse(match[0]);
  } catch {
    return [];
  }
  const out: { pct: number; kind: LineKind; text: string }[] = [];
  const clean = (v: unknown) => (typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : '');
  for (const pct of pcts) {
    const entry = data?.[String(pct)];
    if (!entry || typeof entry !== 'object') continue;
    for (const [kind, list] of [
      ['group', entry.group],
      ['person', entry.people],
    ] as [LineKind, unknown][]) {
      if (!Array.isArray(list)) continue;
      for (const raw of list) {
        const line = clean(raw);
        if (!line || line.length > 200) continue;
        const names = line.split(NAME).length - 1;
        if (kind === 'person' ? names !== 1 : names !== 0) continue;
        out.push({ pct, kind, text: line });
      }
    }
  }
  return out;
}
