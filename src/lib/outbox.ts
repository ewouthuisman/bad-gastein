// What you do on the mountain, kept until there is signal: Crazy 88 photos, drinks and votes. Everything goes through
// here, online or not: with signal it is sent at once, without it waits in IndexedDB (photos are Blobs, too big for
// localStorage) and goes out when the phone is back online, the app returns to the foreground, or every 30 s.
// Like the error reports (errorLog.ts), only while the app is open: iOS has no background sync for web apps.
import { useEffect, useRef, useSyncExternalStore } from 'react';
import { supabase } from './supabase';
import type { Row } from '../../supabase/functions/_shared/db.ts';
import { crazy88ErrorText } from '../features/crazy88/errorText';

interface Base {
  id: string;
  /** Who queued it; only sent while that user is signed in. */
  userId: string;
  createdAt: string;
  /** Sending order: increasing, also for two taps in the same millisecond. */
  order: number;
  /** Failed attempts at a server that answered with an error (not: no signal). */
  serverErrors: number;
  /** Shown to the user while it waits or when it was refused, e.g. "Bier 0,5" or "Crazy 88 #12". */
  what: string;
}

export interface DrinkItem extends Base {
  kind: 'drink';
  drink: Row<'drinks'>['kind'];
}

export interface VoteItem extends Base {
  kind: 'vote';
  pollId: string;
  optionId: string;
}

export interface PhotoItem extends Base {
  kind: 'crazy88';
  taskId: number;
  people: string[];
  note: string;
  photo: Blob;
  ext: string;
}

export type OutboxItem = DrinkItem | VoteItem | PhotoItem;
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
export type NewItem = DistributiveOmit<OutboxItem, 'id' | 'userId' | 'createdAt' | 'order' | 'serverErrors'>;

/** Something the server refused after it had waited (the poll was decided meanwhile, the task was taken). */
export interface Notice {
  id: string;
  text: string;
}

/** What became of an item just queued; `id` is the item's id (for a drink also its row id), to undo it. */
export type SendResult = { id: string } & (
  { status: 'sent' } | { status: 'queued' } | { status: 'refused'; message: string }
);

type Outcome = { ok: true } | { retry: true; server: boolean } | { refused: string };
const RETRY_NET: Outcome = { retry: true, server: false };

/** A server that keeps failing (500s) on one item gives up on it after this many tries; no signal never counts. */
const MAX_SERVER_ERRORS = 8;
const RETRY_MS = 30_000;

// ---------------------------------------------------------------------------------------------------------------------
// Storage: IndexedDB, or memory where there is none (tests, some private modes).

interface Store {
  all(): Promise<OutboxItem[]>;
  put(item: OutboxItem): Promise<void>;
  remove(id: string): Promise<void>;
  clear(): Promise<void>;
}

function memoryStore(): Store {
  const items = new Map<string, OutboxItem>();
  return {
    all: async () => [...items.values()],
    put: async (i) => void items.set(i.id, i),
    remove: async (id) => void items.delete(id),
    clear: async () => items.clear(),
  };
}

function idbStore(): Store {
  let opened: Promise<IDBDatabase> | null = null;
  const db = () =>
    (opened ??= new Promise((resolve, reject) => {
      const req = indexedDB.open('bad-gastein-outbox', 1);
      req.onupgradeneeded = () => req.result.createObjectStore('items', { keyPath: 'id' });
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => {
        opened = null;
        reject(req.error);
      };
    }));
  const run = async <T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> => {
    const tx = (await db()).transaction('items', mode);
    return new Promise((resolve, reject) => {
      const req = fn(tx.objectStore('items'));
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = tx.onabort = () => reject(tx.error);
    });
  };
  return {
    all: () => run('readonly', (s) => s.getAll() as IDBRequest<OutboxItem[]>),
    put: (i) => run('readwrite', (s) => s.put(i)).then(() => undefined),
    remove: (id) => run('readwrite', (s) => s.delete(id)).then(() => undefined),
    clear: () => run('readwrite', (s) => s.clear()).then(() => undefined),
  };
}

let store: Store = typeof indexedDB === 'undefined' ? memoryStore() : idbStore();

