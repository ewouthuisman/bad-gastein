import { useCallback, useEffect, useMemo, useState } from 'react';
import { useOnResume } from '../../lib/useOnResume';
import { supabase, uniqueChannel } from '../../lib/supabase';
import {
  reviewMode,
  standings,
  type C88Participant,
  type C88Submission,
  type C88Task,
  type ReviewMode,
  type Standing,
} from '../../../supabase/functions/_shared/crazy88.ts';
import { compressPhoto } from './photo';
import { crazy88ErrorText } from './errorText';
import { enqueue, useOutboxSent, type SendResult } from '../../lib/outbox';

export interface Submission extends C88Submission {
  photo_path: string;
  note: string | null;
  review_note: string | null;
  reviewed_by: string | null;
  ai_note: string | null;
}

export interface Person {
  id: string;
  display_name: string;
  color: string;
}

export interface Crazy88Data {
  tasks: C88Task[];
  submissions: Submission[];
  participants: C88Participant[];
  people: Person[];
  mode: ReviewMode;
  loaded: boolean;
}

const BUCKET = 'crazy88';
const EMPTY: Crazy88Data = { tasks: [], submissions: [], participants: [], people: [], mode: 'manual', loaded: false };

export function useCrazy88() {
  const [data, setData] = useState<Crazy88Data>(EMPTY);

  const load = useCallback(async () => {
    const [{ data: tasks }, { data: submissions }, { data: participants }, { data: people }, { data: cfg }] =
      await Promise.all([
        supabase.from('crazy88_tasks').select('id, title, points, kind, min_people').order('id'),
        supabase
          .from('crazy88_submissions')
          .select('id, task_id, submitted_by, photo_path, note, status, review_note, reviewed_by, ai_note, created_at')
          .order('created_at', { ascending: false }),
        supabase.from('crazy88_participants').select('submission_id, user_id'),
        supabase.from('profiles').select('id, display_name, color').order('display_name'),
        supabase.from('app_config').select('value').eq('key', 'crazy88_review').maybeSingle(),
      ]);
    setData({
      tasks: tasks ?? [],
      submissions: submissions ?? [],
      participants: participants ?? [],
      people: people ?? [],
      mode: reviewMode(cfg?.value),
      loaded: true,
    });
  }, []);

  const [resume, setResume] = useState(0);
  useOnResume(() => setResume((n) => n + 1));

  useEffect(() => {
    void load();
    const ch = uniqueChannel('crazy88')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'crazy88_submissions' }, () => void load())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'crazy88_participants' }, () => void load())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'crazy88_tasks' }, () => void load())
      .subscribe();
    return () => void supabase.removeChannel(ch);
  }, [load, resume]);

  useOutboxSent('crazy88', () => void load());

  const ranking: Standing[] = useMemo(
    () => standings(data.tasks, data.submissions, data.participants, data.people),
    [data],
  );

  /**
   * Hands the submission to the outbox: sent at once with signal, else it waits there (photo and all) and goes out
   * when the phone is back online. The outbox uploads into the submitter's own folder, then submits; a refusal
   * removes the photo again.
   */
  async function submit(
    userId: string,
    task: C88Task,
    file: File,
    people: string[],
    note: string,
  ): Promise<SendResult> {
    const photo = await compressPhoto(file);
    const result = await enqueue(
      {
        kind: 'crazy88',
        what: `Crazy 88 #${task.id}`,
        taskId: task.id,
        people,
        note,
        photo: photo.blob,
        ext: photo.ext,
      },
      userId,
    );
    if (result.status === 'sent') await load();
    return result;
  }

  async function review(id: string, status: 'approved' | 'rejected' | 'pending', note?: string) {
    const { error } = await supabase.rpc('crazy88_review', { p_id: id, p_status: status, p_note: note });
    await load();
    if (error) throw new Error(crazy88ErrorText(error.message));
  }

  async function withdraw(s: Submission) {
    const { error } = await supabase.from('crazy88_submissions').delete().eq('id', s.id);
    if (!error) await supabase.storage.from(BUCKET).remove([s.photo_path]);
    await load();
    if (error) throw new Error(crazy88ErrorText(error.message));
  }

  async function setMode(mode: ReviewMode) {
    const { error } = await supabase.from('app_config').update({ value: mode }).eq('key', 'crazy88_review');
    await load();
    if (error) throw new Error(crazy88ErrorText(error.message));
  }

  async function editTask(id: number, patch: Partial<Pick<C88Task, 'title' | 'points' | 'min_people'>>) {
    const { error } = await supabase.from('crazy88_tasks').update(patch).eq('id', id);
    await load();
    if (error) throw new Error(crazy88ErrorText(error.message));
  }

  return { ...data, ranking, submit, review, withdraw, setMode, editTask };
}

// Signed links to the photos, an hour valid; asked for in one go and remembered.
const urlCache = new Map<string, { url: string; until: number }>();

export function usePhotoUrls(paths: string[]): Map<string, string> {
  const key = paths.join('|');
  const [urls, setUrls] = useState<Map<string, string>>(() => fromCache(paths));
  useEffect(() => {
    const list = key ? key.split('|') : [];
    const missing = list.filter((p) => (urlCache.get(p)?.until ?? 0) < Date.now() + 60_000);
    setUrls(fromCache(list));
    if (!missing.length) return;
    let alive = true;
    void supabase.storage
      .from(BUCKET)
      .createSignedUrls(missing, 3600)
      .then(({ data }) => {
        for (const d of data ?? []) {
          if (d.path && d.signedUrl) urlCache.set(d.path, { url: d.signedUrl, until: Date.now() + 3_500_000 });
        }
        if (alive) setUrls(fromCache(list));
      });
    return () => {
      alive = false;
    };
  }, [key]);
  return urls;
}

function fromCache(paths: string[]): Map<string, string> {
  return new Map(paths.flatMap((p) => (urlCache.has(p) ? [[p, urlCache.get(p)!.url] as [string, string]] : [])));
}
