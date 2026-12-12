import { describe, expect, it } from 'vitest';
import {
  fillName, keepCurrent, KEEP_MS, modesToRefill, parseRefill, planLines, POOL_MIN, targetsNeedingLines,
  type CurrentComment, type PoolLine, type Target,
} from '../../supabase/functions/_shared/soipenLines.ts';

const NOW = Date.parse('2027-03-02T16:00:00Z');
const ago = (ms: number) => new Date(NOW - ms).toISOString();
const line = (id: string, mode: PoolLine['mode'], kind: PoolLine['kind'], text: string, used: string | null = null): PoolLine => ({ id, mode, kind, text, last_used_at: used });

describe('keepCurrent', () => {
  const cur = (score: number, age: number): CurrentComment => ({ text: 'x', score, created_at: ago(age) });
  it('keeps a recent line while mode and score stay put', () => {
    expect(keepCurrent(cur(55, 60_000), 60, NOW)).toBe(true);
  });
  it('replaces it when the mode changes, the score drifts or it is old', () => {
    expect(keepCurrent(cur(45, 60_000), 55, NOW)).toBe(false); // lunch → apres
    expect(keepCurrent(cur(50, 60_000), 75, NOW)).toBe(false); // drift ≥ 15
    expect(keepCurrent(cur(55, KEEP_MS + 1), 55, NOW)).toBe(false);
    expect(keepCurrent(undefined, 55, NOW)).toBe(false);
  });
});

describe('the line pool', () => {
  const people: Target[] = [
    { scope: 'a', kind: 'person', name: 'Anna', score: 60 },
    { scope: 'b', kind: 'person', name: 'Bas', score: 65 },
  ];
  it('swaps the name into a template', () => {
    expect(fillName('{naam} bestelt nog een rondje.', 'Bas')).toBe('Bas bestelt nog een rondje.');
  });

  it('gives two people in the same mode different templates, least recently used first, with their own name', () => {
    const pool = [
      line('1', 'apres', 'person', '{naam} zingt mee.', ago(1000)),
      line('2', 'apres', 'person', '{naam} is de ski kwijt.', null),
      line('3', 'ski', 'person', '{naam} skiet nog.', null),
    ];
    const plan = planLines(people, pool, new Map(), () => 'fallback');
    expect(plan.map((p) => p.text)).toEqual(['Anna is de ski kwijt.', 'Bas zingt mee.']);
    expect(plan.map((p) => p.lineId)).toEqual(['2', '1']);
  });

  it('falls back to a fixed line when the pool has nothing left for the mode', () => {
    const plan = planLines(people, [line('1', 'apres', 'person', '{naam} zingt mee.')], new Map(), () => 'fallback');
    expect(plan.map((p) => p.text)).toEqual(['Anna zingt mee.', 'fallback']);
  });

  it('only asks for modes that are needed and low', () => {
    const full = Array.from({ length: POOL_MIN.person }, (_, i) => line(`p${i}`, 'apres', 'person', `{naam} ${i}`));
    expect(modesToRefill(people, full)).toEqual([]);
    expect(modesToRefill(people, full.slice(1))).toEqual(['apres']);
    expect(modesToRefill([{ scope: 'group', kind: 'group', score: 90 }], full)).toEqual(['overgave']);
  });

  it('needs no new lines when everyone keeps theirs', () => {
    const current = new Map([['a', { text: 'x', score: 60, created_at: ago(60_000) }]]);
    expect(targetsNeedingLines(people, current, NOW).map((t) => t.scope)).toEqual(['b']);
  });
});

describe('parseRefill', () => {
  it('keeps only valid lines for the modes asked for', () => {
    const text = 'Hier:\n' + JSON.stringify({
      apres: { group: ['De groep zingt.', 'Jan zingt {naam}.'], people: ['{naam} danst op tafel.', 'Zonder naam.', '{naam} en {naam}.'] },
      ski: { group: ['Niet gevraagd.'], people: [] },
    });
    expect(parseRefill(text, ['apres'])).toEqual([
      { mode: 'apres', kind: 'group', text: 'De groep zingt.' },
      { mode: 'apres', kind: 'person', text: '{naam} danst op tafel.' },
    ]);
  });
  it('returns nothing for broken output', () => {
    expect(parseRefill('sorry', ['ski'])).toEqual([]);
    expect(parseRefill('{not json}', ['ski'])).toEqual([]);
  });
});
