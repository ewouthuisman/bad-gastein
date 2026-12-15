// Runs an action after the person tapped ✅. Writes go through `asUser` (the caller's own JWT), so row level security
// decides exactly as in the app: votes only on open polls, only your own drinks, new polls only for admins.
// Only the server-only tables (reminders) and lookups use the service-role client.
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';
import type { Proposal } from './actions.ts';

export interface RunDeps {
  db: SupabaseClient;
  asUser: SupabaseClient;
  userId: string;
  myName: string;
  notify(userIds: string[] | 'all', payload: { title: string; body: string; url: string }): Promise<unknown>;
  ping(targetId: string): Promise<{ error?: string }>;
}

/** Thrown with a Dutch message the person sees on the card. */
export class ActionError extends Error {}

const check = (error: { message: string } | null, message: string) => {
  if (error) {
    console.warn('soipie action', error.message);
    throw new ActionError(message);
  }
};

/** Runs the action; returns a short Dutch result for the card. */
export async function runAction(p: Proposal, d: RunDeps): Promise<string> {
  switch (p.kind) {
    case 'poll': {
      let pollId = p.payload.pollId;
      if (!pollId) {
        const { data, error } = await d.asUser
          .from('polls')
          .insert({ day: p.payload.day, kind: p.payload.pollKind })
          .select('id')
          .single();
        check(error, 'De stemming aanmaken lukte niet. Alleen een admin kan nieuwe stemmingen maken.');
        pollId = (data as { id: string }).id;
        // Same as the Planning tab: a fresh poll gets its default options.
        await d.asUser.rpc('reset_poll', { p_poll: pollId });
      }
      for (const o of p.payload.add) {
        let placeId = o.placeId ?? null;
        if (!placeId && o.place) {
          const pl = o.place;
          if (pl.osmId) {
            const { data } = await d.db.from('places').select('id').eq('osm_id', pl.osmId).maybeSingle();
            placeId = (data as { id: string } | null)?.id ?? null;
          }
          if (!placeId) {
            const { data, error } = await d.asUser
              .from('places')
              .insert({
                name: pl.name,
                kind: pl.kind,
                lat: pl.lat ?? null,
                lng: pl.lng ?? null,
                osm_id: pl.osmId ?? null,
                website: pl.website ?? null,
                created_by: d.userId,
              })
              .select('id')
              .single();
            check(error, `'${pl.name}' toevoegen lukte niet.`);
            placeId = (data as { id: string }).id;
          }
        }
        const { error } = await d.asUser
          .from('poll_options')
          .insert({ poll_id: pollId, label: o.label, value: o.value ?? null, place_id: placeId, created_by: d.userId });
        check(error, 'Opties toevoegen lukte niet. Is de stemming misschien net besloten?');
      }
      const { data: others } = await d.db.from('profiles').select('id').neq('id', d.userId);
      const ids = ((others ?? []) as { id: string }[]).map((o) => o.id);
      const labels = p.payload.labels.length ? `: ${p.payload.labels.join(', ')}` : '';
      await d.notify(ids, {
        title: `🗳️ ${p.payload.title}`,
        body: `${d.myName} zette een stemming klaar${labels}. Stem!`,
        url: './#/planning',
      });
      return 'Staat klaar. Iedereen heeft een melding.';
    }
    case 'vote': {
      const { error } = await d.asUser.from('votes').upsert(
        {
          poll_id: p.payload.pollId,
          user_id: d.userId,
          option_id: p.payload.optionId,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'poll_id,user_id' },
      );
      check(error, 'Stemmen lukte niet. Is de stemming misschien al besloten?');
      return `Gestemd op '${p.payload.label}'.`;
    }
    case 'reminder': {
      const { error } = await d.db.from('reminders').insert({
        created_by: d.userId,
        recipients: p.payload.recipients,
        text: p.payload.text,
        due_at: p.payload.dueAt,
      });
      check(error, 'De herinnering opslaan lukte niet.');
      return 'Staat erin. Ik meld me op tijd.';
    }
    case 'ping': {
      const r = await d.ping(p.payload.targetId);
      if (r.error) throw new ActionError(r.error);
      return `${p.payload.name} heeft een melding.`;
    }
    case 'drink': {
      const rows = Array.from({ length: p.payload.count }, () => ({ kind: p.payload.drink, user_id: d.userId }));
      const { error } = await d.asUser.from('drinks').insert(rows);
      check(error, 'Loggen lukte niet.');
      return 'Gelogd. Proost!';
    }
    case 'place': {
      const { error } = await d.asUser
        .from('places')
        .insert({ name: p.payload.name, kind: p.payload.placeKind, website: p.payload.website, created_by: d.userId });
      check(error, 'De plek toevoegen lukte niet.');
      return 'Toegevoegd. Je kunt hem nu voorstellen in de Planning.';
    }
  }
}
