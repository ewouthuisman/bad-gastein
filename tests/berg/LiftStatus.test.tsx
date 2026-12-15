import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { LiftStatus } from '../../src/features/berg/LiftStatus';

const now = new Date('2027-03-02T09:30:00Z');
const at = '2027-03-02T09:15:00Z';

describe('LiftStatus', () => {
  const items = [
    {
      id: 'lift:graukogel i',
      name: 'Graukogelbahn I',
      kind: 'lift' as const,
      is_open: false,
      updated_at: at,
      area: 'Graukogel',
      position: 20,
    },
    {
      id: 'lift:stubnerkogel i',
      name: 'Stubnerkogelbahn I',
      kind: 'lift' as const,
      is_open: true,
      updated_at: at,
      area: 'Schlossalm · Angertal · Stubnerkogel',
      position: 2,
    },
    {
      id: 'lift:schlossalm i',
      name: 'Schlossalmbahn I',
      kind: 'lift' as const,
      is_open: false,
      updated_at: at,
      area: 'Schlossalm · Angertal · Stubnerkogel',
      position: 0,
    },
    {
      id: 'piste:H3',
      name: 'H3 Hamburger',
      kind: 'piste' as const,
      is_open: true,
      updated_at: at,
      area: 'Schlossalm · Angertal · Stubnerkogel',
      position: 40,
    },
  ];

  it('groups lifts per area in the site order and colours them', () => {
    render(<LiftStatus now={now} items={items} />);
    const areas = screen.getAllByRole('region');
    expect(areas.map((a) => a.getAttribute('aria-label'))).toEqual([
      'Schlossalm · Angertal · Stubnerkogel',
      'Graukogel',
    ]);
    const sas = within(areas[0]);
    expect(sas.getByText(/1\/2 liften open/)).toBeInTheDocument();
    const chips = sas.getAllByRole('listitem');
    expect(chips[0]).toHaveTextContent('Schlossalmbahn I');
    expect(chips[0]).toHaveClass('closed');
    expect(chips[1]).toHaveClass('open');
    expect(screen.queryByText(/dicht/i)).toBeNull();
    expect(screen.getByText(/15 min geleden/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Officiële status' })).toHaveAttribute(
      'href',
      expect.stringContaining('gastein.com'),
    );
  });

  it('says the status is unknown without data', () => {
    render(<LiftStatus now={now} items={[]} />);
    expect(screen.getByText('Liftstatus onbekend — bekijk de officiële status.')).toBeInTheDocument();
  });

  it('warns when the data is older than an hour', () => {
    render(
      <LiftStatus
        now={now}
        items={[{ id: 'lift:a', name: 'A', kind: 'lift', is_open: true, updated_at: '2027-03-01T15:00:00Z' }]}
      />,
    );
    expect(screen.getByText(/verouderd/)).toBeInTheDocument();
  });

  it('lets you tap lifts and pistes that are on the map', async () => {
    const onSelect = vi.fn();
    render(<LiftStatus now={now} items={items} canSelect={(r) => r.id !== 'lift:graukogel i'} onSelect={onSelect} />);
    expect(screen.queryByRole('button', { name: /Graukogelbahn I/ })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: /Stubnerkogelbahn I/ }));
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ id: 'lift:stubnerkogel i' }));
  });
});
