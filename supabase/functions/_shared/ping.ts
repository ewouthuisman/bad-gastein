// "Waar ben je?": asks another group member to open the app so their location refreshes. Used by ping-user and Soipie.
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';
import { sendPush } from './push.ts';

export const PING_COOLDOWN_MS = 5 * 60_000;

export async function sendPing(
  db: SupabaseClient,
  sender: string,
  target: string,
): Promise<{ error?: string; status?: number; sent?: number; failed?: number }> {
  if (!target || target === sender) return { error: 'invalid target', status: 400 };
  const since = new Date(Date.now() - PING_COOLDOWN_MS).toISOString();
  const { count } = await db
    .from('pings')
    .select('id', { count: 'exact', head: true })
    .eq('sender', sender)
    .eq('target', target)
    .gte('created_at', since);
  if ((count ?? 0) > 0) return { error: 'Je hebt het net al gevraagd. Even geduld.', status: 429 };

  const { data: me } = await db.from('profiles').select('display_name').eq('id', sender).single();
  await db.from('pings').insert({ sender, target });
  return await sendPush(db, [target], {
    title: '📍 Waar ben je?',
    body: `${me?.display_name ?? 'Iemand'} vraagt waar je bent. Tik om je locatie te delen.`,
    url: './#/kaart?share=1',
  });
}
