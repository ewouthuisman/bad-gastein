// The Crazy 88 album after the trip: file names and a single index.html with the standings and every photo.
// Pure, so it is tested (tests/scripts/album.test.ts); scripts/export-crazy88-album.ts does the downloading.
import {
  standings,
  type C88Participant,
  type C88Submission,
  type C88Task,
} from '../../supabase/functions/_shared/crazy88.ts';

export interface AlbumPhoto {
  submission: C88Submission & { photo_path: string; note: string | null };
  task: C88Task;
  people: string[];
  /** File name inside the album folder. */
  file: string;
}

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** "012 Selfie op de top - Anna, Bram.jpg": sorts by task, readable in any photo app, safe on every file system. */
export function photoFileName(task: C88Task, people: string[], path: string, taken: Set<string>): string {
  const ext = (path.match(/\.([a-z0-9]+)$/i)?.[1] ?? 'jpg').toLowerCase();
  const clean = (s: string) =>
    s
      .normalize('NFC')
      .replace(/[\\/:*?"<>|]/g, '')
      .replace(/\p{Cc}/gu, '')
      .replace(/\s+/g, ' ')
      .trim();
  const base = clean(`${String(task.id).padStart(3, '0')} ${task.title.slice(0, 80)} - ${people.join(', ')}`).slice(
    0,
    150,
  );
  let name = `${base}.${ext}`;
  for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${base} (${n}).${ext}`;
  taken.add(name.toLowerCase());
  return name;
}

/** The photos to put in the album, in task order, each with the names of who was on it. */
export function albumPhotos(
  tasks: C88Task[],
  submissions: AlbumPhoto['submission'][],
  participants: C88Participant[],
  names: Map<string, string>,
  { all = false } = {},
): AlbumPhoto[] {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const taken = new Set<string>();
  return submissions
    .filter((s) => all || s.status === 'approved')
    .filter((s) => byId.has(s.task_id))
    .sort((a, b) => a.task_id - b.task_id || a.created_at.localeCompare(b.created_at))
    .map((s) => {
      const task = byId.get(s.task_id)!;
      const people = participants
        .filter((p) => p.submission_id === s.id)
        .map((p) => names.get(p.user_id) ?? '?')
        .sort((a, b) => a.localeCompare(b, 'nl'));
      return { submission: s, task, people, file: photoFileName(task, people, s.photo_path, taken) };
    });
}

/** One page to open in a browser or share: the final standings, then every photo with its task and who did it. */
export function albumHtml(
  photos: AlbumPhoto[],
  tasks: C88Task[],
  submissions: C88Submission[],
  participants: C88Participant[],
  people: { id: string; display_name: string }[],
): string {
  const ranking = standings(tasks, submissions, participants, people);
  const rows = ranking
    .map((r) => `<tr><td>${r.rank}</td><td>${esc(r.name)}</td><td>${r.points}</td><td>${r.tasks}</td></tr>`)
    .join('\n');
  const figures = photos
    .map((p) => {
      const status = p.submission.status === 'approved' ? '' : ` <em>(${esc(p.submission.status)})</em>`;
      const note = p.submission.note ? `<br><q>${esc(p.submission.note)}</q>` : '';
      return `<figure><img src="${encodeURI(p.file)}" loading="lazy" alt="${esc(p.task.title)}"><figcaption><b>#${p.task.id} ${esc(p.task.title)}</b> · ${p.task.points} pt${status}<br>${esc(p.people.join(', '))}${note}</figcaption></figure>`;
    })
    .join('\n');
  return `<!doctype html>
<html lang="nl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Crazy 88 · Bad Gastein 2027</title>
<style>
  body { font-family: system-ui, sans-serif; margin: 0 auto; max-width: 1100px; padding: 16px; background: #111; color: #eee; }
  table { border-collapse: collapse; margin-bottom: 24px; }
  td, th { padding: 4px 12px; text-align: left; border-bottom: 1px solid #333; }
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 16px; }
  figure { margin: 0; background: #1c1c1c; border-radius: 12px; overflow: hidden; }
  img { width: 100%; display: block; }
  figcaption { padding: 8px 10px; font-size: 14px; }
</style>
</head>
<body>
<h1>Crazy 88 · Bad Gastein 2027</h1>
<table>
<tr><th>#</th><th>Naam</th><th>Punten</th><th>Opdrachten</th></tr>
${rows}
</table>
<div class="grid">
${figures}
</div>
</body>
</html>
`;
}
