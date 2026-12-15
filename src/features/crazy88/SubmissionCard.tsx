import { useState } from 'react';
import type { C88Task } from '../../../supabase/functions/_shared/crazy88.ts';
import type { Person, Submission } from './useCrazy88';

const STATUS: Record<Submission['status'], string> = {
  pending: '⏳ Wacht op beoordeling',
  approved: '✅ Goedgekeurd',
  rejected: '❌ Afgekeurd',
};

function when(iso: string): string {
  return new Date(iso).toLocaleString('nl-NL', {
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Europe/Vienna',
  });
}

export function SubmissionCard({
  s,
  task,
  people,
  url,
  me,
  isAdmin,
  showTask,
  onReview,
  onWithdraw,
}: {
  s: Submission;
  task: C88Task | undefined;
  /** Who took part. */
  people: Person[];
  url: string | undefined;
  me: string;
  isAdmin: boolean;
  showTask?: boolean;
  onReview: (status: 'approved' | 'rejected' | 'pending', note?: string) => Promise<void>;
  onWithdraw: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState('');

  async function act(fn: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <article className={`c88-sub ${s.status}`} aria-label={`Inzending ${task ? `#${task.id}` : ''}`}>
      {url ? (
        <a href={url} target="_blank" rel="noreferrer">
          <img src={url} alt={task ? `Foto bij ${task.title}` : 'Foto'} loading="lazy" />
        </a>
      ) : (
        <div className="c88-photo-loading muted">Foto laden…</div>
      )}
      <div className="c88-sub-body">
        {showTask && task && (
          <p className="c88-sub-task">
            <strong>#{task.id}</strong> {task.title} <span className="muted">· {task.points} pt</span>
          </p>
        )}
        <p className="c88-people">
          {people.map((p) => (
            <span key={p.id} className="chip person-chip" style={{ borderColor: p.color }}>
              {p.display_name}
            </span>
          ))}
        </p>
        {s.note && <p className="c88-note">“{s.note}”</p>}
        <p className="muted small-print">
          {STATUS[s.status]} · {when(s.created_at)}
        </p>
        {s.ai_note && <p className="muted small-print">🤖 {s.ai_note}</p>}
        {s.review_note && <p className="muted small-print">💬 {s.review_note}</p>}
        {error && <p className="error">{error}</p>}
        {rejecting ? (
          <div className="field">
            <label className="field">
              Waarom afgekeurd? (optioneel)
              <input value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} />
            </label>
            <div className="row">
              <button
                type="button"
                className="btn small"
                disabled={busy}
                onClick={() => void act(() => onReview('rejected', reason)).then(() => setRejecting(false))}
              >
                Afkeuren
              </button>
              <button type="button" className="btn small" onClick={() => setRejecting(false)}>
                Annuleren
              </button>
            </div>
          </div>
        ) : (
          <div className="row">
            {isAdmin && s.status !== 'approved' && (
              <button
                type="button"
                className="btn small primary"
                disabled={busy}
                onClick={() => void act(() => onReview('approved'))}
              >
                Goedkeuren
              </button>
            )}
            {isAdmin && s.status !== 'rejected' && (
              <button type="button" className="btn small" disabled={busy} onClick={() => setRejecting(true)}>
                Afkeuren
              </button>
            )}
            {(isAdmin || s.submitted_by === me) && s.status !== 'approved' && (
              <button
                type="button"
                className="btn small"
                disabled={busy}
                onClick={() => {
                  if (window.confirm('Deze inzending en de foto weghalen?')) void act(onWithdraw);
                }}
              >
                Weghalen
              </button>
            )}
          </div>
        )}
      </div>
    </article>
  );
}
