import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const upsert = vi.fn((_row: Record<string, unknown>): Promise<{ error: { code?: string } | null }> =>
  Promise.resolve({ error: null }),
);
const deleteEq = vi.fn((_col: string, _val: string) => Promise.resolve({ error: null }));
vi.mock('../../src/lib/supabase', () => ({
  supabase: { from: () => ({ upsert, delete: () => ({ eq: deleteEq }) }) },
}));

import { subscribePush, unsubscribePush } from '../../src/features/push/subscribe';

const g = globalThis as unknown as Record<string, unknown>;
const makeSub = (endpoint: string) => ({
  endpoint,
  unsubscribe: vi.fn(() => Promise.resolve(true)),
  toJSON: () => ({ endpoint, keys: { p256dh: 'P', auth: 'A' } }),
});
const subscription = makeSub('https://push.example/abc');

function installPushApis(permission: NotificationPermission, existing: ReturnType<typeof makeSub> | null = null) {
  g.PushManager = function PushManager() {};
  g.Notification = { requestPermission: vi.fn(() => Promise.resolve(permission)), permission: 'default' };
  const reg = {
    pushManager: {
      subscribe: vi.fn(() => Promise.resolve(subscription)),
      getSubscription: () => Promise.resolve(existing),
    },
  };
  Object.defineProperty(navigator, 'serviceWorker', {
    value: { ready: Promise.resolve(reg), getRegistration: () => Promise.resolve(reg) },
    configurable: true,
  });
  return reg;
}

describe('subscribePush', () => {
  beforeEach(() => {
    upsert.mockClear();
    deleteEq.mockClear();
  });
  afterEach(() => {
    delete g.PushManager;
    delete g.Notification;
    Reflect.deleteProperty(navigator, 'serviceWorker');
  });

  it('reports unsupported when Push or Notification is missing (iPhone not on home screen)', async () => {
    expect(await subscribePush()).toEqual({ ok: false, reason: 'unsupported' });
  });

  it('reports denied when the user refuses', async () => {
    installPushApis('denied');
    expect(await subscribePush()).toEqual({ ok: false, reason: 'denied' });
    expect(upsert).not.toHaveBeenCalled();
  });

  it('stores the subscription keys on success', async () => {
    installPushApis('granted');
    expect(await subscribePush()).toEqual({ ok: true });
    expect(upsert).toHaveBeenCalledWith({ endpoint: 'https://push.example/abc', p256dh: 'P', auth: 'A' });
  });

  it('refreshes silently without prompting when permission was given before', async () => {
    installPushApis('granted');
    (g.Notification as { permission: string }).permission = 'granted';
    expect(await subscribePush({ prompt: false })).toEqual({ ok: true });
    expect(
      (g.Notification as { requestPermission: ReturnType<typeof vi.fn> }).requestPermission,
    ).not.toHaveBeenCalled();
    expect(upsert).toHaveBeenCalled();
  });

  it('does nothing silently when permission was never given', async () => {
    installPushApis('granted');
    expect(await subscribePush({ prompt: false })).toEqual({ ok: false, reason: 'denied' });
    expect(upsert).not.toHaveBeenCalled();
  });

  it('replaces an endpoint still stored on a previous user of this phone', async () => {
    const old = makeSub('https://push.example/old');
    const reg = installPushApis('granted', old);
    upsert.mockResolvedValueOnce({ error: { code: '42501' } });
    expect(await subscribePush()).toEqual({ ok: true });
    expect(old.unsubscribe).toHaveBeenCalled();
    expect(reg.pushManager.subscribe).toHaveBeenCalled();
    expect(upsert).toHaveBeenLastCalledWith({ endpoint: 'https://push.example/abc', p256dh: 'P', auth: 'A' });
  });
});

describe('unsubscribePush', () => {
  beforeEach(() => deleteEq.mockClear());
  afterEach(() => {
    delete g.PushManager;
    delete g.Notification;
    Reflect.deleteProperty(navigator, 'serviceWorker');
  });

  it('deletes the stored row and unsubscribes the browser', async () => {
    const sub = makeSub('https://push.example/mine');
    installPushApis('granted', sub);
    await unsubscribePush();
    expect(deleteEq).toHaveBeenCalledWith('endpoint', 'https://push.example/mine');
    expect(sub.unsubscribe).toHaveBeenCalled();
  });

  it('still unsubscribes the browser when the delete fails (offline)', async () => {
    const sub = makeSub('https://push.example/mine');
    installPushApis('granted', sub);
    deleteEq.mockRejectedValueOnce(new Error('offline'));
    await expect(unsubscribePush()).resolves.toBeUndefined();
    expect(sub.unsubscribe).toHaveBeenCalled();
  });

  it('does nothing without a subscription', async () => {
    installPushApis('granted', null);
    await unsubscribePush();
    expect(deleteEq).not.toHaveBeenCalled();
  });
});
