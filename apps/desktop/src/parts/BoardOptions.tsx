import type { Item } from '@coff/catalog';
import type { Placed } from '@coff/project';
import { choose, chosen, languageOf, optionsOf } from '@coff/sketch';
import { app, edit, useText } from '../store.ts';
import { D } from '../texts-desk.ts';
import { Button } from './Button.tsx';
import '../style-desk.css';

/** What stands under "Tools" in the Arduino program for this board, as far as it changes something here. */
export function BoardOptions({ placed, item }: { placed: Placed; item: Item }) {
  const text = useText();
  const options = optionsOf(item, 'arduino');
  if (!options.length) return null;
  const python = languageOf(item, placed.language) === 'python';
  const put = (next: Placed['options']) => {
    const { now } = app().history;
    edit({ ...now, items: now.items.map((p) => (p.uid === placed.uid ? (({ options: _, ...rest }) => (next ? { ...rest, options: next } : rest))(p) : p)) });
  };
  return (
    <div className="board-options">
      <p className="quiet">{text(python ? D.optionsPython : D.optionsHint)}</p>
      <div className="fields">
        {options.map((o) => (
          <label key={o.id}>
            <span>{text(o.label)}</span>
            <select value={chosen(o, placed.options)} disabled={python} title={text(D.inArduino).replace('{}', o.tool)} aria-describedby={`${placed.uid}-${o.id}`} onChange={(e) => put(choose(o, placed.options, e.target.value))}>
              {o.choices.map((c) => (
                <option key={c.value} value={c.value}>
                  {text(c.label)}
                  {c.value === o.usual && ` (${text(D.usual)})`}
                </option>
              ))}
            </select>
            <small id={`${placed.uid}-${o.id}`}>{text(o.hint)}</small>
          </label>
        ))}
      </div>
      {placed.options && !python && <Button label={text(D.optionsBack)} onClick={() => put(undefined)} />}
    </div>
  );
}
