import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const insert = vi.fn();
vi.mock('../../src/lib/supabase', () => ({ supabase: { from: () => ({ insert }) } }));

import { ErrorBoundary } from '../../src/lib/ErrorBoundary';
import { clearErrorQueue, flushErrorQueue, reportError, resetErrorLog } from '../../src/lib/errorLog';

let explode = true;
function Bomb() {
  if (explode) throw new Error('kapot');
  return <p>werkt weer</p>;
}

beforeEach(() => {
  insert.mockReset();
  insert.mockResolvedValue({ error: null });
  resetErrorLog();
  explode = true;
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe('ErrorBoundary', () => {
  it('shows a recovery screen instead of a white page, and reports the crash', async () => {
    render(
      <ErrorBoundary name="berg">
        <Bomb />
      </ErrorBoundary>,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('Er ging iets mis');
    expect(screen.getByRole('button', { name: 'Opnieuw laden' })).toBeInTheDocument();
    await vi.waitFor(() => expect(insert).toHaveBeenCalledTimes(1));
    const [rows] = insert.mock.calls[0];
    expect(rows[0]).toMatchObject({ source: 'berg', message: 'Error: kapot' });
  });

  it('can try again without reloading', async () => {
    render(
      <ErrorBoundary name="huis">
        <Bomb />
      </ErrorBoundary>,
    );
    explode = false;
    await userEvent.click(screen.getByRole('button', { name: 'Opnieuw proberen' }));
    expect(screen.getByText('werkt weer')).toBeInTheDocument();
  });

  it('renders nothing in silent mode', () => {
    const { container } = render(
      <ErrorBoundary name="bar-dwell" silent>
        <Bomb />
      </ErrorBoundary>,
    );
    expect(container).toBeEmptyDOMElement();
  });
});

describe('reportError', () => {
  it('sends the same error once a minute', async () => {
    await reportError('kaart', new Error('x'));
    await reportError('kaart', new Error('x'));
    await reportError('kaart', new Error('y'));
    expect(insert).toHaveBeenCalledTimes(2);
  });

  it('keeps reports made offline and sends them later', async () => {
    insert.mockResolvedValueOnce({ error: { message: 'Failed to fetch' } });
    await reportError('planning', new Error('in de lift'));
    expect(JSON.parse(localStorage.getItem('client-error-queue')!)).toHaveLength(1);
    await flushErrorQueue();
    expect(insert).toHaveBeenCalledTimes(2);
    expect(insert.mock.calls[1][0][0]).toMatchObject({ source: 'planning', message: 'Error: in de lift' });
    expect(localStorage.getItem('client-error-queue')).toBeNull();
  });

  it('on sign-out tries the queue once more, then forgets what could not be sent', async () => {
    insert.mockResolvedValue({ error: { message: 'Failed to fetch' } });
    await reportError('planning', new Error('nog in de lift'));
    expect(JSON.parse(localStorage.getItem('client-error-queue')!)).toHaveLength(1);
    await clearErrorQueue();
    expect(insert).toHaveBeenCalledTimes(2);
    expect(localStorage.getItem('client-error-queue')).toBeNull();
  });

  it('drops a report the database refuses for good', async () => {
    insert.mockResolvedValueOnce({ error: { message: 'rls', code: '42501' } });
    await reportError('ai', new Error('niet ingelogd'));
    expect(localStorage.getItem('client-error-queue')).toBeNull();
  });
});
