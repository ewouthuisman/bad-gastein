import { describe, expect, it, vi } from 'vitest';
import { ActionError, runAction, type RunDeps } from '../../supabase/functions/_shared/actionRun.ts';
import type { Proposal } from '../../supabase/functions/_shared/actions.ts';

type Call = { client: string; table: string; op: string; row?: unknown };

/** Records every write; inserts get an id back, unless the table is listed in `deny` (as row level security would). */
function stub(name: string, calls: Call[], opts: { deny?: string[]; rows?: Record<string, unknown[]> } = {}) {
  return {
    from(table: string) {
      let op = 'select';
      let row: unknown;
      const q: Record<string, unknown> = {};
      for (const m of ['select', 'eq', 'neq', 'in']) q[m] = () => q;
      for (const m of ['insert', 'upsert', 'update']) {
        q[m] = (r: unknown) => {
          op = m;
          row = r;
          calls.push({ client: name, table, op, row: r });
          return q;
        };
      }
      const result = () => {
        if (op !== 'select' && opts.deny?.includes(table))
          return { data: null, error: { message: 'new row violates row-level security policy' } };
        if (op !== 'select') return { data: { id: `${table}-new` }, error: null };
        return { data: opts.rows?.[table] ?? null, error: null };
      };
      q.single = () => Promise.resolve(result());
      q.maybeSingle = () =>
        Promise.resolve({ ...result(), data: op === 'select' ? (opts.rows?.[table]?.[0] ?? null) : result().data });
      q.then = (resolve: (v: unknown) => void) =>
        resolve(op === 'select' ? { data: opts.rows?.[table] ?? [], error: null } : result());
      void row;
      return q;
    },
    rpc: (fn: string, args: unknown) => {
      calls.push({ client: name, table: fn, op: 'rpc', row: args });
      return Promise.resolve({ data: null, error: null });
    },
  };
}

function deps(
  calls: Call[],
  opts: { deny?: string[]; rows?: Record<string, unknown[]> } = {},
): RunDeps & { notify: ReturnType<typeof vi.fn> } {
  return {
    db: stub('admin', calls, { rows: opts.rows }) as never,
    asUser: stub('user', calls, opts) as never,
    userId: 'u1',
    myName: 'Anna',
    notify: vi.fn().mockResolvedValue({ sent: 2, failed: 0 }),
    ping: vi.fn().mockResolvedValue({}),
  };
}

const poll: Proposal = {
  kind: 'poll',
  summary: '…',
  payload: {
    pollId: 'p1',
    day: '2027-03-04',
    pollKind: 'dinner_place',
    title: 'Avondeten do 4 mrt',
    add: [
      { label: 'Wengeralm', placeId: 'pl-weng' },
      {
        label: 'Schweizerhaus',
        place: { name: 'Schweizerhaus', kind: 'dinner', osmId: 'node/4', lat: 47.1, lng: 13.1 },
      },
    ],
    labels: ['Wengeralm', 'Schweizerhaus'],
  },
};

describe('runAction', () => {
  it('poll: adds the options as the user, creates a missing map place, and tells everyone else', async () => {
    const calls: Call[] = [];
    const d = deps(calls, { rows: { profiles: [{ id: 'u2' }, { id: 'u3' }] } });
    const result = await runAction(poll, d);
    expect(result).toContain('Staat klaar');
    const writes = calls.filter((c) => c.op === 'insert');
    expect(writes.map((c) => `${c.client}:${c.table}`)).toEqual([
      'user:poll_options',
      'user:places',
      'user:poll_options',
    ]);
    expect(writes[1].row).toMatchObject({ name: 'Schweizerhaus', osm_id: 'node/4', created_by: 'u1' });
    expect(writes[2].row).toMatchObject({
      poll_id: 'p1',
      label: 'Schweizerhaus',
      place_id: 'places-new',
      created_by: 'u1',
    });
    expect(d.notify).toHaveBeenCalledWith(['u2', 'u3'], {
      title: '🗳️ Avondeten do 4 mrt',
      body: 'Anna zette een stemming klaar: Wengeralm, Schweizerhaus. Stem!',
      url: './#/planning',
    });
  });

  it('poll: a missing poll is created and filled with its defaults; refused when the database says no', async () => {
    const calls: Call[] = [];
    const missing = { ...poll, payload: { ...poll.payload, pollId: null, add: [] } } as Proposal;
    await runAction(missing, deps(calls));
    expect(calls.map((c) => `${c.op}:${c.table}`)).toEqual(['insert:polls', 'rpc:reset_poll']);
    await expect(runAction(missing, deps([], { deny: ['polls'] }))).rejects.toThrow(ActionError);
  });

  it('vote: upserts the vote as the user; a closed poll gives a readable error', async () => {
    const calls: Call[] = [];
    const vote: Proposal = {
      kind: 'vote',
      summary: '…',
      payload: { pollId: 'p1', optionId: 'o1', label: 'Wengeralm', title: 'Lunch do' },
    };
    expect(await runAction(vote, deps(calls))).toBe("Gestemd op 'Wengeralm'.");
    expect(calls[0]).toMatchObject({
      client: 'user',
      table: 'votes',
      op: 'upsert',
      row: { poll_id: 'p1', user_id: 'u1', option_id: 'o1' },
    });
    await expect(runAction(vote, deps([], { deny: ['votes'] }))).rejects.toThrow('al besloten');
  });

  it('reminder, drink, place and ping', async () => {
    const calls: Call[] = [];
    const d = deps(calls);
    await runAction(
      { kind: 'reminder', summary: '…', payload: { dueAt: '2027-03-04T15:00:00.000Z', text: 'Spa', recipients: null } },
      d,
    );
    await runAction({ kind: 'drink', summary: '…', payload: { drink: 'beer_05', count: 2 } }, d);
    await runAction(
      { kind: 'place', summary: '…', payload: { name: 'Fondue-Stube', placeKind: 'dinner', website: null } },
      d,
    );
    expect(calls.map((c) => `${c.client}:${c.table}`)).toEqual(['admin:reminders', 'user:drinks', 'user:places']);
    expect(calls[0].row).toEqual({
      created_by: 'u1',
      recipients: null,
      text: 'Spa',
      due_at: '2027-03-04T15:00:00.000Z',
    });
    expect(calls[1].row).toEqual([
      { kind: 'beer_05', user_id: 'u1' },
      { kind: 'beer_05', user_id: 'u1' },
    ]);

    expect(await runAction({ kind: 'ping', summary: '…', payload: { targetId: 'u2', name: 'Bram' } }, d)).toBe(
      'Bram heeft een melding.',
    );
    expect(d.ping).toHaveBeenCalledWith('u2');
    (d.ping as ReturnType<typeof vi.fn>).mockResolvedValue({ error: 'Je hebt het net al gevraagd. Even geduld.' });
    await expect(
      runAction({ kind: 'ping', summary: '…', payload: { targetId: 'u2', name: 'Bram' } }, d),
    ).rejects.toThrow('net al gevraagd');
  });
});
