import { describe, expect, it } from 'vitest';
import {
  historyNote,
  isExpired,
  mergePlaces,
  parseAction,
  parseDay,
  resolveAction,
  type World,
} from '../../supabase/functions/_shared/actions.ts';
import { viennaToUtc } from '../../supabase/functions/_shared/time.ts';

// Wed 3 Mar 2027, 15:00 in Bad Gastein.
const now = new Date('2027-03-03T14:00:00Z');

const world = (over: Partial<World> = {}): World => ({
  now,
  userId: 'u1',
  isAdmin: false,
  profiles: [
    { id: 'u1', display_name: 'Anna' },
    { id: 'u2', display_name: 'Bram' },
    { id: 'u3', display_name: 'Bas' },
  ],
  polls: [
    { id: 'p-dinner-do', day: '2027-03-04', kind: 'dinner_place', decided_option_id: null },
    { id: 'p-lunch-do', day: '2027-03-04', kind: 'lunch_place', decided_option_id: null },
    { id: 'p-time-do', day: '2027-03-04', kind: 'lunch_time', decided_option_id: null },
    { id: 'p-lunch-wo', day: '2027-03-03', kind: 'lunch_place', decided_option_id: 'o-w' },
  ],
  options: [
    { id: 'o-home', poll_id: 'p-dinner-do', label: 'Thuis koken', value: 'home', place_id: null },
    { id: 'o-weng', poll_id: 'p-lunch-do', label: 'Wengeralm', value: null, place_id: 'pl-weng' },
    { id: 'o-hamp', poll_id: 'p-lunch-do', label: 'Hamko Hütte', value: null, place_id: 'pl-hamp' },
    { id: 'o-1200', poll_id: 'p-time-do', label: '12:00', value: '12:00', place_id: null },
    { id: 'o-w', poll_id: 'p-lunch-wo', label: 'Wengeralm', value: null, place_id: 'pl-weng' },
  ],
  votes: [{ poll_id: 'p-lunch-do', user_id: 'u1', option_id: 'o-hamp' }],
  places: mergePlaces(
    [
      { id: 'pl-weng', name: 'Wengeralm', kind: 'restaurant', osm_id: 'node/1' },
      { id: 'pl-hamp', name: 'Hamko Hütte', kind: 'restaurant', osm_id: null },
    ],
    [
      { name: 'Wengeralm', kind: 'restaurant', osmId: 'node/1', lat: 47.1, lng: 13.1 },
      { name: 'Restaurant Lutter & Wegner', kind: 'dinner', osmId: 'node/2', lat: 47.11, lng: 13.13 },
      { name: 'Gasthaus Bärenhof', kind: 'dinner', osmId: 'node/3', lat: 47.12, lng: 13.13 },
      { name: 'Schweizerhaus', kind: 'dinner', osmId: 'node/4', lat: 47.12, lng: 13.14 },
      { name: 'Hotel Salzburger Hof', kind: 'dinner', osmId: 'node/5', lat: 47.12, lng: 13.14 },
      { name: 'Hotel Salzburger Stuben', kind: 'dinner', osmId: 'node/6', lat: 47.12, lng: 13.14 },
    ],
  ),
  ...over,
});

const resolve = (raw: Record<string, unknown>, over?: Partial<World>) => resolveAction(raw, world(over));

describe('parseAction', () => {
  it('splits the marker off the reply', () => {
    const r = parseAction(
      'Fondue? Drie opties.\n[[actie:{"type":"stemming","dag":"morgen","soort":"dinner_place","opties":["A","B"]}]]',
    );
    expect(r.text).toBe('Fondue? Drie opties.');
    expect(r.raw).toEqual({ type: 'stemming', dag: 'morgen', soort: 'dinner_place', opties: ['A', 'B'] });
  });

  it('leaves a reply without marker alone and flags broken JSON', () => {
    expect(parseAction('Proost.')).toEqual({ text: 'Proost.' });
    expect(parseAction('Hup [[actie:{"type":}]]')).toEqual({ text: 'Hup', invalid: true });
  });
});

describe('parseDay', () => {
  it('understands relative days, weekdays and dates', () => {
    expect(parseDay('morgen', now)).toBe('2027-03-04');
    expect(parseDay('vandaag', now)).toBe('2027-03-03');
    expect(parseDay('do', now)).toBe('2027-03-04');
    expect(parseDay('maandag', now)).toBe('2027-03-01');
    expect(parseDay('2027-03-05', now)).toBe('2027-03-05');
    expect(parseDay('ooit', now)).toBeNull();
  });
});

