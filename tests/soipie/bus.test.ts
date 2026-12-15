import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BUS_URL, busText, loadBus, type BusData } from '../../supabase/functions/_shared/busText.ts';
import { parseNav, navHref } from '../../src/features/soipie/navLink';
import { endpointByName } from '../../src/features/nav/lookup';

const BUS = JSON.parse(readFileSync('public/data/bus.json', 'utf8')) as BusData;

describe('Soipie bus context', () => {
  it('reads the same bus.json the app serves, from the repo on GitHub', () => {
    expect(BUS_URL).toMatch(/\/main\/public\/data\/bus\.json$/);
  });

  it('loads the timetable once, and keeps the last good copy when GitHub fails', async () => {
    let calls = 0;
    const ok = (async () => {
      calls++;
      return new Response(JSON.stringify(BUS));
    }) as typeof fetch;
    const down = (async () => {
      calls++;
      return new Response('', { status: 503 });
    }) as typeof fetch;
    expect(await loadBus(ok, 0)).toEqual(BUS);
    expect(await loadBus(ok, 1000)).toEqual(BUS);
    expect(calls).toBe(1);
    expect(await loadBus(down, 7 * 3_600_000)).toEqual(BUS);
    expect(calls).toBe(2);
  });

  it('lists the next departures from the stop near the house', () => {
    const text = busText(new Date('2027-03-02T07:00:00Z'), BUS); // 08:00 in Bad Gastein, a Tuesday
    expect(text).toMatch(/Bad Gastein Bahnhof → richting .+: (\d\d:\d\d)/);
    expect(text).toContain('Rijtijd vanaf Bad Gastein Bahnhof');
    expect(text).not.toMatch(/: 0[0-7]:\d\d,/);
  });

  it('says when the last bus has gone', () => {
    expect(busText(new Date('2027-03-02T22:30:00Z'), BUS)).toContain('geen bussen meer vandaag');
  });
});

describe('navigation marker', () => {
  it('turns the marker into a link and removes it from the text', () => {
    const { text, nav } = parseNav('Pak de bus.\n[[nav:Huis>Goldbergbahn:bus]]');
    expect(text).toBe('Pak de bus.');
    expect(nav).toEqual({ from: 'Huis', to: 'Goldbergbahn', bus: true });
    expect(navHref(nav!)).toBe('#/kaart?naar=Goldbergbahn&van=Huis&bus=1');
  });

  it('leaves text without a marker alone', () => {
    expect(parseNav('Gewoon een antwoord.')).toEqual({ text: 'Gewoon een antwoord.' });
  });

  it('resolves names to endpoints', () => {
    const places = [
      { id: 'h', name: 'Schillerhof', kind: 'house' as const },
      { id: 'w', name: 'Wengeralm', kind: 'restaurant' as const },
    ];
    expect(endpointByName('Huis', places)).toBe('h');
    expect(endpointByName('wengeralm', places)).toBe('w');
    expect(endpointByName('Graukogel', places)).toBe('area:graukogel');
    expect(endpointByName('Goldbergbahn', places)).toBe('area:goldbergbahn');
    expect(endpointByName('Nergens', places)).toBeUndefined();
  });
});
