import '@fontsource-variable/instrument-sans';
import '@fontsource/jetbrains-mono/400.css';
import '@fontsource/jetbrains-mono/500.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import { installed, openLinksOutside } from './shell.ts';
import { say } from './store.ts';
import './style.css';
import { UPDATE } from './texts-update.ts';
import { updates } from './update.ts';

if (installed()) openLinksOutside(document);
void updates.start((version) => say({ tr: UPDATE.updated.tr.replace('{}', version), en: UPDATE.updated.en.replace('{}', version) })).catch(() => undefined);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