describe('poll', () => {
  it('puts places on tomorrow’s dinner poll: map places that are not in the database yet come along', () => {
    const r = resolve({
      type: 'stemming',
      dag: 'morgen',
      soort: 'dinner_place',
      opties: ['Schweizerhaus', 'Gasthaus Bärenhof', 'Thuis koken'],
    });
    expect(r.ok).toBe(true);
    if (!r.ok || r.proposal.kind !== 'poll') return;
    expect(r.proposal.summary).toBe(
      "Stemming 'Avondeten do 4 mrt' klaarzetten met 2 nieuwe opties: Schweizerhaus en Gasthaus Bärenhof? Iedereen krijgt een melding.",
    );
    expect(r.proposal.payload.pollId).toBe('p-dinner-do');
    expect(r.proposal.payload.add).toEqual([
      { label: 'Schweizerhaus', place: expect.objectContaining({ osmId: 'node/4' }) },
      { label: 'Gasthaus Bärenhof', place: expect.objectContaining({ osmId: 'node/3' }) },
    ]);
    expect(r.proposal.payload.labels).toEqual(['Schweizerhaus', 'Gasthaus Bärenhof', 'Thuis koken']);
  });

  it('uses the database row of a place that has one', () => {
    const r = resolve({ type: 'stemming', dag: 'do', soort: 'avondeten', opties: ['wengeralm'] });
    expect(r.ok && r.proposal.kind === 'poll' && r.proposal.payload.add).toEqual([
      { label: 'Wengeralm', placeId: 'pl-weng' },
    ]);
  });

  it('refuses places it does not know, ambiguous names, decided polls and days outside the trip', () => {
    expect(resolve({ type: 'stemming', dag: 'morgen', soort: 'dinner_place', opties: ['Fondue Palast'] })).toEqual({
      ok: false,
      error: expect.stringContaining('ken ik niet als plek'),
    });
    expect(resolve({ type: 'stemming', dag: 'morgen', soort: 'dinner_place', opties: ['Salzburger'] })).toEqual({
      ok: false,
      error: expect.stringContaining('kan van alles zijn'),
    });
    expect(resolve({ type: 'stemming', dag: 'vandaag', soort: 'lunch', opties: ['Hamko Hütte'] })).toEqual({
      ok: false,
      error: expect.stringContaining('al besloten'),
    });
    expect(resolve({ type: 'stemming', dag: '2027-03-09', soort: 'lunch', opties: [] })).toEqual({
      ok: false,
      error: expect.stringContaining('dagen van de reis'),
    });
  });

  it('lets only admins create a missing poll', () => {
    const raw = { type: 'stemming', dag: '2027-02-28', soort: 'dinner_place', opties: ['Schweizerhaus'] };
    expect(resolve(raw)).toEqual({ ok: false, error: expect.stringContaining('alleen een admin') });
    const r = resolve(raw, { isAdmin: true });
    expect(r.ok && r.proposal.summary).toBe(
      "Stemming 'Avondeten zo 28 feb' aanmaken met 1 nieuwe optie: Schweizerhaus? Iedereen krijgt een melding.",
    );
    expect(r.ok && r.proposal.kind === 'poll' && r.proposal.payload.pollId).toBeNull();
  });

  it('adds times to a time poll', () => {
    const r = resolve({ type: 'stemming', dag: 'morgen', soort: 'lunch_time', opties: ['12:00', '14.00'] });
    expect(r.ok && r.proposal.kind === 'poll' && r.proposal.payload.add).toEqual([{ label: '14:00', value: '14:00' }]);
  });
});

describe('vote', () => {
  it('changes an existing vote and says from what', () => {
    const r = resolve({ type: 'stem', dag: 'morgen', soort: 'lunch_place', optie: 'Wengeralm' });
    expect(r.ok && r.proposal.summary).toBe(
      "Je stem bij 'Lunch do 4 mrt' wijzigen van 'Hamko Hütte' naar 'Wengeralm'?",
    );
    expect(r.ok && r.proposal.payload).toMatchObject({ pollId: 'p-lunch-do', optionId: 'o-weng' });
  });

  it('casts a new vote, matching option values too', () => {
    const r = resolve({ type: 'stem', dag: 'morgen', soort: 'avondeten', optie: 'home' });
    expect(r.ok && r.proposal.summary).toBe("Stemmen op 'Thuis koken' bij 'Avondeten do 4 mrt'?");
  });

  it('refuses unknown options, decided polls and a vote that is already there', () => {
    expect(resolve({ type: 'stem', dag: 'morgen', soort: 'lunch', optie: 'Pizza' })).toEqual({
      ok: false,
      error: expect.stringContaining('Opties: Wengeralm en Hamko Hütte'),
    });
    expect(resolve({ type: 'stem', dag: 'vandaag', soort: 'lunch', optie: 'Wengeralm' })).toEqual({
      ok: false,
      error: expect.stringContaining('al besloten'),
    });
    expect(resolve({ type: 'stem', dag: 'morgen', soort: 'lunch', optie: 'Hamko' })).toEqual({
      ok: false,
      error: expect.stringContaining('je stemt al'),
    });
  });
});

