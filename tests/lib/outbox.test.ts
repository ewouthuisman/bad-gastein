import { beforeEach, describe, expect, it, vi } from 'vitest';

// A Supabase that can lose signal: offline every request answers like supabase-js does without network (status 0).
const net = vi.hoisted(() => ({
  online: true,
  /** Per table or rpc: the status a request answers when online (default 201/200). */
  answer: {} as Record<string, number>,
  rows: { drinks: [] as unknown[], votes: [] as unknown[], crazy88_submissions: [] as { photo_path: string }[] },
  uploads: [] as string[],
  removed: [] as string[],
  rpcs: [] as unknown[],
}));

vi.mock('../../src/lib/supabase', () => {
  const reply = (key: string, ok: () => void) => {
    if (!net.online)
      return Promise.resolve({ data: null, error: { message: 'TypeError: Failed to fetch', code: '' }, status: 0 });
    const status = net.answer[key] ?? 201;
    if (status >= 300)
      return Promise.resolve({ data: null, error: { message: `refused ${key}`, code: 'P0001' }, status });
    ok();
    return Promise.resolve({ data: null, error: null, status });
  };
  return {
    supabase: {
      auth: { getSession: () => Promise.resolve({ data: { session: { user: { id: 'u1' } } } }) },
      from: (table: 'drinks' | 'votes') => ({
        insert: (row: unknown) => reply(table, () => net.rows[table].push(row)),
        upsert: (row: unknown) => reply(table, () => net.rows[table].push(row)),
        select: () => ({
          eq: (_col: string, value: string) => ({
            maybeSingle: () =>
              net.online
                ? Promise.resolve({
                    data: net.rows.crazy88_submissions.find((s) => s.photo_path === value) ?? null,
                    error: null,
                    status: 200,
                  })
                : Promise.resolve({ data: null, error: { message: 'offline' }, status: 0 }),
          }),
        }),
      }),
      rpc: (name: string, args: { p_photo: string }) =>
        reply(name, () => {
          net.rpcs.push(args);
          net.rows.crazy88_submissions.push({ photo_path: args.p_photo });
        }),
      storage: {
        from: () => ({
          upload: (path: string) =>
            net.online
              ? (net.uploads.push(path), Promise.resolve({ data: { path }, error: null }))
              : Promise.resolve({ data: null, error: { message: 'Failed to fetch' } }),
          remove: (paths: string[]) => (net.removed.push(...paths), Promise.resolve({ error: null })),
        }),
      },
    },
  };
});

import {
  clearOutbox,
  enqueue,
  flushOutbox,
  resetOutboxForTests,
  useOutbox,
  type OutboxState,
} from '../../src/lib/outbox';
import { renderHook } from '@testing-library/react';

const state = (): OutboxState => renderHook(() => useOutbox()).result.current;
const photo = () => new Blob(['jpeg'], { type: 'image/jpeg' });

beforeEach(() => {
  resetOutboxForTests();
  net.online = true;
  net.answer = {};
  net.rows = { drinks: [], votes: [], crazy88_submissions: [] };
  net.uploads = [];
  net.removed = [];
  net.rpcs = [];
});

