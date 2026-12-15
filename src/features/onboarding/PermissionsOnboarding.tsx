import { useEffect, useState } from 'react';
import { useMyLocation } from '../location/LocationProvider';
import { pushSupported, subscribePush } from '../push/subscribe';
import { locationPermission, markOnboardingDone, notificationPermission, onboardingDone } from './prefs';
import { Overlay } from '../../lib/Overlay';
import { OnboardingTour } from './OnboardingTour';

type Step = 'todo' | 'busy' | 'on' | 'off';

/**
 * Shown once, at the first start: a short tour of the tabs, then share location and allow notifications. Browsers only show their own
 * permission prompt after a tap, so each is a button. The answers are remembered on this device and the
 * screen never comes back, also not after an update.
 */
export function PermissionsOnboarding() {
  const { shareNow } = useMyLocation();
  const [open, setOpen] = useState(false);
  const [touring, setTouring] = useState(true);
  const [loc, setLoc] = useState<Step>('todo');
  const [push, setPush] = useState<Step>('todo');
  const canPush = pushSupported();

  useEffect(() => {
    if (onboardingDone()) return;
    let live = true;
    void locationPermission().then((l) => {
      if (!live) return;
      const n = notificationPermission();
      // Both already decided: almost always someone who used the app before this screen existed. They know the
      // tabs already, so no tour either.
      if (l !== 'prompt' && l !== 'unknown' && n !== 'default') {
        markOnboardingDone();
        return;
      }
      if (l === 'granted') setLoc('on');
      if (l === 'denied') setLoc('off');
      if (n === 'granted') setPush('on');
      if (n === 'denied') setPush('off');
      setOpen(true);
    });
    return () => {
      live = false;
    };
  }, []);

  if (!open) return null;

  function close() {
    markOnboardingDone();
    setOpen(false);
  }

  if (touring)
    return (
      <Overlay>
        <OnboardingTour onDone={() => setTouring(false)} />
      </Overlay>
    );

  async function askLocation() {
    setLoc('busy');
    setLoc((await shareNow()) ? 'on' : 'off');
  }

  async function askPush() {
    setPush('busy');
    setPush((await subscribePush()).ok ? 'on' : 'off');
  }

  const allDone = loc !== 'todo' && loc !== 'busy' && (!canPush || (push !== 'todo' && push !== 'busy'));

  return (
    <Overlay>
      <div className="card" role="dialog" aria-label="Welkom">
        <h2>Welkom 👋</h2>
        <p className="muted">Twee dingen om de app goed te laten werken. Je hoeft dit maar één keer te doen.</p>

        <h3>📍 Locatie delen</h3>
        <p className="muted">Zo zie je elkaar op de kaart en werkt navigatie.</p>
        {loc === 'on' ? (
          <p>Locatie staat aan ✅</p>
        ) : loc === 'off' ? (
          <p className="error">
            Geen locatie. Je kunt het later aanzetten via je profiel of de instellingen van je telefoon.
          </p>
        ) : (
          <button type="button" className="btn primary" onClick={() => void askLocation()} disabled={loc === 'busy'}>
            {loc === 'busy' ? 'Locatie zoeken…' : 'Locatie delen'}
          </button>
        )}

        <h3>🔔 Meldingen</h3>
        <p className="muted">Voor besluiten, stemherinneringen en als iemand vraagt waar je bent.</p>
        {!canPush ? (
          <p className="muted">Meldingen kunnen pas aan als de app op je beginscherm staat.</p>
        ) : push === 'on' ? (
          <p>Meldingen staan aan ✅</p>
        ) : push === 'off' ? (
          <p className="error">
            Meldingen staan uit. Je kunt ze later aanzetten via je profiel of de instellingen van je telefoon.
          </p>
        ) : (
          <button type="button" className="btn primary" onClick={() => void askPush()} disabled={push === 'busy'}>
            Meldingen aanzetten
          </button>
        )}

        <div className="row actions">
          <button type="button" className={allDone ? 'btn primary' : 'btn'} onClick={close}>
            {allDone ? 'Klaar' : 'Later'}
          </button>
        </div>
      </div>
    </Overlay>
  );
}

/** Every start: if notifications were allowed, store this device's subscription again without asking. */
export function PushKeepAlive() {
  useEffect(() => {
    if (notificationPermission() === 'granted') void subscribePush({ prompt: false });
  }, []);
  return null;
}
