import { useState } from 'react';
import { useAuth } from '../auth/AuthProvider';
import { Overlay } from '../lib/Overlay';
import { Slicer } from '../lib/Slicer';
import { SwipePane } from '../lib/SwipePane';
import { useOutbox } from '../lib/outbox';
import { taskState, type C88Task, type ReviewMode } from '../../supabase/functions/_shared/crazy88.ts';
import { usePhotoUrls, useCrazy88, type Person, type Submission } from '../features/crazy88/useCrazy88';
import { SubmissionCard } from '../features/crazy88/SubmissionCard';
import { TaskSheet } from '../features/crazy88/TaskSheet';

type View = 'opdrachten' | 'klassement' | 'beoordelen';
type Filter = 'alles' | 'open';

/** The views you swipe between; Beoordelen (admins) sits apart, under its own bar. */
const VIEWS: { key: Exclude<View, 'beoordelen'>; label: string }[] = [
  { key: 'opdrachten', label: 'Opdrachten' },
  { key: 'klassement', label: 'Klassement' },
];

const MODES: { key: ReviewMode; label: string; hint: string }[] = [
  { key: 'manual', label: 'Handmatig', hint: 'Een admin keurt elke foto goed of af.' },
  {
    key: 'ai',
    label: 'AI',
    hint: 'Gemini bekijkt elke foto. Zeker van zijn zaak: goed- of afgekeurd (jullie kunnen dat terugdraaien). Twijfel: naar een admin.',
  },
  { key: 'trust', label: 'Vertrouwen', hint: 'Telt meteen; admins keuren achteraf af wat niet klopt.' },
];

const STATE_ICON = { approved: '✅', pending: '⏳', queued: '📶', open: '' } as const;

function Feed({
  subs,
  c88,
  me,
  isAdmin,
}: {
  subs: Submission[];
  c88: ReturnType<typeof useCrazy88>;
  me: string;
  isAdmin: boolean;
}) {
  const urls = usePhotoUrls(subs.map((s) => s.photo_path));
  const tasks = new Map(c88.tasks.map((t) => [t.id, t]));
  const byId = new Map(c88.people.map((p) => [p.id, p]));
  return (
    <>
      {subs.map((s) => (
        <SubmissionCard
          key={s.id}
          s={s}
          task={tasks.get(s.task_id)}
          people={c88.participants
            .filter((p) => p.submission_id === s.id)
            .map((p) => byId.get(p.user_id))
            .filter((p): p is Person => !!p)}
          url={urls.get(s.photo_path)}
          me={me}
          isAdmin={isAdmin}
          showTask
          onReview={(status, note) => c88.review(s.id, status, note)}
          onWithdraw={() => c88.withdraw(s)}
        />
      ))}
    </>
  );
}

