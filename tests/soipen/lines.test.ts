import { describe, expect, it } from 'vitest';
import {
  fillName,
  keepCurrent,
  KEEP_MS,
  missingPercentages,
  parsePrewarm,
  planLines,
  prewarmPrompt,
  shortfall,
  TARGET,
  targetsNeedingLines,
  type PoolLine,
  type Target,
} from '../../supabase/functions/_shared/soipenLines.ts';

const NOW = Date.parse('2027-03-02T16:00:00Z');
const ago = (ms: number) => new Date(NOW - ms).toISOString();
const line = (id: string, pct: number, kind: PoolLine['kind'], text: string): PoolLine => ({ id, pct, kind, text });

describe('keepCurrent', () => {
  it('keeps a recent line written for the same percentage', () => {
    expect(keepCurrent({ text: 'x', score: 55, created_at: ago(60_000) }, 55, NOW)).toBe(true);
  });
  it('replaces it when the percentage changes or it is old', () => {
    expect(keepCurrent({ text: 'x', score: 55, created_at: ago(60_000) }, 56, NOW)).toBe(false);
    expect(keepCurrent({ text: 'x', score: 55, created_at: ago(KEEP_MS + 1) }, 55, NOW)).toBe(false);
    expect(keepCurrent(undefined, 55, NOW)).toBe(false);
  });
  it('only targets people whose line has to change', () => {
    const t: Target[] = [
      { scope: 'a', kind: 'person', name: 'A', score: 60 },
      { scope: 'b', kind: 'person', name: 'B', score: 61 },
    ];
    const current = new Map([['a', { text: 'x', score: 60, created_at: ago(60_000) }]]);
    expect(targetsNeedingLines(t, current, NOW).map((x) => x.scope)).toEqual(['b']);
  });
});

describe('planLines', () => {
  const anna: Target = { scope: 'a', kind: 'person', name: 'Anna', score: 60 };
  const bas: Target = { scope: 'b', kind: 'person', name: 'Bas', score: 60 };
  it('swaps the name into a template', () => {
    expect(fillName('{naam} bestelt nog een rondje.', 'Bas')).toBe('Bas bestelt nog een rondje.');
  });
  it('takes a random line for the exact percentage, a different one per person', () => {
    const pool = [
      line('1', 60, 'person', '{naam} zingt mee.'),
      line('2', 60, 'person', '{naam} is de ski kwijt.'),
      line('3', 61, 'person', '{naam} 61.'),
    ];
    const plan = planLines(
      [anna, bas],
      pool,
      new Map(),
      () => 'fallback',
      () => 0.99,
    );
    expect(plan.map((p) => p.text)).toEqual(['Anna is de ski kwijt.', 'Bas zingt mee.']);
  });
  it('never repeats the line someone already has', () => {
    const pool = [line('1', 60, 'person', '{naam} zingt mee.'), line('2', 60, 'person', '{naam} is de ski kwijt.')];
    const current = new Map([['a', { text: 'Anna zingt mee.', score: 59, created_at: ago(60_000) }]]);
    expect(
      planLines(
        [anna],
        pool,
        current,
        () => 'fallback',
        () => 0,
      ).map((p) => p.lineId),
    ).toEqual(['2']);
  });
  it('uses the nearest percentage in the same mode when the exact one is used up, then the fallback', () => {
    const pool = [
      line('1', 62, 'person', '{naam} 62.'),
      line('2', 45, 'person', '{naam} lunch.'),
      line('g', 60, 'group', 'Groep.'),
    ];
    const plan = planLines([anna, bas], pool, new Map(), () => 'fallback');
    expect(plan.map((p) => p.text)).toEqual(['Anna 62.', 'fallback']); // 45% is lunch mode, never used for 60%
  });
  it('gives the group a group line', () => {
    const pool = [line('p', 30, 'person', '{naam} p.'), line('g', 30, 'group', 'Groep.')];
    expect(planLines([{ scope: 'group', kind: 'group', score: 30 }], pool, new Map(), () => 'f')[0].text).toBe(
      'Groep.',
    );
  });
});

describe('prewarming', () => {
  it('lists every percentage that is not full yet', () => {
    const full = (pct: number) => [
      ...Array.from({ length: TARGET.person }, () => ({ pct, kind: 'person' as const })),
      ...Array.from({ length: TARGET.group }, () => ({ pct, kind: 'group' as const })),
    ];
    const pool = Array.from({ length: 101 }, (_, p) => full(p)).flat();
    expect(missingPercentages(pool)).toEqual([]);
    expect(missingPercentages(pool.slice(1))).toEqual([0]);
    expect(missingPercentages([])).toHaveLength(101);
    expect(shortfall(pool.slice(1), 0)).toEqual({ group: 0, person: 1 });
  });
  it('asks for each percentage with its mode and how many lines it still needs', () => {
    const { user } = prewarmPrompt([{ pct: 85, group: 2, person: 6 }]);
    expect(user).toContain('"85" (Totale overgave');
    expect(user).toContain('2 groepszinnen, 6 persoonszinnen');
  });
  it('keeps only valid lines for the percentages asked for', () => {
    const text =
      'Hier:\n' +
      JSON.stringify({
        60: {
          group: ['De groep zit op 60%.', 'Jan en {naam}.'],
          people: ['{naam} danst op tafel.', 'Zonder naam.', '{naam} en {naam}.'],
        },
        10: { group: ['Niet gevraagd.'] },
      });
    expect(parsePrewarm(text, [60])).toEqual([
      { pct: 60, kind: 'group', text: 'De groep zit op 60%.' },
      { pct: 60, kind: 'person', text: '{naam} danst op tafel.' },
    ]);
  });
  it('returns nothing for broken output', () => {
    expect(parsePrewarm('sorry', [1])).toEqual([]);
    expect(parsePrewarm('{not json}', [1])).toEqual([]);
  });
});
