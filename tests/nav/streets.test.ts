import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { StreetRouter, withStreets, type WalkGraphData } from '../../src/features/nav/streets';
import { haversineM } from '../../src/lib/geo';
import { decodeWalkGraph } from '../../src/features/nav/graphCodec';
import type { SkiGraph } from '../../src/features/nav/types';

// A square block: a street round three sides (0-1-2-3), and a path straight across the fourth (3-0).
const block: WalkGraphData = {
  version: 't',
  source: 't',
  n: [4710000, 1310000, 4710000, 1310300, 4710200, 1310300, 4710200, 1310000],
  w: [
    [0, 0, 1, 2, 3],
    [1, 3, 0],
  ],
};
const corner = (i: number) => ({ lat: block.n[2 * i] / 1e5, lng: block.n[2 * i + 1] / 1e5 });

describe('StreetRouter', () => {
  it('walks along the network from spot to spot', () => {
    const r = new StreetRouter(block);
    const p = r.path(corner(0), corner(2))!;
    expect(p.geometry[0]).toEqual([corner(0).lat, corner(0).lng]);
    expect(p.geometry.at(-1)).toEqual([corner(2).lat, corner(2).lng]);
    expect(p.lengthM).toBeGreaterThan(haversineM(corner(0), corner(2)));
  });

  it('takes the street rather than a path unless the path saves a lot', () => {
    // 0 → 3: the path straight across is 222 m, the street round 3 sides 672 m: the path still wins.
    const r = new StreetRouter(block);
    expect(r.path(corner(0), corner(3))!.geometry).toHaveLength(4);
    // Make the street as short as the path: now the street wins despite the extra corner.
    const square: WalkGraphData = {
      ...block,
      n: [4710000, 1310000, 4710000, 1310001, 4710200, 1310001, 4710200, 1310000],
    };
    expect(new StreetRouter(square).path(corner(0), { lat: 47.102, lng: 13.1 })!.geometry.length).toBeGreaterThan(4);
  });

  it('gives up when a spot is far from any street', () => {
    const r = new StreetRouter(block);
    expect(r.path(corner(0), { lat: 47.12, lng: 13.1 })).toBeNull();
  });
});

describe('withStreets', () => {
  const g: SkiGraph = {
    version: 't',
    nodes: [],
    edges: [
      {
        id: 'A:x:y',
        from: 'x',
        to: 'y',
        kind: 'link',
        lengthM: 350,
        geometry: [
          [corner(0).lat, corner(0).lng],
          [corner(2).lat, corner(2).lng],
        ],
      },
      {
        id: 'L:1',
        from: 'x',
        to: 'y',
        kind: 'link',
        lengthM: 350,
        geometry: [
          [corner(0).lat, corner(0).lng],
          [corner(2).lat, corner(2).lng],
        ],
      },
    ],
  };

  it('lays valley walks along the streets and leaves skating links on the mountain straight', () => {
    const out = withStreets(g, new StreetRouter(block));
    expect(out.edges[0].geometry.length).toBeGreaterThan(2);
    expect(out.edges[0].lengthM).toBeGreaterThan(350);
    expect(out.edges[1]).toBe(g.edges[1]);
  });

  it('changes nothing without a street network', () => {
    expect(withStreets(g, null)).toBe(g);
  });
});

describe('shipped walk network', () => {
  const data: WalkGraphData = decodeWalkGraph(JSON.parse(readFileSync('public/data/walk-graph.json', 'utf8')));
  const r = new StreetRouter(data);

  it('walks from the house to the Stubnerkogelbahn through the village, not as the crow flies', () => {
    const house = { lat: 47.1159159, lng: 13.1388841 };
    const stubner = { lat: 47.1105098, lng: 13.1315022 };
    const p = r.path(house, stubner)!;
    expect(p).not.toBeNull();
    expect(p.lengthM).toBeGreaterThan(haversineM(house, stubner) * 1.1);
    expect(p.lengthM).toBeLessThan(haversineM(house, stubner) * 2.5);
  });
});
