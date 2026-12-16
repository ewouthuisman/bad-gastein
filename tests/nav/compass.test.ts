import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { headingFromAngles, headingOf, requestCompass, turn, useCompass } from '../../src/features/nav/compass';
import { turnHint } from '../../src/features/nav/NavScreen';

const near = (a: number | null, b: number) => expect(Math.abs(turn(a!, b))).toBeLessThan(0.5);

describe('compass', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    delete (window as unknown as Record<string, unknown>).ondeviceorientationabsolute;
  });

  it('reads where the phone points, flat, tilted or upright', () => {
    near(headingFromAngles(0, 0, 0), 0); // flat, top to the north
    near(headingFromAngles(90, 0, 0), 270); // turned left a quarter: top to the west
    near(headingFromAngles(0, 90, 0), 0); // upright, camera to the north
    near(headingFromAngles(270, 45, 0), 90); // tilted towards you, facing east
    near(headingFromAngles(350, 60, 0), 10);
  });

  it('takes the iPhone heading as it is, and skips events without north', () => {
    near(headingOf({ webkitCompassHeading: 123, alpha: 5, beta: 0, gamma: 0 } as never, false), 123);
    expect(headingOf({ alpha: 5, beta: 0, gamma: 0, absolute: false } as never, false)).toBeNull();
    near(headingOf({ alpha: 90, beta: 0, gamma: 0, absolute: false } as never, true), 270);
  });

  it('says which way to turn', () => {
    expect(turn(350, 10)).toBe(20);
    expect(turn(10, 350)).toBe(-20);
    expect(turnHint(0, 20)).toBeNull();
    expect(turnHint(0, 90)).toMatch(/rechts/);
    expect(turnHint(0, 270)).toMatch(/links/);
    expect(turnHint(10, 180)).toMatch(/om/);
  });

  it('follows the phone through orientation events', () => {
    vi.stubGlobal('DeviceOrientationEvent', class {});
    (window as unknown as Record<string, unknown>).ondeviceorientationabsolute = null;
    const { result, rerender } = renderHook(({ on }) => useCompass(on), { initialProps: { on: true } });
    expect(result.current).toBeNull();
    const send = (alpha: number) => {
      const e = new Event('deviceorientationabsolute');
      Object.assign(e, { alpha, beta: 0, gamma: 0, absolute: true });
      act(() => void window.dispatchEvent(e));
    };
    send(90);
    expect(result.current).toBe(270);
    rerender({ on: false });
    expect(result.current).toBeNull();
  });

  it('asks the iPhone for permission, and needs none elsewhere', async () => {
    vi.stubGlobal('DeviceOrientationEvent', class {});
    expect(await requestCompass()).toBe(true);
    const requestPermission = vi.fn(async () => 'denied');
    vi.stubGlobal('DeviceOrientationEvent', Object.assign(class {}, { requestPermission }));
    expect(await requestCompass()).toBe(false);
    expect(requestPermission).toHaveBeenCalled();
  });
});
