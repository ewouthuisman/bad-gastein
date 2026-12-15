// Internal endpoint: database triggers and scheduled jobs send notifications through here.
import { adminClient, json } from '../_shared/supabase.ts';
import { serve, HttpError, requireInternal, parseBody, field } from '../_shared/http.ts';
import { sendPush } from '../_shared/push.ts';

serve(async (req) => {
  await requireInternal(req);
  const { userIds, title, body, url } = await parseBody(req, {
    userIds: field.optional(field.either(field.oneOf(['all']), field.arrayOf(field.uuid, 100))),
    title: field.string(200),
    body: field.string(1000),
    url: field.optional(field.string(500)),
  });
  if (!title || !body) throw new HttpError(400, 'title and body required');
  const result = await sendPush(adminClient(), userIds ?? 'all', { title, body, url: url ?? './' });
  return json(result);
});
