import { supabase } from '../lib/supabase';
import { unsubscribePush } from '../features/push/subscribe';
import { clearActiveBarVisit } from '../features/soipen/useBarDwell';
import { clearErrorQueue } from '../lib/errorLog';
import { clearOutbox } from '../lib/outbox';

/**
 * Signs out and clears what belongs to this user on this device, so the next person who signs in on the
 * same phone starts clean: the push subscription (else notifications keep going to the previous user), the
 * bar visit in progress, the queued error reports and the outbox (sent first if there is signal). The cleanup runs while still signed in, because the
 * database only lets the owner delete their rows; it never blocks signing out.
 */
export async function signOut(): Promise<void> {
  await Promise.allSettled([unsubscribePush(), clearErrorQueue(), clearOutbox()]);
  clearActiveBarVisit();
  await supabase.auth.signOut();
}
