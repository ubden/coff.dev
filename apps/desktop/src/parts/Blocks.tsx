import '../style-blocks.css';
import { titleOf, type Text } from '@coff/catalog';
import type { End, Placed } from '@coff/project';
import { isApp } from '@coff/sketch';
import { useDeferredValue, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { entries } from 'virtual:catalogue';
import { applyEdit, blocksFor, busyPins, findBlocks, fixedPins, isHere, isIn, missingFor, partsFor, planBlock, slotsOf, TOPICS, whyNot } from '../code/blocks.ts';
import { Ink } from '../code/Ink.tsx';
import { startBlock } from '../code/start-idf.ts';
import { shortName } from '../code/links-desk.ts';
import type { Block, Edit, Kind, Place } from '../code/types.ts';
import { useBlocks } from '../content.ts';
import { highlight } from '../highlight.ts';
import { moreOf } from '../program.ts';
import { useApp, useText } from '../store.ts';
import { BLOCKS, TOPIC, WHERE } from '../texts-blocks.ts';
import { T } from '../texts.ts';
import { Button } from './Button.tsx';
import { Icon } from './Icon.tsx';
import { SearchField } from './Shelf.tsx';

interface Props {
  place: Place;
  /** The program as it stands in the editor. */
  source: string;
  onEdit: (edit: Edit) => void;
  /** Pins to light up in the drawing. */
  onShow: (ends: End[]) => void;
  onClose: () => void;
  /** Words that stand in the search at first. */
  start?: string;
}

const known = new Map(entries.map((e) => [e.id, e]));
const kindName = (kind: Kind): Text | undefined => kind.ids?.flatMap((id) => (known.has(id) ? [titleOf(known.get(id)!)] : []))[0];
/** Names of the parts of a block, for the search. */
const partWords = (block: Block): string =>
  [block.parts, ...(block.slots ?? []).map((s) => s.on)]
    .flatMap((k) => k?.ids ?? [])
    .flatMap((id) => {
      const e = known.get(id);
      return e ? [e.id, e.name, titleOf(e).tr, titleOf(e).en, ...(e.aliases ?? [])] : [];
    })
    .join(' ');

/** Ready pieces of program beside the editor. One click puts them where they belong. */
export function Blocks({ place, source, onEdit, onShow, onClose, start = '' }: Props) {
  const text = useText();
  const lang = useApp((s) => s.lang);
  const ready = useBlocks();
  const [query, setQuery] = useState(start);
  const [topic, setTopic] = useState<Block['topic'] | ''>('');
  const [open, setOpen] = useState<string>();
  /** What the last block says, as long as nobody has changed the program since. */
  const [said, setSaid] = useState<{ words: Text; code: string }>();
  const box = useRef<HTMLElement>(null);
  const wanted = useDeferredValue(query);
  const later = useDeferredValue(source);
  const { project, item, language } = place;
  /** The lines of the others need setup() and loop(). */
  const idf = language !== 'python' && isApp(source, moreOf(project, place.board));
  const all = useMemo(() => {
    const own = language === 'python' ? undefined : startBlock(item);
    return [...(idf ? [] : ready), ...(own && ready.length ? [own] : [])];
  }, [ready, item, language, idf]);

  // Which blocks there are depends on the parts and wires, not on every letter of the program.
  const desk = JSON.stringify([project.items.map((p) => [p.uid, p.item, p.props]), project.wires.map((w) => [w.from, w.to])]);
  const [sorted, here, never] = useMemo(() => {
    const bare = { ...place, board: { ...place.board, code: '' } };
    const good = blocksFor(all, bare);
    return [good, new Set(good.filter((b) => isHere(b, bare))), all.filter((b) => !good.includes(b)).sort((a, b) => a.title[lang].localeCompare(b.title[lang], lang))];
  }, [all, desk, item, language, lang]);

  const searching = !!wanted.trim();
  const inTopic = (b: Block) => !topic || b.topic === topic;
  const fits = (blocks: Block[]) => findBlocks(blocks, wanted, lang, partWords);
  const found = fits(sorted).filter(inTopic);
  const groups: { name?: Text; blocks: Block[]; dim?: true }[] = searching
    ? [{ blocks: found }, { name: BLOCKS.notHere, blocks: fits(never).filter(inTopic), dim: true }]
    : [{ name: BLOCKS.forDesk, blocks: found.filter((b) => here.has(b)) }, ...TOPICS.map((t) => ({ name: TOPIC[t], blocks: found.filter((b) => b.topic === t && !here.has(b)) }))];

  const empty = !groups.some((g) => g.blocks.length);
  /** Nothing in this topic, but something in the others. */
  const elsewhere = empty && !!topic && fits(all).length > 0;

  useEffect(() => void (box.current!.querySelector('.blocks-list')!.scrollTop = 0), [wanted, topic]);

  // Whoever works with the keyboard comes back to the button that opened the panel.
  const [opener] = useState(() => document.activeElement);
  useEffect(() => () => void (document.activeElement === document.body && opener instanceof HTMLElement && opener.focus()), [opener]);

  const close = () => (setOpen(undefined), setSaid(undefined));
  const keys = (e: KeyboardEvent) => {
    const at = e.target as HTMLElement;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      const row = at.closest('li')?.querySelector<HTMLElement>('.blocks-row');
      if (open && row) (close(), row.focus());
      else if (query) (setQuery(''), box.current!.querySelector('input')!.focus());
      else onClose();
    }
    if ((e.key !== 'ArrowDown' && e.key !== 'ArrowUp') || !at.matches('.blocks-row, input')) return;
    e.preventDefault();
    const stops = [...box.current!.querySelectorAll<HTMLElement>('input, .blocks-row')];
    stops[stops.indexOf(at) + (e.key === 'ArrowDown' ? 1 : -1)]?.focus();
  };
  const add = (edit: Edit) => {
    onEdit(edit);
    // An open block would go on to show what a second one of it brings.
    setOpen(undefined);
    setSaid(edit.say && { words: edit.say, code: applyEdit(source, edit) });
    // Where it covers the program there is nothing to see of the new lines until it is gone.
    const mine = box.current!;
    if (mine.offsetWidth >= mine.parentElement!.offsetWidth) onClose();
  };

  return (
    <aside className="blocks" ref={box} aria-label={text(BLOCKS.title)} onKeyDown={keys}>
      <header>
        <SearchField value={query} onChange={setQuery} label={text(BLOCKS.search)} autoFocus />
        <Button look="plain" icon="close" label={text(T.close)} onClick={onClose} />
        <select aria-label={text(BLOCKS.topics)} value={topic} onChange={(e) => setTopic(e.target.value as Block['topic'] | '')}>
          <option value="">{text(BLOCKS.all)}</option>
          {TOPICS.map((t) => (
            <option key={t} value={t}>
              {text(TOPIC[t])}
            </option>
          ))}
        </select>
      </header>
      <p className="blocks-said" role="status">
        {said?.code === source && (
          <>
            <Icon name="good" size={17} />
            {text(said.words)}
          </>
        )}
      </p>
      <div className="blocks-list">
        {idf && <p className="blocks-note">{text(BLOCKS.idf)}</p>}
        {groups.map(({ name, blocks, dim }) =>
          blocks.length ? (
            <section key={name?.en ?? ''} className={dim ? 'dim' : ''}>
              {name && <h3>{text(name)}</h3>}
              <ul>
                {blocks.map((b) => (
                  <li key={b.id} className={open === b.id ? 'open' : ''}>
                    {dim ? (
                      <div className="blocks-row">
                        <b>{text(b.title)}</b>
                        <span>{text(whyNot(b, place) ?? b.summary)}</span>
                      </div>
                    ) : (
                      <button type="button" className="blocks-row" aria-expanded={open === b.id} onClick={() => (close(), open !== b.id && setOpen(b.id))}>
                        <b>{text(b.title)}</b>
                        <span>{text(b.summary)}</span>
                      </button>
                    )}
                    {open === b.id && !dim && <Detail block={b} place={place} source={later} fresh={later === source} onAdd={add} onShow={onShow} />}
                  </li>
                ))}
              </ul>
            </section>
          ) : null,
        )}
        {empty && (
          <div className="blocks-none">
            <p className="quiet">{text(!all.length ? BLOCKS.loading : elsewhere ? BLOCKS.elsewhere : BLOCKS.nothing)}</p>
            {elsewhere && <Button label={text(BLOCKS.all)} onClick={() => (setTopic(''), box.current!.querySelector('input')!.focus())} />}
          </div>
        )}
      </div>
    </aside>
  );
}

