import { useRef, type PointerEvent } from 'react';

const HOLD_MS = 500;
const SLOP_PX = 10;

/**
 * Press and hold: calls onLongPress after half a second without moving (scrolling cancels it). Spread the
 * handlers on the element; `fired()` in its click handler says the click was the end of a long press.
 */
export function useLongPress(onLongPress: () => void) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const start = useRef<{ x: number; y: number } | null>(null);
  const didFire = useRef(false);
  const clear = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    start.current = null;
  };
  return {
    handlers: {
      onPointerDown: (e: PointerEvent) => {
        if (e.button !== 0) return;
        didFire.current = false;
        start.current = { x: e.clientX, y: e.clientY };
        timer.current = setTimeout(() => {
          didFire.current = true;
          clear();
          navigator.vibrate?.(10);
          onLongPress();
        }, HOLD_MS);
      },
      onPointerMove: (e: PointerEvent) => {
        const s = start.current;
        if (s && Math.hypot(e.clientX - s.x, e.clientY - s.y) > SLOP_PX) clear();
      },
      onPointerUp: clear,
      onPointerLeave: clear,
      onPointerCancel: clear,
      onContextMenu: (e: { preventDefault: () => void }) => e.preventDefault(),
    },
    /** True once after a long press, so the click that follows it is ignored. */
    fired: () => {
      const f = didFire.current;
      didFire.current = false;
      return f;
    },
  };
}
