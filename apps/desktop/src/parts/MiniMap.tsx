import '../style-map.css';
import { WIRE_TONES, type Desk, type Sight } from '@coff/canvas';
import { deskBox, toDesk, waysOf, type End, type Items, type Project } from '@coff/project';
import { useEffect, useMemo, useState, type PointerEvent } from 'react';
import { overviewOf } from '../overview.ts';
import { useText } from '../store.ts';
import { T } from '../texts.ts';

/** The most room it takes, in pixels. */
const [WIDE, TALL] = [172, 116];

/** The whole desk in a corner, with a frame around what is on the screen. */
export function MiniMap({ desk, project, items }: { desk: Desk; project: Project; items: Items }) {
  const text = useText();
  const [view, setView] = useState<Sight | null>(null);
  // The map holds still while somebody drags over it, or the place under the pointer would run away.
  const [still, setStill] = useState<Sight | null>(null);
  useEffect(() => {
    desk.watchView(setView);
    return () => desk.watchView(null);
  }, [desk]);

  const there = useMemo(() => {
    const placed = project.items.flatMap((p) => {
      const item = items.get(p.item);
      return item ? [{ p, item, box: deskBox(p, item) as Sight }] : [];
    });
    const spot = ([uid, pin]: End) => {
      const own = placed.find((o) => o.p.uid === uid);
      const at = own?.item.pins.find((p) => p.id === pin)?.at;
      return own && at && toDesk(own.p, own.item, at);
    };
    const ways = waysOf(project, items);
    const wires = project.wires.flatMap((w) => {
      const way = ways.get(w.id);
      const [a, b] = [spot(w.from), spot(w.to)];
      return a && b ? [{ id: w.id, color: WIRE_TONES[w.color], points: (way ?? [a, b]).join(' ') }] : [];
    });
    return { placed, wires };
  }, [project, items]);

  const all = view && (still ?? overviewOf(there.placed.map((o) => o.box), view));
  if (!all) return null;
  const pixels = Math.min(WIDE / all[2], TALL / all[3]);
  const go = (e: PointerEvent<SVGSVGElement>) => {
    if (!(e.buttons & 1)) return;
    const box = e.currentTarget.getBoundingClientRect();
    desk.lookAt([all[0] + ((e.clientX - box.left) / box.width) * all[2], all[1] + ((e.clientY - box.top) / box.height) * all[3]]);
  };
  return (
    <svg
      className="mini-map"
      viewBox={all.join(' ')}
      width={all[2] * pixels}
      height={all[3] * pixels}
      role="img"
      aria-label={text(T.miniMap)}
      onPointerDown={(e) => (e.currentTarget.setPointerCapture(e.pointerId), setStill(all), go(e))}
      onLostPointerCapture={() => setStill(null)}
      onPointerMove={go}
    >
      <title>{text(T.miniMap)}</title>
      {there.placed.map(({ p, item, box: [x, y, w, h] }) => (
        <rect key={p.uid} className={item.kind === 'board' ? 'board' : item.category === 'breadboard' ? 'bread' : 'part'} x={x} y={y} width={w} height={h} rx={1.5} />
      ))}
      {there.wires.map(({ id, color, points }) => (
        <polyline key={id} points={points} fill="none" stroke={color} strokeWidth={1.2 / pixels} />
      ))}
      <rect className="frame" x={view[0]} y={view[1]} width={view[2]} height={view[3]} strokeWidth={1.6 / pixels} rx={2 / pixels} />
    </svg>
  );
}
