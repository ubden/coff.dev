import { isApp } from '@coff/sketch';
import { codeOf, givesOf, sample, type Kind, type Tile, type Tree } from '@coff/tiles';
import { memo, useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { Button } from '../parts/Button.tsx';
import { Icon } from '../parts/Icon.tsx';
import { SearchField } from '../parts/Shelf.tsx';
import { Thumb } from '../parts/Thumb.tsx';
import type { Hand } from './carry.ts';
import { byPart, isElsewhere, type PartOf } from './desk-kinds.ts';
import { DRAWERS, meantBy, search, shelvesOf, type Drawer } from './drawers.ts';
import type { Mine } from './loose.ts';
import { Sign } from './Sign.tsx';
import { TILES } from './texts-tiles.ts';
import { Alone, type Look } from './TileView.tsx';
import { saidOf } from './walk.ts';

/** The shelf that new blocks come from. */

interface Props {
  tree: Tree;
  kinds: readonly Kind[];
  look: Look;
  mine: readonly Mine[];
  /** Blocks of `mine`, each with a tree of its own. */
  readMine: (piece: Mine) => { tree: Tree; tile: Tile } | undefined;
  partOf: (kind: Kind) => PartOf | undefined;
  drawer: Drawer;
  query: string;
  onDrawer: (drawer: Drawer) => void;
  onQuery: (query: string) => void;
  /** Where a block goes that is pressed, in words. */
  goes: string;
  /** Only values that fit into the blank that is open. */
  narrowed: boolean;
  onAll: () => void;
  /** It lies over the blocks. */
  isSheet: boolean;
  /** `isByKeys`: the keyboard goes back to the blocks then. */
  onPick: (hand: Hand, isByKeys: boolean) => void;
  onLift: (e: PointerEvent, hand: Hand, box: HTMLElement) => void;
  onVariable: (name: string) => boolean;
  onForget: (piece: Mine) => void;
  /** `back`: the keys go back to the blocks. */
  onClose: (back: boolean) => void;
}

/** What is carried when somebody takes this kind from the shelf. */
export function handOf(tree: Tree, kind: Kind, lang: 'tr' | 'en', fields?: Record<string, string>): Hand | undefined {
  const one = sample(tree, kind, lang, fields);
  if (!one) return undefined;
  const code = one.tile.id ? codeOf(one.tree, one.tile.id) : one.tree.text.slice(one.tile.from, one.tile.to);
  return code === undefined ? undefined : { code, shape: kind.shape, gives: one.tile.shape === 'value' && one.tile.id ? givesOf(one.tree, one.tile) : kind.gives, kind, ...(fields && { fields }) };
}

export function Shelf(props: Props) {
  const { tree, kinds, mine, partOf, drawer, query, onDrawer, onQuery, goes, narrowed, onAll, isSheet, onClose, onVariable } = props;
  const { lang } = props.look;
  // Without the buttons that blocks have in the program.
  const look = useMemo((): Look => ({ lang, pins: props.look.pins }), [lang, props.look.pins]);
  const t = (w: { tr: string; en: string }) => w[lang];
  const [more, setMore] = useState(false);
  const [naming, setNaming] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const shelves = useMemo(() => shelvesOf(kinds.filter((k) => !isElsewhere(k, tree))), [kinds]);
  // The parts have no blocks in the C of ESP-IDF.
  const isIdf = useMemo(() => tree.speech === 'arduino' && isApp(tree.text), [tree]);
  const all = DRAWERS.filter(({ id }) => id === 'mine' || (id === 'parts' && !narrowed && !isIdf) || shelves.some((s) => s.id === id));
  const open = all.find((d) => d.id === drawer) ?? all.find((d) => d.id !== 'parts' && d.id !== 'mine') ?? all[0]!;
  const shelf = shelves.find((s) => s.id === open.id);
  const found = query.trim() ? search(kinds, query) : undefined;
  useEffect(() => void list.current?.scrollTo(0, 0), [open.id, query]);
  useEffect(() => setNaming(false), [open.id, query]);
  const keys = (e: KeyboardEvent) => {
    const at = e.target as HTMLElement;
    const inField = at instanceof HTMLInputElement;
    const blocks = [...list.current!.querySelectorAll<HTMLElement>('.shelf-tile, .shelf-more')];
    if (e.key === 'Escape') {
      if (query && inField) onQuery('');
      else onClose(true);
    } else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && !at.closest('[role=tablist]')) {
      const i = blocks.indexOf(at.closest<HTMLElement>('.shelf-tile, .shelf-more')!);
      const next = i + (e.key === 'ArrowDown' ? 1 : -1);
      if (next < 0) list.current!.parentElement!.querySelector<HTMLElement>('input[type=search]')?.focus();
      else blocks[Math.min(next, blocks.length - 1)]?.focus();
    } else if (at.closest('[role=tablist]') && /^Arrow/.test(e.key)) {
      const next = all[(all.indexOf(open) + (e.key === 'ArrowDown' || e.key === 'ArrowRight' ? 1 : all.length - 1)) % all.length]!;
      onQuery('');
      onDrawer(next.id);
      requestAnimationFrame(() => document.querySelector<HTMLElement>('.shelf-drawers [aria-selected=true]')?.focus());
    } else if (e.key === 'Enter' && inField && at.matches('[type=search]') && blocks[0]) blocks[0].click();
    else return e.stopPropagation();
    e.preventDefault();
    e.stopPropagation();
  };
  const rows = found ?? [...(shelf?.kinds ?? []), ...(more || (shelf && !shelf.kinds.length) ? shelf!.more : [])];
  return (
    <section className={`tiles-shelf ${isSheet ? 'sheet' : ''}`} aria-label={t(TILES.shelf)} onKeyDown={keys}>
      <div className="shelf-head">
        <SearchField value={query} onChange={onQuery} label={t(TILES.search)} />
        {isSheet && <Button look="plain" icon="close" label={t(TILES.close)} onClick={() => onClose(true)} />}
      </div>
      <p className="shelf-goes">
        <span>{goes}</span>
        {narrowed && (
          <button type="button" className="chip" onClick={onAll}>
            {t(TILES.onlyFitting)} <Icon name="close" size={13} />
          </button>
        )}
      </p>
      <div className="shelf-drawers" role="tablist" aria-orientation="vertical" aria-label={t(TILES.drawers)}>
        {all.map((d) => (
          <button key={d.id} type="button" role="tab" data-drawer={d.id} aria-selected={!found && d === open} tabIndex={d === open ? 0 : -1} onClick={() => (onQuery(''), onDrawer(d.id))}>
            <Sign of={d.id} size={20} />
            <span>{t(d.say)}</span>
          </button>
        ))}
      </div>
      <div className="shelf-list" ref={list} role="tabpanel" tabIndex={0} aria-label={found ? t(TILES.search) : t(open.say)}>
        {!found && open.id === 'data' && (
          naming ? (
            <NameField lang={lang} onDone={(name) => (name === undefined || onVariable(name)) && setNaming(false)} />
          ) : (
            <button type="button" className="button soft shelf-new" onClick={() => setNaming(true)}>
              <Icon name="plus" />
              <span>{t(TILES.newVariable)}</span>
            </button>
          )
        )}
        {!found && open.id === 'mine' ? (
          mine.length ? (
            mine.map((m) => <Piece key={m.id} piece={m} {...props} look={look} />)
          ) : (
            <p className="quiet">{t(TILES.noMine)}</p>
          )
        ) : (
          <Kinds rows={rows} tree={tree} look={look} partOf={partOf} isByPart={!found && open.id === 'parts'} query={found ? query : ''} onPick={props.onPick} onLift={props.onLift} />
        )}
        {!found && shelf && shelf.more.length > 0 && shelf.kinds.length > 0 && (
          <button type="button" className="shelf-more" aria-expanded={more} onClick={() => setMore(!more)}>
            <Icon name={more ? 'up' : 'down'} size={15} />
            {more ? t(TILES.less) : t(TILES.more).replace('{}', String(shelf.more.length))}
          </button>
        )}
        {!found && open.id === 'parts' && !shelf && <p className="quiet">{t(TILES.noParts)}</p>}
        {found && !found.length && <p className="quiet">{t(TILES.nothing)}</p>}
      </div>
      <div className="shelf-bin" aria-hidden="true">
        <Icon name="trash" size={26} />
        <span>{t(TILES.bin)}</span>
      </div>
    </section>
  );
}