const byAge = (a: OutboxItem, b: OutboxItem) => a.order - b.order;
let lastOrder = 0;
async function allItems(): Promise<OutboxItem[]> {
  try {
    return (await store.all()).sort(byAge);
  } catch {
    // IndexedDB broken (storage full, blocked): carry on in memory rather than lose what is being done now.
    store = memoryStore();
    return [];
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// What the app shows: the waiting items (without the photo) and the refusals.

export type Waiting = DistributiveOmit<OutboxItem, 'photo'>;

export interface OutboxState {
  waiting: Waiting[];
  notices: Notice[];
}

let state: OutboxState = { waiting: [], notices: [] };
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

function withoutPhoto(i: OutboxItem): Waiting {
  if (i.kind !== 'crazy88') return i;
  const { photo: _photo, ...rest } = i;
  return rest;
}

async function refresh(): Promise<void> {
  const items = await allItems();
  state = { ...state, waiting: items.map(withoutPhoto) };
  emit();
}

function addNotice(text: string): void {
  state = { ...state, notices: [...state.notices, { id: crypto.randomUUID(), text }] };
  emit();
}

export function dismissNotice(id: string): void {
  state = { ...state, notices: state.notices.filter((n) => n.id !== id) };
  emit();
}

export function useOutbox(): OutboxState {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
  );
}

/**
 * Calls `onSent` when items of this kind leave the queue: what waited for signal has just gone out, so data shown
 * from the database is stale (realtime may still be reconnecting).
 */
export function useOutboxSent(kind: OutboxItem['kind'], onSent: () => void): void {
  const count = useOutbox().waiting.filter((w) => w.kind === kind).length;
  const prev = useRef(count);
  const latest = useRef(onSent);
  latest.current = onSent;
  useEffect(() => {
    if (count < prev.current) latest.current();
    prev.current = count;
  }, [count]);
}

// ---------------------------------------------------------------------------------------------------------------------
// Sending.

/**
 * No signal, an expired session, a timeout, rate limit or server trouble: try again later. Anything else the server
 * answered (a check, RLS, a rule in an RPC) will not change by waiting: refused.
 */
function judge(status: number | undefined, refused: string): Outcome {
  if (!status) return RETRY_NET;
  if (status === 401 || status === 408 || status === 429 || status >= 500)
    return { retry: true, server: status >= 500 };
  return { refused };
}

async function sendDrink(i: DrinkItem): Promise<Outcome> {
  const { error, status } = await supabase
    .from('drinks')
    .insert({ id: i.id, kind: i.drink, user_id: i.userId, created_at: i.createdAt });
  // 409: an earlier attempt got through but its answer was lost.
  if (!error || status === 409) return { ok: true };
  return judge(status, `${i.what} loggen lukte niet.`);
}

async function sendVote(i: VoteItem): Promise<Outcome> {
  const { error, status } = await supabase
    .from('votes')
    .upsert(
      { poll_id: i.pollId, user_id: i.userId, option_id: i.optionId, updated_at: i.createdAt },
      { onConflict: 'poll_id,user_id' },
    );
  if (!error) return { ok: true };
  return judge(status, `Je stem op ${i.what} telde niet: de stemming was al besloten.`);
}

const photoPath = (i: PhotoItem) => `${i.userId}/${i.taskId}-${i.id}.${i.ext}`;

async function sendPhoto(i: PhotoItem): Promise<Outcome> {
  const path = photoPath(i);
  // An earlier attempt may have got through with its answer lost: then the submission is there already.
  const done = await supabase.from('crazy88_submissions').select('id').eq('photo_path', path).maybeSingle();
  if (done.status === 0) return RETRY_NET;
  if (done.data) return { ok: true };

  const up = await supabase.storage.from('crazy88').upload(path, i.photo, { contentType: i.photo.type });
  if (up.error) {
    const e = up.error as { status?: number; statusCode?: string };
    const status = e.status ?? (Number(e.statusCode) || undefined);
    // 409: the photo got there on an earlier attempt.
    if (status !== 409 && String(e.statusCode) !== '409') return judge(status, crazy88ErrorText(up.error.message));
  }
  const { error, status } = await supabase.rpc('crazy88_submit', {
    p_task: i.taskId,
    p_photo: path,
    p_note: i.note,
    p_people: i.people,
  });
  if (!error) return { ok: true };
  const outcome = judge(status, `${i.what}: ${crazy88ErrorText(error.message)}`);
  if ('refused' in outcome) await supabase.storage.from('crazy88').remove([path]);
  return outcome;
}

async function send(i: OutboxItem): Promise<Outcome> {
  try {
    if (i.kind === 'drink') return await sendDrink(i);
    if (i.kind === 'vote') return await sendVote(i);
    return await sendPhoto(i);
  } catch {
    return RETRY_NET;
  }
}

let flushing: Promise<void> | null = null;
/** Items whose refusal the caller shows itself (the one just tapped), so it does not also become a notice. */
const quiet = new Set<string>();
/** Outcomes of the last flush, for enqueue() to tell its caller what became of its item. */
const outcomes = new Map<string, Outcome>();

/** Sends what waits, oldest first; stops at the first item that has to wait, so the order holds. */
export function flushOutbox(): Promise<void> {
  // Cleared in .finally, which always runs after this assignment: clearing it inside the async body could run first
  // (a flush that returns at once, offline) and leave a settled promise here that every later call would get.
  flushing ??= runFlush().finally(() => {
    flushing = null;
  });
  return flushing;
}

async function runFlush(): Promise<void> {
  try {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    const items = await allItems();
    if (!items.length) return;
    // Also refreshes an expired session first, so the requests below do not bounce with a 401.
    const { data } = await supabase.auth.getSession();
    const me = data.session?.user.id;
    if (!me) return;
    for (const item of items) {
      if (item.userId !== me) {
        await store.remove(item.id); // the previous user of this phone, who signed out without signal
        continue;
      }
      const outcome = await send(item);
      if (quiet.has(item.id)) outcomes.set(item.id, outcome);
      if ('ok' in outcome) await store.remove(item.id);
      else if ('refused' in outcome) {
        await store.remove(item.id);
        if (!quiet.has(item.id)) addNotice(outcome.refused);
      } else {
        if (outcome.server && item.serverErrors + 1 >= MAX_SERVER_ERRORS) {
          await store.remove(item.id);
          addNotice(`${item.what} lukte niet: de server bleef fouten geven.`);
          continue;
        }
        if (outcome.server) await store.put({ ...item, serverErrors: item.serverErrors + 1 });
        break;
      }
    }
  } finally {
    await refresh();
  }
}

/**
 * Queues an action and tries to send it right away. 'sent': done. 'queued': no signal (or the server is having
 * trouble); it goes out later on its own. 'refused': the server said no; the message says why.
 */
export async function enqueue(item: NewItem, userId: string): Promise<SendResult> {
  const now = Date.now();
  lastOrder = Math.max(now, lastOrder + 1);
  const full = {
    ...item,
    id: crypto.randomUUID(),
    userId,
    createdAt: new Date(now).toISOString(),
    order: lastOrder,
    serverErrors: 0,
  };
  await store.put(full as OutboxItem).catch(async () => {
    store = memoryStore();
    await store.put(full as OutboxItem);
  });
  quiet.add(full.id);
  try {
    // A flush already under way may have started before this item was stored: then flush once more.
    await flushOutbox();
    if (!outcomes.has(full.id)) await flushOutbox();
  } finally {
    quiet.delete(full.id);
  }
  const outcome = outcomes.get(full.id);
  outcomes.delete(full.id);
  if (outcome && 'ok' in outcome) return { id: full.id, status: 'sent' };
  if (outcome && 'refused' in outcome) return { id: full.id, status: 'refused', message: outcome.refused };
  return { id: full.id, status: 'queued' };
}

/** Takes a waiting item back out (undo of a drink logged without signal). */
export async function cancelQueued(id: string): Promise<void> {
  await store.remove(id).catch(() => undefined);
  await refresh();
}

let started = false;
/** Starts the automatic retries: back online, back in the foreground, and every 30 s while something waits. */
export function startOutbox(): void {
  if (started || typeof window === 'undefined') return;
  started = true;
  window.addEventListener('online', () => void flushOutbox());
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void flushOutbox();
  });
  setInterval(() => {
    if (state.waiting.length) void flushOutbox();
  }, RETRY_MS);
  // Give the session a moment to load, then send what was left from last time.
  setTimeout(() => void flushOutbox(), 3_000);
  void refresh();
}

/** On sign-out: send what can still go (it is this user's), then forget the rest, so the next user starts clean. */
export async function clearOutbox(): Promise<void> {
  try {
    await flushOutbox();
  } finally {
    await store.clear().catch(() => undefined);
    state = { waiting: [], notices: [] };
    emit();
  }
}

/** For tests: a fresh in-memory queue. */
export function resetOutboxForTests(): void {
  store = memoryStore();
  state = { waiting: [], notices: [] };
  outcomes.clear();
  flushing = null;
}
