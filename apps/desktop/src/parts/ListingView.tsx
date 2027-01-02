import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { Ink } from '../code/Ink.tsx';
import { hex, pair, type Line } from '../machine.ts';
import { useText } from '../store.ts';
import { MACHINE } from '../texts-machine.ts';

interface Props {
  lines: readonly Line[];
  /** The line that the words below are about. */
  chosen: number;
  onChoose: (index: number) => void;
  /** The line that the program stands in front of. */
  here?: number | undefined;
  /** Addresses at which it stops. Missing: they are set somewhere else. */
  stops?: ReadonlySet<number>;
  onStop?: (at: number) => void;
  /** Goes to where the instruction leads. */
  onFollow?: (at: number) => void;
  letters: number;
}

/** So many lines more than can be seen, so that nothing is empty while it moves. */
const SPARE = 12;

/** The instructions of a program. Only those in sight are in the page, because there can be a hundred thousand. */
export function ListingView({ lines, chosen, onChoose, here, stops, onStop, onFollow, letters }: Props) {
  const text = useText();
  const box = useRef<HTMLDivElement>(null);
  const id = useId();
  const [seen, setSeen] = useState({ top: 0, height: 400 });
  const tall = Math.round(letters * 1.7);
  useLayoutEffect(() => {
    const el = box.current!;
    const look = () => setSeen((s) => (s.top === el.scrollTop && s.height === el.clientHeight ? s : { top: el.scrollTop, height: el.clientHeight }));
    look();
    const watch = new ResizeObserver(look);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  // What is chosen is in sight, and where the program waits as well.
  useEffect(() => {
    const el = box.current!;
    const y = chosen * tall;
    if (y < el.scrollTop + tall) el.scrollTop = Math.max(0, y - tall * 2);
    else if (y > el.scrollTop + el.clientHeight - 2 * tall) el.scrollTop = y - el.clientHeight + 3 * tall;
  }, [chosen, lines, tall]);

  const first = Math.max(0, Math.floor(seen.top / tall) - SPARE);
  const last = Math.min(lines.length, Math.ceil((seen.top + seen.height) / tall) + SPARE);
  const go = (to: number) => onChoose(Math.max(0, Math.min(lines.length - 1, to)));
  const page = Math.max(1, Math.floor(seen.height / tall) - 2);
  return (
    <div
      ref={box}
      className="listing"
      role="listbox"
      tabIndex={0}
      aria-label={text(MACHINE.listing)}
      aria-activedescendant={lines.length ? `${id}.${chosen}` : undefined}
      style={{ '--tall': `${tall}px`, fontSize: letters } as CSSProperties}
      onScroll={(e) => setSeen({ top: e.currentTarget.scrollTop, height: e.currentTarget.clientHeight })}
      onKeyDown={(e) => {
        if (e.ctrlKey || e.metaKey || e.altKey) return;
        const to = { ArrowDown: chosen + 1, ArrowUp: chosen - 1, PageDown: chosen + page, PageUp: chosen - page, Home: 0, End: lines.length - 1 }[e.key];
        const row = lines[chosen]?.row;
        if (to !== undefined) go(to);
        else if (row && onStop && (e.key === 'F9' || e.key === ' ')) onStop(row.at);
        else if (row?.to !== undefined && onFollow && e.key === 'Enter') onFollow(row.to);
        else return;
        e.preventDefault();
      }}
    >
      <div style={{ height: lines.length * tall }}>
        {lines.slice(first, last).map((line, k) => {
          const i = first + k;
          const { row } = line;
          const stop = stops?.has(row.at) && line.label === undefined;
          const note = [stop && text(MACHINE.stopsHere), i === here && text(MACHINE.isHere)].filter(Boolean).join(', ');
          return (
            <div
              key={`${row.at}${line.label === undefined ? '' : ':'}`}
              id={`${id}.${i}`}
              role="option"
              aria-selected={i === chosen}
              aria-posinset={i + 1}
              aria-setsize={lines.length}
              className={`${line.label === undefined ? (row.sure || row.kind !== 'code' ? '' : 'unsure') : 'label'} ${i === here ? 'here' : ''}`}
              style={{ top: i * tall }}
              onClick={() => go(i)}
            >
              {line.label !== undefined ? (
                <b>{line.label}:</b>
              ) : (
                <>
                  <span className={`at ${stop ? 'stop' : ''}`} onClick={onStop && (() => onStop(row.at))}>
                    {onStop && <i />}
                    {hex(row.at).slice(2)}
                  </span>
                  <span className="words" aria-hidden="true">
                    {row.words.slice(0, 2).map((w) => `${pair(w & 255)} ${pair(w >> 8)}`).join(' ')}
                    {row.words.length > 2 && ' …'}
                  </span>
                  <code>
                    <Ink pieces={[[row.name.padEnd(7), row.kind === 'code' ? 'word' : 'head'], row.kind === 'text' ? [row.args[0]!, 'text'] : [row.args.join(', ')]]} />
                  </code>
                  <span className="says">{row.kind === 'code' ? text(row) : ''}</span>
                  {note && <span className="machine-note">{note}</span>}
                </>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
