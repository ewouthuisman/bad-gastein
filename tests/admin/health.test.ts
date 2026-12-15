import { describe, expect, it } from 'vitest';
import {
  alertFor,
  checkClientErrors,
  checkHttp,
  checkJobs,
  checkLifts,
  checkPush,
  checkReminders,
  checkSettings,
  checkSoipie,
  EXPECTED_JOBS,
  type JobInfo,
  type Snapshot,
} from '../../supabase/functions/_shared/health';

const now = new Date('2027-03-01T10:00:00Z');
const URL_ = 'https://abc.supabase.co';
const snap = (over: Partial<Snapshot> = {}): Snapshot => ({
  functions_url: `${URL_}/functions/v1`,
  hook_secret: 's3cret',
  jobs: [],
  http: [],
  ...over,
});
const job = (name: string, over: Partial<JobInfo> = {}): JobInfo => ({
  name,
  active: true,
  last_status: 'succeeded',
  last_run: '2027-03-01T09:50:00Z',
  failed_24h: 0,
  ...over,
});

describe('healthcheck verdicts', () => {
  it('fails loudly when private.settings is empty (the silent failure from the README)', () => {
    const c = checkSettings(snap({ functions_url: null, hook_secret: null }), URL_, null);
    expect(c.level).toBe('fail');
    expect(c.detail).toContain('functions_url ontbreekt');
    expect(c.detail).toContain('hook_secret ontbreekt');
  });

  it('catches a hook secret that differs from the function secret, and a wrong functions url', () => {
    expect(checkSettings(snap(), URL_, 'other').level).toBe('fail');
    expect(checkSettings(snap({ functions_url: 'https://old.supabase.co/functions/v1' }), URL_, null).level).toBe(
      'fail',
    );
    expect(checkSettings(snap(), URL_, 's3cret').level).toBe('ok');
  });

  it('checks every cron job: present, active, recent, not failing', () => {
    expect(
      checkJobs(
        EXPECTED_JOBS.map((n) => job(n)),
        now,
      ).level,
    ).toBe('ok');
    const bad = checkJobs(
      [
        job('vote-reminder', { active: false }),
        job('lift-status', { failed_24h: 3, last_status: 'failed' }),
        job('soipen-comment', { last_run: '2027-02-28T10:00:00Z' }),
      ],
      now,
    );
    expect(bad.level).toBe('fail');
    expect(bad.detail).toContain('vote-reminder staat uit');
    expect(bad.detail).toContain('lift-status faalde 3×');
    expect(bad.detail).toContain('soipen-comment draaide het afgelopen uur niet');
    expect(bad.detail).toContain('send-reminders bestaat niet');
  });

  it('treats refused function calls as broken, timeouts as normal', () => {
    expect(
      checkHttp([
        { status: '200', count: 50 },
        { status: 'timeout', count: 4 },
      ]).level,
    ).toBe('ok');
    expect(checkHttp([{ status: '403', count: 2 }]).level).toBe('fail');
    expect(checkHttp([{ status: '404', count: 1 }]).level).toBe('fail');
    expect(checkHttp([{ status: '502', count: 5 }]).level).toBe('warn');
  });

  it('wants fresh lift data during lift hours and notices when gastein.com changes', () => {
    expect(checkLifts('2027-03-01T09:40:00Z', true, false, 80, null, now).level).toBe('ok');
    expect(checkLifts('2027-03-01T08:00:00Z', true, false, 80, null, now).level).toBe('fail');
    expect(checkLifts('2027-03-01T08:00:00Z', false, false, 80, null, now).level).toBe('ok');
    expect(checkLifts('2027-03-01T09:40:00Z', true, false, 0, null, now).detail).toContain('pagina veranderd');
    expect(checkLifts(null, true, true, null, null, now).level).toBe('ok');
  });

  it('push, reminders, Soipie and app errors', () => {
    expect(checkPush(false, 'ontbreken', 5, 1).level).toBe('fail');
    expect(checkPush(true, null, 5, 0).level).toBe('warn');
    expect(checkPush(true, null, 5, 1).level).toBe('ok');
    expect(checkReminders(2).level).toBe('fail');
    expect(checkReminders(0).level).toBe('ok');
    expect(checkSoipie({ ok: false, ms: 0, error: 'no gemini key' }, { ok: 0, failed: 0 }).level).toBe('fail');
    // Failed attempts in the model race are normal as long as some succeed.
    expect(checkSoipie({ ok: true, ms: 900 }, { ok: 5, failed: 9 }).level).toBe('ok');
    expect(checkSoipie({ ok: true, ms: 900 }, { ok: 0, failed: 12 }).level).toBe('warn');
    expect(checkClientErrors(3, 'TypeError: x').level).toBe('warn');
  });

  it('alerts the admins only when something is off', () => {
    expect(alertFor([{ name: 'A', level: 'ok', detail: '' }])).toBeNull();
    const a = alertFor([
      { name: 'Liftstatus', level: 'fail', detail: 'oud' },
      { name: 'App-fouten', level: 'warn', detail: '2' },
    ])!;
    expect(a.title).toBe('🚨 Healthcheck: 1 probleem');
    expect(a.body).toBe('❌ Liftstatus: oud\n⚠️ App-fouten: 2');
  });
});
