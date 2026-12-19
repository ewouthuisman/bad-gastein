import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';

export interface SlicerItem<K extends string> {
  key: K;
  label: ReactNode;
}

/**
 * A horizontal strip of tabs with a pill that slides to the chosen one. Too many to fit (the days in Planning): the
 * strip scrolls sideways and keeps the chosen one in view. Pair it with useSwipe on the content below.
 */
export function Slicer<K extends string>({
  items,
  value,
  onChange,
  label,
  extra,
}: {
  items: SlicerItem<K>[];
  /** Null: none chosen (another view, such as Beoordelen in Crazy 88). */
  value: K | null;
  onChange: (key: K) => void;
  label: string;
  /** Something fixed to the right of the strip, such as a filter button. */
  extra?: ReactNode;
}) {
  const strip = useRef<HTMLDivElement>(null);
  const [pill, setPill] = useState<{ left: number; width: number } | null>(null);
  const first = useRef(true);

  useLayoutEffect(() => {
    const el = strip.current;
    const on = el?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (!el || !on) {
      setPill(null);
      return;
    }
    const place = () => setPill({ left: on.offsetLeft, width: on.offsetWidth });
    place();
    // Scroll the strip itself (not the page) so the chosen tab sits in the middle.
    const target = on.offsetLeft - (el.clientWidth - on.offsetWidth) / 2;
    // At first straight there, after that smoothly.
    if (el.scrollWidth > el.clientWidth)
      el.scrollTo?.({ left: Math.max(0, target), behavior: first.current ? 'instant' : 'smooth' });
    first.current = false;
    // Labels can change width (a count in Beoordelen, a font that loads late).
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(place);
    ro?.observe(on);
    return () => ro?.disconnect();
  }, [value, items.length]);

  return (
    <div className="slicer-row">
      <div className="slicer" role="tablist" aria-label={label} ref={strip}>
        {pill && (
          <span className="slicer-pill" style={{ transform: `translateX(${pill.left}px)`, width: pill.width }} />
        )}
        {items.map((it) => (
          <button
            key={it.key}
            type="button"
            role="tab"
            aria-selected={value === it.key}
            className={value === it.key ? 'on' : ''}
            onClick={() => onChange(it.key)}
          >
            {it.label}
          </button>
        ))}
      </div>
      {extra}
    </div>
  );
}
