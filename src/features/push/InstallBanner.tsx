import { useState } from 'react';
import { InstallGuide } from './InstallGuide';
import { isStandalone } from './subscribe';
import { Overlay } from '../../lib/Overlay';

const KEY = 'install-banner-dismissed';

function dismissed(): boolean {
  try {
    return localStorage.getItem(KEY) === '1';
  } catch {
    return false;
  }
}

export const shouldShowInstallBanner = () => !isStandalone() && !dismissed();

/** First-launch hint for people who opened the shared link in the browser instead of the installed app. */
export function InstallBanner({ onClose }: { onClose?: () => void }) {
  const [hidden, setHidden] = useState(() => !shouldShowInstallBanner());
  if (hidden) return null;
  function close() {
    try {
      localStorage.setItem(KEY, '1');
    } catch {
      /* private mode: the banner simply shows again next time */
    }
    setHidden(true);
    onClose?.();
  }
  return (
    <Overlay onClose={() => close()}>
      <div className="card" role="dialog" aria-label="Installeren">
        <InstallGuide />
        <p className="muted">Geïnstalleerd werkt alles beter: meldingen, volledig scherm en offline kaarten.</p>
        <button type="button" className="btn" onClick={close}>
          Later
        </button>
      </div>
    </Overlay>
  );
}
