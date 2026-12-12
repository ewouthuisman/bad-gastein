import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { busText } from '../../supabase/functions/_shared/busText.ts';
import { BUS_DATA } from '../../supabase/functions/_shared/busData.ts';
import { parseNav, navHref } from '../../src/features/soipie/navLink';
import { endpointByName } from '../../src/features/nav/lookup';

describe('Soipie bus context', () => {
  it('stays in sync with public/data/bus.json', () => {
    expect(BUS_DATA).toEqual(JSON.parse(readFileSync('public/data/bus.json', 'utf8')));
  });

  it('lists the next departures from the stop near the house', () => {
    const text = busText(new Date('2027-03-02T07:00:00Z')); // 08:00 in Bad Gastein, a Tuesday
    expect(text).toMatch(/Bad Gastein Bahnhof → richting .+: (\d\d:\d\d)/);
    expect(text).toContain('Rijtijd vanaf Bad Gastein Bahnhof');
    expect(text).not.toMatch(/: 0[0-7]:\d\d,/);
  });

  it('says when the last bus has gone', () => {
    expect(busText(new Date('2027-03-02T22:30:00Z'))).toContain('geen bussen meer vandaag');
  });
});

describe('navigation marker', () => {
  it('turns the marker into a link and removes it from the text', () => {
    const { text, nav } = parseNav('Pak de bus.\n[[nav:Huis>Goldbergbahn:bus]]');
    expect(text).toBe('Pak de bus.');
    expect(nav).toEqual({ from: 'Huis', to: 'Goldbergbahn', bus: true });
    expect(navHref(nav!)).toBe('#/berg?naar=Goldbergbahn&van=Huis&bus=1');
  });

  it('leaves text without a marker alone', () => {
    expect(parseNav('Gewoon een antwoord.')).toEqual({ text: 'Gewoon een antwoord.' });
  });

  it('resolves names to endpoints', () => {
    const places = [{ id: 'h', name: 'Schillerhof', kind: 'house' as const }, { id: 'w', name: 'Wengeralm', kind: 'restaurant' as const }];
    expect(endpointByName('Huis', places)).toBe('h');
    expect(endpointByName('wengeralm', places)).toBe('w');
    expect(endpointByName('Graukogel', places)).toBe('area:graukogel');
    expect(endpointByName('Goldbergbahn', places)).toBe('area:goldbergbahn');
    expect(endpointByName('Nergens', places)).toBeUndefined();
  });
});
