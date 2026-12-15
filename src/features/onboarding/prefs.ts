/**
 * Remembers, per device, what was asked at first launch. Kept in localStorage under fixed keys, so the
 * answers survive app updates (a new service worker or build never clears them).
 */
const LOCATION_KEY = 'perm-location-asked';
const ONBOARDING_KEY = 'perm-onboarding-done';

function get(key: string): boolean {
  try {
    return localStorage.getItem(key) === '1';
  } catch {
    return false;
  }
}

function set(key: string) {
  try {
    localStorage.setItem(key, '1');
  } catch {
    /* private mode: we simply ask again next time */
  }
}

export const locationAsked = () => get(LOCATION_KEY);
export const markLocationAsked = () => set(LOCATION_KEY);
export const onboardingDone = () => get(ONBOARDING_KEY);
export const markOnboardingDone = () => set(ONBOARDING_KEY);

/** The browser's own answer for location, where the Permissions API exposes it. */
export async function locationPermission(): Promise<PermissionState | 'unknown'> {
  try {
    const status = await navigator.permissions?.query({ name: 'geolocation' as PermissionName });
    return status?.state ?? 'unknown';
  } catch {
    return 'unknown';
  }
}

export function notificationPermission(): NotificationPermission | 'unsupported' {
  return 'Notification' in globalThis ? Notification.permission : 'unsupported';
}
