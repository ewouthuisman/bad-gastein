// A fake Supabase for the app in the browser: auth, the REST API (the in-memory FakeDb the edge-function tests use too)
// and the soipie edge function, all answered by Playwright's request routing. Realtime connects and stays silent;
// anything else outside the app (map tiles, fonts) is refused, so a test never depends on the network.
import type { Page } from '@playwright/test';
import { FakeDb } from '../supabase/functions/_tests/fakeDb.ts';

export const SUPABASE = 'http://supabase.e2e';
/** Where playwright.config.ts serves the build. */
export const APP = 'http://127.0.0.1:4173';

export interface Account {
  id: string;
  email: string;
  password: string;
  name: string;
  role?: 'admin' | 'member';
}

export const ANNA: Account = { id: 'u-anna', email: 'anna@test.nl', password: 'testtest1', name: 'Anna' };
export const BRAM: Account = {
  id: 'u-bram',
  email: 'bram@test.nl',
  password: 'testtest1',
  name: 'Bram',
  role: 'admin',
};

type Row = Record<string, unknown>;

/** What the fake soipie function answers to a chat message. */
export type SoipieReply = (message: string, db: FakeDb, userId: string) => { reply: string; action?: Row | null };

export class Backend {
  db: FakeDb;
  /** Runs a card after ✅; by default nothing but marking it done. */
  soipieReply: SoipieReply = () => ({ reply: 'Proost.' });
  runCard: (card: Row, db: FakeDb, userId: string) => string = () => 'Gedaan.';

  constructor(
    readonly accounts: Account[],
    tables: Record<string, Row[]> = {},
  ) {
    this.db = new FakeDb({
      profiles: accounts.map((a, i) => ({
        id: a.id,
        display_name: a.name,
        role: a.role ?? 'member',
        color: ['#e4572e', '#29335c', '#f3a712'][i % 3],
      })),
      ...tables,
    });
    for (const a of accounts) this.db.users[`token-${a.id}`] = a.id;
    // Columns that default to auth.uid() in the migrations.
    this.db.owners = { drinks: 'user_id', chat_messages: 'user_id', places: 'created_by' };
    // Crazy 88: the same checks as the migration's crazy88_submit, enough of them to show the app reacting.
    this.db.rpcs.crazy88_submit = (args, userId) => {
      const people = [...new Set([...((args.p_people as string[]) ?? []), userId!])];
      const id = `c88-${this.db.table('crazy88_submissions').length + 1}`;
      this.db.table('crazy88_submissions').push({
        id,
        task_id: args.p_task,
        submitted_by: userId,
        photo_path: args.p_photo,
        note: args.p_note || null,
        status: 'pending',
        review_note: null,
        reviewed_by: null,
        ai_note: null,
        created_at: new Date().toISOString(),
      });
      for (const p of people) this.db.table('crazy88_participants').push({ submission_id: id, user_id: p });
      return id;
    };
  }

  /** Photos uploaded to Storage, by path in the bucket. */
  photos = new Map<string, number>();

