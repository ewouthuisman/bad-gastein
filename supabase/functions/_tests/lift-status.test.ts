import { assert, assertEquals } from 'jsr:@std/assert@1';
import { FakeTime } from 'jsr:@std/testing@1/time';
import { FakeSupabase, handlerOf, internalRequest } from './fake.ts';
import { STATUS_PAGE } from '../lift-status/parse.ts';

const handler = await handlerOf('../lift-status/index.ts');
const PAGE = await Deno.readTextFile(new URL('../../../tests/fixtures/gastein-piste-map.html', import.meta.url));

/** A fake Supabase plus gastein.com answering with `page` (or the given status). */
function setup(page: string | number = PAGE, tables: Record<string, Record<string, unknown>[]> = {}) {
  return new FakeSupabase(tables).external((_req, url) => {
    if (url.href !== STATUS_PAGE) return undefined;
    return typeof page === 'number' ? new Response('nope', { status: page }) : new Response(page);
  });
}

async function run(db: FakeSupabase, req: Request) {
  db.install();
  try {
    const res = await handler(req);
    return { status: res.status, body: await res.json() };
  } finally {
    db.restore();
  }
}

const forced = () => internalRequest('http://localhost/lift-status?force=1');

Deno.test('lift-status refuses a call without the hook secret', async () => {
  const db = setup();
  const { status } = await run(db, new Request('http://localhost/?force=1', { method: 'POST' }));
  assertEquals(status, 403);
  assertEquals(db.calls.length, 0);
});

Deno.test(
  'lift-status stores every lift and slope from the page, and drops rows the page no longer lists',
  async () => {
    const db = setup(PAGE, {
      lift_status: [
        { id: 'lift:gone', name: 'Old lift', kind: 'lift', is_open: true, updated_at: '2026-01-01T00:00:00Z' },
      ],
    });
    const { status, body } = await run(db, forced());
    assertEquals(status, 200);
    assertEquals(body.error, null);
    const rows = db.table('lift_status');
    assertEquals(rows.length, body.items);
    assert(body.items > 20, `only ${body.items} items parsed`);
    assert(!rows.some((r) => r.id === 'lift:gone'), 'stale row kept');
    assert(rows.some((r) => r.kind === 'lift') && rows.some((r) => r.kind === 'piste'));
    for (const r of rows) {
      assert(/^(lift|piste):/.test(String(r.id)), `bad id ${r.id}`);
      assertEquals(typeof r.is_open, 'boolean');
      assertEquals(typeof r.area, 'string');
    }
  },
);

Deno.test('lift-status runs again without duplicating rows', async () => {
  const db = setup();
  const first = await run(db, forced());
  const second = await run(db, forced());
  assertEquals(second.body.items, first.body.items);
  assertEquals(db.table('lift_status').length, first.body.items);
});

Deno.test('lift-status leaves the table alone when gastein.com fails or changed its layout', async () => {
  const existing = [{ id: 'lift:x', name: 'X', kind: 'lift', is_open: true, updated_at: '2026-01-01T00:00:00Z' }];
  for (const [page, error] of [
    [503, 'status page answered 503'],
    ['<html><body>Neue Seite</body></html>', 'status page had no lifts'],
  ] as const) {
    const db = setup(page, { lift_status: existing });
    const { status, body } = await run(db, forced());
    assertEquals(status, 502);
    assertEquals(body.error, error);
    assertEquals(db.table('lift_status'), existing);
  }
});

Deno.test('lift-status does not scrape outside lift hours or after the trip', async () => {
  for (const at of ['2027-03-02T21:00:00Z' /* 22:00 in Bad Gastein */, '2027-04-01T10:00:00Z']) {
    const time = new FakeTime(new Date(at));
    try {
      const db = setup();
      const { body } = await run(db, internalRequest());
      assert(body.skipped, `scraped at ${at}`);
      assertEquals(db.calls.length, 0);
    } finally {
      time.restore();
    }
  }
});
