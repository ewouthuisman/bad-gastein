// "Waar ben je?": asks another group member to open the app so their location refreshes.
import { adminClient, json } from '../_shared/supabase.ts';
import { serve, HttpError, requireUser, parseBody, field } from '../_shared/http.ts';
import { sendPing } from '../_shared/ping.ts';

serve(async (req) => {
  const sender = await requireUser(req);
  const { targetUserId } = await parseBody(req, { targetUserId: field.uuid });
  const result = await sendPing(adminClient(), sender, targetUserId);
  if (result.error) throw new HttpError(result.status ?? 400, result.error);
  return json(result);
});
