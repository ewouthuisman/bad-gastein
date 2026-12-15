// After the trip: every approved Crazy 88 photo in one folder, named after the task and who did it, with an
// index.html (standings + all photos) to open in a browser. Zip the folder and share it with the group.
// Needs the service-role key (Supabase → Project Settings → API), because the photos are only for signed-in members:
//   SUPABASE_URL=https://<project>.supabase.co SUPABASE_SERVICE_ROLE_KEY=… npx tsx scripts/export-crazy88-album.ts
// Options: --out <folder> (default album/, which git ignores), --all (also pending and rejected photos: a full copy
// of the bucket, for the backup). Photos already in the folder are not downloaded again. See docs/na-de-reis.md.
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createClient } from '@supabase/supabase-js';
import type { Database } from '../supabase/functions/_shared/db.ts';
import { albumHtml, albumPhotos } from './lib/album';

const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) {
  console.error('Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (Supabase → Project Settings → API).');
  process.exit(1);
}
const arg = (name: string) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const out = arg('--out') ?? 'album';
const all = process.argv.includes('--all');

const db = createClient<Database>(url, key, { auth: { persistSession: false } });
const must = <T>(r: { data: T | null; error: { message: string } | null }, what: string): T => {
  if (r.error || !r.data) throw new Error(`${what}: ${r.error?.message ?? 'no data'}`);
  return r.data;
};

const [tasks, submissions, participants, profiles] = await Promise.all([
  db
    .from('crazy88_tasks')
    .select('id, title, points, kind, min_people')
    .order('id')
    .then((r) => must(r, 'tasks')),
  db
    .from('crazy88_submissions')
    .select('id, task_id, submitted_by, status, created_at, photo_path, note')
    .then((r) => must(r, 'submissions')),
  db
    .from('crazy88_participants')
    .select('submission_id, user_id')
    .then((r) => must(r, 'participants')),
  db
    .from('profiles')
    .select('id, display_name')
    .then((r) => must(r, 'profiles')),
]);

const names = new Map(profiles.map((p) => [p.id, p.display_name]));
const photos = albumPhotos(tasks, submissions, participants, names, { all });
mkdirSync(out, { recursive: true });

let downloaded = 0;
const failed: string[] = [];
for (const p of photos) {
  const file = join(out, p.file);
  if (existsSync(file)) continue;
  const { data, error } = await db.storage.from('crazy88').download(p.submission.photo_path);
  if (error || !data) {
    failed.push(`${p.submission.photo_path}: ${error?.message ?? 'empty'}`);
    continue;
  }
  writeFileSync(file, Buffer.from(await data.arrayBuffer()));
  downloaded++;
  process.stdout.write(`\r${downloaded} foto's`);
}
writeFileSync(join(out, 'index.html'), albumHtml(photos, tasks, submissions, participants, profiles));
console.log(`\n${photos.length} foto's in ${out}/ (${downloaded} nieuw), plus index.html.`);
if (failed.length) {
  console.error(`${failed.length} niet gelukt:\n${failed.join('\n')}`);
  process.exit(1);
}
