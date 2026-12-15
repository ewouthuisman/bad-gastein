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

/** Turns a database error into something to show; the RPC's own messages are in English. */
export function errorText(message: string | undefined): string {
  if (!message) return 'Dat lukte niet.';
  const already = message.match(/already done by (.+)/);
  if (already) return `Deze opdracht staat al op naam van ${already[1]}.`;
  const needs = message.match(/needs at least (\d+) people/);
  if (needs) return `Hier moeten minstens ${needs[1]} mensen aan meedoen.`;
  if (message.includes('solo task')) return 'Dit is een solo-opdracht: alleen jij.';
  if (/mime|size|exceeded/i.test(message)) return 'Die foto kan niet: te groot of geen afbeelding.';
  return 'Dat lukte niet. Heb je bereik?';
}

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
      tasks: (tasks as C88Task[]) ?? [],
      submissions: (submissions as Submission[]) ?? [],
      participants: (participants as C88Participant[]) ?? [],
      people: (people as Person[]) ?? [],
      mode: reviewMode((cfg as { value?: string } | null)?.value),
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

  const ranking: Standing[] = useMemo(
    () => standings(data.tasks, data.submissions, data.participants, data.people),
    [data],
  );

  /** Uploads the photo into the submitter's own folder, then submits; on failure the photo is removed again. */
  async function submit(userId: string, taskId: number, file: File, people: string[], note: string) {
    const photo = await compressPhoto(file);
    const path = `${userId}/${taskId}-${Date.now()}.${photo.ext}`;
    const up = await supabase.storage.from(BUCKET).upload(path, photo.blob, { contentType: photo.type });
    if (up.error) throw new Error(errorText(up.error.message));
    const { error } = await supabase.rpc('crazy88_submit', {
      p_task: taskId,
      p_photo: path,
      p_note: note,
      p_people: people,
    });
    if (error) {
      await supabase.storage.from(BUCKET).remove([path]);
      throw new Error(errorText(error.message));
    }
    await load();
  }

  async function review(id: string, status: 'approved' | 'rejected' | 'pending', note?: string) {
    const { error } = await supabase.rpc('crazy88_review', { p_id: id, p_status: status, p_note: note ?? null });
    await load();
    if (error) throw new Error(errorText(error.message));
  }

  async function withdraw(s: Submission) {
    const { error } = await supabase.from('crazy88_submissions').delete().eq('id', s.id);
    if (!error) await supabase.storage.from(BUCKET).remove([s.photo_path]);
    await load();
    if (error) throw new Error(errorText(error.message));
  }

  async function setMode(mode: ReviewMode) {
    const { error } = await supabase.from('app_config').update({ value: mode }).eq('key', 'crazy88_review');
    await load();
    if (error) throw new Error(errorText(error.message));
  }

  async function editTask(id: number, patch: Partial<Pick<C88Task, 'title' | 'points' | 'min_people'>>) {
    const { error } = await supabase.from('crazy88_tasks').update(patch).eq('id', id);
    await load();
    if (error) throw new Error(errorText(error.message));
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
