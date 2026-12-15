import { useEffect, useState, type FormEvent } from 'react';
import type { C88Task, ReviewMode } from '../../../supabase/functions/_shared/crazy88.ts';
import { taskState } from '../../../supabase/functions/_shared/crazy88.ts';
import { SubmissionCard } from './SubmissionCard';
import { useOutbox } from '../../lib/outbox';
import { usePhotoUrls, type Person, type Submission, type useCrazy88 } from './useCrazy88';

type Crazy88 = ReturnType<typeof useCrazy88>;

const MODE_HINT: Record<ReviewMode, string> = {
  manual: 'Een admin keurt je foto goed; dan krijgt iedereen die meedeed de punten.',
  ai: 'De AI bekijkt je foto meteen. Twijfelt hij, dan kijkt een admin.',
  trust: 'Telt meteen. Een admin kan hem achteraf nog afkeuren.',
};

function SubmitForm({ task, c88, me, onDone }: { task: C88Task; c88: Crazy88; me: string; onDone: () => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [people, setPeople] = useState<Set<string>>(new Set([me]));
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const group = task.kind === 'group';

  useEffect(() => {
    if (!file) return setPreview(null);
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  // Who already has this task (approved or waiting) cannot be on it again.
  const taken = (p: Person) => taskState(task.id, p.id, c88.submissions, c88.participants) !== 'open';

  function toggle(id: string) {
    if (id === me) return;
    setPeople((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  const short = group && people.size < task.min_people;

  async function send(e: FormEvent) {
    e.preventDefault();
    if (!file || short) return;
    setBusy(true);
    setError(null);
    try {
      const r = await c88.submit(me, task, file, [...people], note);
      if (r.status === 'refused') setError(r.message);
      else onDone();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="c88-form" onSubmit={(e) => void send(e)}>
      <h3>Inleveren</h3>
      <label className="btn c88-file">
        {file ? '📷 Andere foto' : '📷 Foto maken of kiezen'}
        <input
          type="file"
          accept="image/*"
          className="visually-hidden"
          onChange={(e) => setFile(e.target.files?.[0] ?? null)}
        />
      </label>
      {preview && <img className="c88-preview" src={preview} alt="Gekozen foto" />}
      {group && (
        <fieldset className="c88-people-pick">
          <legend>
            Wie deden er mee? <span className="muted">(minstens {task.min_people})</span>
          </legend>
          <div className="row">
            {c88.people.map((p) => {
              const on = people.has(p.id);
              const blocked = p.id !== me && taken(p);
              return (
                <button
                  key={p.id}
                  type="button"
                  className={`chip person-chip c88-pick${on ? ' on' : ''}`}
                  style={{ borderColor: p.color }}
                  aria-pressed={on}
                  disabled={p.id === me || blocked}
                  title={blocked ? 'Heeft deze opdracht al' : undefined}
                  onClick={() => toggle(p.id)}
                >
                  {on ? '✓ ' : ''}
                  {p.display_name}
                </button>
              );
            })}
          </div>
        </fieldset>
      )}
      <label className="field">
        Toelichting (optioneel)
        <input value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} placeholder="Waar, hoe, waarom" />
      </label>
      <p className="muted small-print">{MODE_HINT[c88.mode]}</p>
      {error && <p className="error">{error}</p>}
      <button type="submit" className="btn primary" disabled={!file || short || busy}>
        {busy ? 'Uploaden…' : short ? `Nog ${task.min_people - people.size} mensen kiezen` : 'Inleveren'}
      </button>
    </form>
  );
}

function EditTask({ task, c88, onDone }: { task: C88Task; c88: Crazy88; onDone: () => void }) {
  const [title, setTitle] = useState(task.title);
  const [points, setPoints] = useState(String(task.points));
  const [min, setMin] = useState(String(task.min_people));
  const [error, setError] = useState<string | null>(null);
  async function save() {
    try {
      await c88.editTask(task.id, {
        title: title.trim(),
        points: Number(points),
        ...(task.kind === 'group' ? { min_people: Number(min) } : {}),
      });
      onDone();
    } catch (e) {
      setError((e as Error).message);
    }
  }
  return (
    <div className="c88-edit">
      <label className="field">
        Opdracht
        <input value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} />
      </label>
      <div className="row">
        <label className="field">
          Punten
          <input type="number" min={1} max={100} value={points} onChange={(e) => setPoints(e.target.value)} />
        </label>
        {task.kind === 'group' && (
          <label className="field">
            Minstens mensen
            <input type="number" min={2} max={20} value={min} onChange={(e) => setMin(e.target.value)} />
          </label>
        )}
      </div>
      {error && <p className="error">{error}</p>}
      <div className="row">
        <button type="button" className="btn small primary" onClick={() => void save()}>
          Opslaan
        </button>
        <button type="button" className="btn small" onClick={onDone}>
          Annuleren
        </button>
      </div>
    </div>
  );
}

export function TaskSheet({
  task,
  c88,
  me,
  isAdmin,
  onClose,
}: {
  task: C88Task;
  c88: Crazy88;
  me: string;
  isAdmin: boolean;
  onClose: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const subs: Submission[] = c88.submissions.filter((s) => s.task_id === task.id);
  const urls = usePhotoUrls(subs.map((s) => s.photo_path));
  const state = taskState(task.id, me, c88.submissions, c88.participants);
  const queued = useOutbox().waiting.some((w) => w.kind === 'crazy88' && w.taskId === task.id && w.userId === me);
  const byId = new Map(c88.people.map((p) => [p.id, p]));
  const peopleOf = (s: Submission) =>
    c88.participants
      .filter((p) => p.submission_id === s.id)
      .map((p) => byId.get(p.user_id))
      .filter((p): p is Person => !!p);

  return (
    <div className="card c88-sheet" role="dialog" aria-modal="true" aria-label={`Opdracht ${task.id}`}>
      <button type="button" className="sheet-close" aria-label="Sluiten" onClick={onClose}>
        ×
      </button>
      <p className="muted" style={{ margin: 0 }}>
        #{task.id} · {task.kind === 'group' ? `👥 Groep, minstens ${task.min_people} · ` : ''}
        {task.points} {task.points === 1 ? 'punt' : 'punten'}
      </p>
      {editing ? (
        <EditTask task={task} c88={c88} onDone={() => setEditing(false)} />
      ) : (
        <>
          <h2>{task.title}</h2>
          {isAdmin && (
            <button type="button" className="btn small" onClick={() => setEditing(true)}>
              Bewerken
            </button>
          )}
        </>
      )}
      {state === 'approved' && <p className="c88-state">✅ Gedaan! De punten staan op je naam.</p>}
      {state === 'pending' && <p className="c88-state">⏳ Je inzending wacht op beoordeling.</p>}
      {state === 'open' && queued && (
        <p className="c88-state">📶 Je foto staat klaar en gaat vanzelf mee zodra je weer bereik hebt.</p>
      )}
      {state === 'open' && !queued && <SubmitForm task={task} c88={c88} me={me} onDone={() => undefined} />}
      {subs.length > 0 && <h3>Inzendingen</h3>}
      {subs.map((s) => (
        <SubmissionCard
          key={s.id}
          s={s}
          task={task}
          people={peopleOf(s)}
          url={urls.get(s.photo_path)}
          me={me}
          isAdmin={isAdmin}
          onReview={(status, note) => c88.review(s.id, status, note)}
          onWithdraw={() => c88.withdraw(s)}
        />
      ))}
    </div>
  );
}
