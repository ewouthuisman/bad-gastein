import { supabase } from './supabase';

/** At most this many reports per page load, so a crash loop cannot flood the table. */
const MAX_REPORTS = 10;
/** The same message within this window is reported once. */
const DEDUPE_MS = 60_000;

const lastSent = new Map<string, number>();
let sent = 0;

/** Reports that could not be sent (no signal in the lift) wait here until the phone is online again. */
const QUEUE_KEY = 'client-error-queue';
const QUEUE_MAX = 20;

interface ErrorRow {
  source: string;
  message: string;
  stack: string | null;
  url: string | null;
  user_agent: string | null;
  build: string | null;
  created_at: string;
}

function readQueue(): ErrorRow[] {
  try {
    const q = JSON.parse(localStorage.getItem(QUEUE_KEY) ?? '[]');
    return Array.isArray(q) ? q : [];
  } catch {
    return [];
  }
}

function writeQueue(rows: ErrorRow[]): void {
  try {
    if (rows.length) localStorage.setItem(QUEUE_KEY, JSON.stringify(rows.slice(-QUEUE_MAX)));
    else localStorage.removeItem(QUEUE_KEY);
  } catch {
    // Storage full or blocked: drop it.
  }
}

/** Sends rows; true when the database took them (or refused them for good, e.g. nobody signed in). */
async function send(rows: ErrorRow[]): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;
  try {
    const { error } = await supabase.from('client_errors').insert(rows);
    // A network failure has no Postgres code; keep those. A refusal (RLS, check) will not get better: drop it.
    return !error || !!(error as { code?: string }).code;
  } catch {
    return false;
  }
}

/** Sends what waited in the queue. Called on start and when the phone comes back online. */
export async function flushErrorQueue(): Promise<void> {
  const queued = readQueue();
  if (!queued.length) return;
  writeQueue([]);
  if (!(await send(queued))) writeQueue([...readQueue(), ...queued]);
}

const cut = (s: string | undefined | null, n: number) => (s ? s.slice(0, n) : null);

function describe(error: unknown): { message: string; stack: string | null } {
  if (error instanceof Error) return { message: `${error.name}: ${error.message}`, stack: error.stack ?? null };
  if (typeof error === 'string') return { message: error, stack: null };
  try {
    return { message: JSON.stringify(error) ?? String(error), stack: null };
  } catch {
    return { message: String(error), stack: null };
  }
}

/**
 * Sends an error to the client_errors table (admins see it in Beheer; the daily healthcheck counts it).
 * Best effort: never throws. Offline, it waits in localStorage; nobody signed in, RLS refuses the row and it is dropped.
 */
export async function reportError(source: string, error: unknown, extraStack?: string | null): Promise<void> {
  try {
    const { message, stack } = describe(error);
    const now = Date.now();
    const key = `${source}|${message}`;
    if (sent >= MAX_REPORTS || now - (lastSent.get(key) ?? 0) < DEDUPE_MS) return;
    lastSent.set(key, now);
    sent++;
    const row: ErrorRow = {
      source: source.slice(0, 40) || 'onbekend',
      message: message.slice(0, 500) || 'onbekende fout',
      stack: cut([stack, extraStack].filter(Boolean).join('\n--\n'), 4000),
      url: cut(typeof location !== 'undefined' ? location.href : null, 300),
      user_agent: cut(typeof navigator !== 'undefined' ? navigator.userAgent : null, 300),
      build: typeof __BUILD__ !== 'undefined' ? __BUILD__ : null,
      created_at: new Date(now).toISOString(),
    };
    if (!(await send([row]))) writeQueue([...readQueue(), row]);
  } catch {
    // Reporting must never cause a second error.
  }
}

/** Errors no ErrorBoundary sees: event handlers, timers, promises nobody awaited. */
export function installGlobalErrorHandlers(): void {
  window.addEventListener('error', (e) => {
    // Resource errors (a failed image) have no error object and are not crashes.
    if (e.error || e.message) void reportError('window', e.error ?? e.message);
  });
  window.addEventListener('unhandledrejection', (e) => void reportError('promise', e.reason));
  window.addEventListener('online', () => void flushErrorQueue());
  // Give the session a moment to load, so the queued rows carry the user.
  setTimeout(() => void flushErrorQueue(), 5_000);
}

/**
 * On sign-out: send what is still waiting (it belongs to the user still signed in), then forget the rest,
 * so the next user on this phone does not send the previous user's reports.
 */
export async function clearErrorQueue(): Promise<void> {
  try {
    await flushErrorQueue();
  } finally {
    writeQueue([]);
  }
}

/** For tests. */
export function resetErrorLog(): void {
  lastSent.clear();
  sent = 0;
  writeQueue([]);
}
