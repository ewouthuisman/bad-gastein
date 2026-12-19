import { describe, expect, it } from 'vitest';
import {
  aiDecision,
  parseVerdict,
  reviewMode,
  standings,
  taskState,
  verdictPrompt,
  type C88Submission,
  type C88Task,
} from '../../supabase/functions/_shared/crazy88.ts';
import { crazy88Text } from '../../supabase/functions/_shared/context.ts';

const TASKS: C88Task[] = [
  { id: 1, title: 'Selfie op de top', points: 2, kind: 'solo', min_people: 1 },
  { id: 51, title: 'Hele groep op een top', points: 8, kind: 'group', min_people: 3 },
  { id: 60, title: 'Samen koken', points: 5, kind: 'group', min_people: 2 },
];
const PEOPLE = [
  { id: 'a', display_name: 'Anna' },
  { id: 'b', display_name: 'Bram' },
  { id: 'c', display_name: 'Case' },
];
const sub = (id: string, task_id: number, status: C88Submission['status'], by = 'a'): C88Submission => ({
  id,
  task_id,
  submitted_by: by,
  status,
  created_at: `2027-03-01T10:0${id.length}:00Z`,
});

describe('standings', () => {
  it('gives everyone on an approved submission the points, and ranks equal points together', () => {
    const subs = [sub('s1', 1, 'approved'), sub('s2', 51, 'approved', 'b'), sub('s3', 60, 'pending')];
    const parts = [
      { submission_id: 's1', user_id: 'a' },
      { submission_id: 's2', user_id: 'a' },
      { submission_id: 's2', user_id: 'b' },
      { submission_id: 's2', user_id: 'c' },
      { submission_id: 's3', user_id: 'a' },
      { submission_id: 's3', user_id: 'b' },
    ];
    expect(standings(TASKS, subs, parts, PEOPLE)).toEqual([
      { id: 'a', name: 'Anna', points: 10, tasks: 2, rank: 1 },
      { id: 'b', name: 'Bram', points: 8, tasks: 1, rank: 2 },
      { id: 'c', name: 'Case', points: 8, tasks: 1, rank: 2 },
    ]);
  });

  it('counts a task once per person and ignores rejected submissions', () => {
    const subs = [sub('s1', 1, 'approved'), sub('s2', 1, 'approved'), sub('s3', 51, 'rejected')];
    const parts = [
      { submission_id: 's1', user_id: 'a' },
      { submission_id: 's2', user_id: 'a' },
      { submission_id: 's3', user_id: 'b' },
    ];
    const r = standings(TASKS, subs, parts, PEOPLE);
    expect(r[0]).toMatchObject({ id: 'a', points: 2, tasks: 1 });
    expect(r.slice(1).map((x) => [x.name, x.points, x.rank])).toEqual([
      ['Bram', 0, 2],
      ['Case', 0, 2],
    ]);
  });
});

describe('taskState', () => {
  it('is approved over pending over open, per person', () => {
    const subs = [sub('s1', 1, 'rejected'), sub('s2', 1, 'pending'), sub('s3', 51, 'approved')];
    const parts = [
      { submission_id: 's1', user_id: 'a' },
      { submission_id: 's2', user_id: 'b' },
      { submission_id: 's3', user_id: 'b' },
    ];
    expect(taskState(1, 'a', subs, parts)).toBe('open');
    expect(taskState(1, 'b', subs, parts)).toBe('pending');
    expect(taskState(51, 'b', subs, parts)).toBe('approved');
  });
});

describe('AI verdict', () => {
  it('reads the JSON, also inside other text, and clamps the confidence', () => {
    expect(
      parseVerdict('```json\n{"goedgekeurd": true, "zekerheid": 1.4, "uitleg": "Duidelijk de top."}\n```'),
    ).toEqual({
      approved: true,
      confidence: 1,
      reason: 'Duidelijk de top.',
    });
    expect(parseVerdict('geen idee')).toBeNull();
    expect(parseVerdict('{"zekerheid": 0.9}')).toBeNull();
  });

  it('approves a sure yes, rejects only a very sure no, and leaves doubt to an admin', () => {
    expect(aiDecision({ approved: true, confidence: 0.9, reason: '' })).toBe('approved');
    expect(aiDecision({ approved: true, confidence: 0.5, reason: '' })).toBeNull();
    expect(aiDecision({ approved: false, confidence: 1, reason: '' })).toBe('rejected');
    expect(aiDecision({ approved: false, confidence: 0.8, reason: '' })).toBeNull();
    expect(aiDecision(null)).toBeNull();
  });

  it('tells the model the task, the people and how many are needed', () => {
    const p = verdictPrompt(TASKS[1], ['Anna', 'Bram', 'Case'], 'Op de Stubnerkogel');
    expect(p).toContain('#51');
    expect(p).toContain('minstens 3 personen');
    expect(p).toContain('Anna, Bram, Case');
    expect(p).toContain('Op de Stubnerkogel');
  });

  it('falls back to manual review for an unknown mode', () => {
    expect(reviewMode('ai')).toBe('ai');
    expect(reviewMode('trust')).toBe('trust');
    expect(reviewMode(null)).toBe('manual');
    expect(reviewMode('iets')).toBe('manual');
  });
});

describe('Soipie context', () => {
  it('lists the standings, what waits and the latest approved tasks', () => {
    const subs = [sub('s1', 1, 'approved'), sub('s22', 60, 'pending')];
    const parts = [{ submission_id: 's1', user_id: 'a' }];
    const name = new Map(PEOPLE.map((p) => [p.id, p.display_name]));
    const text = crazy88Text(TASKS, subs, parts, PEOPLE, name);
    expect(text).toContain('1. Anna 2 pt (1 opdr.)');
    expect(text).toContain('1 inzending(en) wachten');
    expect(text).toContain('- #1 Selfie op de top: Anna');
    expect(crazy88Text([], [], [], PEOPLE, name)).toBe('Nog niet gestart.');
  });
});
