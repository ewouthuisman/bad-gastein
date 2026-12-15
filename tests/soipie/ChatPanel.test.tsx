import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const invoke = vi.fn();
const history = [
  { id: '1', role: 'user', content: 'Waar lunchen we?', created_at: '2027-03-02T10:00:00Z' },
  { id: '2', role: 'assistant', content: 'Wengeralm. Proost.', created_at: '2027-03-02T10:00:05Z' },
];
vi.mock('../../src/lib/supabase', () => {
  const q = { select: () => q, order: () => q, limit: () => Promise.resolve({ data: [...history].reverse() }) };
  return { supabase: { from: () => q, functions: { invoke: (...a: unknown[]) => invoke(...a) } } };
});

import { ChatPanel } from '../../src/features/soipie/ChatPanel';

describe('ChatPanel', () => {
  beforeEach(() => invoke.mockReset());

  it('shows the chat history', async () => {
    render(<ChatPanel />);
    expect(await screen.findByText('Wengeralm. Proost.')).toBeInTheDocument();
    expect(screen.getByText('Waar lunchen we?')).toBeInTheDocument();
  });

  it('disables sending while Soipie is thinking and shows the reply', async () => {
    let resolve!: (v: unknown) => void;
    invoke.mockReturnValue(new Promise((r) => (resolve = r)));
    render(<ChatPanel />);
    await userEvent.type(screen.getByLabelText('Bericht aan Soipie'), 'Welke liften zijn dicht?');
    await userEvent.click(screen.getByRole('button', { name: 'Verstuur' }));
    expect(screen.getByRole('button', { name: 'Verstuur' })).toBeDisabled();
    expect(invoke).toHaveBeenCalledWith('soipie', { body: { message: 'Welke liften zijn dicht?' } });
    resolve({ data: { reply: 'Graukogel I. Pech.' }, error: null });
    expect(await screen.findByText('Graukogel I. Pech.')).toBeInTheDocument();
  });

  it('shows the daily limit message', async () => {
    invoke.mockResolvedValue({
      data: null,
      error: {
        message: 'Edge Function returned a non-2xx status code',
        context: new Response(JSON.stringify({ error: 'Soipie heeft even genoeg gehad. Morgen weer.' }), {
          status: 429,
        }),
      },
    });
    render(<ChatPanel />);
    await userEvent.type(screen.getByLabelText('Bericht aan Soipie'), 'Nog eentje?');
    await userEvent.click(screen.getByRole('button', { name: 'Verstuur' }));
    expect(await screen.findByText('Soipie heeft even genoeg gehad. Morgen weer.')).toBeInTheDocument();
  });

  it('shows how many messages are left today', async () => {
    invoke.mockResolvedValue({
      data: { quota: { mine: { used: 3, limit: 25, left: 22 }, group: { used: 40, limit: 150, left: 110 } } },
      error: null,
    });
    render(<ChatPanel />);
    expect(await screen.findByTestId('quota')).toHaveTextContent(
      'Nog 22 van 25 berichten vandaag voor jou · 110 van 150 voor de groep',
    );
  });

  it('sends a suggested question with one tap', async () => {
    invoke.mockResolvedValue({ data: { reply: 'Morgen?' }, error: null });
    render(<ChatPanel />);
    await userEvent.click(screen.getByRole('button', { name: 'Waar lunchen we morgen?' }));
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith('soipie', { body: { message: 'Waar lunchen we morgen?' } }),
    );
  });

  it('shows a confirmation card and runs the action only after ✅', async () => {
    const card = {
      id: 'a1',
      kind: 'poll',
      summary: "Stemming 'Avondeten do 4 mrt' klaarzetten met 3 nieuwe opties: A, B en C? Iedereen krijgt een melding.",
      status: 'pending',
      result: null,
    };
    invoke.mockImplementation((_fn: string, opts?: { body: Record<string, unknown> }) => {
      const body = opts?.body ?? {};
      if (body.action === 'status') return Promise.resolve({ data: {}, error: null });
      if (body.action === 'confirm')
        return Promise.resolve({
          data: { action: { ...card, status: 'done', result: 'Staat klaar. Iedereen heeft een melding.' } },
          error: null,
        });
      return Promise.resolve({ data: { reply: 'Fondue-alarm. Bevestig maar.', action: card }, error: null });
    });
    render(<ChatPanel />);
    await userEvent.type(
      screen.getByLabelText('Bericht aan Soipie'),
      'Zet een stemming klaar voor avondeten morgen, iets met kaasfondue',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Verstuur' }));
    expect(await screen.findByText(card.summary)).toBeInTheDocument();
    expect(invoke).not.toHaveBeenCalledWith('soipie', { body: { action: 'confirm', id: 'a1' } });
    await userEvent.click(screen.getByRole('button', { name: '✅ Doen' }));
    expect(invoke).toHaveBeenCalledWith('soipie', { body: { action: 'confirm', id: 'a1' } });
    expect(await screen.findByText(/Staat klaar. Iedereen heeft een melding./)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '✅ Doen' })).not.toBeInTheDocument();
  });

  it('cancels with ❌', async () => {
    const card = { id: 'a2', kind: 'drink', summary: '1× Bier 0,5 loggen voor jou?', status: 'pending', result: null };
    invoke.mockImplementation((_fn: string, opts?: { body: Record<string, unknown> }) => {
      const body = opts?.body ?? {};
      if (body.action === 'cancel')
        return Promise.resolve({ data: { action: { ...card, status: 'cancelled' } }, error: null });
      return Promise.resolve({ data: { reply: 'Eentje dan.', action: card }, error: null });
    });
    render(<ChatPanel />);
    await userEvent.type(screen.getByLabelText('Bericht aan Soipie'), 'Log een biertje');
    await userEvent.click(screen.getByRole('button', { name: 'Verstuur' }));
    await userEvent.click(await screen.findByRole('button', { name: '❌ Nee' }));
    expect(invoke).toHaveBeenCalledWith('soipie', { body: { action: 'cancel', id: 'a2' } });
    expect(await screen.findByText('❌ Niet gedaan')).toBeInTheDocument();
  });
});