/** The pins of a block, and the lines that it brings. */
function Detail({ block, place, source, fresh, onAdd, onShow }: { block: Block; place: Place; source: string; fresh: boolean; onAdd: (edit: Edit) => void; onShow: (ends: End[]) => void }) {
  const text = useText();
  const lang = useApp((s) => s.lang);
  const python = place.language === 'python';
  const [uid, setUid] = useState<string>();
  /** Pins that a person has chosen. */
  const [own, setOwn] = useState<Record<string, string>>({});
  const box = useRef<HTMLDivElement>(null);
  const show = useRef(onShow);
  show.current = onShow;

  const { now, parts, slots, busy } = useMemo(() => {
    const now = { ...place, board: { ...place.board, code: source } };
    return { now, parts: partsFor(block, now), slots: slotsOf(block, now, uid), busy: busyPins(now) };
  }, [block, place, source, uid]);
  const pins: Record<string, string> = {};
  for (const { slot, pin } of slots) if (own[slot.name] ?? pin) pins[slot.name] = (own[slot.name] ?? pin)!;
  // A pin that was chosen for one job is no longer free for the others.
  for (const { slot, choices } of slots) pins[slot.name] ??= choices.find((id) => !Object.values(pins).includes(id)) ?? choices[0]!;
  const chosen = JSON.stringify(pins);
  const plan = useMemo(() => planBlock(source, block, pins, now, lang, uid), [source, block, now, lang, uid, chosen]);

  const endsOf = (list: typeof slots): End[] => list.flatMap(({ slot, end }): End[] => [[place.board.uid, pins[slot.name]!], ...(end ? [end] : [])]);
  const every = JSON.stringify(endsOf(slots));
  useEffect(() => show.current(JSON.parse(every) as End[]), [every]);
  useEffect(() => () => show.current([]), []);
  useEffect(() => {
    // What has opened below the edge comes into view, but its title stays there.
    const [row, list] = [box.current!.closest('li')!, box.current!.closest('.blocks-list')!];
    const [r, l] = [row.getBoundingClientRect(), list.getBoundingClientRect()];
    if (r.bottom > l.bottom || r.top < l.top) list.scrollTop += Math.min(r.bottom - l.bottom + 8, r.top - l.top - 34);
  }, []);

  const pinName = (id: string): string => place.item.pins.find((p) => p.id === id)?.label ?? id;
  const missing = missingFor(block, now).flatMap((k) => kindName(k) ?? []);
  const loose = [...new Set(slots.filter((s) => s.end && !s.pin && !s.stuck).map((s) => s.end![0]))].map((u) => place.project.items.find((p) => p.uid === u)!);
  const astray = slots.find((s) => s.pin && pins[s.slot.name] !== s.pin);
  const between = (words: Text, at: string, name: string) => text(words).replaceAll('{at}', pinName(at)).replace('{pin}', pinName(pins[name]!));
  // As the editor calls them beside their pins.
  const nameOf = (p: Placed) => text(shortName(place.items.get(p.item)!, p));
  const names = parts.map(nameOf);
  const lines = fixedPins(block, now);
  return (
    <div className="blocks-detail" ref={box}>
      {parts.length > 1 && (
        <label className="blocks-pin">
          <span>{text(BLOCKS.part)}</span>
          <select
            value={uid ?? parts[0]!.uid}
            onChange={(e) => {
              setUid(e.target.value);
              setOwn({});
            }}
          >
            {/* In the order of the desk, so that they do not jump about. */}
            {place.project.items.flatMap((p) => {
              const i = parts.indexOf(p);
              const same = names.filter((n) => n === names[i]).length > 1;
              const nth = parts.filter((q, j) => names[j] === names[i] && place.project.items.indexOf(q) <= place.project.items.indexOf(p)).length;
              return i < 0 ? [] : [<option key={p.uid} value={p.uid}>{same ? `${names[i]} ${nth}` : names[i]}</option>];
            })}
          </select>
        </label>
      )}
      {slots.map((s) => (
        <label key={s.slot.name} className="blocks-pin" onPointerEnter={() => onShow(endsOf([s]))} onPointerLeave={() => onShow(endsOf(slots))} onFocus={() => onShow(endsOf([s]))} onBlur={() => onShow(endsOf(slots))}>
          <span>{text(s.slot.title)}</span>
          <select value={pins[s.slot.name]} onChange={(e) => setOwn({ ...own, [s.slot.name]: e.target.value })}>
            {s.choices.map((id) => (
              <option key={id} value={id}>
                {id === s.pin ? text(BLOCKS.wired).replace('{}', pinName(id)) : busy.has(id) ? text(BLOCKS.busy).replace('{}', pinName(id)) : pinName(id)}
              </option>
            ))}
          </select>
        </label>
      ))}
      {lines.map(({ name, pin }) => (
        <div key={name} className="blocks-pin" title={text(BLOCKS.fixed)} onPointerEnter={() => onShow([[place.board.uid, pin]])} onPointerLeave={() => onShow(endsOf(slots))}>
          <span>{name}</span>
          <b>{pinName(pin)}</b>
        </div>
      ))}
      {missing.length > 0 && <p className="blocks-note">{text(BLOCKS.noPart).replace('{}', [...new Set(missing.map(text))].join(', '))}</p>}
      {loose.length > 0 && <p className="blocks-note">{text(BLOCKS.connect).replace('{}', loose.map(nameOf).join(', '))}</p>}
      {astray && <p className="blocks-note warn">{between(BLOCKS.leadsTo, astray.pin!, astray.slot.name)}</p>}
      {slots.flatMap((s) => (s.stuck ? [<p key={s.slot.name} className="blocks-note warn">{between(BLOCKS.stuck, s.stuck, s.slot.name)}</p>] : []))}
      {plan.puts.length > 0 && isIn(block, now, pins) && <p className="blocks-note warn">{text(BLOCKS.again)}</p>}
      {(plan.wrong ?? plan.hint) && <p className={`blocks-note ${plan.wrong ? 'wrong' : 'warn'}`}>{text((plan.wrong ?? plan.hint)!)}</p>}
      <Button
        look="main"
        icon="plus"
        label={text(block.arduino?.[lang].whole === undefined ? BLOCKS.add : BLOCKS.begin)}
        disabled={!fresh || !plan.edit.changes.length}
        onClick={() => onAdd(plan.edit)}
      />
      {plan.puts.length > 0 ? (
        <div className="blocks-lines" role="group" aria-label={text(BLOCKS.lines)}>
          {plan.puts.map((p) => (
            <figure key={p.where}>
              <figcaption>{text(WHERE[python ? 'python' : 'arduino'][p.where])}</figcaption>
              <pre tabIndex={0}>
                <Ink pieces={highlight(p.text, python)} />
              </pre>
            </figure>
          ))}
        </div>
      ) : (
        !plan.wrong && <p className="blocks-note">{text(BLOCKS.nothingNew)}</p>
      )}
    </div>
  );
}
