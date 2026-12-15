import { describe, expect, it } from 'vitest';
import { cumulative, distanceLabel, guidanceAt, progressOn } from '../../src/features/nav/guidance';
import { buildGuide } from '../../src/features/nav/plan';
import type { GEdge } from '../../src/features/nav/types';

// About 1110 m per 0.01° of latitude.
const edge = (id: string, geometry: [number, number][], kind: GEdge['kind'] = 'piste'): GEdge => ({
  id,
  from: id,
  to: id,
  kind,
  lengthM: 0,
  geometry,
});

describe('guidance', () => {
  const drawn = [
    edge(
      'S:start',
      [
        [47.1, 13.1],
        [47.101, 13.1],
      ],
      'link',
    ),
    edge(
      'lift',
      [
        [47.101, 13.1],
        [47.111, 13.1],
      ],
      'lift',
    ),
    edge('piste', [
      [47.111, 13.1],
      [47.111, 13.11],
    ]),
  ];
  const guide = buildGuide(
    drawn,
    [
      { text: 'Loop naar de lift', kind: 'walk', at: -1 },
      { text: 'Neem lift Testbahn', kind: 'lift', at: 0 },
      { text: 'Neem piste 27', kind: 'piste', at: 1 },
    ],
    1,
  );

  it('places each step at the start of its edge along one joined line', () => {
    expect(guide.line).toHaveLength(4);
    expect(guide.steps.map((s) => Math.round(s.startM / 10) * 10)).toEqual([0, 110, 1220]);
  });

  it('follows your position along the route', () => {
    const cum = cumulative(guide.line);
    const p = progressOn(guide.line, cum, { lat: 47.106, lng: 13.1002 }, 0);
    expect(p.offM).toBeLessThan(20);
    const g = guidanceAt(guide, p.alongM);
    expect(g.current?.text).toBe('Neem lift Testbahn');
    expect(g.next?.text).toBe('Neem piste 27');
    expect(Math.round(g.toNextM / 10) * 10).toBe(560);
    expect(g.arrived).toBe(false);
  });

  it('notices when you are off the route and when you have arrived', () => {
    const cum = cumulative(guide.line);
    expect(progressOn(guide.line, cum, { lat: 47.12, lng: 13.1 }, 0).offM).toBeGreaterThan(500);
    expect(guidanceAt(guide, guide.lengthM - 10).arrived).toBe(true);
  });

  it('says distances the way a navigator does', () => {
    expect(distanceLabel(42)).toBe('40 m');
    expect(distanceLabel(372)).toBe('350 m');
    expect(distanceLabel(1240)).toBe('1,2 km');
  });
});