export function Crazy88Tab() {
  const { session, isAdmin } = useAuth();
  const me = session?.user.id ?? '';
  const c88 = useCrazy88();
  const [view, setView] = useState<View>('opdrachten');
  const [filter, setFilter] = useState<Filter>('alles');
  const [open, setOpen] = useState<C88Task | null>(null);
  const [modeError, setModeError] = useState<string | null>(null);
  const [feedSize, setFeedSize] = useState(10);

  const mine = c88.ranking.find((r) => r.id === me);
  const pending = c88.submissions.filter((s) => s.status === 'pending');
  const approved = c88.submissions.filter((s) => s.status === 'approved');
  // Decided by the AI on its own (no admin on it): shown under Beoordelen, to overrule where it got it wrong.
  const byAi = c88.submissions.filter((s) => s.status !== 'pending' && !s.reviewed_by && !!s.ai_note);
  const [aiSize, setAiSize] = useState(10);
  // A photo waiting in the outbox (no signal) counts as handed in, so the task does not look open.
  const waiting = new Set(
    useOutbox().waiting.flatMap((w) => (w.kind === 'crazy88' && w.userId === me ? [w.taskId] : [])),
  );
  const state = (t: C88Task) => {
    const s = taskState(t.id, me, c88.submissions, c88.participants);
    return s === 'open' && waiting.has(t.id) ? 'queued' : s;
  };
  const shown = c88.tasks.filter((t) => filter === 'alles' || state(t) === 'open');
  // Keep the open sheet on the latest version of its task (an admin may just have edited it).
  const openTask = open ? (c88.tasks.find((t) => t.id === open.id) ?? open) : null;

  async function changeMode(m: ReviewMode) {
    setModeError(null);
    try {
      await c88.setMode(m);
    } catch (e) {
      setModeError((e as Error).message);
    }
  }

  return (
    <section className="page">
      <h1>Crazy 88</h1>
      <div className="card c88-me">
        {mine ? (
          <>
            <span className="c88-points">{mine.points}</span>
            <span>
              {mine.points === 1 ? 'punt' : 'punten'} · <strong>#{mine.rank}</strong> van {c88.ranking.length}
              <br />
              <span className="muted">
                {mine.tasks} van de {c88.tasks.length} opdrachten gedaan
              </span>
            </span>
          </>
        ) : (
          <span className="muted">{c88.loaded ? 'Doe een opdracht, maak een foto, scoor punten.' : 'Laden…'}</span>
        )}
      </div>

      <Slicer
        label="Crazy 88"
        items={VIEWS}
        value={view === 'beoordelen' ? null : view}
        onChange={setView}
        extra={
          view === 'opdrachten' && (
            <button
              type="button"
              className={`slicer-filter${filter === 'open' ? ' on' : ''}`}
              aria-label={`Filter: ${filter === 'open' ? 'nog te doen' : 'alles'}`}
              title="Alles of alleen wat nog te doen is"
              onClick={() => setFilter((f) => (f === 'alles' ? 'open' : 'alles'))}
            >
              <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true">
                <path d="M3 5h18l-7 8v6l-4-2v-4z" fill="currentColor" />
              </svg>
              {filter === 'open' ? 'Nog te doen' : 'Alles'}
            </button>
          )
        }
      />
      {isAdmin && (
        <button
          type="button"
          className={`review-bar${view === 'beoordelen' ? ' on' : ''}`}
          aria-pressed={view === 'beoordelen'}
          onClick={() => setView(view === 'beoordelen' ? 'opdrachten' : 'beoordelen')}
        >
          <span>⚖️ Beoordelen</span>
          {pending.length > 0 && <span className="badge">{pending.length}</span>}
        </button>
      )}

      <SwipePane
        index={view === 'beoordelen' ? null : VIEWS.findIndex((v) => v.key === view)}
        count={VIEWS.length}
        onIndex={(i) => setView(VIEWS[i].key)}
      >
        {view === 'opdrachten' && (
          <>
            <ul className="c88-list">
              {shown.map((t) => {
                const s = state(t);
                return (
                  <li key={t.id}>
                    <button type="button" className={`c88-task ${s}`} onClick={() => setOpen(t)}>
                      <span className="c88-num">{t.id}</span>
                      <span className="c88-title">
                        {t.title}
                        {t.kind === 'group' && <span className="muted">👥 min. {t.min_people}</span>}
                      </span>
                      <span className="c88-pts">
                        {STATE_ICON[s]} {t.points}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
            {c88.loaded && !shown.length && <p className="muted">Niets meer te doen hier. Respect.</p>}
          </>
        )}

        {view === 'klassement' && (
          <>
            <div className="card">
              <h2>Klassement</h2>
              <ol className="ranking c88-ranking">
                {c88.ranking.map((r) => (
                  <li key={r.id} className={r.id === me ? 'me' : ''}>
                    <span>
                      {r.rank === 1 && r.points > 0 ? '🏆 ' : ''}
                      {r.name}
                    </span>
                    <span className="muted">{r.tasks} gedaan</span>
                    <span className="score">{r.points}</span>
                  </li>
                ))}
              </ol>
            </div>
            <h2>Laatste foto’s</h2>
            {!approved.length && <p className="muted">Nog geen goedgekeurde foto’s.</p>}
            <Feed subs={approved.slice(0, feedSize)} c88={c88} me={me} isAdmin={isAdmin} />
            {approved.length > feedSize && (
              <button type="button" className="btn" onClick={() => setFeedSize((n) => n + 10)}>
                Meer foto’s
              </button>
            )}
          </>
        )}

        {view === 'beoordelen' && isAdmin && (
          <>
            <div className="card">
              <h2>Hoe beoordelen we?</h2>
              <div className="row c88-filters" role="radiogroup" aria-label="Beoordeling">
                {MODES.map((m) => (
                  <button
                    key={m.key}
                    type="button"
                    role="radio"
                    aria-checked={c88.mode === m.key}
                    className={`chip${c88.mode === m.key ? ' on' : ''}`}
                    onClick={() => void changeMode(m.key)}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
              <p className="muted">{MODES.find((m) => m.key === c88.mode)?.hint}</p>
              {modeError && <p className="error">{modeError}</p>}
            </div>
            {!pending.length && <p className="muted">Niets te beoordelen.</p>}
            <Feed subs={[...pending].reverse()} c88={c88} me={me} isAdmin={isAdmin} />
            {byAi.length > 0 && (
              <>
                <h2>Door de AI beslist</h2>
                <p className="muted">Klopt er een niet? Keur hem hier alsnog goed of af.</p>
                <Feed subs={byAi.slice(0, aiSize)} c88={c88} me={me} isAdmin={isAdmin} />
                {byAi.length > aiSize && (
                  <button type="button" className="btn" onClick={() => setAiSize((n) => n + 10)}>
                    Meer
                  </button>
                )}
              </>
            )}
          </>
        )}
      </SwipePane>

      {openTask && (
        <Overlay onClose={() => setOpen(null)}>
          <TaskSheet task={openTask} c88={c88} me={me} isAdmin={isAdmin} onClose={() => setOpen(null)} />
        </Overlay>
      )}
    </section>
  );
}
