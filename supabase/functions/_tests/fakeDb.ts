// An in-memory stand-in for the parts of Supabase (PostgREST and auth) the app and the edge functions use.

type Row = Record<string, unknown>;

export interface FakeResponse {
  status: number;
  /** JSON body; null for an empty 204. */
  body: unknown;
}

/**
 * An in-memory database with just enough of PostgREST for supabase-js: select with filters (eq, neq, is, lt, lte, gt,
 * gte, in), order, limit, single(), insert / update / upsert / delete with returning rows, and to-one embeds
 * (`alias:table(cols)` follows `<alias>_id`). Selected columns are not narrowed: a query gets whole rows.
 * Also answers auth.getUser() for the tokens in `users`. Plain TypeScript: the Deno tests of the edge functions and the
 * Playwright tests of the app both use it.
 */
export class FakeDb {
  tables: Record<string, Row[]> = {};
  /** Bearer token → user id, for auth.getUser(). */
  users: Record<string, string> = {};
  rpcs: Record<string, (args: Row, userId: string | null) => unknown> = {};
  /** Column defaults per table, as the migrations set them (id and created_at are always filled in). */
  defaults: Record<string, Row> = {};
  /** Columns that default to auth.uid() per table, e.g. { drinks: 'user_id' }. */
  owners: Record<string, string> = {};
  private seq = 0;

  constructor(tables: Record<string, Row[]> = {}) {
    for (const [name, rows] of Object.entries(tables)) this.tables[name] = rows.map((r) => ({ ...r }));
  }

  table(name: string): Row[] {
    return (this.tables[name] ??= []);
  }

  /** The user a request's bearer token belongs to, or null. */
  userOf(headers: Headers): string | null {
    return this.users[headers.get('Authorization')?.replace(/^Bearer /, '') ?? ''] ?? null;
  }