describe('outbox', () => {
  it('sends at once with signal', async () => {
    const r = await enqueue({ kind: 'drink', what: 'Bier 0,5', drink: 'beer_05' }, 'u1');
    expect(r.status).toBe('sent');
    expect(net.rows.drinks).toEqual([expect.objectContaining({ id: r.id, kind: 'beer_05', user_id: 'u1' })]);
    expect(state().waiting).toEqual([]);
  });

  it('keeps it without signal, with the time it was done, and sends it when the signal is back', async () => {
    net.online = false;
    const r = await enqueue({ kind: 'drink', what: 'Shot', drink: 'shot' }, 'u1');
    expect(r.status).toBe('queued');
    expect(state().waiting).toHaveLength(1);
    const tappedAt = state().waiting[0].createdAt;

    net.online = true;
    await flushOutbox();
    expect(net.rows.drinks).toEqual([expect.objectContaining({ id: r.id, created_at: tappedAt })]);
    expect(state().waiting).toEqual([]);
  });

  it('still flushes after the phone said it was offline (navigator.onLine false)', async () => {
    const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    net.online = false;
    expect((await enqueue({ kind: 'drink', what: 'Shot', drink: 'shot' }, 'u1')).status).toBe('queued');
    onLine.mockReturnValue(true);
    net.online = true;
    await flushOutbox();
    expect(net.rows.drinks).toHaveLength(1);
    onLine.mockRestore();
  });

  it('sends in the order things were done, so the last vote wins', async () => {
    net.online = false;
    await enqueue({ kind: 'vote', what: 'Gamskar', pollId: 'p1', optionId: 'o1' }, 'u1');
    await enqueue({ kind: 'vote', what: 'Hamburger', pollId: 'p1', optionId: 'o2' }, 'u1');
    net.online = true;
    await flushOutbox();
    expect(net.rows.votes.map((v) => (v as { option_id: string }).option_id)).toEqual(['o1', 'o2']);
  });

  it('turns a refusal after waiting into a notice, and drops the item', async () => {
    net.online = false;
    await enqueue({ kind: 'vote', what: 'Gamskar', pollId: 'p1', optionId: 'o1' }, 'u1');
    net.online = true;
    net.answer.votes = 403; // decided meanwhile: RLS refuses
    await flushOutbox();
    expect(state().waiting).toEqual([]);
    expect(state().notices.map((n) => n.text)).toEqual(['Je stem op Gamskar telde niet: de stemming was al besloten.']);
  });

  it('tells the caller about a refusal right away, without a notice', async () => {
    net.answer.votes = 403;
    const r = await enqueue({ kind: 'vote', what: 'Gamskar', pollId: 'p1', optionId: 'o1' }, 'u1');
    expect(r.status).toBe('refused');
    expect(state().notices).toEqual([]);
  });

  it('keeps waiting through server trouble, and gives up after a few tries', async () => {
    net.answer.drinks = 503;
    const r = await enqueue({ kind: 'drink', what: 'Wijn', drink: 'wine' }, 'u1');
    expect(r.status).toBe('queued');
    for (let i = 0; i < 10; i++) await flushOutbox();
    expect(state().waiting).toEqual([]);
    expect(state().notices[0].text).toMatch(/Wijn lukte niet/);
  });

  it('counts a drink that got through on an earlier try (409) as sent', async () => {
    net.answer.drinks = 409;
    expect((await enqueue({ kind: 'drink', what: 'Wijn', drink: 'wine' }, 'u1')).status).toBe('sent');
  });

  it('hands in a Crazy 88 photo later: upload into the own folder, then submit', async () => {
    net.online = false;
    const r = await enqueue(
      { kind: 'crazy88', what: 'Crazy 88 #12', taskId: 12, people: ['u1'], note: '', photo: photo(), ext: 'jpg' },
      'u1',
    );
    expect(r.status).toBe('queued');
    expect(state().waiting[0]).not.toHaveProperty('photo');
    net.online = true;
    await flushOutbox();
    expect(net.uploads).toEqual([`u1/12-${r.id}.jpg`]);
    expect(net.rpcs).toEqual([expect.objectContaining({ p_task: 12, p_photo: `u1/12-${r.id}.jpg` })]);
  });

  it('does not submit a photo twice when the first answer was lost', async () => {
    net.online = false;
    const r = await enqueue(
      { kind: 'crazy88', what: 'Crazy 88 #3', taskId: 3, people: ['u1'], note: '', photo: photo(), ext: 'jpg' },
      'u1',
    );
    net.online = true;
    net.rows.crazy88_submissions.push({ photo_path: `u1/3-${r.id}.jpg` }); // it got there, the phone never heard
    await flushOutbox();
    expect(net.rpcs).toEqual([]);
    expect(state().waiting).toEqual([]);
  });

  it('removes the photo again when the submission is refused', async () => {
    net.online = false;
    const r = await enqueue(
      { kind: 'crazy88', what: 'Crazy 88 #5', taskId: 5, people: ['u1'], note: '', photo: photo(), ext: 'jpg' },
      'u1',
    );
    net.online = true;
    net.answer.crazy88_submit = 400;
    await flushOutbox();
    expect(net.removed).toEqual([`u1/5-${r.id}.jpg`]);
    expect(state().notices[0].text).toMatch(/^Crazy 88 #5: /);
  });

  it('drops what another user left on this phone', async () => {
    net.online = false;
    await enqueue({ kind: 'drink', what: 'Shot', drink: 'shot' }, 'someone-else');
    net.online = true;
    await flushOutbox();
    expect(net.rows.drinks).toEqual([]);
    expect(state().waiting).toEqual([]);
  });

  it('on sign-out sends what it can and forgets the rest', async () => {
    net.online = false;
    await enqueue({ kind: 'drink', what: 'Shot', drink: 'shot' }, 'u1');
    await clearOutbox();
    expect(state().waiting).toEqual([]);
    net.online = true;
    await flushOutbox();
    expect(net.rows.drinks).toEqual([]);
  });
});
