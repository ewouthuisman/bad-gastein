import { useEffect, useRef, type ReactNode, type TouchEvent } from 'react';

/** How far (px) a finger must travel sideways, and how much more sideways than up or down, to count as a swipe. */
const MIN_DX = 60;
const RATIO = 1.8;

/** A touch that starts here belongs to that element: a sideways scroller, a map, a slider, a text field. */
function ownsSwipe(target: EventTarget | null, pane: HTMLElement): boolean {
  for (let el = target as HTMLElement | null; el && el !== pane; el = el.parentElement) {
    if (el.matches('input, textarea, select, .maplibregl-map, [data-no-swipe]')) return true;
    if (el.scrollWidth > el.clientWidth + 1) {
      const o = getComputedStyle(el).overflowX;
      if (o === 'auto' || o === 'scroll') return true;
    }
  }
  return false;
}

/**
 * The content under a Slicer. A sideways swipe goes to the previous or next item (the page follows the finger a
 * little); any change, by swipe or by tap, slides the new content in from that side.
 */
export function SwipePane({
  index,
  count,
  onIndex,
  children,
}: {
  /** Null: not one of the swipeable items (no swiping, no slide). */
  index: number | null;
  count: number;
  onIndex: (index: number) => void;
  children: ReactNode;
}) {
  const pane = useRef<HTMLDivElement>(null);
  const start = useRef<{ x: number; y: number; sideways: boolean | null } | null>(null);
  const prev = useRef(index);
  const dir =
    index !== null && prev.current !== null && index !== prev.current ? (index > prev.current ? 'next' : 'prev') : '';
  useEffect(() => {
    prev.current = index;
  }, [index]);

  const follow = (dx: number) => {
    const el = pane.current?.firstElementChild as HTMLElement | null;
    if (!el) return;
    el.style.transition = dx ? 'none' : '';
    el.style.transform = dx ? `translateX(${dx}px)` : '';
  };

  function onTouchStart(e: TouchEvent) {
    start.current =
      index === null || e.touches.length !== 1 || ownsSwipe(e.target, e.currentTarget as HTMLElement)
        ? null
        : { x: e.touches[0].clientX, y: e.touches[0].clientY, sideways: null };
  }

  function onTouchMove(e: TouchEvent) {
    const s = start.current;
    if (!s || index === null) return;
    const dx = e.touches[0].clientX - s.x;
    const dy = e.touches[0].clientY - s.y;
    // Decide once, after a few pixels, whether this is a sideways swipe or a scroll.
    if (s.sideways === null && Math.hypot(dx, dy) > 10) s.sideways = Math.abs(dx) > Math.abs(dy) * RATIO;
    if (!s.sideways) return;
    // At the first or last item the page only gives a little.
    const edge = (dx > 0 && index === 0) || (dx < 0 && index === count - 1);
    follow(dx * (edge ? 0.12 : 0.35));
  }

  function onTouchEnd(e: TouchEvent) {
    const s = start.current;
    start.current = null;
    follow(0);
    if (!s?.sideways || index === null) return;
    const dx = e.changedTouches[0].clientX - s.x;
    const dy = e.changedTouches[0].clientY - s.y;
    if (Math.abs(dx) < MIN_DX || Math.abs(dx) < Math.abs(dy) * RATIO) return;
    const to = index + (dx < 0 ? 1 : -1);
    if (to >= 0 && to < count) onIndex(to);
  }

  return (
    <div
      ref={pane}
      className="swipe-pane"
      onTouchStart={onTouchStart}
      onTouchMove={onTouchMove}
      onTouchEnd={onTouchEnd}
      onTouchCancel={() => {
        start.current = null;
        follow(0);
      }}
    >
      <div key={index ?? 'other'} className={dir ? `slide-in-${dir}` : undefined}>
        {children}
      </div>
    </div>
  );
}
