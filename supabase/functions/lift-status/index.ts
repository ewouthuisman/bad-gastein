// Every 15 minutes during lift hours, from now until the last trip day (so the Berg tab is live before the trip too): read the open/closed lifts and slopes from gastein.com's piste-map page.
import { adminClient, json } from '../_shared/supabase.ts';
import { serve, HttpError, requireInternal } from '../_shared/http.ts';
import { tripDays, viennaDate, viennaTime } from '../_shared/time.ts';
import { parseLiftStatus, STATUS_PAGE } from './parse.ts';

serve(async (req) => {
  await requireInternal(req);
  const force = new URL(req.url).searchParams.get('force') === '1';
  // After the trip nobody looks at the Berg tab: stop scraping gastein.com. `force=1` still works for a test.
  if (!force && viennaDate(new Date()) > tripDays().at(-1)!.date) return json({ skipped: 'after the trip' });
  const { h, m } = viennaTime(new Date());
  const minutes = h * 60 + m;
  if (!force && (minutes < 7 * 60 + 30 || minutes > 17 * 60 + 30)) return json({ skipped: 'outside lift hours' });

  const res = await fetch(STATUS_PAGE, { headers: { 'User-Agent': 'bad-gastein-trip-app/1.0' } });
  if (!res.ok) throw new HttpError(502, `status page answered ${res.status}`);
  const items = parseLiftStatus(await res.text());
  if (!items.length) throw new HttpError(502, 'status page had no lifts');

  const now = new Date().toISOString();
  const db = adminClient();
  const { error } = await db.from('lift_status').upsert(
    items.map((i) => ({
      id: `${i.kind}:${i.id}`,
      name: i.name,
      kind: i.kind,
      is_open: i.isOpen,
      area: i.area,
      position: i.position,
      updated_at: now,
    })),
  );
  // Drop rows the page no longer lists (e.g. from the old feed), so the Berg tab mirrors the site.
  if (!error) await db.from('lift_status').delete().lt('updated_at', now);
  return json({ url: STATUS_PAGE, items: items.length, error: error?.message ?? null });
});
