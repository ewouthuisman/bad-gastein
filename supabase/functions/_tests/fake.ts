// Test harness for the edge functions: an in-memory stand-in for Supabase (PostgREST + auth) behind a fake fetch, and
// a way to get a function's request handler without starting a server.
//
// The functions call `Deno.serve(handler)` at the top level. Importing this file first replaces Deno.serve, so importing
// a function's index.ts hands its handler to `handlerOf` instead of opening a port.

import { FakeDb } from './fakeDb.ts';

export { FakeDb };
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

/** FakeDb behind a fake global fetch, for code that talks to Supabase and the outside world with fetch. */
export class FakeSupabase extends FakeDb {
  /** Every call that left the function, Supabase and external alike. */
  calls: Call[] = [];
  private externals: External[] = [];
  private realFetch = globalThis.fetch;

  /** Answers fetches outside Supabase (LLM, weather, scraped pages). Return undefined to pass to the next one. */
  external(fn: External): this {
    this.externals.push(fn);
    return this;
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
    if (url.origin === SUPABASE_URL) {
      const res = this.handle(req.method, url, req.headers, body);
      return res.body === null && res.status === 204
        ? new Response(null, { status: 204 })
        : Response.json(res.body, { status: res.status });
    }
    for (const fn of this.externals) {
      const res = await fn(
        new Request(req.url, { method: req.method, headers: req.headers, body: text || undefined }),
        url,
      );
      if (res) return res;
    }
    throw new Error(`unexpected fetch ${req.method} ${req.url}`);
  }
}
