// Crazy 88: the standings and the AI's verdict on a photo. Plain TypeScript: the app and the edge functions share it.

export type ReviewMode = 'manual' | 'ai' | 'trust';
export type SubmissionStatus = 'pending' | 'approved' | 'rejected';

export interface C88Task {
  id: number;
  title: string;
  points: number;
  kind: 'solo' | 'group';
  min_people: number;
}

export interface C88Submission {
  id: string;
  task_id: number;
  submitted_by: string;
  status: SubmissionStatus;
  created_at: string;
}

export interface C88Participant {
  submission_id: string;
  user_id: string;
}

export interface Standing {
  id: string;
  name: string;
  points: number;
  /** Approved tasks. */
  tasks: number;
  /** Rank, shared on equal points (1, 2, 2, 4). */
  rank: number;
}

export function reviewMode(value: string | null | undefined): ReviewMode {
  return value === 'ai' || value === 'trust' ? value : 'manual';
}

/**
 * Everyone on an approved submission gets the task's points, once per task. Everyone in `people` is listed, also with
 * 0 points; most points first, then most tasks, then by name.
 */
export function standings(
  tasks: C88Task[],
  submissions: C88Submission[],
  participants: C88Participant[],
  people: { id: string; display_name: string }[],
): Standing[] {
  const points = new Map(tasks.map((t) => [t.id, t.points]));
  const taskOf = new Map(submissions.filter((s) => s.status === 'approved').map((s) => [s.id, s.task_id]));
  const done = new Map<string, Set<number>>();
  for (const p of participants) {
    const task = taskOf.get(p.submission_id);
    if (task === undefined) continue;
    let set = done.get(p.user_id);
    if (!set) done.set(p.user_id, (set = new Set()));
    set.add(task);
  }
  const rows = people.map((p) => {
    const set = done.get(p.id) ?? new Set<number>();
    return {
      id: p.id,
      name: p.display_name,
      points: [...set].reduce((sum, t) => sum + (points.get(t) ?? 0), 0),
      tasks: set.size,
      rank: 0,
    };
  });
  rows.sort((a, b) => b.points - a.points || b.tasks - a.tasks || a.name.localeCompare(b.name, 'nl'));
  rows.forEach((r, i) => (r.rank = i > 0 && rows[i - 1].points === r.points ? rows[i - 1].rank : i + 1));
  return rows;
}

/** How one person stands on one task: done (approved), waiting for a verdict, or open (nothing, or only rejected). */
export function taskState(
  taskId: number,
  userId: string,
  submissions: C88Submission[],
  participants: C88Participant[],
): 'approved' | 'pending' | 'open' {
  const mine = new Set(participants.filter((p) => p.user_id === userId).map((p) => p.submission_id));
  const states = submissions.filter((s) => s.task_id === taskId && mine.has(s.id)).map((s) => s.status);
  if (states.includes('approved')) return 'approved';
  if (states.includes('pending')) return 'pending';
  return 'open';
}

export interface Verdict {
  approved: boolean;
  confidence: number;
  reason: string;
}

/** The AI approves on its own when it says yes and is at least this sure. */
export const AI_MIN_CONFIDENCE = 0.7;
/** The AI rejects on its own only when it says no and is at least this sure; a wrong no stings more. */
export const AI_REJECT_CONFIDENCE = 0.85;

export function verdictPrompt(task: C88Task, people: string[], note: string | null): string {
  return [
    'Je beoordeelt een foto voor de Crazy 88, een fotospel van een skigrage Nederlandse vriendengroep op wintersport, met flink wat après-ski, in Bad Gastein (Oostenrijk).',
    `Opdracht #${task.id} (${task.kind === 'group' ? `groepsopdracht, minstens ${task.min_people} personen` : 'solo-opdracht'}): ${task.title}`,
    `Volgens de inzender doen mee: ${people.join(', ')}.`,
    note ? `Toelichting van de inzender: ${note}` : '',
    'Keur goed als de foto aannemelijk laat zien dat de opdracht is uitgevoerd. Wees ruimhartig over details die je op een foto niet kunt zien (hoogte, tijdstip, wie wie is), maar streng als de foto er niets mee te maken heeft, een screenshot of stockfoto lijkt, of bij een groepsopdracht duidelijk te weinig mensen toont.',
    'Antwoord alleen met JSON: {"goedgekeurd": true of false, "zekerheid": getal van 0 tot 1, "uitleg": "één korte, droge zin in het Nederlands"}',
  ]
    .filter(Boolean)
    .join('\n');
}

/** Reads the model's answer; null when it is not the JSON asked for. */
export function parseVerdict(text: string): Verdict | null {
  const match = text.match(/\{[\s\S]*\}/);
  if (!match) return null;
  try {
    const v = JSON.parse(match[0]) as Record<string, unknown>;
    if (typeof v.goedgekeurd !== 'boolean') return null;
    const confidence = typeof v.zekerheid === 'number' ? Math.min(1, Math.max(0, v.zekerheid)) : 0;
    const reason = typeof v.uitleg === 'string' ? v.uitleg.trim().slice(0, 280) : '';
    return { approved: v.goedgekeurd, confidence, reason };
  } catch {
    return null;
  }
}

/**
 * What the AI decides on its own: approve a sure yes, reject a sure no. Null (doubt, or no verdict): an admin decides.
 * Either way an admin can overrule it afterwards.
 */
export function aiDecision(v: Verdict | null): 'approved' | 'rejected' | null {
  if (!v) return null;
  if (v.approved && v.confidence >= AI_MIN_CONFIDENCE) return 'approved';
  if (!v.approved && v.confidence >= AI_REJECT_CONFIDENCE) return 'rejected';
  return null;
}
