import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildLiftTable, pisteStatusIds, type LiftRow } from '../../src/features/berg/descents';
import { decodeSkiGraph } from '../../src/features/nav/graphCodec';
import type { SkiGraph } from '../../src/features/nav/types';

const graph = decodeSkiGraph(JSON.parse(readFileSync('public/data/ski-graph.json', 'utf8')));
const table = buildLiftTable(graph);
const lift = (name: string) => table.find((r) => r.name === name)!;
const refs = (r: LiftRow, i = 0) => r.descents[i].legs.map((l) => l.ref ?? l.name);
const destination = (r: LiftRow, i = 0) => {
  const to = r.descents[i].to;
  return to.kind === 'lift' ? to.names : [to.name];
};

describe('buildLiftTable (shipped ski graph)', () => {
  it('has a row per lift of the four areas, with its stations and seats', () => {
    expect(table.length).toBeGreaterThan(35);
    expect(new Set(table.map((r) => r.key)).size).toBe(table.length);
    const stubner = lift('Stubnerkogelbahn I');
    expect(stubner).toMatchObject({
      area: 'stubnerkogel',
      liftType: 'gondola',
      occupancy: 8,
      statusId: 'stubnerkogel i',
    });
    expect(stubner.valleyEle).toBeLessThan(stubner.topEle!);
    // Lifts outside the four areas (Mölltal, Ankogel) are not in it.
    expect(table.find((r) => r.name === 'Gletscher Jet')).toBeUndefined();
  });

  it('finds the long run from Hohe Scharte down to Bad Hofgastein, piste after piste', () => {
    const r = lift('Hohe Scharte');
    expect(r.descents[0].lengthM).toBeGreaterThan(8000);
    expect(refs(r)[0]).toBe('H5');
    expect(destination(r)).toContain('Schlossalmbahn I');
    expect(r.descents[0].dropM).toBeGreaterThan(1300);
  });

  it('gives every descent its legs, longest first, without the same piste twice in a row', () => {
    for (const r of table) {
      const lengths = r.descents.map((d) => d.lengthM);
      expect(lengths).toEqual([...lengths].sort((a, b) => b - a));
      for (const d of r.descents) {
        expect(d.legs.length).toBeGreaterThan(0);
        expect(d.lengthM).toBe(d.legs.reduce((s, l) => s + l.lengthM, 0));
        d.legs.forEach((l, i) => i && expect(l.ref ?? l.name).not.toBe(d.legs[i - 1].ref ?? d.legs[i - 1].name));
      }
    }
    // Every lift you can ski down from has somewhere to go.
    for (const name of ['Stubnerkogelbahn II', 'Schlossalmbahn II', 'Graukogel II', 'Goldbergbahn II', 'Kaserebenbahn'])
      expect(lift(name).descents.length).toBeGreaterThan(1);
  });

  it('names one descent to two stations side by side once, and leaves out pistes that stop mid-mountain', () => {
    const fulseck = lift('Gipfelbahn Fulseck I');
    const both = fulseck.descents.find((d) => d.to.kind === 'lift' && d.to.names.length > 1);
    expect(both?.to).toMatchObject({ names: expect.arrayContaining(['Gipfelbahn Fulseck I', 'Mühlwinkl']) });
    // The run on into Dorfgastein ends next to those stations: the same descent.
    expect(fulseck.descents.filter((d) => refs(fulseck, fulseck.descents.indexOf(d)).includes('D1d'))).toHaveLength(1);
    expect(table.flatMap((r) => r.descents).every((d) => d.to.kind === 'lift' || /dal$/.test(d.to.name))).toBe(true);
  });

  it('keeps status ids by area, so piste 4 of Stubnerkogel is not the Großarltal one', () => {
    expect(pisteStatusIds('B17;B22', 'stubnerkogel')).toEqual(['B17', 'B22']);
    expect(pisteStatusIds('4', 'stubnerkogel')).toEqual(['SAS-4']);
    expect(pisteStatusIds('4', 'gibfelbahn')).toEqual(['4']);
    expect(pisteStatusIds(undefined, 'graukogel')).toEqual([]);
  });

  it('folds a short detour and an unnamed stretch into the piste around it', () => {
    const at = (id: string, lat: number, ele: number) => ({ id, lat, lng: 13.1, ele, area: 'graukogel' as const });
    const edge = (id: string, from: string, to: string, ref: string | undefined, lengthM: number) => ({
      id,
      from,
      to,
      kind: 'piste' as const,
      ref,
      difficulty: 'easy' as const,
      lengthM,
      geometry: [] as [number, number][],
    });
    const g: SkiGraph = {
      version: 't',
      nodes: [
        at('D', 47.1, 1000),
        at('T', 47.2, 2000),
        at('a', 47.18, 1800),
        at('b', 47.16, 1600),
        at('c', 47.14, 1400),
      ],
      edges: [
        { ...edge('lift', 'D', 'T', undefined, 2000), kind: 'lift', name: 'Testbahn', statusId: 'testbahn' },
        edge('1', 'T', 'a', '1', 800),
        edge('2', 'a', 'b', '2', 100),
        edge('3', 'b', 'c', '1', 900),
        edge('4', 'c', 'D', undefined, 300),
      ],
    };
    const [row] = buildLiftTable(g);
    expect(row.descents).toHaveLength(1);
    expect(row.descents[0]).toMatchObject({
      lengthM: 2100,
      dropM: 1000,
      legs: [{ ref: '1', lengthM: 2100, dropM: 1000, statusIds: ['GK-1'] }],
      to: { kind: 'lift', names: ['Testbahn'], statusIds: ['testbahn'] },
    });
  });
});