const Kinds = memo(function Kinds({ rows, tree, look, partOf, isByPart, query, onPick, onLift }: { rows: readonly Kind[]; tree: Tree; isByPart: boolean; query: string } & Pick<Props, 'look' | 'partOf' | 'onPick' | 'onLift'>) {
  let last: string | undefined;
  return (isByPart ? byPart(rows) : rows).map((kind) => {
    const part = isByPart ? partOf(kind) : undefined;
    const isNew = part && part.uid !== last;
    // What belongs to no part of the desk must not look like the part above it.
    const isRest = isByPart && !part && !!last;
    last = part?.uid;
    return [
      isRest && (
        <h4 key="rest" className="shelf-part">
          {TILES.otherParts[look.lang]}
        </h4>
      ),
      isNew && (
        <h4 key={`${part.uid}.`} className="shelf-part">
          <Thumb key={JSON.stringify(part.props)} id={part.item} {...(part.props && { props: part.props })} width={40} height={34} />
          {part.name[look.lang]}
        </h4>
      ),
      <One key={kind.id} kind={kind} tree={tree} look={look} query={query} onPick={onPick} onLift={onLift} />,
    ];
  });
});

function One({ kind, tree, look, query, onPick, onLift }: { kind: Kind; tree: Tree; query: string } & Pick<Props, 'look' | 'onPick' | 'onLift'>) {
  const meant = JSON.stringify(query ? meantBy(kind, query, tree.speech, look.lang) : {});
  const fields = useMemo(() => (meant === '{}' ? undefined : (JSON.parse(meant) as Record<string, string>)), [meant]);
  const shown = useMemo(() => sample(tree, kind, look.lang, fields), [tree, kind, look.lang, fields]);
  if (!shown) return null;
  const hand = () => handOf(tree, kind, look.lang, fields);
  return (
    <button
      type="button"
      className="shelf-tile"
      // One stop for the Tab key: from here on the arrows go.
      tabIndex={-1}
      data-kind={kind.id}
      aria-label={saidOf(shown.tree, shown.tile, look.lang)}
      onPointerDown={(e) => {
        const own = hand();
        if (own) onLift(e, own, e.currentTarget.firstElementChild as HTMLElement);
      }}
      onClick={(e) => {
        const own = hand();
        if (own) onPick(own, e.detail === 0);
      }}
    >
      <span className="shelf-look">
        <Alone tree={shown.tree} tile={shown.tile} look={look} />
      </span>
    </button>
  );
}

