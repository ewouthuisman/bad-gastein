import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NavPanel, type NavPanelProps } from '../../src/features/nav/NavPanel';
import type { GEdge, SkiGraph } from '../../src/features/nav/types';
import type { BusData } from '../../src/features/nav/bus';
import { StreetRouter } from '../../src/features/nav/streets';

const e = (id: string, from: string, to: string, extra: Partial<GEdge>): GEdge => ({
  id,
  from,
  to,
  kind: 'piste',
  lengthM: 500,
  geometry: [
    [47.1, 13.1],
    [47.09, 13.1],
  ],
  ...extra,
});

const graph: SkiGraph = {
  version: 't',
  nodes: [
    { id: 'T', lat: 47.12, lng: 13.1, label: 'Testbahn (berg)' },
    { id: 'B', lat: 47.1, lng: 13.1, label: 'Testbahn (dal)' },
    { id: 'H', lat: 47.11, lng: 13.1 },
    { id: 'X', lat: 47.2, lng: 13.2 },
  ],
  edges: [
    e('lift', 'B', 'T', { kind: 'lift', name: 'Testbahn', statusId: 'testbahn' }),
    e('blue', 'T', 'H', {
      ref: '27',
      difficulty: 'easy',
      geometry: [
        [47.12, 13.1],
        [47.11, 13.1],
      ],
    }),
    e('black', 'T', 'B', {
      ref: '9',
      difficulty: 'advanced',
      geometry: [
        [47.12, 13.1],
        [47.1, 13.1],
      ],
    }),
  ],
};

const base: NavPanelProps = {
  graph,
  places: [
    { id: 'hut', name: 'Testhütte', kind: 'restaurant', lat: 47.11, lng: 13.1001, nodeId: 'H' },
    { id: 'house', name: 'Ons huis', kind: 'house', lat: 47.1, lng: 13.1, nodeId: 'B' },
    { id: 'bar', name: 'Silver Bullet', kind: 'apres', lat: 47.3, lng: 13.3, nodeId: null },
    { id: 'far', name: 'Verre Hütte', kind: 'restaurant', lat: 47.2, lng: 13.2, nodeId: 'X' },
  ],
  people: [],
  position: { lat: 47.1001, lng: 13.1, accuracy: 10, at: new Date() },
  closedStatusIds: new Set(),
  notes: new Map(),
  maxDifficulty: 'intermediate',
  onDifficultyChange: vi.fn(),
  onRoute: vi.fn(),
};

