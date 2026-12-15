import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const subscribePush = vi.fn();
let supported = true;
vi.mock('../../src/features/push/subscribe', () => ({
  subscribePush: () => subscribePush(),
  pushSupported: () => supported,
}));
const shareNow = vi.fn();
vi.mock('../../src/features/location/LocationProvider', () => ({ useMyLocation: () => ({ shareNow }) }));

import { PermissionsOnboarding } from '../../src/features/onboarding/PermissionsOnboarding';

const g = globalThis as unknown as Record<string, unknown>;
function setPermissions(location: PermissionState, notification: NotificationPermission) {
  Object.defineProperty(navigator, 'permissions', {
    value: { query: () => Promise.resolve({ state: location }) },
    configurable: true,
  });
  g.Notification = { permission: notification };
}

/** The three tour screens come first; "Overslaan" goes straight to the questions. */
async function skipTour() {
  await userEvent.click(await screen.findByRole('button', { name: 'Overslaan' }));
}

describe('PermissionsOnboarding', () => {
  beforeEach(() => {
    localStorage.clear();
    supported = true;
    subscribePush.mockReset();
    shareNow.mockReset();
  });
  afterEach(() => {
    delete g.Notification;
    Reflect.deleteProperty(navigator, 'permissions');
  });

  it('asks for location and notifications on first start and remembers it is done', async () => {
    setPermissions('prompt', 'default');
    shareNow.mockResolvedValue(true);
    subscribePush.mockResolvedValue({ ok: true });
    render(<PermissionsOnboarding />);
    await skipTour();
    await userEvent.click(await screen.findByRole('button', { name: 'Locatie delen' }));
    expect(await screen.findByText('Locatie staat aan ✅')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Meldingen aanzetten' }));
    expect(await screen.findByText('Meldingen staan aan ✅')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Klaar' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(localStorage.getItem('perm-onboarding-done')).toBe('1');
  });

  it('never shows again once done (also after an update)', async () => {
    localStorage.setItem('perm-onboarding-done', '1');
    setPermissions('prompt', 'default');
    render(<PermissionsOnboarding />);
    await Promise.resolve();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('skips the question when both were already allowed', async () => {
    setPermissions('granted', 'granted');
    render(<PermissionsOnboarding />);
    await vi.waitFor(() => expect(localStorage.getItem('perm-onboarding-done')).toBe('1'));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('remembers "Later" too', async () => {
    setPermissions('prompt', 'default');
    render(<PermissionsOnboarding />);
    await skipTour();
    await userEvent.click(await screen.findByRole('button', { name: 'Later' }));
    expect(localStorage.getItem('perm-onboarding-done')).toBe('1');
  });

  it('explains notifications need the installed app when push is unsupported', async () => {
    supported = false;
    setPermissions('prompt', 'default');
    render(<PermissionsOnboarding />);
    await skipTour();
    expect(await screen.findByText(/op je beginscherm staat/)).toBeInTheDocument();
  });

  it('starts with a three-screen tour of the tabs, then asks the questions', async () => {
    setPermissions('prompt', 'default');
    render(<PermissionsOnboarding />);
    expect(await screen.findByRole('heading', { name: 'Dit is de Kaart' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Volgende' }));
    expect(screen.getByRole('heading', { name: 'Dit is Berg' })).toHaveFocus();
    await userEvent.click(screen.getByRole('button', { name: 'Terug' }));
    expect(screen.getByRole('heading', { name: 'Dit is de Kaart' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Volgende' }));
    await userEvent.click(screen.getByRole('button', { name: 'Volgende' }));
    expect(screen.getByRole('heading', { name: 'Dit is Soipie' })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Scherm 3 van 3' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Aan de slag' }));
    expect(await screen.findByRole('button', { name: 'Locatie delen' })).toBeInTheDocument();
    // Not done until the questions are answered or put off.
    expect(localStorage.getItem('perm-onboarding-done')).toBeNull();
  });
});
