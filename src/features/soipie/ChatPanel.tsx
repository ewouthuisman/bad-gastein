import { useEffect, useRef, useState, type FormEvent } from 'react';
import { supabase } from '../../lib/supabase';
import { navHref, parseNav } from './navLink';
import { richText } from './richText';

export interface SoipieAction {
  id: string;
  kind: string;
  summary: string;
  status: 'pending' | 'running' | 'done' | 'cancelled' | 'failed' | 'expired';
  result: string | null;
}

interface Msg {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  action?: SoipieAction | null;
}

interface Quota {
  mine: { used: number; limit: number; left: number };
  group: { used: number; limit: number; left: number };
}

const SUGGESTIONS = [
  'Waar lunchen we morgen?',
  'Welke liften zijn dicht?',
  'Zet een stemming klaar voor avondeten morgen',
];

/** Turns a failed function call into the Dutch message the function sent back. */
async function errorMessage(error: { message: string; context?: unknown }): Promise<string> {
  const ctx = error.context;
  if (ctx instanceof Response) {
    try {
      const body = (await ctx.clone().json()) as { error?: string };
      if (body.error) return body.error;
    } catch {
      /* fall through */
    }
  }
  return 'Soipie reageert niet. Probeer het zo nog eens.';
}

export function ChatPanel() {
  const [messages, setMessages] = useState<Msg[]>([]);
  const [input, setInput] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [quota, setQuota] = useState<Quota | null>(null);
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => {
    void supabase
      .from('chat_messages')
      .select('id, role, content, created_at, action:soipie_actions(id, kind, summary, status, result)')
      .order('created_at', { ascending: false })
      .limit(30)
      .then(({ data }) => setMessages(((data as unknown as Msg[]) ?? []).reverse()));
  }, []);

  useEffect(() => {
    void Promise.resolve(supabase.functions.invoke('soipie', { body: { action: 'status' } }))
      .then((r) => setQuota((r?.data?.quota as Quota) ?? null))
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    end.current?.scrollIntoView?.({ block: 'end' });
  }, [messages, pending]);

  async function refreshQuota() {
    const { data } = await supabase.functions.invoke('soipie', { body: { action: 'status' } });
    if (data?.quota) setQuota(data.quota as Quota);
  }

  async function send(text: string) {
    const message = text.trim();
    if (!message || pending) return;
    setPending(true);
    setError(null);
    setInput('');
    setMessages((m) => [...m, { id: `local-${Date.now()}`, role: 'user', content: message }]);
    const { data, error: err } = await supabase.functions.invoke('soipie', { body: { message } });
    setPending(false);
    if (data?.quota) setQuota(data.quota as Quota);
    if (err || !data?.reply) {
      if (err) void refreshQuota();
      setError(err ? await errorMessage(err) : 'Soipie zegt niks. Verdacht.');
      return;
    }
    setMessages((m) => [
      ...m,
      {
        id: `reply-${Date.now()}`,
        role: 'assistant',
        content: data.reply as string,
        action: (data.action as SoipieAction) ?? null,
      },
    ]);
  }

  /** ✅ or ❌ on a card: the function runs (or drops) the action and sends the card back with its new status. */
  async function answer(action: SoipieAction, confirm: boolean) {
    const setAction = (a: SoipieAction) =>
      setMessages((all) => all.map((m) => (m.action?.id === a.id ? { ...m, action: a } : m)));
    setAction({ ...action, status: 'running' });
    const { data, error: err } = await supabase.functions.invoke('soipie', {
      body: { action: confirm ? 'confirm' : 'cancel', id: action.id },
    });
    if (err || !data?.action) {
      setAction(action);
      setError(err ? await errorMessage(err) : 'Soipie reageert niet. Probeer het zo nog eens.');
      return;
    }
    setError(null);
    setAction(data.action as SoipieAction);
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    void send(input);
  }

  return (
    <div className="card chat">
      <h2 style={{ marginTop: 0 }}>Vraag het Soipie</h2>
      <div className="chat-log">
        {messages.length === 0 && (
          <p className="muted">
            Soipie weet alles van de planning, het huis, de liften, het weer, de Crazy 88 en wie er het meest gesoipt
            is.
          </p>
        )}
        {messages.map((m) => {
          const { text, nav } = parseNav(m.content);
          return (
            <div key={m.id} className={`bubble ${m.role}`}>
              {m.role === 'assistant' ? richText(text) : text}
              {m.action && <ActionCard action={m.action} onAnswer={(ok) => void answer(m.action!, ok)} />}
              {nav && (
                <p style={{ margin: '8px 0 0' }}>
                  <a className="btn primary" href={navHref(nav)}>
                    🧭 Open route op de kaart
                  </a>
                </p>
              )}
            </div>
          );
        })}
        {pending && <div className="bubble assistant muted">Soipie denkt na…</div>}
        <div ref={end} />
      </div>
      {quota && (
        <p className="muted" data-testid="quota">
          Nog {quota.mine.left} van {quota.mine.limit} berichten vandaag voor jou · {quota.group.left} van{' '}
          {quota.group.limit} voor de groep
        </p>
      )}
      {error && <p className="error">{error}</p>}
      <div className="row suggestions">
        {SUGGESTIONS.map((s) => (
          <button key={s} type="button" className="chip" onClick={() => void send(s)} disabled={pending}>
            {s}
          </button>
        ))}
      </div>
      <form className="chat-form" onSubmit={submit}>
        <input
          aria-label="Bericht aan Soipie"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Vraag iets…"
          maxLength={1000}
        />
        <button type="submit" className="btn primary" disabled={pending || !input.trim()}>
          Verstuur
        </button>
      </form>
    </div>
  );
}

const STATUS: Record<Exclude<SoipieAction['status'], 'pending'>, string> = {
  running: '⏳ Bezig…',
  done: '✅ Gedaan',
  cancelled: '❌ Niet gedaan',
  failed: '⚠️ Mislukt',
  expired: '⌛ Verlopen',
};

/** What Soipie wants to do; nothing happens until ✅. */
export function ActionCard({ action, onAnswer }: { action: SoipieAction; onAnswer: (confirm: boolean) => void }) {
  return (
    <div className={`action-card ${action.status}`} role="group" aria-label="Voorstel van Soipie">
      <p style={{ margin: 0 }}>{action.summary}</p>
      {action.status === 'pending' ? (
        <div className="row" style={{ marginTop: 8, gap: 8 }}>
          <button type="button" className="btn small primary" onClick={() => onAnswer(true)}>
            ✅ Doen
          </button>
          <button type="button" className="btn small" onClick={() => onAnswer(false)}>
            ❌ Nee
          </button>
        </div>
      ) : (
        <p className="muted" style={{ margin: '6px 0 0' }}>
          {STATUS[action.status]}
          {action.result ? ` · ${action.result}` : ''}
        </p>
      )}
    </div>
  );
}
