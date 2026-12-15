import { describe, expect, it } from 'vitest';
import { albumHtml, albumPhotos, photoFileName } from '../../scripts/lib/album';
import type { C88Task } from '../../supabase/functions/_shared/crazy88.ts';

const TASKS: C88Task[] = [
  { id: 1, title: 'Selfie op de top', points: 2, kind: 'solo', min_people: 1 },
  { id: 12, title: 'Fondue / "kaas" <met> iedereen', points: 3, kind: 'group', min_people: 2 },
];
const sub = (id: string, task_id: number, status: 'approved' | 'pending' | 'rejected', created_at: string) => ({
  id,
  task_id,
  submitted_by: 'a',
  status,
  created_at,
  photo_path: `a/${task_id}-${id}.jpg`,
  note: null,
});
const SUBS = [
  sub('s3', 12, 'approved', '2027-03-02T12:00:00Z'),
  sub('s1', 1, 'approved', '2027-03-01T10:00:00Z'),
  sub('s2', 1, 'rejected', '2027-03-01T09:00:00Z'),
];
const PARTS = [
  { submission_id: 's1', user_id: 'a' },
  { submission_id: 's2', user_id: 'b' },
  { submission_id: 's3', user_id: 'b' },
  { submission_id: 's3', user_id: 'a' },
];
const NAMES = new Map([
  ['a', 'Anna'],
  ['b', 'Bram'],
]);

describe('Crazy 88 album', () => {
  it('names photos by task and people, safe for any file system', () => {
    const taken = new Set<string>();
    expect(photoFileName(TASKS[1], ['Anna', 'Bram'], 'x/y.JPG', taken)).toBe(
      '012 Fondue kaas met iedereen - Anna, Bram.jpg',
    );
    expect(photoFileName(TASKS[1], ['Anna', 'Bram'], 'x/z.jpg', taken)).toBe(
      '012 Fondue kaas met iedereen - Anna, Bram (2).jpg',
    );
  });

  it('takes the approved photos, in task order, with everyone on them', () => {
    const photos = albumPhotos(TASKS, SUBS, PARTS, NAMES);
    expect(photos.map((p) => [p.task.id, p.people])).toEqual([
      [1, ['Anna']],
      [12, ['Anna', 'Bram']],
    ]);
  });

  it('takes every photo with --all (the backup)', () => {
    expect(albumPhotos(TASKS, SUBS, PARTS, NAMES, { all: true })).toHaveLength(3);
  });

  it('writes a page with the standings and every photo, escaped', () => {
    const photos = albumPhotos(TASKS, SUBS, PARTS, NAMES);
    const people = [...NAMES].map(([id, display_name]) => ({ id, display_name }));
    const html = albumHtml(photos, TASKS, SUBS, PARTS, people);
    expect(html).toContain('<td>Anna</td><td>5</td>');
    expect(html).toContain('&quot;kaas&quot; &lt;met&gt;');
    expect(html).not.toContain('<met>');
    expect(html).toContain(`src="${encodeURI(photos[1].file)}"`);
  });
});
