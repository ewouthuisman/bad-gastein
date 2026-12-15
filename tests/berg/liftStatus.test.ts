import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseLiftStatus } from '../../supabase/functions/lift-status/parse.ts';

// Cut from https://www.gastein.com/en/ski-mountain/skiing-snowboarding/piste-map/ on 12 Dec 2026.
const items = parseLiftStatus(readFileSync('tests/fixtures/gastein-piste-map.html', 'utf8'));
const lifts = items.filter((i) => i.kind === 'lift');
const pistes = items.filter((i) => i.kind === 'piste');

describe('parseLiftStatus (gastein.com piste map)', () => {
  it('reads every lift and slope once', () => {
    expect(lifts).toHaveLength(38);
    expect(pistes).toHaveLength(76);
    expect(new Set(items.map((i) => `${i.kind}:${i.id}`)).size).toBe(items.length);
  });

  it('groups them per area', () => {
    const area = (name: string) => lifts.find((l) => l.name === name)?.area;
    expect(area('Stubnerkogelbahn I')).toBe('Schlossalm · Angertal · Stubnerkogel');
    expect(area('Graukogelbahn I')).toBe('Graukogel');
    expect(area('Goldbergbahn I')).toBe('Sportgastein');
    expect(area('Gipfelbahn Fulseck I')).toBe('Dorfgastein · Großarltal');
    expect(area('Panoramabahn I')).toBe('Dorfgastein · Großarltal');
  });

  it('reads open and closed and keys lifts like the routing graph', () => {
    expect(lifts.find((l) => l.name === 'Schlossalmbahn I')).toMatchObject({ id: 'schlossalm i', isOpen: true });
    expect(lifts.find((l) => l.name === 'Angertalbahn')).toMatchObject({ id: 'angertal', isOpen: false });
  });

  it('keys slopes by their piste number', () => {
    expect(pistes.find((p) => p.id === 'H3')).toMatchObject({ name: 'H3 Hamburger', isOpen: true });
    expect(pistes.find((p) => p.id === 'S1')).toMatchObject({ area: 'Sportgastein', isOpen: false });
    expect(pistes.find((p) => p.id === 'SAS-4')).toMatchObject({ name: '4 Skiroute Katstall' });
    expect(pistes.find((p) => p.id === '4')).toMatchObject({
      name: '4 Finstergrube',
      area: 'Dorfgastein · Großarltal',
    });
  });

  it('keeps the site order', () => {
    const sas = lifts.filter((l) => l.area.startsWith('Schlossalm')).map((l) => l.name);
    expect(sas.slice(0, 3)).toEqual(['Schlossalmbahn I', 'Schlossalmbahn II', 'Stubnerkogelbahn I']);
  });

  it('returns nothing for a page without the tables', () => expect(parseLiftStatus('<p>nope</p>')).toEqual([]));
});
