import { motionAllowed } from './motion';

type ViewTransitionDocument = Document & {
  startViewTransition?: (update: () => Promise<void>) => { updateCallbackDone: Promise<void>; finished: Promise<void>; ready: Promise<void> };
};

/** Wartet auf einen Wechsel des System-Schemas, höchstens 300 ms; ohne Wechsel löst es nach der Frist auf. */
function schemeSettled(): Promise<void> {
  if (typeof window.matchMedia !== 'function') return Promise.resolve();
  const query = window.matchMedia('(prefers-color-scheme: dark)');
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      query.removeEventListener('change', done);
      resolve();
    };
    const timer = setTimeout(done, 300);
    query.addEventListener('change', done);
  });
}

/**
 * Führt einen Theme-Wechsel als View Transition aus, wenn der Browser sie kann und Bewegung erlaubt ist.
 * Sonst wird nur `apply` ausgeführt. Fehler von `apply` kommen beim Aufrufer an.
 */
export async function withThemeTransition(apply: () => Promise<void>): Promise<void> {
  const doc = document as ViewTransitionDocument;
  if (typeof doc.startViewTransition !== 'function' || !motionAllowed()) {
    await apply();
    return;
  }
  const transition = doc.startViewTransition(async () => {
    // Vor apply anmelden: ein change-Ereignis während der IPC-Antwort darf nicht verloren gehen.
    const settled = schemeSettled();
    await apply();
    await settled;
  });
  transition.finished.catch(() => undefined);
  transition.ready?.catch(() => undefined);
  await transition.updateCallbackDone;
}
