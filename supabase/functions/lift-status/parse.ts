// Parses the "Open Lifts and Slopes" tables on gastein.com's piste-map page: one table per area for lifts and one for slopes.
import { normaliseLiftName } from '../_shared/names.ts';

export const STATUS_PAGE = 'https://www.gastein.com/en/ski-mountain/skiing-snowboarding/piste-map/';

/** The areas ("Berge") the site groups its tables by, in the order the app shows them. */
export const AREAS = [
  { code: 'SAS', label: 'Schlossalm · Angertal · Stubnerkogel' },
  { code: 'GK', label: 'Graukogel' },
  { code: 'SG', label: 'Sportgastein' },
  { code: 'DG', label: 'Dorfgastein · Großarltal' },
] as const;

export interface StatusItem {
  id: string;
  name: string;
  kind: 'lift' | 'piste';
  isOpen: boolean;
  area: string;
  position: number;
}

/** gastein.com names that differ from the OSM names the routing graph is keyed by (both normalised). */
const LIFT_ALIASES: Record<string, string> = {
  buchebenlift: 'bucheben',
  kuhageralm: 'kuhhageralm',
  'tellerlift rauchleiten': 'ubungslift rauchleit n',
  'panorama i': '6er panorama gro arltal i',
  'panorama ii': '6er panorama gro arltal ii',
  harbach: '6er harbach',
  '6er sessel kreuzkogel': '6er kreuzkogel',
  'ubungslift fischbacherwiese': 'tellerlift fischbacherwiese',
  '10er kabinen kieserl i': '10er kieserl i',
  '10er kabinen kieserl ii': '10er kieserl ii',
};

const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

export function parseLiftStatus(html: string): StatusItem[] {
  const items = new Map<string, StatusItem>();
  const parts = html.split(/<div class="resortwrap\s+(\w+?)resortwrap\s+resort-([A-Z]+)"\s*>/);
  for (let i = 1; i + 2 < parts.length; i += 3) {
    const kind: StatusItem['kind'] = parts[i] === 'slope' ? 'piste' : 'lift';
    const code = parts[i + 1];
    const area = AREAS.find((a) => a.code === code)?.label ?? code;
    const table = (parts[i + 2] ?? '').split('</table>')[0];
    for (const row of table.matchAll(/<tr>([\s\S]*?)<\/tr>/g)) {
      const status = row[1].match(/class="(openlifts|closedlifts)"/)?.[1];
      if (!status) continue;
      const cells = [...row[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((c) => text(c[1]));
      let id: string;
      let name: string;
      if (kind === 'lift') {
        name = (cells[2] ?? '').replace(/^\d+[a-z]?\s+/i, '');
        id = normaliseLiftName(name);
        id = LIFT_ALIASES[id] ?? id;
      } else {
        const ref = cells[2] ?? '';
        name = ref ? `${ref} ${cells[3] ?? ''}`.trim() : (cells[3] ?? '');
        // Lettered refs (H1, B13, D2) are unique; bare numbers (ski routes) repeat across areas, so only Großarltal keeps them plain.
        id = /^\d/.test(ref) && code !== 'DG' ? `${code}-${ref}` : ref || normaliseLiftName(name);
      }
      if (!name || !id) continue;
      const key = `${kind}:${id}`;
      // The site sometimes repeats a table (Dorfgastein slopes appear twice): keep the first.
      if (!items.has(key))
        items.set(key, { id, name, kind, isOpen: status === 'openlifts', area, position: items.size });
    }
  }
  return [...items.values()];
}