describe('reminder', () => {
  it('sets one for yourself in Bad Gastein time', () => {
    const r = resolve({ type: 'herinnering', dag: 'vandaag', tijd: '16:00', tekst: 'Naar de spa', voor: 'ik' });
    expect(r.ok && r.proposal.summary).toBe("Herinnering voor jou, vandaag 16:00: 'Naar de spa'?");
    expect(r.ok && r.proposal.payload).toEqual({
      dueAt: '2027-03-03T15:00:00.000Z',
      text: 'Naar de spa',
      recipients: ['u1'],
    });
  });

  it('a time already past without a day means tomorrow', () => {
    const r = resolve({ type: 'herinnering', tijd: '9:00', tekst: 'Skipas mee' });
    expect(r.ok && r.proposal.payload).toMatchObject({ dueAt: '2027-03-04T08:00:00.000Z' });
  });

  it('can go to everyone or to named people', () => {
    const all = resolve({ type: 'herinnering', dag: 'vandaag', tijd: '19:00', tekst: 'Eten!', voor: 'iedereen' });
    expect(all.ok && all.proposal.payload).toMatchObject({ recipients: null });
    const some = resolve({ type: 'herinnering', dag: 'vandaag', tijd: '19:00', tekst: 'Eten!', voor: ['Bram', 'ik'] });
    expect(some.ok && some.proposal.summary).toBe("Herinnering voor Bram en jou, vandaag 19:00: 'Eten!'?");
    expect(resolve({ type: 'herinnering', dag: 'vandaag', tijd: '19:00', tekst: 'x', voor: 'Kees' })).toEqual({
      ok: false,
      error: expect.stringContaining('ken ik niet'),
    });
  });

  it('refuses the past and the far future', () => {
    expect(resolve({ type: 'herinnering', dag: 'vandaag', tijd: '10:00', tekst: 'x' })).toEqual({
      ok: false,
      error: '10:00 is al geweest.',
    });
    expect(resolve({ type: 'herinnering', dag: '2027-03-20', tijd: '10:00', tekst: 'x' })).toEqual({
      ok: false,
      error: expect.stringContaining('7 dagen'),
    });
  });
});

describe('ping, drink and place', () => {
  it('pings someone else by first name', () => {
    expect(resolve({ type: 'ping', wie: 'bram' })).toEqual({
      ok: true,
      proposal: { kind: 'ping', summary: "Bram een 'Waar ben je?' sturen?", payload: { targetId: 'u2', name: 'Bram' } },
    });
    expect(resolve({ type: 'ping', wie: 'B' })).toEqual({ ok: false, error: expect.stringContaining('Bram en Bas') });
    expect(resolve({ type: 'ping', wie: 'Anna' })).toEqual({ ok: false, error: expect.stringContaining('jezelf') });
  });

  it('logs your own drinks only, a few at a time', () => {
    expect(resolve({ type: 'drankje', soort: 'beer_05', aantal: 2 })).toEqual({
      ok: true,
      proposal: { kind: 'drink', summary: '2× Bier 0,5 loggen voor jou?', payload: { drink: 'beer_05', count: 2 } },
    });
    expect(resolve({ type: 'drankje', soort: 'Glühwein' })).toMatchObject({
      ok: true,
      proposal: { payload: { drink: 'gluhwein', count: 1 } },
    });
    expect(resolve({ type: 'drankje', soort: 'shot', voor: 'Bram' })).toEqual({
      ok: false,
      error: expect.stringContaining('eigen drankjes'),
    });
    expect(resolve({ type: 'drankje', soort: 'shot', aantal: 12 })).toEqual({
      ok: false,
      error: expect.stringContaining('hooguit'),
    });
  });

  it('adds a new place, not one that is already on the map', () => {
    expect(resolve({ type: 'plek', naam: 'Fondue-Stube', soort: 'dinner', website: 'https://fondue.at' })).toEqual({
      ok: true,
      proposal: {
        kind: 'place',
        summary: "Plek 'Fondue-Stube' (avondeten) toevoegen?",
        payload: { name: 'Fondue-Stube', placeKind: 'dinner', website: 'https://fondue.at' },
      },
    });
    expect(resolve({ type: 'plek', naam: 'Schweizerhaus' })).toEqual({
      ok: false,
      error: expect.stringContaining('staat al'),
    });
    expect(resolve({ type: 'plek', naam: 'X', website: 'javascript:alert(1)' })).toMatchObject({
      ok: true,
      proposal: { payload: { website: null } },
    });
  });

  it('refuses action types it does not have', () => {
    expect(resolve({ type: 'boek_hotel' })).toEqual({ ok: false, error: expect.stringContaining('kan ik (nog) niet') });
  });
});

describe('helpers', () => {
  it('converts Bad Gastein wall-clock time across summer time', () => {
    expect(viennaToUtc('2027-03-04', '16:00').toISOString()).toBe('2027-03-04T15:00:00.000Z');
    expect(viennaToUtc('2027-07-04', '16:00').toISOString()).toBe('2027-07-04T14:00:00.000Z');
  });

  it('expires cards after half an hour and notes their status for the model', () => {
    expect(isExpired('2027-03-03T13:20:00Z', now)).toBe(true);
    expect(isExpired('2027-03-03T13:50:00Z', now)).toBe(false);
    expect(historyNote({ summary: 'Stemmen op X?', status: 'done', result: 'Gestemd.' })).toBe(
      '(App: voorstel "Stemmen op X?" — uitgevoerd: Gestemd.)',
    );
  });
});
