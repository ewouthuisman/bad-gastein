import { readFileSync } from 'node:fs';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { LiftStatus, formatLength, type LiftStatusRow } from '../../src/features/berg/LiftStatus';
import { decodeSkiGraph } from '../../src/features/nav/graphCodec';

const graph = decodeSkiGraph(JSON.parse(readFileSync('public/data/ski-graph.json', 'utf8')));
const now = new Date('2027-03-02T09:30:00Z');
const at = '2027-03-02T09:15:00Z';
const SAS = 'Schlossalm · Angertal · Stubnerkogel';

const row = (id: string, name: string, is_open: boolean, area: string, position: number): LiftStatusRow => ({
  id,
  name,
  kind: id.startsWith('lift:') ? 'lift' : 'piste',
  is_open,
  updated_at: at,
  area,
  position,
});

const items = [
  row('lift:graukogel i', 'Graukogelbahn I', false, 'Graukogel', 20),
  row('lift:stubnerkogel i', 'Stubnerkogelbahn I', true, SAS, 2),
  row('lift:schlossalm i', 'Schlossalmbahn I', false, SAS, 0),
  row('lift:hohe scharte', 'Hohe Scharte Bahn', true, SAS, 6),
  row('piste:H5', 'H5 Hohe Scharte Süd', true, SAS, 40),
  row('piste:H3', 'H3 Hamburger', false, SAS, 41),
];

describe('LiftStatus', () => {
  it('shows a row per lift, per area in the site order, with a green or red edge for its status', () => {
    render(<LiftStatus now={now} items={items} graph={graph} />);
    const areas = screen.getAllByRole('region');
    expect(areas.map((a) => a.getAttribute('aria-label')).slice(0, 2)).toEqual([SAS, 'Graukogel']);
    const sas = within(areas[0]);
    const rows = sas.getAllByRole('row').slice(1);
    // The site's order first; the lifts it does not list come after.
    expect(rows[0]).toHaveTextContent('Schlossalmbahn I');
    expect(rows[0]).toHaveClass('is-closed');
    expect(rows[1]).toHaveTextContent('Stubnerkogelbahn I');
    expect(rows[1]).toHaveClass('is-open');
    // Seats, valley and top station.
    expect(rows[1]).toHaveTextContent(/Stubnerkogelbahn I\s*8\s*1089\s*1790/);
    expect(screen.getByText(/15 min geleden/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Officiële status' })).toHaveAttribute(
      'href',
      expect.stringContaining('gastein.com'),
    );
  });

  it('opens a lift into its descents: piste signs, lengths, heights and where each piste leads', async () => {
    render(<LiftStatus now={now} items={items} graph={graph} />);
    await userEvent.click(screen.getByRole('button', { name: /Hohe Scharte Bahn/ }));
    expect(screen.getByRole('button', { name: /Hohe Scharte Bahn/ })).toHaveAttribute('aria-expanded', 'true');
    const descents = screen.getAllByRole('table', { name: /^Afdaling naar/ });
    expect(descents.length).toBeGreaterThan(1);
    const first = within(descents[0]);
    // H5 first, framed red (intermediate), with its open dot; then where it leads: the next piste's sign.
    const h5 = first.getAllByRole('img', { name: /^Piste H5, rood, open/ })[0];
    expect(h5).toHaveClass('piste-sign', 'red');
    expect(first.getByText('Totaal')).toBeInTheDocument();
    // H3 is closed today: that descent is marked, and the longest open one is shorter.
    expect(descents[0]).toHaveClass('is-closed');
  });

  it('shows the longest descent that is open now', () => {
    const { rerender } = render(<LiftStatus now={now} items={items} graph={graph} />);
    const cell = () =>
      screen
        .getByRole('button', { name: /Hohe Scharte Bahn/ })
        .closest('tr')!
        .querySelector('.lt-best .km')!.textContent;
    const withH3Closed = cell();
    rerender(
      <LiftStatus
        now={now}
        items={items.map((i) => (i.id === 'piste:H3' ? { ...i, is_open: true } : i))}
        graph={graph}
      />,
    );
    expect(cell()).not.toBe(withH3Closed);
    expect(parseFloat(cell()!.replace(',', '.'))).toBeGreaterThan(8);
  });

  it('routes to a lift with the arrow, or by holding its row', async () => {
    vi.useFakeTimers();
    const onRoute = vi.fn();
    render(<LiftStatus now={now} items={items} graph={graph} onRoute={onRoute} />);
    fireEvent.click(screen.getByRole('button', { name: 'Route naar Stubnerkogelbahn I' }));
    expect(onRoute).toHaveBeenLastCalledWith(
      expect.objectContaining({ kind: 'lift', title: 'Stubnerkogelbahn I' }),
      true,
    );
    const tr = screen.getByRole('button', { name: 'Schlossalmbahn I' }).closest('tr')!;
    fireEvent.pointerDown(tr, { button: 0, clientX: 10, clientY: 10 });
    act(() => vi.advanceTimersByTime(600));
    expect(onRoute).toHaveBeenLastCalledWith(expect.objectContaining({ title: 'Schlossalmbahn I' }), false);
    // The click at the end of the hold does not also open the row.
    fireEvent.pointerUp(tr);
    fireEvent.click(tr);
    expect(screen.getByRole('button', { name: 'Schlossalmbahn I' })).toHaveAttribute('aria-expanded', 'false');
    vi.useRealTimers();
  });

  it('shows a tapped descent on the map: all its edges, top to bottom', async () => {
    const onShowDescent = vi.fn();
    const onRoute = vi.fn();
    render(<LiftStatus now={now} items={items} graph={graph} onRoute={onRoute} onShowDescent={onShowDescent} />);
    await userEvent.click(screen.getByRole('button', { name: 'Hohe Scharte Bahn' }));
    const first = screen.getAllByRole('table', { name: /^Afdaling naar/ })[0];
    await userEvent.click(within(first).getByText('Totaal'));
    expect(onShowDescent).toHaveBeenCalledTimes(1);
    const [descent, title] = onShowDescent.mock.calls[0];
    expect(title).toMatch(/^Hohe Scharte Bahn → /);
    const byId = new Map(graph.edges.map((e) => [e.id, e]));
    const edges = descent.edgeIds.map((id: string) => byId.get(id)!);
    expect(edges.every(Boolean)).toBe(true);
    // One unbroken way down: each edge starts where the one before it ends.
    for (let i = 1; i < edges.length; i++) expect(edges[i].from).toBe(edges[i - 1].to);
    // The route arrow on a piste routes there, without also opening the map.
    fireEvent.click(within(first).getAllByRole('button', { name: /^Route naar piste/ })[0]);
    expect(onRoute).toHaveBeenCalled();
    expect(onShowDescent).toHaveBeenCalledTimes(1);
  });

  it('says the status is unknown without data', () => {
    render(<LiftStatus now={now} items={[]} />);
    expect(screen.getByText('Liftstatus onbekend — bekijk de officiële status.')).toBeInTheDocument();
  });

  it('warns when the data is older than an hour, and drops the colours then', () => {
    render(
      <LiftStatus
        now={now}
        graph={graph}
        items={[
          { ...row('lift:stubnerkogel i', 'Stubnerkogelbahn I', true, SAS, 2), updated_at: '2027-03-01T15:00:00Z' },
        ]}
      />,
    );
    expect(screen.getByText(/verouderd/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Stubnerkogelbahn I' }).closest('tr')).not.toHaveClass('is-open');
  });

  it('writes lengths the Dutch way', () => {
    expect(formatLength(8466)).toBe('8,5 km');
    expect(formatLength(434)).toBe('430 m');
  });
});