  async attach(page: Page): Promise<void> {
    await page.routeWebSocket(/\/realtime\/v1\//, () => {
      // Accept and never answer: no live updates, and no reconnect loop either.
    });
    await page.route('**/*', async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      if (url.origin === APP) return route.fallback();
      if (url.origin !== SUPABASE) return route.abort('blockedbyclient');
      const headers = new Headers(await req.allHeaders());
      if (req.method() === 'OPTIONS') {
        return route.fulfill({ status: 204, headers: cors(headers) });
      }
      if (url.pathname.startsWith('/storage/v1/')) {
        return route.fulfill(this.storage(req.method(), url, req.postDataBuffer(), headers));
      }
      const text = req.postData() ?? '';
      const res = this.answer(req.method(), url, headers, parse(text));
      return route.fulfill({
        status: res.status,
        headers: { ...cors(headers), 'Content-Type': 'application/json' },
        body: res.status === 204 ? '' : JSON.stringify(res.body),
      });
    });
  }

  private answer(method: string, url: URL, headers: Headers, body: unknown): { status: number; body: unknown } {
    if (url.pathname === '/auth/v1/token') {
      const { email, password } = (body ?? {}) as { email?: string; password?: string };
      const a = this.accounts.find((x) => x.email === email && x.password === password);
      if (!a) return { status: 400, body: { error: 'invalid_grant', error_description: 'Invalid login credentials' } };
      return { status: 200, body: session(a) };
    }
    if (url.pathname === '/auth/v1/logout') return { status: 204, body: null };
    if (url.pathname === '/functions/v1/soipie') return this.soipie(headers, body as Row);
    if (url.pathname.startsWith('/functions/v1/')) return { status: 200, body: {} };
    if (url.pathname === '/auth/v1/user') {
      const a = this.accounts.find((x) => x.id === this.db.userOf(headers));
      return a ? { status: 200, body: session(a).user } : { status: 401, body: { message: 'invalid JWT' } };
    }
    return this.db.handle(method, url, headers, body);
  }

  /** Upload, signed links and the photos behind them, for the crazy88 bucket. */
  private storage(method: string, url: URL, body: Buffer | null, headers: Headers) {
    const json = (status: number, data: unknown) => ({
      status,
      headers: { ...cors(headers), 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    });
    if (!this.db.userOf(headers) && !url.pathname.includes('/object/sign/')) return json(401, { message: 'no' });
    const upload = url.pathname.match(/^\/storage\/v1\/object\/crazy88\/(.+)$/);
    if (upload && method === 'POST') {
      this.photos.set(decodeURIComponent(upload[1]), body?.length ?? 0);
      return json(200, { Key: `crazy88/${upload[1]}`, Id: upload[1] });
    }
    if (url.pathname === '/storage/v1/object/sign/crazy88' && method === 'POST') {
      const { paths } = JSON.parse(body?.toString() ?? '{}') as { paths: string[] };
      return json(
        200,
        paths.map((path) => ({ path, signedURL: `/object/sign/crazy88/${path}?token=t`, error: null })),
      );
    }
    if (url.pathname.startsWith('/storage/v1/object/sign/crazy88/')) {
      // A 1×1 PNG stands in for every photo.
      const png = Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
        'base64',
      );
      return { status: 200, headers: { ...cors(headers), 'Content-Type': 'image/png' }, body: png };
    }
    if (url.pathname === '/storage/v1/object/crazy88' && method === 'DELETE') {
      const { prefixes } = JSON.parse(body?.toString() ?? '{}') as { prefixes: string[] };
      for (const p of prefixes) this.photos.delete(p);
      return json(200, []);
    }
    return json(404, { message: `unexpected storage call ${method} ${url.pathname}` });
  }

  /** Same contract as supabase/functions/soipie: status, message, confirm and cancel. */
  private soipie(headers: Headers, body: Row): { status: number; body: unknown } {
    const userId = this.db.userOf(headers);
    if (!userId) return { status: 401, body: { error: 'unauthorized' } };
    const used = this.db.table('chat_messages').filter((m) => m.user_id === userId && m.role === 'user').length;
    const quota = (n = used) => ({
      mine: { used: n, limit: 25, left: 25 - n },
      group: { used: n, limit: 150, left: 150 - n },
    });
    const view = (c: Row) => ({ id: c.id, kind: c.kind, summary: c.summary, status: c.status, result: c.result });
    if (body.action === 'status') return { status: 200, body: { quota: quota() } };
    if (body.action === 'confirm' || body.action === 'cancel') {
      const card = this.db.table('soipie_actions').find((c) => c.id === body.id && c.user_id === userId);
      if (!card) return { status: 404, body: { error: 'Die actie ken ik niet.' } };
      if (card.status === 'pending') {
        if (body.action === 'cancel') card.status = 'cancelled';
        else Object.assign(card, { status: 'done', result: this.runCard(card, this.db, userId) });
      }
      return { status: 200, body: { action: view(card) } };
    }
    const message = String(body.message ?? '').trim();
    this.db.table('chat_messages').push({
      id: `m-${Date.now()}-q`,
      user_id: userId,
      role: 'user',
      content: message,
      created_at: new Date().toISOString(),
    });
    const { reply, action } = this.soipieReply(message, this.db, userId);
    let card: Row | null = null;
    if (action) {
      card = { id: `card-${Date.now()}`, user_id: userId, status: 'pending', result: null, ...action };
      this.db.table('soipie_actions').push(card);
    }
    this.db.table('chat_messages').push({
      id: `m-${Date.now()}-a`,
      user_id: userId,
      role: 'assistant',
      content: reply,
      action_id: card?.id ?? null,
      created_at: new Date().toISOString(),
    });
    return { status: 200, body: { reply, action: card && view(card), quota: quota(used + 1) } };
  }
}

function parse(text: string): unknown {
  try {
    return text ? JSON.parse(text) : undefined;
  } catch {
    return text;
  }
}

function cors(headers: Headers): Record<string, string> {
  return {
    'Access-Control-Allow-Origin': headers.get('origin') ?? '*',
    'Access-Control-Allow-Headers': '*',
    'Access-Control-Allow-Methods': 'GET, POST, PATCH, PUT, DELETE, OPTIONS',
    'Access-Control-Expose-Headers': 'Content-Range',
  };
}

function session(a: Account) {
  const now = Math.floor(Date.now() / 1000);
  return {
    access_token: `token-${a.id}`,
    refresh_token: `refresh-${a.id}`,
    token_type: 'bearer',
    expires_in: 3600,
    expires_at: now + 3600,
    user: {
      id: a.id,
      aud: 'authenticated',
      role: 'authenticated',
      email: a.email,
      app_metadata: { provider: 'email' },
      user_metadata: {},
      created_at: '2026-11-01T00:00:00Z',
    },
  };
}
