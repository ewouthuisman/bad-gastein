import { beforeEach, describe, expect, it, vi } from 'vitest';

const order: string[] = [];
vi.mock('../../src/lib/supabase', () => ({
  supabase: { auth: { signOut: vi.fn(() => (order.push('signOut'), Promise.resolve({}))) } },
}));
vi.mock('../../src/features/push/subscribe', () => ({
  unsubscribePush: vi.fn(() => (order.push('push'), Promise.reject(new Error('offline')))),
}));
vi.mock('../../src/lib/errorLog', () => ({
  clearErrorQueue: vi.fn(() => (order.push('errors'), Promise.resolve())),
}));

import { signOut } from '../../src/auth/signOut';

describe('signOut', () => {
  beforeEach(() => {
    order.length = 0;
    localStorage.clear();
  });

  it('clears push, the bar visit and the error queue before signing out, even when a step fails', async () => {
    localStorage.setItem('active-bar-visit', '{"id":"v1"}');
    await signOut();
    expect(order).toEqual(['push', 'errors', 'signOut']);
    expect(localStorage.getItem('active-bar-visit')).toBeNull();
  });
});
