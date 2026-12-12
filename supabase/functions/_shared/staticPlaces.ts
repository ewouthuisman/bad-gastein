// The places the app shows on the map (public/data/places.json from OpenStreetMap, with Google scores), read from the
// public repo like the bus timetable, so Soipie can pick candidates from every place, not only the ones in the database.

export interface StaticPlace {
  id: string;
  name: string;
  kind: string;
  lat: number;
  lng: number;
  osmId?: string;
  website?: string;
  cuisine?: string;
  area?: string;
  rating?: number;
  tags?: string[];
}

const BASE = 'https://raw.githubusercontent.com/ewouthuisman/bad-gastein/main/public/data';
const TTL_MS = 6 * 3_600_000;
let cache: { data: StaticPlace[]; at: number } | null = null;

interface Rating {
  rating?: number;
  tags?: string[];
  permanentlyClosed?: boolean;
}

/** Every place on the map with its Google score, cached per warm instance. On a failed fetch the last good copy, or []. */
export async function loadStaticPlaces(fetchFn: typeof fetch = fetch, now = Date.now()): Promise<StaticPlace[]> {
  if (cache && now - cache.at < TTL_MS) return cache.data;
  try {
    const get = async (file: string) => {
      const res = await fetchFn(`${BASE}/${file}`, { signal: AbortSignal.timeout(3_000) });
      if (!res.ok) throw new Error(`${file} ${res.status}`);
      return res.json();
    };
    const [places, ratings] = await Promise.all([get('places.json'), get('place-ratings.json').catch(() => ({}))]);
    if (!Array.isArray(places)) throw new Error('places.json malformed');
    cache = { data: mergeRatings(places, ratings as Record<string, Rating>), at: now };
  } catch (e) {
    console.warn('places unavailable', (e as Error).message);
  }
  return cache?.data ?? [];
}

export function mergeRatings(places: StaticPlace[], ratings: Record<string, Rating>): StaticPlace[] {
  return places
    .filter((p) => p.kind !== 'house' && !ratings[p.id]?.permanentlyClosed)
    .map((p) => ({ ...p, rating: ratings[p.id]?.rating, tags: ratings[p.id]?.tags }));
}
