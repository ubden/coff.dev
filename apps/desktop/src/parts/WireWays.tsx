import { addCorner, bent, endsOf, laid, linesOf, pullCorner, pullLine, removeCorner, untouched, wayOf, waysOf, WAYS, withBends, type Bends, type Items, type Project, type Way, type Wire } from '@coff/project';
import { useMemo, useRef } from 'react';
import { edit, useText } from '../store.ts';
import { D } from '../texts-desk.ts';
import { Button } from './Button.tsx';
import { useNumber } from './numbers.ts';
import '../style-desk.css';

const LABEL = { curve: [D.curve, D.curveHint], square: [D.square, D.squareHint] } as const;

/** Whether wires hang or run in straight lines: one of them, or those between the marked parts. */
export function WayChoice({ project, wires }: { project: Project; wires: readonly Wire[] }) {
  const text = useText();
  const ways = new Set(wires.map((w) => wayOf(project, w)));
  const one = ways.size === 1 ? [...ways][0] : undefined;
  const lay = (way: Way) => edit(laid(project, way, new Set(wires.map((w) => w.id))));
  return (
    <>
      <h3>{text(wires.length > 1 ? D.ways : D.way)}</h3>
      <div className="switch wire-ways" role="group" aria-label={text(wires.length > 1 ? D.ways : D.way)}>
        {WAYS.map((way) => (
          <button key={way} type="button" aria-pressed={one === way} title={text(LABEL[way][1])} onClick={() => one !== way && lay(way)}>
            {text(LABEL[way][0])}
          </button>
        ))}
      </div>
      {wires.length === 1 && one === 'square' && <p className="quiet">{text(D.squareHint)}</p>}
    </>
  );
}

/** Millimetres for one press of an arrow key, and with Shift. */
const STEP = 2.54;
const SMALL = 0.5;

/** The lines and corners of a straight wire as a list, for whoever has no mouse. */
export function WireLines({ project, items, wire }: { project: Project; items: Items; wire: Wire }) {
  const text = useText();
  const number = useNumber();
  const box = useRef<HTMLDivElement>(null);
  const ends = useMemo(() => endsOf(project, items, wire), [project, items, wire]);
  const way = waysOf(project, items).get(wire.id);
  if (!ends || !way || way.length < 2) return null;
  const bends = wire.bends ?? untouched(way);
  const lines = linesOf(bent(ends.from, bends, ends.to));
  const put = (next: Bends | undefined, group: string) => edit(withBends(project, wire.id, next), group);
  /** What an arrow key moves by, to the right and down. */
  const arrow = (e: React.KeyboardEvent): [number, number] | undefined => {
    const by = e.shiftKey ? SMALL : STEP;
    return ({ ArrowLeft: [-by, 0], ArrowRight: [by, 0], ArrowUp: [0, -by], ArrowDown: [0, by] } as Record<string, [number, number]>)[e.key];
  };
  const on = (e: React.KeyboardEvent, moved: (by: [number, number]) => Bends | undefined) => {
    const by = arrow(e);
    const next = by && moved(by);
    if (!next) return;
    e.preventDefault();
    e.stopPropagation();
    put(next, `bend.${wire.id}`);
  };
  /** The row that was worked on is gone. The next one goes on. */
  const stay = (row: number) => requestAnimationFrame(() => [...(box.current?.querySelectorAll<HTMLElement>('li > button:first-child') ?? [])][row]?.focus());
  const filled = (t: { tr: string; en: string }, ...words: string[]) => words.reduce((all, w, i) => all.replace(`{${i}}`, w), text(t));
  return (
    <details className="wire-lines">
      <summary>{text(D.lines)}</summary>
      <p className="quiet">{text(D.linesHint)}</p>
      <div ref={box}>
        <ol>
          {lines.flatMap(({ line, a, b, long }, i) => {
            const flat = Math.abs(a[1] - b[1]) < Math.abs(a[0] - b[0]);
            const row = [
              <li key={`l${line}`}>
                <button type="button" onKeyDown={(e) => on(e, ([dx, dy]) => (flat ? dy : dx) ? pullLine(bends, line, flat ? dy : dx, ends) : undefined)}>
                  {filled(flat ? D.flatLine : D.tallLine, String(i + 1), number(Math.round(long)))}
                </button>
                <Button look="plain" icon="plus" label={text(D.addCorner)} onClick={() => put(addCorner(bends, line, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], ends), '')} />
              </li>,
            ];
            if (i < lines.length - 1) {
              const gone = () => (put(removeCorner(bends, line, ends), ''), stay(Math.max(0, i * 2)));
              row.push(
                <li key={`c${line}`} className="wire-corner">
                  <button type="button" onKeyDown={(e) => (e.key === 'Delete' || e.key === 'Backspace' ? (e.preventDefault(), e.stopPropagation(), gone()) : on(e, (by) => pullCorner(bends, line, by, ends)))}>
                    {filled(D.corner, String(i + 1))}
                  </button>
                  <Button look="plain" icon="close" label={text(D.removeCorner)} onClick={gone} />
                </li>,
              );
            }
            return row;
          })}
        </ol>
        {wire.bends && <Button label={text(D.alone)} onClick={() => put(undefined, '')} />}
      </div>
    </details>
  );
}