  /** Answers a request to /auth/v1/user, /rest/v1/<table> or /rest/v1/rpc/<name>. */
  handle(method: string, url: URL, headers: Headers, body: unknown): FakeResponse {
    if (url.pathname === '/auth/v1/user') {
      const id = this.userOf(headers);
      return id ? json({ id, aud: 'authenticated', role: 'authenticated' }) : json({ message: 'invalid JWT' }, 401);
    }
    const rpc = url.pathname.match(/^\/rest\/v1\/rpc\/(\w+)$/);
    if (rpc) {
      const fn = this.rpcs[rpc[1]];
      if (!fn) return json({ code: 'PGRST202', message: `no rpc ${rpc[1]}` }, 404);
      return json(fn((body ?? {}) as Row, this.userOf(headers)) ?? null);
    }
    const m = url.pathname.match(/^\/rest\/v1\/(\w+)$/);
    if (!m) throw new Error(`unexpected Supabase call ${method} ${url.pathname}`);
    const table = this.table(m[1]);
    const where = filtersOf(url.searchParams);
    const matches = (r: Row) => where.every((f) => f(r));
    const prefer = headers.get('Prefer') ?? '';
    const returning = prefer.includes('return=representation');
    let rows: Row[];

    switch (method) {
      case 'GET':
      case 'HEAD':
        rows = table.filter(matches);
        break;
      case 'POST': {
        const input = (Array.isArray(body) ? body : [body]) as Row[];
        const upsert = prefer.includes('resolution=merge-duplicates');
        const keys = (url.searchParams.get('on_conflict') ?? 'id').split(',');
        rows = input.map((r) => {
          const existing = upsert ? table.find((t) => keys.every((k) => t[k] === r[k])) : undefined;
          if (existing) return Object.assign(existing, r);
          const owner = this.owners[m[1]];
          const row: Row = {
            // A real uuid, as Postgres makes it: the functions check ids in request bodies.
            id: `00000000-0000-4000-8000-${String(++this.seq).padStart(12, '0')}`,
            created_at: new Date().toISOString(),
            ...this.defaults[m[1]],
            ...r,
          };
          if (owner && row[owner] == null) row[owner] = this.userOf(headers);
          table.push(row);
          return row;
        });
        break;
      }
      case 'PATCH':
        rows = table.filter(matches).map((r) => Object.assign(r, body as Row));
        break;
      case 'DELETE':
        rows = table.filter(matches);
        this.tables[m[1]] = table.filter((r) => !rows.includes(r));
        break;
      default:
        throw new Error(`unexpected method ${method}`);
    }
    if (method !== 'GET' && !returning) return { status: 204, body: null };

    rows = sorted(rows, url.searchParams.get('order'));
    const limit = url.searchParams.get('limit');
    if (limit) rows = rows.slice(0, Number(limit));
    const out = rows.map((r) => this.embed(r, url.searchParams.get('select') ?? '*'));
    if (headers.get('Accept')?.includes('vnd.pgrst.object+json')) {
      return out.length === 1
        ? json(out[0])
        : json({ code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned' }, 406);
    }
    return json(out);
  }

  /** `action:soipie_actions(summary, status)` → row.action = the soipie_actions row with id row.action_id. */
  private embed(row: Row, select: string): Row {
    const out = { ...row };
    for (const [, alias, table] of select.matchAll(/(\w+):(\w+)\(/g)) {
      const id = row[`${alias}_id`];
      out[alias] = id == null ? null : (this.table(table).find((r) => r.id === id) ?? null);
    }
    return out;
  }
}

function json(body: unknown, status = 200): FakeResponse {
  return { status, body };
}

const RESERVED = new Set(['select', 'order', 'limit', 'offset', 'on_conflict', 'columns']);

function parseValue(v: string): unknown {
  if (v === 'null') return null;
  if (v === 'true') return true;
  if (v === 'false') return false;
  return v.replace(/^"(.*)"$/, '$1');
}

/** Compares like Postgres would for the values these tables hold: numbers as numbers, the rest (ISO times) as text. */
function compare(a: unknown, b: unknown): number {
  if (typeof a === 'number') return a - Number(b);
  return String(a).localeCompare(String(b));
}

function filtersOf(params: URLSearchParams): ((r: Row) => boolean)[] {
  const out: ((r: Row) => boolean)[] = [];
  for (const [col, expr] of params) {
    if (RESERVED.has(col)) continue;
    const [, op, raw] = expr.match(/^(\w+)\.(.*)$/s) ?? [];
    const value = parseValue(raw ?? '');
    switch (op) {
      case 'eq':
        out.push((r) => r[col] != null && compare(r[col], value) === 0);
        break;
      case 'neq':
        out.push((r) => r[col] != null && compare(r[col], value) !== 0);
        break;
      case 'is':
        out.push((r) => (r[col] ?? null) === value);
        break;
      case 'lt':
        out.push((r) => r[col] != null && compare(r[col], value) < 0);
        break;
      case 'lte':
        out.push((r) => r[col] != null && compare(r[col], value) <= 0);
        break;
      case 'gt':
        out.push((r) => r[col] != null && compare(r[col], value) > 0);
        break;
      case 'gte':
        out.push((r) => r[col] != null && compare(r[col], value) >= 0);
        break;
      case 'in': {
        const list = raw
          .replace(/^\((.*)\)$/s, '$1')
          .split(',')
          .map(parseValue);
        out.push((r) => list.some((v) => r[col] != null && compare(r[col], v) === 0));
        break;
      }
      default:
        throw new Error(`fake PostgREST: unsupported filter ${col}=${expr}`);
    }
  }
  return out;
}

function sorted(rows: Row[], order: string | null): Row[] {
  if (!order) return rows;
  const keys = order.split(',').map((o) => {
    const [col, dir] = o.split('.');
    return { col, desc: dir === 'desc' };
  });
  return [...rows].sort((a, b) => {
    for (const { col, desc } of keys) {
      const c = compare(a[col] ?? '', b[col] ?? '');
      if (c) return desc ? -c : c;
    }
    return 0;
  });
}
