import { BLEED, lookOf, paintItem, readPicture, titleOf, type Item, type Pin } from '@coff/catalog';
import type { NamedChip } from '@coff/project';
import { ownItem } from '@coff/sketch';
import { useEffect, useRef, type ReactNode } from 'react';
import { pictureOf, pinWords } from '../chip-items.ts';
import { useApp, useText } from '../store.ts';
import { CHIPS } from '../texts-chips.ts';

/** Draws an item into a box, with a picture of one's own once the browser has read it. */
function usePainted(item: Item | undefined, scale: (item: Item) => number) {
  const box = useRef<HTMLDivElement>(null);
  const look = item && lookOf(item);
  useEffect(() => {
    if (!item) return void box.current?.replaceChildren();
    let gone = false;
    const href = pictureOf(item);
    void Promise.all([document.fonts.ready, href && readPicture(href)]).then(() => {
      if (gone || !box.current) return;
      const by = scale(item);
      const canvas = paintItem(item, undefined, by * Math.min(2, window.devicePixelRatio || 1));
      canvas.style.width = `${(item.size[0] + 2 * BLEED) * by}px`;
      canvas.style.height = `${(item.size[1] + 2 * BLEED) * by}px`;
      box.current.replaceChildren(canvas);
    });
    return () => {
      gone = true;
    };
  }, [look]);
  return box;
}

/** Small picture of a chip that does not have to be in the project. */
export function ChipThumb({ named, width, height }: { named: NamedChip; width: number; height: number }) {
  const { item } = ownItem(named.name, named.chip, useApp((s) => s.lang));
  const box = usePainted(item, ({ size: [w, h] }) => Math.min(width / (w + 2 * BLEED), height / (h + 2 * BLEED), 7));
  return <div ref={box} className="thumb" style={{ width, height }} aria-hidden="true" />;
}

const WIDE = 300;
const HIGH = 210;
const ROOM = 62;

/** A chip with the names of its pins around it. On a board the names are printed already. */
export function ChipPicture({ item, children }: { item: Item | undefined; children?: ReactNode }) {
  const text = useText();
  const [w, h] = item?.size ?? [1, 1];
  const named = !item?.pcb;
  const sides = (...of: Pin['side'][]) => named && item?.pins.some((p) => of.includes(p.side));
  const [x, y] = [sides('left', 'right') ? ROOM : 8, sides('top', 'bottom') ? ROOM : 8];
  const scale = Math.min((WIDE - 2 * x) / w, (HIGH - 2 * y) / h, 9);
  const box = usePainted(item, () => scale);
  const [wide, high] = [w * scale + 2 * x, h * scale + 2 * y];
  return (
    <figure className="chip-picture">
      <div style={{ width: wide, height: high }} role="img" aria-label={item ? `${text(titleOf(item))}: ${pinWords(item)}` : text(CHIPS.picture)}>
        <div ref={box} style={{ left: x - BLEED * scale, top: y - BLEED * scale }} />
        {named && item && (
          <svg width={wide} height={high} aria-hidden="true">
            {item.pins.map((p) => {
              const [px, py] = [x + p.at[0] * scale, y + p.at[1] * scale];
              const flat = p.side === 'left' || p.side === 'right';
              const [ex, ey] = flat ? [p.side === 'left' ? x - 8 : wide - x + 8, py] : [px, p.side === 'top' ? y - 8 : high - y + 8];
              const anchor = p.side === 'left' || p.side === 'top' ? 'end' : 'start';
              return (
                <g key={p.id} className={p.kind}>
                  {/* From the edge of the hole on. */}
                  <line x1={flat ? px + Math.sign(ex - px) * scale : px} y1={flat ? py : py + Math.sign(ey - py) * scale} x2={ex} y2={ey} />
                  <text textAnchor={flat ? anchor : p.side === 'top' ? 'start' : 'end'} transform={flat ? `translate(${ex + (p.side === 'left' ? -4 : 4)} ${ey + 4})` : `translate(${ex + 4} ${ey + (p.side === 'top' ? -4 : 4)}) rotate(-90)`}>
                    {p.label ?? p.id}
                  </text>
                </g>
              );
            })}
          </svg>
        )}
      </div>
      {children}
    </figure>
  );
}