describe('NavPanel', () => {
  it('routes from your current position to a preset destination with numbered steps', () => {
    render(<NavPanel {...base} initialTo="hut" />);
    const steps = screen.getByRole('list', { name: 'Route' });
    expect(steps.querySelectorAll('li')).toHaveLength(3);
    expect(screen.getByText('Neem lift Testbahn')).toBeInTheDocument();
    expect(screen.getByText(/Neem piste 27 \(blauw\)/)).toBeInTheDocument();
    expect(base.onRoute).toHaveBeenCalled();
  });

  it('starts navigation with the route shown, only when asked for', async () => {
    const { rerender } = render(<NavPanel {...base} initialTo="hut" />);
    expect(screen.queryByRole('button', { name: /Start route/ })).not.toBeInTheDocument();
    const onStart = vi.fn();
    rerender(<NavPanel {...base} initialTo="hut" onStart={onStart} />);
    await userEvent.click(screen.getByRole('button', { name: /Start route/ }));
    const [plan, replan] = onStart.mock.calls[0];
    expect(plan.steps).toContain('Neem lift Testbahn');
    expect(plan.guide.steps.map((s: { kind: string }) => s.kind)).toEqual(['lift', 'piste', 'arrive']);
    expect(replan({ lat: 47.1001, lng: 13.1, accuracy: 5, at: new Date() }).steps).toContain('Neem lift Testbahn');
  });

  it('defaults the level to the profile and reports changes', async () => {
    const onDifficultyChange = vi.fn();
    render(<NavPanel {...base} onDifficultyChange={onDifficultyChange} />);
    const select = screen.getByLabelText('Max. niveau') as HTMLSelectElement;
    expect(select.value).toBe('intermediate');
    await userEvent.selectOptions(select, 'easy');
    expect(onDifficultyChange).toHaveBeenCalledWith('easy');
  });

  it('starts from any piste point beside a hut, not only the nearest one', () => {
    // K, right beside the hut, only has a black run; H, a few metres farther, has a blue one.
    const g: SkiGraph = {
      ...graph,
      nodes: [...graph.nodes, { id: 'K', lat: 47.11, lng: 13.10008 }],
      edges: [
        ...graph.edges,
        e('k-black', 'K', 'B', { ref: '9', difficulty: 'advanced' }),
        e('h-blue', 'H', 'B', { ref: '28', difficulty: 'easy' }),
      ],
    };
    render(<NavPanel {...base} graph={g} initialFrom="hut" initialTo="house" maxDifficulty="easy" />);
    expect(screen.getByText('Neem piste 28 (blauw)')).toBeInTheDocument();
    expect(screen.queryByText(/Geen route/)).not.toBeInTheDocument();
  });

  it('explains when only harder pistes lead there', () => {
    render(
      <NavPanel
        {...base}
        initialFrom="node:T"
        initialTo="node:B"
        maxDifficulty="easy"
        graph={{ ...graph, edges: graph.edges.filter((x) => x.id !== 'blue') }}
      />,
    );
    expect(
      screen.getByText('Geen route op dit niveau — wel op zwart. Of neem een lift naar beneden.'),
    ).toBeInTheDocument();
  });

  it('says so when nothing leads there, not even on foot', () => {
    render(<NavPanel {...base} initialTo="far" />);
    expect(screen.getByText('Geen route over de piste of lopend.')).toBeInTheDocument();
  });

  it('names the closed lift that blocks the way', () => {
    render(<NavPanel {...base} initialTo="hut" closedStatusIds={new Set(['testbahn'])} />);
    expect(screen.getByText('Nu niet bereikbaar: Testbahn is dicht.')).toBeInTheDocument();
  });

  it('walks to places in the village', () => {
    render(<NavPanel {...base} initialTo="bar" />);
    expect(screen.getByRole('list', { name: 'Route' })).toHaveTextContent(/^Loop ongeveer \d+ m naar Silver Bullet$/);
  });

  it('asks for a location when "Hier" has no fix', () => {
    render(<NavPanel {...base} position={null} initialTo="hut" />);
    expect(screen.getByText('Je locatie is nog onbekend. Kies een startpunt of deel je locatie.')).toBeInTheDocument();
  });

  describe('bus switch', () => {
    const bus: BusData = {
      version: 't',
      source: 'Testlijn',
      stops: [
        { id: 'dal', name: 'Dorp', lat: 47.1, lng: 13.1004 },
        { id: 'ver', name: 'Veraf', lat: 47.2, lng: 13.2004 },
      ],
      directions: [
        {
          id: 'up',
          stops: ['dal', 'ver'],
          ride: [12],
          trips: [
            { line: '550', we: false, t: { 0: 600, 1: 612 } },
            { line: '550', we: false, t: { 0: 630, 1: 642 } },
          ],
        },
      ],
    };
    const wednesday = new Date(2027, 1, 17, 9, 0);
    const props = { ...base, bus, now: wednesday, initialTo: 'far' };

    afterEach(() => localStorage.clear());

    it('hides the switch when there is no bus data', () => {
      render(<NavPanel {...base} />);
      expect(screen.queryByLabelText(/Met de bus/)).not.toBeInTheDocument();
    });

    it('takes the bus where walking takes too long, also with the switch off, and says so', async () => {
      render(<NavPanel {...props} />);
      expect(screen.getByText(/Neem bus 550 van halte Dorp naar halte Veraf/)).toBeInTheDocument();
      expect(screen.getByText('Lopen duurt hier te lang, daarom gaat deze route met de bus.')).toBeInTheDocument();
      await userEvent.click(screen.getByLabelText(/Met de bus/));
      expect(
        screen.getByText(/Neem bus 550 van halte Dorp naar halte Veraf \(± 12 min, vertrekt o.a. 10:00, 10:30\)/),
      ).toBeInTheDocument();
      expect(screen.queryByText(/Lopen duurt hier te lang/)).not.toBeInTheDocument();
      expect(screen.getByText(/Testlijn/)).toBeInTheDocument();
      expect(localStorage.getItem('nav-bus')).toBe('1');
    });

    it('remembers the choice and offers the stops as places to go', async () => {
      localStorage.setItem('nav-bus', '1');
      render(<NavPanel {...props} />);
      expect(screen.getByLabelText(/Met de bus/)).toBeChecked();
      await userEvent.selectOptions(screen.getByLabelText('Van'), 'dorp');
      expect(screen.getAllByRole('option', { name: 'Veraf' })).toHaveLength(2); // in both the Van and Naar lists
    });

    it('walks the whole way when no bus runs any more', async () => {
      render(<NavPanel {...props} now={new Date(2027, 1, 17, 18, 0)} />);
      await userEvent.click(screen.getByLabelText(/Met de bus/));
      expect(screen.getByRole('list', { name: 'Route' })).toHaveTextContent(/^Loop ongeveer \d+ m naar Verre Hütte$/);
    });
  });

  it('lists a lift drawn as several nodes once', () => {
    const g: SkiGraph = {
      ...graph,
      nodes: [...graph.nodes, { id: 'B2', lat: 47.1, lng: 13.1005, label: 'Testbahn (dal)' }].map((n) => ({
        ...n,
        area: 'graukogel' as const,
      })),
    };
    render(<NavPanel {...base} graph={g} initialFrom="node:B" initialTo="node:T" />);
    expect(screen.getAllByRole('option', { name: 'Testbahn (dal)' })).toHaveLength(2); // once in Van, once in Naar
  });

  it('shows a picked piste end by its own label and routes there', () => {
    const g: SkiGraph = { ...graph, nodes: graph.nodes.map((n) => ({ ...n, area: 'graukogel' as const })) };
    render(
      <NavPanel
        {...base}
        graph={g}
        initialTo="node:H"
        toLabel="Piste 27: einde (dal)"
        names={{ 'node:H': 'het einde van piste 27' }}
      />,
    );
    expect((screen.getByLabelText('Naar: plek') as HTMLSelectElement).selectedOptions[0]).toHaveTextContent(
      'Piste 27: einde (dal)',
    );
    expect(screen.getByRole('list', { name: 'Route' })).toHaveTextContent('Neem piste 27');
  });

  it('offers every mountain in both Van and Naar', () => {
    render(<NavPanel {...base} />);
    expect(screen.getAllByRole('option', { name: '⛰ Stubnerkogel (Bad Gastein)' })).toHaveLength(2);
  });

  describe('Van and Naar by mountain', () => {
    // Two mountains: the test lift and hut on the Graukogel, another hut on the Stubnerkogel.
    const g: SkiGraph = {
      ...graph,
      nodes: graph.nodes
        .map((n) => (n.id === 'X' ? { ...n, area: 'stubnerkogel' as const } : { ...n, area: 'graukogel' as const }))
        .concat({ id: 'S', lat: 47.2, lng: 13.2001, label: 'Stubnerkogelbahn I (dal)', area: 'stubnerkogel' }),
    };
    const places = base.places.map((p) =>
      p.id === 'hut'
        ? { ...p, area: 'graukogel' as const }
        : p.id === 'far'
          ? { ...p, area: 'stubnerkogel' as const }
          : p,
    );
    const props = { ...base, graph: g, places };

    it('starts from your location without a second list', () => {
      render(<NavPanel {...props} />);
      expect(screen.getByLabelText('Van')).toHaveValue('here');
      expect(screen.queryByLabelText('Van: plek')).not.toBeInTheDocument();
    });

    it('only lists the lifts and huts of the chosen mountain', async () => {
      render(<NavPanel {...props} />);
      await userEvent.selectOptions(screen.getByLabelText('Naar'), 'area:graukogel');
      const spot = screen.getByLabelText('Naar: plek');
      expect(spot).toHaveTextContent('Testhütte');
      expect(spot).toHaveTextContent('Testbahn (dal)');
      expect(spot).not.toHaveTextContent('Verre Hütte');
      await userEvent.selectOptions(screen.getByLabelText('Naar'), 'area:stubnerkogel');
      expect(screen.getByLabelText('Naar: plek')).toHaveTextContent('Verre Hütte');
      expect(screen.getByLabelText('Naar: plek')).not.toHaveTextContent('Testhütte');
    });

    it('routes to the valley station as soon as a mountain is picked, and to a hut on it after that', async () => {
      render(<NavPanel {...props} />);
      await userEvent.selectOptions(screen.getByLabelText('Van'), 'area:graukogel');
      expect(screen.getByLabelText('Van: plek')).toHaveValue('area:graukogel');
      await userEvent.selectOptions(screen.getByLabelText('Van: plek'), 'node:B');
      await userEvent.selectOptions(screen.getByLabelText('Naar'), 'area:graukogel');
      await userEvent.selectOptions(screen.getByLabelText('Naar: plek'), 'hut');
      expect(screen.getByText(/Neem piste 27 \(blauw\)/)).toBeInTheDocument();
    });

    it('opens a preset destination under its own mountain', () => {
      render(<NavPanel {...props} initialTo="hut" />);
      expect(screen.getByLabelText('Naar')).toHaveValue('area:graukogel');
      expect(screen.getByLabelText('Naar: plek')).toHaveValue('hut');
    });

    it('offers the mountain the group decided on', () => {
      render(<NavPanel {...props} initialArea="stubnerkogel" />);
      expect(screen.getByLabelText('Naar')).toHaveValue('area:stubnerkogel');
      expect(screen.getByLabelText('Naar: plek')).toHaveValue('');
    });
  });

  it('draws the walk from your spot along the streets when they lead there', () => {
    const onRoute = vi.fn();
    // A street from just beside you, round a corner, to the valley station.
    const streets = new StreetRouter({
      version: 't',
      source: 't',
      n: [4710010, 1310000, 4710010, 1310100, 4710000, 1310100, 4710000, 1310000],
      w: [[0, 0, 1, 2, 3]],
    });
    render(
      <NavPanel
        {...base}
        position={{ lat: 47.1012, lng: 13.1, accuracy: 10, at: new Date() }}
        streets={streets}
        initialTo="hut"
        onRoute={onRoute}
      />,
    );
    const drawn = onRoute.mock.calls.at(-1)![0] as GEdge[];
    expect(drawn[0].id).toBe('S:start');
    expect(drawn[0].geometry.length).toBeGreaterThan(3);
    expect(screen.getByText(/Loop ongeveer \d+ m naar lift Testbahn/)).toBeInTheDocument();
  });
});
