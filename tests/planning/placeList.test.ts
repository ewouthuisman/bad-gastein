import { describe, expect, it } from 'vitest';
import { cuisineOf, formatWalk, groupByCuisine, walkFromHouse } from '../../src/features/planning/placeList';
import type { AppPlace } from '../../src/features/map/places';

const place = (name: string, extra: Partial<AppPlace> = {}): AppPlace => ({
  id: name,
  name,
  kind: 'dinner',
  lat: 47.116,
  lng: 13.139,
  nodeId: null,
  ...extra,
});
const house = place('Huis', { kind: 'house', lat: 47.1159, lng: 13.1389 });

describe('cuisineOf', () => {
  it('prefers a specific OSM cuisine over "regional"', () => {
    expect(cuisineOf(place('X', { cuisine: 'austrian;pizza' }))).toBe('Italiaans & pizza');
    expect(cuisineOf(place('X', { cuisine: 'regional;nepali' }))).toBe('Internationaal');
    expect(cuisineOf(place('X', { cuisine: 'regional' }))).toBe('Oostenrijks');
  });

  it('falls back on Google, then the name, then the slopes', () => {
    expect(
      cuisineOf(place('X', { google: { placeId: 'g', primaryType: 'italian_restaurant', tags: [], fetchedAt: '' } })),
    ).toBe('Italiaans & pizza');
    expect(cuisineOf(place('Gatz Tapas & Steaks'))).toBe('Steak & grill');
    expect(cuisineOf(place('Graukogel Alm'))).toBe('Oostenrijks');
    expect(cuisineOf(place('Gipfelrestaurant', { kind: 'restaurant', nodeId: 'n' }))).toBe('Oostenrijks');
    expect(cuisineOf(place("Ginger n' Gin"))).toBe('Overig');
  });
});

describe('walking distance', () => {
  it('uses the computed route, or estimates from the straight line', () => {
    expect(walkFromHouse(place('A', { walkM: 620 }), house)).toEqual({ m: 620, approx: false });
    expect(walkFromHouse(place('B', { lat: 47.1259 }), house)?.approx).toBe(true);
    expect(walkFromHouse(place('C'), undefined)).toBeNull();
  });

  it('formats metres, kilometres and minutes', () => {
    expect(formatWalk({ m: 623, approx: false })).toBe('620 m · 8 min');
    expect(formatWalk({ m: 1840, approx: true })).toBe('~1,8 km · 25 min');
    expect(formatWalk({ m: 14560, approx: false })).toBe('15 km');
  });
});

describe('groupByCuisine', () => {
  it('groups by cuisine in a fixed order and sorts each group by walking distance', () => {
    const groups = groupByCuisine(
      [
        place('Pizza Far', { cuisine: 'pizza', walkM: 900 }),
        place('Wirtshaus', { cuisine: 'regional', walkM: 500 }),
        place('Pizza Near', { cuisine: 'pizza', walkM: 300 }),
      ],
      house,
    );
    expect(groups.map((g) => g.cuisine)).toEqual(['Oostenrijks', 'Italiaans & pizza']);
    expect(groups[1].places.map((p) => p.place.name)).toEqual(['Pizza Near', 'Pizza Far']);
  });
});
