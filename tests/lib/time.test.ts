import { describe, expect, it } from 'vitest';
import { inTrip, reminderDue, tripDays, viennaDate } from '../../src/lib/time';

describe('tripDays', () => {
  const days = tripDays();
  it('covers Sunday 28 Feb to Saturday 6 Mar 2027', () => {
    expect(days).toHaveLength(7);
    expect(days[0]).toEqual({ date: '2027-02-28', label: 'zo 28 feb', isSkiDay: false });
    expect(days[6]).toEqual({ date: '2027-03-06', label: 'za 6 mrt', isSkiDay: false });
  });
  it('marks Monday to Friday as ski days', () => {
    expect(days.slice(1, 6).every((d) => d.isSkiDay)).toBe(true);
    expect(days[1].label).toBe('ma 1 mrt');
  });
});

describe('viennaDate', () => {
  it('rolls over at Vienna midnight, not UTC midnight', () => {
    expect(viennaDate(new Date('2027-03-01T23:30:00Z'))).toBe('2027-03-02');
    expect(viennaDate(new Date('2027-03-01T22:59:00Z'))).toBe('2027-03-01');
  });
});

describe('reminderDue', () => {
  it('is due between 20:00 and 20:14 Vienna time', () => {
    expect(reminderDue(new Date('2027-03-01T19:05:00Z'))).toBe(true);
    expect(reminderDue(new Date('2027-03-01T19:15:00Z'))).toBe(false);
    expect(reminderDue(new Date('2027-03-01T20:05:00Z'))).toBe(false);
  });
});

describe('inTrip', () => {
  it('is false months before the trip and true on its days', () => {
    expect(inTrip(new Date('2026-12-12T12:00:00Z'))).toBe(false);
    expect(inTrip(new Date('2027-03-02T12:00:00Z'))).toBe(true);
  });
  it('can start a day early (lift status)', () => {
    expect(inTrip(new Date('2027-02-27T12:00:00Z'))).toBe(false);
    expect(inTrip(new Date('2027-02-27T12:00:00Z'), { before: 1 })).toBe(true);
  });
  it('keeps the last night going until 02:00 Vienna time', () => {
    // 01:30 and 02:30 in Vienna (UTC+1) on Sunday 7 March
    expect(inTrip(new Date('2027-03-07T00:30:00Z'), { dayStartsAtH: 2 })).toBe(true);
    expect(inTrip(new Date('2027-03-07T01:30:00Z'), { dayStartsAtH: 2 })).toBe(false);
    expect(inTrip(new Date('2027-03-07T00:30:00Z'))).toBe(false);
  });
});
