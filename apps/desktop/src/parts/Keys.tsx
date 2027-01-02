import type { Item } from '@coff/catalog';
import { keysOf, type Placed } from '@coff/project';
import { useState } from 'react';
import { keyOf, keyText, printedKeys } from '../keys.ts';
import { useText } from '../store.ts';
import { T } from '../texts-keys.ts';
import { Icon } from './Icon.tsx';

/** Gives the buttons of a part a key of the keyboard. */
export function Keys({ placed, item, onChange }: { placed: Placed; item: Item; onChange: (keys: Record<string, string> | undefined) => void }) {
  const text = useText();
  const [waiting, setWaiting] = useState<string | null>(null);
  const grips = keysOf(item, placed.props);
  // The buttons of a board stand in the order of the panel above, with the same names.
  if (item.kind === 'board') grips.reverse();
  if (!grips.length) return null;
  const keys = placed.keys ?? {};
  const set = (hand: string, key: string | undefined) => {
    const { [hand]: _, ...rest } = keys;
    const next = key === undefined ? rest : { ...rest, [hand]: key };
    setWaiting(null);
    onChange(Object.keys(next).length ? next : undefined);
  };
  const printed = printedKeys(grips);
  if (printed) {
    const on = grips.every((g) => keys[g.hand] === printed[g.hand]);
    return (
      <>
        <h3>{text(T.title)}</h3>
        <button type="button" className="chip" aria-pressed={on} onClick={() => onChange(on ? undefined : printed)}>
          {text(T.printed)}
        </button>
        <p className="quiet">{text(T.printedHint)}</p>
      </>
    );
  }
  return (
    <>
      <h3>{text(T.title)}</h3>
      <ul className="key-list">
        {grips.map((g, i) => {
          const title = item.kind === 'board' ? item.drawing.find((s) => s.id === g.id)?.title : undefined;
          const name = g.label ?? (title ? text(title) : grips.length > 1 ? `${text(T.button)} ${i + 1}` : text(T.button));
          const key = keys[g.hand];
          return (
            <li key={g.hand}>
              <span>{name}</span>
              <button
                type="button"
                className="chip"
                aria-pressed={waiting === g.hand}
                aria-label={`${name}: ${key ? keyText(key, text) : text(T.choose)}`}
                onClick={(e) => (e.currentTarget.focus(), setWaiting(waiting === g.hand ? null : g.hand))}
                onBlur={() => setWaiting(null)}
                onKeyDown={(e) => {
                  if (waiting !== g.hand) return;
                  const pressed = keyOf(e);
                  if (e.key === 'Escape') setWaiting(null);
                  else if (pressed === undefined) return;
                  else set(g.hand, pressed);
                  e.preventDefault();
                  e.stopPropagation();
                }}
                // The space bar would press this very button when it goes up.
                onKeyUp={(e) => e.preventDefault()}
              >
                {waiting === g.hand ? text(T.waiting) : key ? <kbd>{keyText(key, text)}</kbd> : text(T.choose)}
              </button>
              {key && waiting !== g.hand && (
                <button type="button" className="button plain" aria-label={`${name}: ${text(T.clear)}`} title={text(T.clear)} onClick={() => set(g.hand, undefined)}>
                  <Icon name="close" size={14} />
                </button>
              )}
            </li>
          );
        })}
      </ul>
      <p className="quiet">{text(T.hint)}</p>
    </>
  );
}
