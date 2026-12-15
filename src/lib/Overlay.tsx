import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';

/**
 * A pop-up over the page, ending above the tab bar. Rendered on <body>: inside the scrolling page iOS keeps a
 * fixed element within the page, under the tab bar.
 */
export function Overlay({ onClose, children }: { onClose?: () => void; children: ReactNode }) {
  return createPortal(
    <div className="overlay" onClick={(e) => onClose && e.target === e.currentTarget && onClose()}>
      {children}
    </div>,
    document.body,
  );
}
