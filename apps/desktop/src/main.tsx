import '@fontsource-variable/instrument-sans';
import '@fontsource/jetbrains-mono/400.css';
import '@fontsource/jetbrains-mono/500.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
// Before everything that reads the address: it takes "?assistant=off" out of there.
import './assistant/lock.ts';
import { App } from './App.tsx';
import { writeInTime } from './assistant/follow-desk.ts';
import { startHost } from './host/host-desk.ts';
import { host } from './host/host.ts';
import { hearOpened } from './host/near-desk.ts';
import { noteTrouble } from './report.ts';
import { ask, installed, openLinksOutside } from './shell.ts';
import { say } from './store.ts';
import './style.css';
import { T } from './texts.ts';
import { UPDATE } from './texts-update.ts';
import { updates } from './update.ts';

if (installed()) {
  openLinksOutside(document);
  // A page that is loaded again knows nothing of the line that the one before it had open.
  void ask('serial_close').catch(() => undefined);
  void hearOpened().catch(() => undefined);
}
if (host) startHost();
writeInTime();
void updates.start((version) => say({ tr: UPDATE.updated.tr.replace('{}', version), en: UPDATE.updated.en.replace('{}', version) })).catch(() => undefined);

// A piece of the page did not arrive: the line was cut, or a new version has taken its place since the page was opened.
window.addEventListener('unhandledrejection', ({ reason }) => {
  noteTrouble(reason);
  if (/dynamically imported module|module script failed/i.test(String(reason))) say(T.notThere, { label: T.loadAgain, run: () => location.reload() });
});

window.addEventListener('error', ({ error, message }) => noteTrouble(error ?? message));

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
