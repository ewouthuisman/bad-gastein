// Test harness for the edge functions: an in-memory stand-in for Supabase (PostgREST + auth) behind a fake fetch, and
// a way to get a function's request handler without starting a server.
//
// The functions call `Deno.serve(handler)` at the top level. Importing this file first replaces Deno.serve, so importing
// a function's index.ts hands its handler to `handlerOf` instead of opening a port.

type Row = Record<string, unknown>;
type Handler = (req: Request) => Response | Promise<Response>;

export const SUPABASE_URL = 'http://supabase.test';

Deno.env.set('SUPABASE_URL', SUPABASE_URL);
Deno.env.set('SUPABASE_ANON_KEY', 'anon-key');
Deno.env.set('SUPABASE_SERVICE_ROLE_KEY', 'service-role-key');
Deno.env.set('HOOK_SECRET', 'test-hook-secret');

let lastHandler: Handler | null = null;
const handlers = new Map<string, Handler>();
(Deno as unknown as { serve: unknown }).serve = (h: Handler | { handler: Handler }) => {
  lastHandler = typeof h === 'function' ? h : h.handler;
  return { finished: Promise.resolve(), shutdown: () => Promise.resolve(), ref() {}, unref() {} };
};

/** Imports a function's index.ts (path relative to this folder) and returns the handler it gave Deno.serve. */
export async function handlerOf(path: string): Promise<Handler> {
  const known = handlers.get(path);
  if (known) return known;
  lastHandler = null;
  await import(path);
  if (!lastHandler) throw new Error(`${path} did not call Deno.serve`);
  handlers.set(path, lastHandler);
  return lastHandler;
}

/** A request the way pg_cron / pg_net sends one: with the shared hook secret. */
export function internalRequest(url = 'http://localhost/', body: unknown = {}): Request {
  return new Request(url, {
    method: 'POST',
    headers: { 'x-hook-secret': 'test-hook-secret', 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

/** A request from the app: a signed-in user's JWT (here simply the token the fake knows them by). */
export function userRequest(token: string, body: unknown): Request {
  return new Request('http://localhost/', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

export interface Call {
  method: string;
  url: URL;
  body: unknown;
}

type External = (req: Request, url: URL) => Response | undefined | Promise<Response | undefined>;

/**
 * An in-memory database with just enough of PostgREST for supabase-js: select with filters (eq, neq, is, lt, lte, gt,
 * gte, in), order, limit, single(), insert / update / upsert / delete with returning rows, and to-one embeds
 * (`alias:table(cols)` follows `<alias>_id`). Selected columns are not narrowed: a query gets whole rows.
 */
export class FakeSupabase {
  tables: Record<string, Row[]> = {};
  /** Bearer token → user id, for auth.getUser(). */
  users: Record<string, string> = {};
  rpcs: Record<string, (args: Row) => unknown> = {};
  /** Every call that left the function, Supabase and external alike. */
  calls: Call[] = [];
  private externals: External[] = [];
  private seq = 0;
  private realFetch = globalThis.fetch;

  /** Column defaults per table, as the migrations set them (id and created_at are always filled in). */
  defaults: Record<string, Row> = {};

  constructor(tables: Record<string, Row[]> = {}) {
    for (const [name, rows] of Object.entries(tables)) this.tables[name] = rows.map((r) => ({ ...r }));
  }

  /** Answers fetches outside Supabase (LLM, weather, scraped pages). Return undefined to pass to the next one. */
  external(fn: External): this {
    this.externals.push(fn);
    return this;
  }

  table(name: string): Row[] {
    return (this.tables[name] ??= []);
  }

  install(): this {
    globalThis.fetch = (input: RequestInfo | URL, init?: RequestInit) => this.fetch(new Request(input, init));
    return this;
  }

  restore(): void {
    globalThis.fetch = this.realFetch;
  }

  private async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const text = req.method === 'GET' || req.method === 'HEAD' ? '' : await req.text();
    let body: unknown = text;
    try {
      body = text ? JSON.parse(text) : undefined;
    } catch {
      // not JSON: keep the text
    }
    this.calls.push({ method: req.method, url, body });
    if (url.origin === SUPABASE_URL) return this.supabase(req, url, body);
    for (const fn of this.externals) {
      const res = await fn(
        new Request(req.url, { method: req.method, headers: req.headers, body: text || undefined }),
        url,
      );
      if (res) return res;
    }
    throw new Error(`unexpected fetch ${req.method} ${req.url}`);
  }

  private supabase(req: Request, url: URL, body: unknown): Response {
    if (url.pathname === '/auth/v1/user') {
      const token = req.headers.get('Authorization')?.replace(/^Bearer /, '') ?? '';
      const id = this.users[token];
      return id ? json({ id, aud: 'authenticated', role: 'authenticated' }) : json({ message: 'invalid JWT' }, 401);
    }
    const rpc = url.pathname.match(/^\/rest\/v1\/rpc\/(\w+)$/);
    if (rpc) {
      const fn = this.rpcs[rpc[1]];
      if (!fn) return json({ code: 'PGRST202', message: `no rpc ${rpc[1]}` }, 404);
      return json(fn((body ?? {}) as Row) ?? null);
    }
    const m = url.pathname.match(/^\/rest\/v1\/(\w+)$/);
    if (!m) throw new Error(`unexpected Supabase call ${req.method} ${url.pathname}`);
    const table = this.table(m[1]);
    const where = filtersOf(url.searchParams);
    const matches = (r: Row) => where.every((f) => f(r));
    const prefer = req.headers.get('Prefer') ?? '';
    const returning = prefer.includes('return=representation');
    let rows: Row[];

    switch (req.method) {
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
          const row = { id: `id-${++this.seq}`, created_at: new Date().toISOString(), ...this.defaults[m[1]], ...r };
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
        throw new Error(`unexpected method ${req.method}`);
    }
    if (req.method !== 'GET' && !returning) return new Response(null, { status: 204 });

    rows = sorted(rows, url.searchParams.get('order'));
    const limit = url.searchParams.get('limit');
    if (limit) rows = rows.slice(0, Number(limit));
    const out = rows.map((r) => this.embed(r, url.searchParams.get('select') ?? '*'));
    if (req.headers.get('Accept')?.includes('vnd.pgrst.object+json')) {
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

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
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
