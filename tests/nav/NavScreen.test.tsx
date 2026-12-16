import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { NavScreen, type RoutePlan } from '../../src/features/nav/NavScreen';
import { buildGuide } from '../../src/features/nav/plan';
import type { GEdge } from '../../src/features/nav/types';

const drawn: GEdge[] = [
  {
    id: 'lift',
    from: 'B',
    to: 'T',
    kind: 'lift',
    lengthM: 1110,
    geometry: [
      [47.1, 13.1],
      [47.11, 13.1],
    ],
  },
  {
    id: 'piste',
    from: 'T',
    to: 'H',
    kind: 'piste',
    lengthM: 1110,
    geometry: [
      [47.11, 13.1],
      [47.1, 13.1001],
    ],
  },
];
const plan: RoutePlan = {
  route: { totalM: 2220, minutes: 12 },
  drawn,
  usesBus: false,
  steps: ['Neem lift Testbahn', 'Neem piste 27 (blauw)'],
  guide: buildGuide(
    drawn,
    [
      { text: 'Neem lift Testbahn', kind: 'lift', at: 0 },
      { text: 'Neem piste 27 (blauw)', kind: 'piste', at: 1 },
    ],
    0,
  ),
  notes: [],
};

describe('NavScreen', () => {
  it('shows the step to follow, the next one and the time left', () => {
    render(
      <NavScreen
        plan={plan}
        replan={vi.fn()}
        position={{ lat: 47.105, lng: 13.1, accuracy: 5, at: new Date() }}
        graph={null}
        places={[]}
        people={[]}
        onClose={vi.fn()}
        now={new Date('2027-03-01T10:00:00')}
      />,
    );
    expect(screen.getByText('Neem lift Testbahn')).toBeInTheDocument();
    expect(screen.getByText('Over 550 m')).toBeInTheDocument();
    expect(screen.getByText(/Daarna/)).toHaveTextContent('Neem piste 27 (blauw)');
    expect(screen.getByText('9 min')).toBeInTheDocument();
    expect(screen.getByText(/aankomst 10:09/)).toBeInTheDocument();
  });

  it('works the route out again when you leave it, and stops on request', async () => {
    const replan = vi.fn(() => plan);
    const onClose = vi.fn();
    const at = (lat: number, lng: number) => ({ lat, lng, accuracy: 5, at: new Date() });
    const props = { plan, replan, graph: null, places: [], people: [], onClose };
    const { rerender } = render(<NavScreen {...props} position={at(47.105, 13.12)} />);
    expect(screen.getByText('Je bent van de route af')).toBeInTheDocument();
    rerender(<NavScreen {...props} position={at(47.105, 13.121)} />);
    expect(replan).toHaveBeenCalledTimes(1);
    await userEvent.click(screen.getByRole('button', { name: 'Navigatie stoppen' }));
    expect(onClose).toHaveBeenCalled();
  });

  it('waits for a position before following you', () => {
    render(
      <NavScreen plan={plan} replan={vi.fn()} position={null} graph={null} places={[]} people={[]} onClose={vi.fn()} />,
    );
    expect(screen.getByText('📍 Wachten op je locatie…')).toBeInTheDocument();
  });

  it('turns the compass off and on from its button', async () => {
    localStorage.removeItem('nav-compass');
    render(
      <NavScreen plan={plan} replan={vi.fn()} position={null} graph={null} places={[]} people={[]} onClose={vi.fn()} />,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Kompas uit' }));
    expect(localStorage.getItem('nav-compass')).toBe('0');
    expect(screen.getByRole('button', { name: 'Kompas aan' })).toHaveAttribute('aria-pressed', 'false');
  });
});
