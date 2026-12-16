import { useEffect, useState } from 'react';

/**
 * The phone's compass: which way the top of the screen points, in degrees clockwise from north.
 *
 * Android (Chrome) sends `deviceorientationabsolute` with alpha/beta/gamma relative to north; iPhone (Safari) sends
 * `deviceorientation` with its own `webkitCompassHeading`, and only after `requestCompass` asked in a tap.
 */

type PermissionFn = () => Promise<'granted' | 'denied' | 'default'>;
type OrientationEvent = DeviceOrientationEvent & { webkitCompassHeading?: number };

const RAD = Math.PI / 180;
/** Change in degrees needed before the heading is passed on: a compass shivers. */
const MIN_CHANGE = 4;
/** How often at most a new heading is passed on. */
const EVERY_MS = 150;

/**
 * Where the phone points, from the W3C angles (rotation Z-X'-Y'' of alpha, beta, gamma, with x east and y north).
 * Held flat that is where the top of the phone points; held upright, where its back (the camera) points. In between
 * both point the same way, so their sum never vanishes in a hand. Null when it cannot tell (on its side, flat).
 */
export function headingFromAngles(alpha: number, beta: number, gamma: number): number | null {
  const [ca, sa] = [Math.cos(alpha * RAD), Math.sin(alpha * RAD)];
  const [cb, sb] = [Math.cos(beta * RAD), Math.sin(beta * RAD)];
  const [cg, sg] = [Math.cos(gamma * RAD), Math.sin(gamma * RAD)];
  // The top of the phone (device y axis), east and north parts.
  const topE = -cb * sa;
  const topN = cb * ca;
  // The back of the phone (minus the device z axis).
  const backE = -(ca * sg + sa * sb * cg);
  const backN = -(sa * sg - ca * sb * cg);
  const e = topE + backE;
  const n = topN + backN;
  if (Math.hypot(e, n) < 0.2) return null;
  return (Math.atan2(e, n) / RAD + 360) % 360;
}

function screenAngle(): number {
  const a = typeof screen !== 'undefined' ? screen.orientation?.angle : undefined;
  if (typeof a === 'number') return a;
  const legacy = (window as Window & { orientation?: number }).orientation;
  return typeof legacy === 'number' ? legacy : 0;
}

/** The heading of the top of the screen from one orientation event, or null when the event has none. */
export function headingOf(e: OrientationEvent, absolute: boolean): number | null {
  let h: number | null = null;
  if (typeof e.webkitCompassHeading === 'number' && e.webkitCompassHeading >= 0) h = e.webkitCompassHeading;
  else if ((absolute || e.absolute) && e.alpha != null && e.beta != null && e.gamma != null)
    h = headingFromAngles(e.alpha, e.beta, e.gamma);
  if (h == null) return null;
  return (h + screenAngle() + 360) % 360;
}

/** The smallest turn from `a` to `b`, -180..180, positive clockwise. */
export function turn(a: number, b: number): number {
  return ((b - a + 540) % 360) - 180;
}

export function compassSupported(): boolean {
  return typeof window !== 'undefined' && 'DeviceOrientationEvent' in window;
}

/**
 * Asks for the compass where the browser wants that (iPhone). Call it straight from a tap: Safari refuses it
 * otherwise. True when the compass may be used.
 */
export function requestCompass(): Promise<boolean> {
  if (!compassSupported()) return Promise.resolve(false);
  const ask = (DeviceOrientationEvent as unknown as { requestPermission?: PermissionFn }).requestPermission;
  if (typeof ask !== 'function') return Promise.resolve(true);
  try {
    return ask()
      .then((r) => r === 'granted')
      .catch(() => false);
  } catch {
    return Promise.resolve(false);
  }
}

/** The phone's heading while `on`, smoothed; null without a compass, before its first reading or when off. */
export function useCompass(on: boolean): number | null {
  const [heading, setHeading] = useState<number | null>(null);

  useEffect(() => {
    if (!on || !compassSupported()) return;
    const absolute = 'ondeviceorientationabsolute' in window;
    const type = absolute ? 'deviceorientationabsolute' : 'deviceorientation';
    // Smoothed as a vector, so 359° and 1° average to north and not to south.
    let x = 0;
    let y = 0;
    let shown: number | null = null;
    let lastAt = 0;
    const onEvent = (ev: Event) => {
      const h = headingOf(ev as OrientationEvent, absolute);
      if (h == null) return;
      const k = shown == null ? 1 : 0.25;
      x += (Math.sin(h * RAD) - x) * k;
      y += (Math.cos(h * RAD) - y) * k;
      const smooth = (Math.atan2(x, y) / RAD + 360) % 360;
      const now = Date.now();
      if (shown != null && (Math.abs(turn(shown, smooth)) < MIN_CHANGE || now - lastAt < EVERY_MS)) return;
      shown = smooth;
      lastAt = now;
      setHeading(Math.round(smooth));
    };
    window.addEventListener(type, onEvent);
    return () => window.removeEventListener(type, onEvent);
  }, [on]);

  return on ? heading : null;
}
