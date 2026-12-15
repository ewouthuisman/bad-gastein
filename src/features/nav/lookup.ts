import { AREAS } from './areas';
import type { Place } from './types';

const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim();

/**
 * Turns a name (as Soipie writes it) into a NavPanel endpoint value: 'here', 'area:<key>' or a place id.
 * Undefined when nothing matches.
 */
export function endpointByName(name: string, places: Pick<Place, 'id' | 'name' | 'kind'>[]): string | undefined {
  const n = norm(name);
  if (!n) return undefined;
  if (['hier', 'huidige locatie', 'mijn locatie', 'here'].includes(n)) return 'here';
  if (['huis', 'het huis', 'schillerhof', 'das schiller', 'chalet'].includes(n))
    return places.find((p) => p.kind === 'house')?.id;
  const area = AREAS.find((a) => norm(a.label).includes(n) || n.includes(norm(a.label.split(' ')[0])));
  const place =
    places.find((p) => norm(p.name) === n) ??
    places.find((p) => norm(p.name).includes(n) || (n.length > 4 && n.includes(norm(p.name))));
  // A place wins over a mountain only when it matches the name exactly.
  if (place && norm(place.name) === n) return place.id;
  if (area) return `area:${area.key}`;
  return place?.id;
}
