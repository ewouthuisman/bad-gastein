// One way in and out for every edge function: CORS preflight, who may call, a checked request body, and errors as
// JSON. A handler throws HttpError for an answer it means (400, 401, 403, 429, ...); anything else it throws becomes a
// logged 500, so a crash never leaks a stack trace or leaves the caller with an HTML error page.
import { callerId, corsHeaders, isInternal, json } from './supabase.ts';

export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
    /** Extra fields for the JSON answer, next to `error` (e.g. the Soipie quota with a 429). */
    readonly extra: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

/** Deno.serve with the shared preflight and error handling. */
export function serve(handler: (req: Request) => Promise<Response>): void {
  Deno.serve(async (req) => {
    if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
    try {
      return await handler(req);
    } catch (e) {
      if (e instanceof HttpError) return json({ ...e.extra, error: e.message }, e.status);
      console.error(`${new URL(req.url).pathname} failed`, e);
      return json({ error: 'internal error' }, 500);
    }
  });
}

/** Only the database (pg_net triggers, pg_cron), which sends the shared hook secret. */
export async function requireInternal(req: Request): Promise<void> {
  if (!(await isInternal(req))) throw new HttpError(403, 'forbidden');
}

/** A signed-in group member; returns their id. */
export async function requireUser(req: Request): Promise<string> {
  const id = await callerId(req);
  if (!id) throw new HttpError(401, 'unauthorized');
  return id;
}

// ---------------------------------------------------------------------------------------------------------------------
// Request bodies. A spec names each field and how to check it; parseBody returns exactly those fields, typed.

type Check<T> = (value: unknown, name: string) => T;

const bad = (name: string, what: string) => new HttpError(400, `${name}: ${what}`);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function optional<T>(check: Check<T>): Check<T | undefined> {
  return (v, name) => (v === undefined || v === null ? undefined : check(v, name));
}

const string =
  (max: number): Check<string> =>
  (v, name) => {
    if (typeof v !== 'string') throw bad(name, 'expected text');
    if (v.length > max) throw bad(name, `longer than ${max} characters`);
    return v;
  };

const uuid: Check<string> = (v, name) => {
  if (typeof v !== 'string' || !UUID.test(v)) throw bad(name, 'expected a uuid');
  return v;
};

const boolean: Check<boolean> = (v, name) => {
  if (typeof v !== 'boolean') throw bad(name, 'expected true or false');
  return v;
};

const oneOf =
  <const V extends string>(values: readonly V[]): Check<V> =>
  (v, name) => {
    if (typeof v !== 'string' || !(values as readonly string[]).includes(v))
      throw bad(name, `expected one of ${values.join(', ')}`);
    return v as V;
  };

const arrayOf =
  <T>(check: Check<T>, max: number): Check<T[]> =>
  (v, name) => {
    if (!Array.isArray(v)) throw bad(name, 'expected a list');
    if (v.length > max) throw bad(name, `more than ${max} items`);
    return v.map((x, i) => check(x, `${name}[${i}]`));
  };

const either =
  <A, B>(a: Check<A>, b: Check<B>): Check<A | B> =>
  (v, name) => {
    try {
      return a(v, name);
    } catch {
      return b(v, name);
    }
  };

/** The checks a body spec is built from. Every field is required unless wrapped in `.optional`. */
export const field = { string, uuid, boolean, oneOf, arrayOf, either, optional };

type Spec = Record<string, Check<unknown>>;
export type Body<S extends Spec> = { [K in keyof S]: ReturnType<S[K]> };

/**
 * Reads the JSON body and checks it against the spec: 400 for invalid JSON, a body that is not an object, or a field
 * that fails its check. Fields the spec does not name are ignored. An empty body counts as {}.
 */
export async function parseBody<S extends Spec>(req: Request, spec: S): Promise<Body<S>> {
  const text = await req.text();
  let raw: unknown = {};
  if (text.trim()) {
    try {
      raw = JSON.parse(text);
    } catch {
      throw new HttpError(400, 'body is not valid JSON');
    }
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new HttpError(400, 'body must be an object');
  const obj = raw as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [name, check] of Object.entries(spec)) out[name] = check(obj[name], name);
  return out as Body<S>;
}
