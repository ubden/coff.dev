import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { MENUS, type Entry, type Menu } from '../menu-list.ts';
import { lineOf, runCommand, useMenu } from '../menu.ts';
import '../style-menu.css';
import { useText } from '../store.ts';
import { M } from '../texts-menu.ts';
import { MOD } from '../files.ts';
import { openSearch } from './CommandSearch.tsx';
import { Icon } from './Icon.tsx';

/** Below this width the menus stand behind one button. The same number is in style-menu.css. */
const NARROW = 820;

/** The commands of a menu, with the reason for each that cannot be used now. */
function Commands({ menu, onDone }: { menu: Menu; onDone: () => void }) {
  const text = useText();
  useMenu();
  const [why, setWhy] = useState('');
  const about = (entry: Entry) => {
    const { not } = lineOf(entry);
    return () => setWhy(not ? text(not) : '');
  };
  return (
    <>
      {menu.groups.map((group, i) => (
        <div key={i} role="group" className="menu-group">
          {group.map((entry) => {
            const { label, key, on, not } = lineOf(entry);
            return (
              <button
                key={entry.id}
                type="button"
                role={on === undefined ? 'menuitem' : 'menuitemcheckbox'}
                aria-checked={on}
                aria-disabled={!!not}
                aria-description={not && text(not)}
                aria-keyshortcuts={entry.key?.replace('Mod', MOD === '⌘' ? 'Meta' : 'Control')}
                data-command={entry.id}
                tabIndex={-1}
                onPointerEnter={about(entry)}
                onFocus={about(entry)}
                onClick={() => {
                  if (not) return setWhy(text(not));
                  onDone();
                  runCommand(entry.id);
                }}
              >
                <span className="menu-tick">{on && <Icon name="tick" size={15} />}</span>
                <span>{text(label)}</span>
                {key && <kbd>{key}</kbd>}
              </button>
            );
          })}
        </div>
      ))}
      <p className="menu-why" role="status">
        {why}
      </p>
    </>
  );
}

const itemsIn = (box: Element | null | undefined): HTMLElement[] => [...(box?.querySelectorAll<HTMLElement>('[role^="menuitem"]') ?? [])];

/** Arrows, Home, End and first letters move through the open list. */
function walk(e: KeyboardEvent, box: Element | null): boolean {
  const all = itemsIn(box);
  const at = all.indexOf(document.activeElement as HTMLElement);
  const to = e.key === 'ArrowDown' ? (at + 1) % all.length : e.key === 'ArrowUp' ? (at <= 0 ? all.length : at) - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? all.length - 1 : -1;
  if (to >= 0) return all[to]?.focus(), true;
  if (e.key.length !== 1 || e.ctrlKey || e.metaKey || e.altKey || e.key === ' ') return false;
  const letter = e.key.toLocaleLowerCase();
  const next = [...all.slice(at + 1), ...all.slice(0, at + 1)].find((b) => b.textContent?.trim().toLocaleLowerCase().startsWith(letter));
  next?.focus();
  return !!next;
}

