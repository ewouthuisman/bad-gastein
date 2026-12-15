/** Soipie ends a route answer with [[nav:Bestemming]], [[nav:Van>Naar]] or [[nav:Van>Naar:bus]]; the app turns it into a link. */
const MARK = /\[\[nav:([^\]]+)\]\]/;

export interface NavRequest {
  from?: string;
  to: string;
  bus: boolean;
}

export function parseNav(content: string): { text: string; nav?: NavRequest } {
  const m = MARK.exec(content);
  if (!m) return { text: content };
  let spec = m[1].trim();
  const bus = /:bus$/i.test(spec);
  if (bus) spec = spec.replace(/:bus$/i, '');
  const [from, to] = spec.includes('>') ? spec.split('>').map((s) => s.trim()) : [undefined, spec];
  const text = content.replace(new RegExp(MARK, 'g'), '').trim();
  return to ? { text, nav: { from, to, bus } } : { text };
}

/** Link into the Kaart tab, which fills in the navigation. */
export function navHref(nav: NavRequest): string {
  const q = new URLSearchParams({ naar: nav.to });
  if (nav.from) q.set('van', nav.from);
  if (nav.bus) q.set('bus', '1');
  return `#/kaart?${q}`;
}
