import { useCallback, useEffect, useMemo, useState } from 'react';
import { enqueue, useOutbox, useOutboxSent } from '../../lib/outbox';
import { useOnResume } from '../../lib/useOnResume';
import { supabase, uniqueChannel } from '../../lib/supabase';
import type { Poll, PollOption, Proposal } from './PollCard';
import type { TallyVote } from './tally';
import type { PlaceKind } from '../nav/types';

export interface PlanningData {
  polls: Poll[];
  options: PollOption[];
  votes: (TallyVote & { poll_id: string })[];
  names: Map<string, string>;
}

const PLACE_KIND: Record<string, PlaceKind> = {
  lunch_place: 'restaurant',
  apres_place: 'apres',
  dinner_place: 'dinner',
};

export function usePlanning(day: string) {
  const [data, setData] = useState<PlanningData>({ polls: [], options: [], votes: [], names: new Map() });
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const { data: polls } = await supabase.from('polls').select('id, day, kind, decided_option_id').eq('day', day);
    const ids = (polls ?? []).map((p) => p.id);
    const none = ['00000000-0000-0000-0000-000000000000'];
    const [{ data: options }, { data: votes }, { data: profiles }] = await Promise.all([
      supabase
        .from('poll_options')
        .select('id, poll_id, label, value, place_id, created_by')
        .in('poll_id', ids.length ? ids : none)
        .order('created_at'),
      supabase
        .from('votes')
        .select('poll_id, user_id, option_id')
        .in('poll_id', ids.length ? ids : none),
      supabase.from('profiles').select('id, display_name'),
    ]);
    setData({
      polls: polls ?? [],
      options: options ?? [],
      votes: votes ?? [],
      names: new Map((profiles ?? []).map((p) => [p.id, p.display_name])),
    });
  }, [day]);

  // Re-run (reload + resubscribe) when the app comes back to the foreground.
  const [resume, setResume] = useState(0);
  useOnResume(() => setResume((n) => n + 1));

  useEffect(() => {
    void load();
    const ch = uniqueChannel(`planning-${day}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'votes' }, () => void load())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'poll_options' }, () => void load())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'polls' }, () => void load())
      .subscribe();
    return () => void supabase.removeChannel(ch);
  }, [day, load, resume]);

  const run = async (p: PromiseLike<{ error: { message: string } | null }>) => {
    const { error: err } = await p;
    setError(err ? 'Dat lukte niet. Is de stemming misschien al besloten?' : null);
    await load();
  };

  // Through the outbox: without signal the vote waits on the phone (and shows as cast) until there is signal again.
  const vote = async (userId: string, pollId: string, optionId: string) => {
    const label = data.options.find((o) => o.id === optionId)?.label ?? 'je keuze';
    const r = await enqueue({ kind: 'vote', what: label, pollId, optionId }, userId);
    setError(r.status === 'refused' ? 'Dat lukte niet. Is de stemming misschien al besloten?' : null);
    if (r.status === 'sent') await load();
  };

  // Votes still waiting for signal count as cast on this phone, over what the database has.
  const waiting = useOutbox().waiting;
  const votes = useMemo(() => {
    const queued = waiting.flatMap((w) => (w.kind === 'vote' ? [w] : []));
    if (!queued.length) return data.votes;
    const mine = new Map(queued.map((q) => [`${q.pollId}|${q.userId}`, q]));
    return [
      ...data.votes.filter((v) => !mine.has(`${v.poll_id}|${v.user_id}`)),
      ...[...mine.values()].map((q) => ({ poll_id: q.pollId, user_id: q.userId, option_id: q.optionId })),
    ];
  }, [data.votes, waiting]);
  const votesWaiting = waiting.some((w) => w.kind === 'vote');
  // A vote that waited has just gone out: the database's version replaces the one shown from the queue.
  useOutboxSent('vote', () => void load());
  const decide = (pollId: string, optionId: string) =>
    run(supabase.rpc('decide_poll', { p_poll: pollId, p_option: optionId }));
  const removeOption = (optionId: string) => run(supabase.from('poll_options').delete().eq('id', optionId));
  const addPoll = async (day: string, kind: Poll['kind']) => {
    const { data: created } = await supabase.from('polls').insert({ day, kind }).select('id').single();
    // reset_poll fills a fresh poll with its default options.
    if (created) await supabase.rpc('reset_poll', { p_poll: created.id });
    await load();
  };
  const reset = (pollId: string) => run(supabase.rpc('reset_poll', { p_poll: pollId }));
  const undecide = (pollId: string) => run(supabase.rpc('undecide_poll', { p_poll: pollId }));

  async function propose(userId: string, poll: Poll, p: Proposal) {
    const kind = PLACE_KIND[poll.kind];
    let placeId: string | undefined;
    let label: string;
    if ('text' in p) {
      await run(
        supabase.from('poll_options').insert({ poll_id: poll.id, label: p.text, value: p.text, created_by: userId }),
      );
      return;
    }
    if ('place' in p) {
      label = p.place.name;
      placeId = p.place.dbId;
      if (!placeId && p.place.osmId) {
        const { data: existing } = await supabase.from('places').select('id').eq('osm_id', p.place.osmId).maybeSingle();
        placeId = existing?.id;
      }
      if (!placeId) {
        const { data: created } = await supabase
          .from('places')
          .insert({
            name: p.place.name,
            kind: p.place.kind,
            lat: p.place.lat,
            lng: p.place.lng,
            osm_id: p.place.osmId ?? null,
            website: p.place.website ?? null,
            created_by: userId,
          })
          .select('id')
          .single();
        placeId = created?.id;
      }
    } else {
      label = p.newName;
      const { data: created } = await supabase
        .from('places')
        .insert({ name: p.newName, kind, website: p.link || null, created_by: userId })
        .select('id')
        .single();
      placeId = created?.id;
    }
    await run(
      supabase.from('poll_options').insert({ poll_id: poll.id, label, place_id: placeId ?? null, created_by: userId }),
    );
  }

  return { ...data, votes, votesWaiting, error, addPoll, vote, decide, undecide, reset, propose, removeOption };
}
