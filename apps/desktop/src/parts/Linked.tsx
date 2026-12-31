import '../style-links.css';
import type { Target } from '@coff/canvas';
import { brandOf, titleOf, type Text } from '@coff/catalog';
import type { End, Items, Project } from '@coff/project';
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { entries, type Entry } from 'virtual:catalogue';
import { finderFor, KINDS, partsFor, type Owner, type Spot } from '../mentions.ts';
import { go, say, useApp, useText } from '../store.ts';
import { LINKS } from '../texts-links.ts';
import { T } from '../texts.ts';
import { Button } from './Button.tsx';
import { SearchField, searchEntries } from './Shelf.tsx';
import { Thumb } from './Thumb.tsx';

const find = finderFor(entries);

interface Scope {
  project?: Project | undefined;
  items: Items;
  /** Marks things in the drawing. */
  onShow?: ((targets: Target[]) => void) | undefined;
  /** Puts a part on the desk. */
  onTake?: ((entry: Entry) => void) | undefined;
}

const Around = createContext<{ follow: (to: Spot) => void } & Pick<Scope, 'project' | 'items'>>({ follow: () => undefined, items: new Map() });

/** Inside of this the names in sentences lead to the drawing, or to the catalogue when nothing there has that name. */
export function LinkScope({ project, items, onShow, onTake, children }: Scope & { children: ReactNode }) {
  const [open, setOpen] = useState<Spot | null>(null);
  const follow = (to: Spot) => {
    if ('pin' in to) return onShow?.([{ type: 'pin', uid: to.of.uid, pin: to.pin }]);
    if ('symbol' in to) return onShow?.([{ type: 'symbol', uid: to.of.uid, id: to.symbol }]);
    const wanted = new Set(partsFor(entries, to).map((e) => e.id));
    const there = (project?.items ?? []).filter((i) => wanted.has(i.item));
    if (!there.length || !onShow) return setOpen(to);
    onShow(there.map(({ uid }) => ({ type: 'item', uid })));
    say(LINKS.onDesk, { label: LINKS.others, run: () => (say(null), setOpen(to)) });
  };
  return (
    <Around value={{ follow, project, items }}>
      {children}
      {open && <Finds to={open} onTake={onTake} onClose={() => setOpen(null)} />}
    </Around>
  );
}

/** A sentence whose names can be clicked. `uid`: the item it belongs to, `ends`: pins it is about. */
export function Linked({ words, uid, ends = [], skip }: { words: Text; uid?: string | undefined; ends?: readonly End[]; skip?: string | undefined }) {
  const text = useText();
  const lang = useApp((s) => s.lang);
  const { follow, project, items } = useContext(Around);
  const names = [...new Set([...(uid === undefined ? [] : [uid]), ...ends.map(([u]) => u)])].join(' ');
  const pieces = useMemo(() => {
    const own = names.split(' ').filter(Boolean);
    const owners = (project?.items ?? []).flatMap((placed): Owner[] => {
      const item = items.get(placed.item);
      if (!item || item.category === 'breadboard') return [];
      return own.includes(placed.uid) ? [{ item, uid: placed.uid }] : item.kind === 'board' ? [{ item, uid: placed.uid, aside: true }] : [];
    });
    return find(words, lang, owners.sort((a, b) => Number(!!a.aside) - Number(!!b.aside)), skip);
  }, [words, lang, project?.items, items, names, skip]);
  const parts: ReactNode[] = [];
  // A line can break on both sides of a button, so the signs that touch it stay in one piece with it: "(D8)", "D8'e".
  let [plain, taken] = ['', 0];
  pieces.forEach((p, i) => {
    if (typeof p === 'string') {
      plain += p.slice(taken);
      taken = 0;
      return;
    }
    const next = pieces[i + 1];
    const [before, after] = [/\S*$/.exec(plain)![0], typeof next === 'string' ? /^\S*/.exec(next)![0] : ''];
    const here = 'of' in p.to;
    const name = (
      <button
        type="button"
        className={`ref ${here ? '' : 'off'}`}
        title={text(here ? LINKS.show : LINKS.open)}
        onClick={(e) => {
          e.stopPropagation();
          follow(p.to);
        }}
      >
        {p.words}
      </button>
    );
    parts.push(
      plain.slice(0, plain.length - before.length),
      <span key={i} className="ref-line">
        {before}
        {name}
        {after}
      </span>,
    );
    [plain, taken] = ['', after.length];
  });
  parts.push(plain);
  // In one piece, also where the sentence stands in a grid.
  return <span>{parts}</span>;
}

/** The parts of the catalogue that a name stands for. */
function Finds({ to, onTake, onClose }: { to: Spot; onTake?: Scope['onTake']; onClose: () => void }) {
  const text = useText();
  const lang = useApp((s) => s.lang);
  const box = useRef<HTMLDialogElement>(null);
  const [query, setQuery] = useState('');
  const all = useMemo(() => partsFor(entries, to), [to]);
  const list = useMemo(() => {
    const found = query.trim() ? new Set(searchEntries(query, null, lang).map((e) => e.id)) : undefined;
    return all.filter((e) => !found || found.has(e.id)).sort((a, b) => titleOf(a)[lang].localeCompare(titleOf(b)[lang], lang, { numeric: true }));
  }, [all, query, lang]);
  useEffect(() => box.current?.showModal(), []);
  const title = text('kind' in to ? KINDS[to.kind].name : LINKS.models);
  return (
    <dialog ref={box} className="sheet finds" aria-label={title} onClose={onClose} onClick={(e) => e.target === box.current && box.current.close()}>
      <div className="finds-body">
        <header>
          <div>
            <h2>{title}</h2>
            <p>{text(LINKS.count).replace('{}', String(list.length))}</p>
          </div>
          <Button look="plain" icon="close" label={text(T.close)} onClick={() => box.current?.close()} />
        </header>
        {all.length > 6 && <SearchField value={query} onChange={setQuery} label={text(LINKS.search)} />}
        <ul>
          {list.map((e) => (
            <li key={e.id}>
              <Thumb id={e.id} width={96} height={84} />
              <div>
                <strong>{text(titleOf(e))}</strong>
                {brandOf(e) && <p>{brandOf(e)}</p>}
              </div>
              <p>{text(e.summary)}</p>
              <div className="actions">
                {onTake && <Button look="main" icon="plus" label={text(LINKS.take)} onClick={() => (box.current?.close(), onTake(e))} />}
                <Button icon="book" label={text(LINKS.page)} onClick={() => (box.current?.close(), go({ screen: 'item', id: e.id }))} />
              </div>
            </li>
          ))}
          {!list.length && <p className="quiet">{text(T.nothingFound)}</p>}
        </ul>
      </div>
    </dialog>
  );
}
