import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { decodeSkiGraph, decodeWalkGraph, encodeSkiGraph, encodeWalkGraph } from '../../src/features/nav/graphCodec';
import type { SkiGraph } from '../../src/features/nav/types';
import type { WalkGraphData } from '../../src/features/nav/streets';

const ski: SkiGraph = {
  version: 'v',
  nodes: [
    { id: 'a', lat: 47.1234567, lng: 13.1234567, ele: 1500, label: 'Top', area: 'stubnerkogel' },
    { id: 'b', lat: 47.1244567, lng: 13.1204567 },
  ],
  edges: [
    {
      id: '123:0',
      from: 'a',
      to: 'b',
      kind: 'piste',
      difficulty: 'easy',
      name: 'X',
      osmId: 'way/123',
      lengthM: 250.123456,
      geometry: [
        [47.1234567, 13.1234567],
        [47.1244567, 13.1204567],
      ],
    },
    {
      id: 'l1',
      from: 'b',
      to: 'a',
      kind: 'link',
      lengthM: 10,
      geometry: [
        [47.1244567, 13.1204567],
        [47.1234567, 13.1234567],
      ],
    },
    { id: 'r', from: 'b', to: 'a', kind: 'lift', osmId: 'relation/9', lengthM: 10, geometry: [] },
  ],
};

describe('graph codec', () => {
  it('round-trips the ski graph to about a metre', () => {
    const back = decodeSkiGraph(JSON.parse(JSON.stringify(encodeSkiGraph(ski))));
    expect(back.nodes[0]).toEqual({
      id: 'a',
      lat: 47.12346,
      lng: 13.12346,
      ele: 1500,
      label: 'Top',
      area: 'stubnerkogel',
    });
    expect(back.nodes[1]).toEqual({ id: 'b', lat: 47.12446, lng: 13.12046 });
    expect(back.edges[0]).toMatchObject({
      id: '123:0',
      from: 'a',
      to: 'b',
      kind: 'piste',
      difficulty: 'easy',
      name: 'X',
      osmId: 'way/123',
      lengthM: 250.1,
    });
    expect(back.edges[0].geometry).toEqual([
      [47.12346, 13.12346],
      [47.12446, 13.12046],
    ]);
    expect(back.edges[1].osmId).toBeUndefined();
    expect(back.edges[2].osmId).toBe('relation/9');
  });

  it('round-trips the walk graph exactly', () => {
    const walk: WalkGraphData = {
      version: 'v',
      source: 's',
      n: [4706198, 1305106, 4706189, 1305125, 4700000, 1300000],
      w: [
        [0, 0, 1, 2],
        [1, 2, 0],
      ],
    };
    expect(decodeWalkGraph(JSON.parse(JSON.stringify(encodeWalkGraph(walk))))).toEqual(walk);
  });

  it('passes the old plain format through', () => {
    expect(decodeSkiGraph(ski)).toBe(ski);
  });

  it('reads the shipped files', () => {
    const g = decodeSkiGraph(JSON.parse(readFileSync('public/data/ski-graph.json', 'utf8')));
    const ids = new Set(g.nodes.map((n) => n.id));
    expect(g.edges.length).toBeGreaterThan(1000);
    expect(g.edges.every((e) => ids.has(e.from) && ids.has(e.to) && e.geometry.length >= 2)).toBe(true);
    const w = decodeWalkGraph(JSON.parse(readFileSync('public/data/walk-graph.json', 'utf8')));
    expect(w.w.every((way) => way.slice(1).every((i) => i >= 0 && i < w.n.length / 2))).toBe(true);
  });
});
