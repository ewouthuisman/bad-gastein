import { lazy, type ComponentType } from 'react';

const RELOADED = 'chunk-reload-at';

/**
 * React.lazy for one named export, with one page reload when the chunk cannot be fetched. That happens after a
 * new deploy: an open page asks for a chunk name the server no longer has. The reload picks up the new version;
 * the timestamp keeps a chunk that is really missing (offline, not precached yet) from reloading in a loop.
 * The error then reaches the ErrorBoundary around the tab.
 */
export function lazyNamed<M, K extends keyof M>(load: () => Promise<M>, name: K) {
  return lazy(async () => {
    try {
      const m = await load();
      // eslint-disable-next-line @typescript-eslint/no-explicit-any -- lazy() takes a component with any props
      return { default: m[name] as ComponentType<any> };
    } catch (err) {
      const last = Number(sessionStorage.getItem(RELOADED) ?? 0);
      if (navigator.onLine && Date.now() - last > 30_000) {
        sessionStorage.setItem(RELOADED, String(Date.now()));
        location.reload();
        return new Promise<never>(() => {});
      }
      throw err;
    }
  }) as unknown as M[K];
}
