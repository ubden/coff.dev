import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { findCommands, runCommand, useMenu, type Line } from '../menu.ts';
import '../style-menu.css';
import { useApp, useText } from '../store.ts';
import { M } from '../texts-menu.ts';
import { Icon } from './Icon.tsx';

let open = false;
const listeners = new Set<() => void>();
const set = (to: boolean) => {
  open = to;
  for (const l of listeners) l();
};
/** Opens the search over all commands. */
export const openSearch = (): void => set(true);

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

/** Stands in the window once. Empty while nobody searches. */
export function CommandSearch() {
  const shown = useSyncExternalStore(subscribe, () => open);
  return shown ? <Search onClose={() => set(false)} /> : null;
}

function Search({ onClose }: { onClose: () => void }) {
  const text = useText();
  const lang = useApp((s) => s.lang);
  useMenu();
  const [typed, setTyped] = useState('');
  const [at, setAt] = useState(0);
  const box = useRef<HTMLDialogElement>(null);
  const list = useRef<HTMLUListElement>(null);
  /** A command may want the cursor for itself, so it runs when the dialog is gone. */
  const then = useRef<string>(undefined);
  useEffect(() => box.current?.showModal(), []);
  const found = findCommands(typed, lang);
  const now = Math.min(at, found.length - 1);
  useEffect(() => void list.current?.children[now]?.scrollIntoView({ block: 'nearest' }), [now, typed]);
  const choose = (line: Line | undefined) => {
    if (!line || line.not) return;
    then.current = line.entry.id;
    box.current?.close();
  };
  return (
    <dialog
      ref={box}
      className="commands"
      aria-label={text(M.search)}
      onClose={() => {
        onClose();
        const id = then.current;
        if (id) requestAnimationFrame(() => runCommand(id));
      }}
      onClick={(e) => e.target === box.current && box.current.close()}
      onKeyDown={(e) => {
        const way = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
        if (way && found.length) setAt((now + way + found.length) % found.length);
        else if (e.key === 'Enter') choose(found[now]);
        else return;
        e.preventDefault();
      }}
    >
      <label className="commands-field">
        <Icon name="search" />
        <input
          autoFocus
          type="text"
          role="combobox"
          aria-expanded="true"
          aria-controls="commands-list"
          aria-activedescendant={found[now] && `command-${found[now].entry.id}`}
          aria-label={text(M.search)}
          placeholder={text(M.searchHint)}
          spellCheck={false}
          autoComplete="off"
          value={typed}
          onChange={(e) => (setTyped(e.target.value), setAt(0))}
        />
      </label>
      <ul ref={list} id="commands-list" role="listbox" aria-label={text(M.search)}>
        {found.map((line, i) => (
          <li key={line.entry.id} id={`command-${line.entry.id}`} role="option" aria-selected={i === now} aria-disabled={!!line.not} onPointerMove={() => setAt(i)} onClick={() => choose(line)}>
            <span>
              {text(line.label)}
              {line.on && <em>{text(M.now)}</em>}
            </span>
            {line.not ? <small>{text(line.not)}</small> : line.key && <kbd>{line.key}</kbd>}
          </li>
        ))}
      </ul>
      {!found.length && <p className="quiet">{text(M.none)}</p>}
    </dialog>
  );
}
