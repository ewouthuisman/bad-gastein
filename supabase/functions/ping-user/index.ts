// "Waar ben je?": asks another group member to open the app so their location refreshes.
import { adminClient, callerId, corsHeaders, json } from '../_shared/supabase.ts';
import { sendPing } from '../_shared/ping.ts';

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  const sender = await callerId(req);
  if (!sender) return json({ error: 'unauthorized' }, 401);
  const { targetUserId } = (await req.json()) as { targetUserId?: string };
  const result = await sendPing(adminClient(), sender, targetUserId ?? '');
  if (result.error) return json({ error: result.error }, result.status ?? 400);
  return json(result);
});
