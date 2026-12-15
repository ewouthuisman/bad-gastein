import { dismissNotice, useOutbox } from './outbox';

/**
 * What the server refused after it had waited for signal (a poll decided meanwhile, a Crazy 88 task someone else
 * got first). Shown once, above the tab bar, until tapped away. What still waits is shown where it was done.
 */
export function OutboxNotices() {
  const { notices } = useOutbox();
  if (!notices.length) return null;
  return (
    <div className="outbox-notices" role="status">
      {notices.map((n) => (
        <div key={n.id} className="toast row">
          <span>{n.text}</span>
          <button type="button" className="btn small" onClick={() => dismissNotice(n.id)}>
            Oké
          </button>
        </div>
      ))}
    </div>
  );
}
