import { describe, expect, it } from 'vitest';
import { valleyStations, withWalks } from '../../src/features/nav/walk';
import { hikeSeconds, withClimbs } from '../../src/features/nav/graph';
import type { SkiGraph } from '../../src/features/nav/types';

const graph: SkiGraph = {
  version: 't',
  nodes: [
    { id: 'a', lat: 47.1, lng: 13.1, label: 'Aalbahn (dal)', area: 'graukogel' },
    { id: 'a2', lat: 47.1001, lng: 13.1, label: 'Aa-Schlepplift (dal)', area: 'graukogel' },
    { id: 'b', lat: 47.105, lng: 13.1, label: 'Beebahn (dal)', area: 'stubnerkogel' },
    { id: 'far', lat: 47.2, lng: 13.1, label: 'Verre bahn (dal)', area: 'gibfelbahn' },
    { id: 'top', lat: 47.11, lng: 13.1, label: 'Beebahn (berg)', area: 'stubnerkogel' },
  ],
  edges: [],
};

describe('withWalks', () => {
  it('links valley stations of different areas that lie within walking distance, both ways', () => {
    const g = withWalks(graph);
    const ids = g.edges.map((x) => x.id).sort();
    expect(ids).toEqual(['A:a2:b', 'A:a:b', 'A:b:a', 'A:b:a2']);
    expect(g.edges.every((x) => x.kind === 'link')).toBe(true);
  });

  it('counts the way along the road as longer than the straight line', () => {
    const e = withWalks(graph).edges.find((x) => x.id === 'A:a:b')!;
    expect(e.lengthM).toBeGreaterThan(556 * 1.2);
  });

  it('returns the graph unchanged when there is nothing to link', () => {
    const lone = { ...graph, nodes: graph.nodes.slice(0, 2) };
    expect(withWalks(lone)).toBe(lone);
  });
});

describe('valleyStations', () => {
  const node = (id: string, lat: number, ele: number, label?: string) => ({ id, lat, lng: 13.1, ele, label });

  it('leaves out bottom stations far above the valley floor around them', () => {
    const g: SkiGraph = {
      version: 't',
      nodes: [
        node('v', 47.1, 1076, 'Graukogel I (dal)'),
        node('m', 47.105, 1477, 'Graukogel II (dal)'),
        node('s', 47.11, 1600, 'Sportbahn (dal)'), // high, but the lowest point around: Sportgastein
        node('top', 47.13, 2300, 'Gletscherbahn (dal)'), // above any valley floor here
      ],
      edges: [],
    };
    g.nodes[2].lng = 13.2; // 7 km away: its own valley
    g.nodes[3].lng = 13.3;
    expect(valleyStations(g).map((n) => n.id)).toEqual(['v', 's']);
  });

  it('without heights, leaves out bottom stations at the top of another lift', () => {
    const g: SkiGraph = {
      version: 't',
      nodes: [
        { id: 'v', lat: 47.1, lng: 13.1, label: 'Eins (dal)' },
        { id: 't', lat: 47.11, lng: 13.1, label: 'Eins (berg)' },
        { id: 'm', lat: 47.1101, lng: 13.1, label: 'Zwei (dal)' },
      ],
      edges: [{ id: 'l', from: 'v', to: 't', kind: 'lift', lengthM: 1100, geometry: [] }],
    };
    expect(valleyStations(g).map((n) => n.id)).toEqual(['v']);
  });
});

describe('walking uphill', () => {
  it('takes longer than the flat distance says (DIN 33466)', () => {
    expect(hikeSeconds(1000)).toBeCloseTo(900);
    // 1 km with 300 m up: 15 min flat, 60 min climbing → 60 + 7.5 min.
    expect(hikeSeconds(1000, 300) / 60).toBeCloseTo(67.5);
  });

  it('gives valley walks their climb from the heights, but not the short links on the mountain', () => {
    const g: SkiGraph = {
      version: 't',
      nodes: [
        { id: 'a', lat: 47.1, lng: 13.1, ele: 1000 },
        { id: 'b', lat: 47.11, lng: 13.1, ele: 1300 },
      ],
      edges: [
        { id: 'A:a:b', from: 'a', to: 'b', kind: 'link', lengthM: 1000, geometry: [] },
        { id: 'L:a:b', from: 'a', to: 'b', kind: 'link', lengthM: 1000, geometry: [] },
      ],
    };
    const [walk, skate] = withClimbs(g).edges;
    expect([walk.climbM, walk.descentM]).toEqual([300, 0]);
    expect(skate.climbM).toBeUndefined();
  });
});
