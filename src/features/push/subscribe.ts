import { supabase } from '../../lib/supabase';

export type PushResult = { ok: true } | { ok: false; reason: 'unsupported' | 'denied' | 'error' };

export function isStandalone(): boolean {
  return (
    window.matchMedia?.('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

export function platform(): 'ios' | 'android' | 'other' {
  const ua = navigator.userAgent;
  if (/iPhone|iPad|iPod/i.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return 'ios';
  if (/Android/i.test(ua)) return 'android';
  return 'other';
}

export function pushSupported(): boolean {
  return 'serviceWorker' in navigator && 'PushManager' in globalThis && 'Notification' in globalThis;
}

function base64UrlToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const padded = (b64 + '='.repeat((4 - (b64.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(padded);
  const bytes = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

/** Postgres "insufficient privilege": what RLS answers when the row belongs to another user. */
const RLS_REFUSED = '42501';

async function store(sub: PushSubscription): Promise<{ code?: string } | null> {
  const { endpoint, keys } = sub.toJSON();
  // A subscription without keys cannot be pushed to; storing it would only fail later in send-push.
  if (!endpoint || !keys?.p256dh || !keys?.auth) return { code: 'no-keys' };
  const { error } = await supabase
    .from('push_subscriptions')
    .upsert({ endpoint, p256dh: keys.p256dh, auth: keys.auth });
  return error;
}

/**
 * Asks for notification permission and stores this device's push subscription.
 * With `prompt: false` it never asks: it only refreshes the subscription when permission was already given
 * (run at every start, so a subscription lost or rotated by an app update is stored again).
 */
export async function subscribePush({ prompt = true }: { prompt?: boolean } = {}): Promise<PushResult> {
  if (!pushSupported()) return { ok: false, reason: 'unsupported' };
  try {
    const permission = prompt ? await Notification.requestPermission() : Notification.permission;
    if (permission !== 'granted') return { ok: false, reason: 'denied' };
    const reg = await navigator.serviceWorker.ready;
    const newSub = () =>
      reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: base64UrlToBytes(import.meta.env.VITE_VAPID_PUBLIC_KEY ?? ''),
      });
    const existing = await reg.pushManager.getSubscription();
    let error = await store(existing ?? (await newSub()));
    if (existing && error?.code === RLS_REFUSED) {
      // The endpoint is still stored on someone who used this phone before (signed out by an older version):
      // RLS refuses to move it. Drop it and store a fresh one; the old endpoint dies with it.
      await existing.unsubscribe();
      error = await store(await newSub());
    }
    return error ? { ok: false, reason: 'error' } : { ok: true };
  } catch {
    return { ok: false, reason: 'error' };
  }
}

/**
 * Removes this device's push subscription, both the row (while still signed in, as RLS only lets the owner
 * delete it) and the browser's subscription itself. Run before signing out: otherwise the row stays on the
 * previous user's name, the next user on this phone cannot claim the endpoint, and their notifications go to
 * the previous user. Unsubscribing in the browser also kills the old endpoint when the delete could not reach
 * the database (offline): the push service then answers "gone" and the next sign-in gets a fresh endpoint.
 * Best effort: never throws.
 */
export async function unsubscribePush(): Promise<void> {
  if (!pushSupported()) return;
  try {
    // getRegistration, not .ready: .ready never settles when no service worker is installed.
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = await reg?.pushManager.getSubscription();
    if (!sub) return;
    try {
      await supabase.from('push_subscriptions').delete().eq('endpoint', sub.endpoint);
    } finally {
      await sub.unsubscribe();
    }
  } catch {
    // Signing out must go on regardless.
  }
}