/** The menu at the top of the window: one word for each, and one button for all of them where there is no room. */
export function MenuBar() {
  const text = useText();
  const [width, setWidth] = useState(window.innerWidth);
  useEffect(() => {
    const look = () => setWidth(window.innerWidth);
    window.addEventListener('resize', look);
    return () => window.removeEventListener('resize', look);
  }, []);
  const narrow = width <= NARROW;
  const [open, setOpen] = useState<string | null>(null);
  /** In the narrow window: the menu whose commands are unfolded. */
  const [part, setPart] = useState<string | null>(null);
  const bar = useRef<HTMLElement>(null);
  /** What had the cursor before the menu took it. */
  const before = useRef<HTMLElement | null>(null);
  /** The keyboard opened it, so the first command gets the cursor. */
  const byKey = useRef(false);

  const list = () => bar.current?.querySelector('.menu-box') ?? null;
  const close = (back = true) => {
    setOpen(null);
    setPart(null);
    if (back && bar.current?.contains(document.activeElement)) before.current?.isConnected ? before.current.focus() : (document.activeElement as HTMLElement).blur();
    before.current = null;
  };
  const show = (id: string) => {
    if (!open && !bar.current?.contains(document.activeElement)) before.current = document.activeElement as HTMLElement;
    setOpen(id);
  };
  useLayoutEffect(() => {
    if (open && byKey.current) itemsIn(list())[0]?.focus();
    byKey.current = false;
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const away = (e: Event) => !bar.current?.contains(e.target as Node) && close(false);
    window.addEventListener('pointerdown', away, true);
    window.addEventListener('focusin', away);
    return () => {
      window.removeEventListener('pointerdown', away, true);
      window.removeEventListener('focusin', away);
    };
  }, [open]);

  const go = (id: string, way: number) => {
    const at = MENUS.findIndex((m) => m.id === id);
    return MENUS[(at + way + MENUS.length) % MENUS.length]!.id;
  };
  const head = (id: string) => bar.current?.querySelector<HTMLElement>(`[data-menu="${id}"]`);
  const keys = (e: KeyboardEvent) => {
    const act = () => (e.preventDefault(), e.stopPropagation());
    if (open) {
      if (e.key === 'Escape') {
        act();
        const id = open;
        setOpen(null);
        setPart(null);
        return (narrow ? bar.current?.querySelector<HTMLElement>('.menu-all') : head(id))?.focus();
      }
      if (e.key === 'Tab') return close();
      if (!narrow && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
        act();
        byKey.current = true;
        return setOpen(go(open, e.key === 'ArrowLeft' ? -1 : 1));
      }
      if (walk(e, list())) return act();
      // Letters belong to the menu while it is open, and not to the desk behind it.
      if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && e.key !== ' ') act();
      return;
    }
    const id = (e.target as HTMLElement).dataset['menu'];
    if (!id) return;
    if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') {
      act();
      byKey.current = true;
      show(id);
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      act();
      head(go(id, e.key === 'ArrowLeft' ? -1 : 1))?.focus();
    }
  };

  const search = (
    <button type="button" className="menu-search" aria-label={`${text(M.search)} (${MOD}K)`} title={`${text(M.search)} (${MOD}K)`} onClick={() => openSearch()}>
      <Icon name="search" size={16} />
      <span>{text(M.search)}</span>
      <kbd>{MOD}K</kbd>
    </button>
  );
  if (narrow)
    return (
      <nav ref={bar} className="menus narrow" aria-label={text(M.menu)} onKeyDown={keys}>
        <button type="button" className="menu-all" aria-haspopup="menu" aria-expanded={!!open} onClick={() => (open ? close() : show('all'))}>
          <Icon name="menu" />
          <span>{text(M.menu)}</span>
        </button>
        {open && (
          <div className="menu-box" role="menu" aria-label={text(M.menu)}>
            {MENUS.map((m) => (
              <div key={m.id} className="menu-part">
                <button type="button" role="menuitem" aria-expanded={part === m.id} onClick={() => setPart(part === m.id ? null : m.id)}>
                  <span>{text(m.label)}</span>
                  <Icon name={part === m.id ? 'up' : 'down'} size={16} />
                </button>
                {part === m.id && <Commands menu={m} onDone={close} />}
              </div>
            ))}
          </div>
        )}
        {search}
      </nav>
    );
  return (
    <nav ref={bar} className="menus" aria-label={text(M.menu)} onKeyDown={keys}>
      <div role="menubar">
        {MENUS.map((m, i) => (
          <div key={m.id} className="menu">
            <button
              type="button"
              role="menuitem"
              data-menu={m.id}
              aria-haspopup="menu"
              aria-expanded={open === m.id}
              tabIndex={(open ?? MENUS[0]!.id) === m.id || (!open && i === 0) ? 0 : -1}
              // The cursor of a text stays where it is, so that cut and copy know what is meant.
              onPointerDown={(e) => e.preventDefault()}
              onClick={() => (open === m.id ? close() : show(m.id))}
              onPointerEnter={() => open && open !== m.id && setOpen(m.id)}
            >
              {text(m.label)}
            </button>
            {open === m.id && (
              <div className="menu-box" role="menu" aria-label={text(m.label)} onPointerDown={(e) => e.preventDefault()}>
                <Commands menu={m} onDone={close} />
              </div>
            )}
          </div>
        ))}
      </div>
      {search}
    </nav>
  );
}
