import { brandOf, fold, mended, titleOf, vocabularyOf } from '@coff/catalog';
import { useId, useMemo, useState, type KeyboardEvent } from 'react';
import { known } from '../examples.ts';
import { useApp, useText } from '../store.ts';
import { EX } from '../texts-examples.ts';
import { Icon } from './Icon.tsx';
import { Thumb } from './Thumb.tsx';

/** More than anybody reads. A typed word brings the others. */
const MOST = 40;

/** A field that offers the parts of all examples, the most used first. `counts`: how many examples each would leave. */
export function PartPicker({ parts, counts, onPick }: { parts: readonly string[]; counts: ReadonlyMap<string, number>; onPick: (id: string) => void }) {
  const text = useText();
  const lang = useApp((s) => s.lang);
  const list = useId();
  const [typed, setTyped] = useState('');
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState(0);
  const { all, words } = useMemo(() => {
    const all = parts.flatMap((id) => {
      const e = known.get(id);
      if (!e) return [];
      const said = `${brandOf(e) ?? ''} ${e.name} ${titleOf(e)[lang]} ${(e.aliases ?? []).join(' ')}`;
      return [{ id, name: titleOf(e)[lang], said, folded: fold(said) }];
    });
    return { all, words: vocabularyOf(all.map((p) => p.said)) };
  }, [parts, lang]);
  const shown = useMemo(() => {
    const holding = (query: string) => {
      const wanted = fold(query).split(/\s+/).filter(Boolean);
      return all.filter((p) => wanted.every((w) => p.folded.includes(w)));
    };
    const found = holding(typed);
    const right = found.length ? undefined : mended(typed, words, (w) => all.some((p) => p.folded.includes(w)));
    return (right ? holding(right) : found)
      .map((p) => ({ ...p, count: counts.get(p.id) ?? 0 }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, lang))
      .slice(0, MOST);
  }, [all, words, counts, typed, lang]);
  const mark = Math.min(at, shown.length - 1);

  const pick = (p: (typeof shown)[number] | undefined) => {
    if (!p?.count) return;
    setTyped('');
    setOpen(false);
    onPick(p.id);
  };
  const move = (to: number) => {
    const next = Math.max(0, Math.min(shown.length - 1, to));
    setAt(next);
    document.getElementById(`${list}-${next}`)?.scrollIntoView({ block: 'nearest' });
  };
  const key = (e: KeyboardEvent) => {
    if (e.key === 'ArrowDown') open ? move(mark + 1) : setOpen(true);
    else if (e.key === 'ArrowUp') move(mark - 1);
    else if (e.key === 'Enter' && open) pick(shown[mark]);
    else if (e.key === 'Escape' && (open || typed)) (setOpen(false), setTyped(''));
    else return;
    e.preventDefault();
  };
  return (
    <div className="part-picker" onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && setOpen(false)}>
      <label className="search">
        <Icon name="search" size={16} />
        <input
          role="combobox"
          aria-expanded={open}
          aria-controls={list}
          aria-autocomplete="list"
          aria-activedescendant={open && shown.length ? `${list}-${mark}` : undefined}
          aria-label={text(EX.findPart)}
          placeholder={text(EX.findPart)}
          value={typed}
          spellCheck={false}
          autoComplete="off"
          onChange={(e) => (setTyped(e.target.value), setAt(0), setOpen(true))}
          onClick={() => setOpen(true)}
          onKeyDown={key}
        />
      </label>
      {open && (
        // Nothing in it takes the focus away from the field.
        <ul id={list} role="listbox" aria-label={text(EX.findPart)} onPointerDown={(e) => e.preventDefault()}>
          {shown.map((p, i) => (
            <li key={p.id} id={`${list}-${i}`} role="option" aria-selected={i === mark} aria-disabled={!p.count} onPointerMove={() => setAt(i)} onClick={() => pick(p)}>
              <Thumb id={p.id} width={38} height={30} />
              <span>{p.name}</span>
              <em>{p.count}</em>
            </li>
          ))}
          {!shown.length && <li className="none">{text(EX.noPart)}</li>}
        </ul>
      )}
    </div>
  );
}