function Piece({ piece, readMine, look, onPick, onLift, onForget }: Props & { piece: Mine }) {
  const shown = readMine(piece);
  const hand: Hand = { code: piece.text, shape: piece.value ? 'value' : (shown?.tile.shape ?? 'line'), ...(shown && piece.value && { gives: givesOf(shown.tree, shown.tile) }) };
  return (
    <div className="shelf-piece">
      <button type="button" className="shelf-tile" tabIndex={-1} aria-label={piece.name} onPointerDown={(e) => onLift(e, hand, e.currentTarget.lastElementChild as HTMLElement)} onClick={(e) => onPick(hand, e.detail === 0)}>
        <b>{piece.name}</b>
        <span className="shelf-look">{shown ? <Alone tree={shown.tree} tile={shown.tile} look={look} /> : <code>{piece.text}</code>}</span>
      </button>
      <Button look="plain" icon="trash" label={TILES.forget[look.lang].replace('{}', piece.name)} onClick={() => onForget(piece)} />
    </div>
  );
}

/** Asks for a name. Undefined: somebody changed his mind. */
export function NameField({ lang, label = TILES.newVariableHint, hint = TILES.nameHint, onDone }: { lang: 'tr' | 'en'; label?: { tr: string; en: string }; hint?: { tr: string; en: string } | undefined; onDone: (name: string | undefined) => void }) {
  const [name, setName] = useState('');
  return (
    <form
      className="tiles-name"
      onSubmit={(e) => {
        e.preventDefault();
        if (name.trim()) onDone(name.trim());
      }}
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return;
        e.stopPropagation();
        onDone(undefined);
      }}
    >
      <label>
        <span>{label[lang]}</span>
        <input autoFocus type="text" value={name} maxLength={60} autoCapitalize="off" autoComplete="off" spellCheck={false} onChange={(e) => setName(e.target.value)} />
      </label>
      {hint && <p className="fill-hint">{hint[lang]}</p>}
      <div className="tiles-name-do">
        <button type="submit" className="button main" disabled={!name.trim()}>
          <span>{TILES.ok[lang]}</span>
        </button>
        <button type="button" className="button soft" onClick={() => onDone(undefined)}>
          <span>{TILES.cancel[lang]}</span>
        </button>
      </div>
    </form>
  );
}
