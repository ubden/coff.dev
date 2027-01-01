import { fold, mended, titleOf, vocabularyOf, type Category, type Lang, type Vocabulary } from '@coff/catalog';
import type { NamedChip } from '@coff/project';
import { useDeferredValue, useMemo, useRef, useState, type PointerEvent } from 'react';
import { entries, type Entry } from 'virtual:catalogue';
import { useApp, useText } from '../store.ts';
import { CATEGORY, T } from '../texts.ts';
import { ChipThumb } from './ChipPicture.tsx';
import { Icon } from './Icon.tsx';
import { OwnShelf } from './OwnShelf.tsx';
import { Thumb } from './Thumb.tsx';

const ORDER = Object.keys(CATEGORY) as Category[];

/** What an entry is found by, put together once: every key that is typed goes through all of them. */
const said: Partial<Record<Lang, { e: Entry; name: string; all: string }[]>> = {};
const known: Partial<Record<Lang, Vocabulary>> = {};
const wordsOf = (e: Entry, lang: Lang) => [e.brand, e.name, titleOf(e)[lang], e.id, e.chip ?? '', ...(e.aliases ?? []), e.summary[lang], CATEGORY[e.category][lang]].join(' ');
const saidIn = (lang: Lang) => (said[lang] ??= entries.map((e) => ({ e, name: fold(`${e.brand} ${e.name} ${titleOf(e)[lang]}`), all: fold(wordsOf(e, lang)) })));

/** Entries that hold every typed word somewhere in their name, brand, chip or description. */
function entriesWith(query: string, category: Category | null, lang: Lang): Entry[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  return saidIn(lang)
    .filter(({ e }) => !category || e.category === category)
    .map(({ e, name, all }) => {
      if (!words.every((w) => all.includes(w))) return null;
      return { e, rank: words.length && words.every((w) => name.includes(w)) ? 0 : 1 };
    })
    .filter((x) => x !== null)
    .sort((a, b) => a.rank - b.rank || ORDER.indexOf(a.e.category) - ORDER.indexOf(b.e.category) || titleOf(a.e)[lang].localeCompare(titleOf(b.e)[lang], lang))
    .map((x) => x.e);
}

/** The entries for a search. With a slip in it, those for what was most likely meant, and what that is in `instead`. */
export function lookFor(query: string, category: Category | null, lang: Lang): { found: Entry[]; instead?: string } {
  const found = entriesWith(query, category, lang);
  if (found.length || !query.trim()) return { found };
  const right = mended(query, (known[lang] ??= vocabularyOf(entries.map((e) => wordsOf(e, lang)))), (w) => saidIn(lang).some((s) => s.all.includes(w)));
  const others = right ? entriesWith(right, category, lang) : [];
  return others.length ? { found: others, instead: right! } : { found };
}
export const searchEntries = (query: string, category: Category | null, lang: Lang): Entry[] => lookFor(query, category, lang).found;

/** Says that something else was searched than what was typed. */
export function Instead({ word }: { word: string | undefined }) {
  const text = useText();
  return word ? <p className="instead" role="status">{text(T.searchedInstead).replace('{}', word)}</p> : null;
}

export function useSearch() {
  const lang = useApp((s) => s.lang);
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<Category | null>(null);
  const later = useDeferredValue(query);
  const { found, instead } = useMemo(() => lookFor(later, category, lang), [later, category, lang]);
  const used = useMemo(() => ORDER.filter((c) => entries.some((e) => e.category === c)), []);
  return { query, setQuery, category, setCategory, found, instead, used };
}

export function SearchField({ value, onChange, label, autoFocus }: { value: string; onChange: (v: string) => void; label: string; autoFocus?: boolean }) {
  return (
    <label className="search">
      <Icon name="search" />
      <input type="search" value={value} placeholder={label} aria-label={label} autoFocus={autoFocus} spellCheck={false} onChange={(e) => onChange(e.target.value)} />
    </label>
  );
}

export function CategoryRow({ used, value, onChange }: { used: Category[]; value: Category | null; onChange: (c: Category | null) => void }) {
  const text = useText();
  return (
    <div className="chips">
      {[null, ...used].map((c) => (
        <button key={c ?? 'all'} type="button" className="chip" aria-pressed={value === c} onClick={() => onChange(c)}>
          {text(c ? CATEGORY[c] : T.all)}
        </button>
      ))}
    </div>
  );
}

/** What goes onto the desk: an entry of the catalogue, or a chip of one's own that the project may not have yet. */
export interface Chosen {
  id: string;
  own?: NamedChip;
  /** Its program is shown at once. */
  open?: boolean;
}

/** Narrow catalogue beside the desk. Entries are dragged out or clicked. */
export function Shelf({ onTake }: { onTake: (entry: Chosen, at: { x: number; y: number } | null) => void }) {
  const text = useText();
  const { query, setQuery, category, setCategory, found, instead, used } = useSearch();
  const [ghost, setGhost] = useState<{ entry: Chosen; x: number; y: number } | null>(null);
  const dragged = useRef(false);

  const drag = (entry: Chosen) => (down: PointerEvent<HTMLButtonElement>) => {
    if (down.button !== 0 || down.pointerType === 'touch') return;
    const start = { x: down.clientX, y: down.clientY };
    let moved = false;
    dragged.current = false;
    const move = (e: globalThis.PointerEvent) => {
      moved ||= Math.hypot(e.clientX - start.x, e.clientY - start.y) > 6;
      dragged.current = moved;
      if (moved) setGhost({ entry, x: e.clientX, y: e.clientY });
    };
    const stop = (e: globalThis.PointerEvent) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', stop);
      window.removeEventListener('pointercancel', stop);
      setGhost(null);
      // The click that belongs to this press comes right after it and must not count; later ones do.
      setTimeout(() => (dragged.current = false));
      if (moved && e.type === 'pointerup') onTake(entry, { x: e.clientX, y: e.clientY });
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', stop);
    window.addEventListener('pointercancel', stop);
  };

  return (
    <aside className="shelf" aria-label={text(T.parts)}>
      <SearchField value={query} onChange={setQuery} label={text(T.searchParts)} />
      <select value={category ?? ''} aria-label={text(T.kinds)} onChange={(e) => setCategory((e.target.value || null) as Category | null)}>
        <option value="">{text(T.allKinds)}</option>
        {used.map((c) => (
          <option key={c} value={c}>
            {text(CATEGORY[c])}
          </option>
        ))}
      </select>
      <Instead word={instead} />
      <div className="shelf-list">
        <OwnShelf query={query} shown={!category || category === 'chip' || category === 'sensor'} drag={drag} onPick={(e) => !dragged.current && onTake(e, null)} />
        {found.map((e) => (
          <button key={e.id} type="button" className="shelf-item" title={text(e.summary)} onPointerDown={drag(e)} onClick={() => !dragged.current && onTake(e, null)}>
            <Thumb id={e.id} width={96} height={84} />
            <span>{text(titleOf(e))}</span>
          </button>
        ))}
        {!found.length && <p className="quiet">{text(T.nothingFound)}</p>}
      </div>
      <p className="shelf-hint">{text(T.dragHint)}</p>
      {ghost && (
        <div className="ghost" style={{ left: ghost.x, top: ghost.y }}>
          {ghost.entry.own ? <ChipThumb named={ghost.entry.own} width={150} height={150} /> : <Thumb id={ghost.entry.id} width={150} height={150} />}
        </div>
      )}
    </aside>
  );
}
