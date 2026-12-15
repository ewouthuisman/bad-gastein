import { useEffect, useRef, useState } from 'react';

const SCREENS = [
  {
    icon: '🗺️',
    title: 'Dit is de Kaart',
    text: 'Zie waar iedereen is, vind restaurants en après-bars, en vraag met de knop ‘Waar ben je?’ iemand de app even te openen.',
  },
  {
    icon: '⛷️',
    title: 'Dit is Berg',
    text: 'Navigatie over de pistes, live liftstatus, het weer en de pistekaarten. In Huis staat alles over het huis.',
  },
  {
    icon: '🍻',
    title: 'Dit is Soipie',
    text: 'Log je drankjes en vraag Soipie wat je wilt: een stemming klaarzetten, een herinnering of een plek toevoegen. In Planning stem je over de dag.',
  },
] as const;

/** Three short screens at the very first start, before the questions about location and notifications. */
export function OnboardingTour({ onDone }: { onDone: () => void }) {
  const [i, setI] = useState(0);
  const heading = useRef<HTMLHeadingElement>(null);
  const screen = SCREENS[i];
  const last = i === SCREENS.length - 1;

  // A screen reader hears the new screen; focus stays inside the dialog.
  useEffect(() => heading.current?.focus(), [i]);

  return (
    <div className="card tour" role="dialog" aria-modal="true" aria-label="Rondleiding">
      <div className="tour-icon" aria-hidden="true">
        {screen.icon}
      </div>
      <h2 ref={heading} tabIndex={-1}>
        {screen.title}
      </h2>
      <p>{screen.text}</p>
      <div className="tour-dots" aria-label={`Scherm ${i + 1} van ${SCREENS.length}`} role="img">
        {SCREENS.map((s, n) => (
          <span key={s.title} className={n === i ? 'on' : undefined} />
        ))}
      </div>
      <div className="row actions tour-actions">
        {i > 0 ? (
          <button type="button" className="btn" onClick={() => setI(i - 1)}>
            Terug
          </button>
        ) : (
          <button type="button" className="btn" onClick={onDone}>
            Overslaan
          </button>
        )}
        <button type="button" className="btn primary" onClick={() => (last ? onDone() : setI(i + 1))}>
          {last ? 'Aan de slag' : 'Volgende'}
        </button>
      </div>
    </div>
  );
}
