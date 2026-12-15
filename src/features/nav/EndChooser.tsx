import type { End, NavTarget } from './target';

/** Asks where to go on a lift or piste: up to the top (berg) or down to the bottom (dal). */
export function EndChooser({
  target,
  open,
  onPick,
}: {
  target: NavTarget;
  open?: boolean;
  onPick: (end: End) => void;
}) {
  const lift = target.kind === 'lift';
  return (
    <div className="end-chooser">
      <h2 style={{ marginTop: 0 }}>
        <span aria-hidden="true">{lift ? '🚡' : '⛷️'}</span> {target.title}
      </h2>
      {open != null && <p className="muted">{open ? 'Open' : 'Dicht'}</p>}
      <p>Waar wil je naartoe: berg of dal?</p>
      <div className="row end-buttons">
        <button type="button" className="btn primary" onClick={() => onPick('berg')}>
          ⬆ Berg{lift ? ' (bergstation)' : ' (begin piste)'}
        </button>
        <button type="button" className="btn primary" onClick={() => onPick('dal')}>
          ⬇ Dal{lift ? ' (dalstation)' : ' (einde piste)'}
        </button>
      </div>
    </div>
  );
}
