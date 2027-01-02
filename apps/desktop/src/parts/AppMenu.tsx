import { useEffect } from 'react';
import { askAddress } from '../arrivals.ts';
import { hasFaults, hasKits, hasLessons } from '../content.ts';
import { host } from '../host/host.ts';
import { runCommand, useOffers } from '../menu.ts';
import { go, newProject, openFile, say, setLang, setLook, useApp } from '../store.ts';
import { M } from '../texts-menu.ts';
import { T } from '../texts.ts';
import { CommandSearch, openSearch } from './CommandSearch.tsx';
import { KeyList, openKeys } from './KeyList.tsx';

const MAC = /Mac|iP(?:hone|ad|od)/.test(globalThis.navigator?.userAgent ?? '');

/** Asks for a file of the computer and opens it. */
function pickFile(): void {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.coff,.json,.zip,.html,.coffchip';
  input.onchange = async () => {
    const [file] = input.files ?? [];
    if (file && !(await openFile(file))) say(T.badFile);
  };
  input.click();
}

const toFull = (): void => void (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => say(M.noFull));

/** The keys of commands that are there on every screen. `k` on a Mac stays with the editor when it is pressed with Ctrl. */
const KEYS: Record<string, string> = { k: 'help.search', o: 'file.open' };

/** What the app can do on every screen, and the search over all commands. */
export function AppMenu() {
  const look = useApp((s) => s.look);
  const lang = useApp((s) => s.lang);
  useOffers('app', {
    'file.new': { run: () => void newProject() },
    'file.open': { run: pickFile },
    'file.address': { run: askAddress },
    'file.recent': { run: () => go({ screen: 'home' }) },
    ...(hasLessons && { 'file.example': { run: () => go({ screen: 'lessons' }) } }),
    ...(hasKits && { 'file.kits': { run: () => go({ screen: 'kits' }) } }),
    'view.look': { run: () => setLook(look === 'dark' ? 'light' : 'dark'), label: look === 'dark' ? T.lookLight : T.lookDark },
    'view.lang': { run: () => setLang(lang === 'tr' ? 'en' : 'tr') },
    'view.full': { run: toFull, not: !document.fullscreenEnabled && M.noFull },
    'tools.calc': { run: () => go({ screen: 'tools' }) },
    'tools.assistant': { run: () => go({ screen: 'assistant' }) },
    'help.search': { run: openSearch },
    'help.keys': { run: openKeys },
    'help.parts': { run: () => go({ screen: 'parts' }) },
    ...(hasFaults && { 'help.faults': { run: () => go({ screen: 'faults', query: '' }) } }),
    // How to tell us is written on that page.
    'help.report': { run: () => go({ screen: 'about' }) },
    'help.about': { run: () => go({ screen: 'about' }) },
  });
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.altKey || e.shiftKey || (e.target as Element | null)?.closest?.('dialog')) return;
      // Inside of an editor these open a file of that and fill the screen with all of it.
      if (host && (e.key === 'F11' || e.key.toLowerCase() === 'o')) return;
      const id = e.key === 'F11' ? 'view.full' : (MAC ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey) ? KEYS[e.key.toLowerCase()] : undefined;
      if (id && runCommand(id)) e.preventDefault();
    };
    // Before the editor, which has a use of its own for some of them.
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, []);
  return (
    <>
      <CommandSearch />
      <KeyList />
    </>
  );
}
