import { haversineM } from '../../lib/geo';
import type { AppPlace } from '../map/places';

/** Cuisine groups, in the order they are listed. */
export const CUISINES = [
  'Oostenrijks',
  'Italiaans & pizza',
  'Steak & grill',
  'Vis',
  'Internationaal',
  'Burgers & snacks',
  'Café & gebak',
  'Overig',
] as const;
export type Cuisine = (typeof CUISINES)[number];

// OpenStreetMap cuisine values. "regional" and friends say little, so they only count when nothing else does.
const OSM: Record<string, Cuisine> = {
  italian: 'Italiaans & pizza',
  pizza: 'Italiaans & pizza',
  italian_pizza: 'Italiaans & pizza',
  steak_house: 'Steak & grill',
  grill: 'Steak & grill',
  barbecue: 'Steak & grill',
  fish: 'Vis',
  seafood: 'Vis',
  spanish: 'Internationaal',
  lebanese: 'Internationaal',
  nepali: 'Internationaal',
  international: 'Internationaal',
  asian: 'Internationaal',
  chinese: 'Internationaal',
  thai: 'Internationaal',
  indian: 'Internationaal',
  japanese: 'Internationaal',
  sushi: 'Internationaal',
  mexican: 'Internationaal',
  greek: 'Internationaal',
  turkish: 'Internationaal',
  burger: 'Burgers & snacks',
  kebab: 'Burgers & snacks',
  sandwich: 'Burgers & snacks',
  fast_food: 'Burgers & snacks',
  coffee_shop: 'Café & gebak',
  cake: 'Café & gebak',
  ice_cream: 'Café & gebak',
};
const OSM_LOCAL = new Set(['regional', 'austrian', 'alpine_hut', 'fine_dining', 'german']);

// Google primary types (Places API (New)).
const GOOGLE: Record<string, Cuisine> = {
  austrian_restaurant: 'Oostenrijks',
  german_restaurant: 'Oostenrijks',
  italian_restaurant: 'Italiaans & pizza',
  pizza_restaurant: 'Italiaans & pizza',
  steak_house: 'Steak & grill',
  barbecue_restaurant: 'Steak & grill',
  seafood_restaurant: 'Vis',
  hamburger_restaurant: 'Burgers & snacks',
  fast_food_restaurant: 'Burgers & snacks',
  sandwich_shop: 'Burgers & snacks',
  cafe: 'Café & gebak',
  coffee_shop: 'Café & gebak',
  bakery: 'Café & gebak',
  ice_cream_shop: 'Café & gebak',
  cafeteria: 'Café & gebak',
};
const GOOGLE_FOREIGN =
  /^(american|asian|brazilian|chinese|french|greek|indian|indonesian|japanese|korean|lebanese|mediterranean|mexican|middle_eastern|ramen|spanish|sushi|thai|turkish|vietnamese|afghani|african)_restaurant$/;

const NAME: [RegExp, Cuisine][] = [
  [/pizz/i, 'Italiaans & pizza'],
  [/steak/i, 'Steak & grill'],
  [/fisch/i, 'Vis'],
  [/fast ?food|burger|kebab|imbiss/i, 'Burgers & snacks'],
  [/caf[eé]|coffee|beans|konditor|bäck/i, 'Café & gebak'],
  [/alm\b|hütte|st[uü]b|stadl|wirt|gasthof|gasthaus|taverne|alpe/i, 'Oostenrijks'],
];

export function cuisineOf(p: AppPlace): Cuisine {
  const tags = (p.cuisine ?? '')
    .split(';')
    .map((t) => t.trim())
    .filter(Boolean);
  const specific = tags.map((t) => OSM[t]).find(Boolean);
  if (specific) return specific;
  const type = p.google?.primaryType;
  if (type && GOOGLE[type]) return GOOGLE[type];
  if (type && GOOGLE_FOREIGN.test(type)) return 'Internationaal';
  if (tags.some((t) => OSM_LOCAL.has(t))) return 'Oostenrijks';
  const byName = NAME.find(([re]) => re.test(p.name));
  if (byName) return byName[1];
  // Huts and restaurants on the slopes serve Austrian food.
  return p.nodeId ? 'Oostenrijks' : 'Overig';
}

/** Detours compared with a straight line, for places without a computed walking route. */
const DETOUR = 1.4;

/** Walking distance from the house in metres; `approx` when estimated from the straight line. */
export function walkFromHouse(p: AppPlace, house: AppPlace | undefined): { m: number; approx: boolean } | null {
  if (p.walkM != null) return { m: p.walkM, approx: false };
  if (!house) return null;
  return { m: Math.round(haversineM(house, p) * DETOUR), approx: true };
}

const nl = (n: number, digits: number) =>
  n.toLocaleString('nl-NL', { minimumFractionDigits: digits, maximumFractionDigits: digits });

/** "450 m · 6 min", "1,8 km · 25 min" or, beyond an hour's walk, just "14 km". */
export function formatWalk(w: { m: number; approx: boolean }): string {
  const tens = Math.round(w.m / 10) * 10;
  const dist = tens < 1000 ? `${tens} m` : `${nl(w.m / 1000, w.m < 10000 ? 1 : 0)} km`;
  const min = Math.max(1, Math.round(w.m / 75)); // 4,5 km/h
  return `${w.approx ? '~' : ''}${dist}${min <= 60 ? ` · ${min} min` : ''}`;
}

export function formatRating(p: AppPlace): string {
  return p.google?.rating != null ? `★ ${nl(p.google.rating, 1)}` : '★ –';
}

export interface PlaceGroup {
  cuisine: Cuisine;
  places: { place: AppPlace; walk: { m: number; approx: boolean } | null }[];
}

/** Places grouped by cuisine, nearest (on foot from the house) first within each group. */
export function groupByCuisine(places: AppPlace[], house: AppPlace | undefined): PlaceGroup[] {
  const groups = new Map<Cuisine, PlaceGroup['places']>();
  for (const place of places) {
    const c = cuisineOf(place);
    if (!groups.has(c)) groups.set(c, []);
    groups.get(c)!.push({ place, walk: walkFromHouse(place, house) });
  }
  const far = Number.POSITIVE_INFINITY;
  return CUISINES.filter((c) => groups.has(c)).map((cuisine) => ({
    cuisine,
    places: groups
      .get(cuisine)!
      .sort((a, b) => (a.walk?.m ?? far) - (b.walk?.m ?? far) || a.place.name.localeCompare(b.place.name)),
  }));
}
