import { describe, expect, it } from 'vitest';
import { targetForEdge, targetForStatus, targetHref } from '../../src/features/nav/target';
import type { GEdge, SkiGraph } from '../../src/features/nav/types';

const e = (id: string, from: string, to: string, extra: Partial<GEdge>): GEdge => ({
  id,
  from,
  to,
  kind: 'piste',
  lengthM: 100,
  geometry: [
    [47.1, 13.1],
    [47.09, 13.1],
  ],
  ...extra,
});

const graph: SkiGraph = {
  version: 't',
  nodes: [
    { id: 'D', lat: 47.1, lng: 13.1, ele: 1000, label: 'Testbahn (dal)', area: 'stubnerkogel' },
    { id: 'B', lat: 47.12, lng: 13.1, ele: 2000, label: 'Testbahn (berg)', area: 'stubnerkogel' },
    { id: 'M', lat: 47.11, lng: 13.1, ele: 1500, area: 'stubnerkogel' },
    { id: 'G1', lat: 47.2, lng: 13.2, ele: 1800, area: 'graukogel' },
    { id: 'G2', lat: 47.19, lng: 13.2, ele: 1200, area: 'graukogel' },
  ],
  edges: [
    e('lift', 'D', 'B', { kind: 'lift', name: 'Testbahn', statusId: 'testbahn' }),
    // Piste 3 in two parts, and another piste 3 on another mountain.
    e('p3:0', 'B', 'M', { ref: '3', name: 'Familien', statusId: '3', osmId: 'way/1' }),
    e('p3:1', 'M', 'D', { ref: '3', name: 'Familien', statusId: '3', osmId: 'way/1' }),
    e('p3:1r', 'D', 'M', { ref: '3', name: 'Familien', statusId: '3', osmId: 'way/1' }),
    e('g3', 'G1', 'G2', { ref: '3', statusId: '3', osmId: 'way/2' }),
    e('g3b', 'G2', 'G1', { ref: '3', statusId: '3', osmId: 'way/2' }),
  ],
};

describe('nav targets', () => {
  it('gives a lift its valley and top station, as NavPanel lists them', () => {
    const t = targetForEdge(graph, 'lift')!;
    expect(t.kind).toBe('lift');
    expect(t.title).toBe('Testbahn');
    expect(t.ends.berg.value).toBe('node:B');
    expect(t.ends.dal.value).toBe('node:D');
    expect(t.ends.dal.name).toBe('dalstation Testbahn');
  });

  it('takes the top and bottom of a whole piste on the tapped mountain, not one segment', () => {
    const t = targetForEdge(graph, 'p3:1')!;
    expect(t.title).toBe('Piste 3 Familien');
    expect(t.ends.berg.value).toBe('node:B');
    expect(t.ends.dal.value).toBe('node:D');
    expect(targetForEdge(graph, 'g3')!.ends.berg.value).toBe('node:G1');
  });

  it('finds a status row on the mountain where most of it lies', () => {
    expect(targetForStatus(graph, '3')!.ends.dal.value).toBe('node:D');
    expect(targetForStatus(graph, 'testbahn')!.kind).toBe('lift');
    expect(targetForStatus(graph, 'nope')).toBeNull();
    // As the lift status table names them.
    expect(targetForStatus(graph, 'lift:testbahn')!.title).toBe('Testbahn');
    expect(targetForStatus(graph, 'piste:3')!.kind).toBe('piste');
  });

  it('links to the map with the chosen end', () => {
    const href = targetHref(targetForEdge(graph, 'p3:0')!, 'dal');
    const q = new URLSearchParams(href.split('?')[1]);
    expect(href.startsWith('/kaart?')).toBe(true);
    expect(q.get('to')).toBe('node:D');
    expect(q.get('naam')).toBe('het einde van piste 3 Familien');
  });
});
