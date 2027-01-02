import '../style-floor.css';
import type { Point } from '@coff/catalog';
import { FINDS, GROUNDS, type Things } from '@coff/project';
import { placeFor, STAYS, thingsOf } from '@coff/robot';
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { add, all, boundsOf, copy, drop, frameOf, hit, inBox, loop, move, pull, same, thingAt, turn, type Done, type Picked } from '../floor/plan.ts';
import { closePen, pickOnly, setPen, usePen, type Pen, type Spot, type Tool } from '../floor/pen.ts';
import { isStroke, nameOfThing, put, type Stroke } from '../floor/strokes.ts';
import { startOn } from '../floor/track.ts';
import { say, useText } from '../store.ts';
import { F } from '../texts-floor.ts';
import { Button } from './Button.tsx';
import { FloorPicture } from './FloorPicture.tsx';
import { FloorThings } from './FloorPlan.tsx';
import { Range } from './FloorPanel.tsx';
import type { RobotState } from './RobotView.tsx';

/** What a press on the plan does until it ends. */
interface Drag extends Stroke {
  does: 'tool' | 'move' | 'band' | 'pull' | 'turn' | 'pan';
  /** Corner or side that is pulled. */
  corner?: Point;
  /** Shift was held: what was picked stays. */
  more?: boolean;
  /** Where the middle of the plan was. */
  eye?: Point;
}

/** Floor around the plan, in pixels. */
const EDGE = 26;
const NEAR = 9;
const STEP = 10;
const WAYS: Record<string, Point> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] };
const SPOTS: readonly Spot[] = ['cube', 'ball', 'crate', 'can', 'goal', 'target', 'lamp', 'candle', ...FINDS];
const TIPS = { pick: F.pickTip, wall: F.wallTip, box: F.boxTip, ramp: F.rampTip, hill: F.hillTip, hollow: F.hollowTip, flat: F.flatTip, track: F.trackTip } as const;

/** The floor from above, with tools. It lies over the scene while it is open. */
export function FloorEditor({ project, fit, setDrive }: Pick<RobotState, 'project' | 'fit' | 'setDrive'>) {
  const text = useText();
  const pen = usePen();
  const place = placeFor(project.drive);
  const things = thingsOf(place);
  const [w, h] = place.size;
  const board = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState<Point>([0, 0]);
  const [eye, setEye] = useState<Point>([w / 2, h / 2]);
  const [zoom, setZoom] = useState(1);
  const [drag, show] = useState<Drag>();
  /** The same at once: the next movement can come before the plan is drawn again. */
  const held = useRef<Drag>(undefined);
  const setDrag = (d: Drag | undefined) => show((held.current = d));
  /** Where the keyboard is. */
  const [mark, setMark] = useState<Point>();
  const [photo, setPhoto] = useState(false);
  const fingers = useRef(new Map<number, Point>());

  useLayoutEffect(() => {
    const it = board.current!;
    const look = new ResizeObserver(() => setRoom([it.clientWidth, it.clientHeight]));
    look.observe(it);
    return () => look.disconnect();
  }, []);
  useEffect(() => (setEye([w / 2, h / 2]), setZoom(1)), [place.id, w, h]);

  const [cw, ch] = room;
  /** Millimetres of floor in one pixel. */
  const mm = cw && ch ? Math.max(w / Math.max(40, cw - 2 * EDGE), h / Math.max(40, ch - 2 * EDGE)) / zoom : 1;
  const spotOf = (e: { clientX: number; clientY: number }, from = eye): Point => {
    const box = board.current!.getBoundingClientRect();
    return [from[0] + (e.clientX - box.left - box.width / 2) * mm, from[1] - (e.clientY - box.top - box.height / 2) * mm];
  };
  const even = (v: number): number => (pen.grid ? Math.round(v / STEP) * STEP : Math.round(v));
  const snap = ([x, y]: Point): Point => [even(x), even(y)];
  const inside = ([x, y]: Point): Point => [Math.max(0, Math.min(w, x)), Math.max(0, Math.min(h, y))];

  // Undo can take away what was picked.
  const picks = pen.picks.filter((p) => thingAt(things, p));
  const [sx, sy, sa] = place.start;
  const single = picks.length === 1 ? picks[0] : undefined;
  const frame = pen.start ? { at: [sx, sy] as Point, half: [70, 70] as Point, turned: 0 } : single && frameOf(things, single);

  /** What the floor is with the drag as far as it has come. */
  const outcome = (d: Drag): Partial<Done> & { start?: [number, number, number] } => {
    const [dx, dy] = [d.to[0] - d.from[0], d.to[1] - d.from[1]];
    if (d.does === 'move') {
      const at = frame?.at ?? [0, 0];
      const by: Point = Math.hypot(dx, dy) < 4 * mm ? [0, 0] : [even(at[0] + dx) - at[0], even(at[1] + dy) - at[1]];
      if (pen.start) return { start: [...inside([sx + by[0], sy + by[1]]), sa] };
      return by[0] || by[1] ? { things: move(things, picks, ...by, place.size) } : {};
    }
    if (d.does === 'turn' && frame) {
      const was = pen.start ? sa : frame.turned;
      const angle = (p: Point) => (Math.atan2(p[1] - frame.at[1], p[0] - frame.at[0]) * 180) / Math.PI;
      const goal = was + angle(d.to) - angle(d.from);
      const turned = pen.grid ? Math.round(goal / 15) * 15 : Math.round(goal);
      if (pen.start) return { start: [sx, sy, ((turned % 360) + 360) % 360] };
      return turned === was ? {} : { things: turn(things, picks, turned - was) };
    }
    if (d.does === 'pull' && single && d.corner) return { things: pull(things, single, d.corner, d.to, pen.grid ? STEP : 1) };
    if (d.does === 'tool') return put(things, pen, d);
    return {};
  };
  const ahead = drag && outcome(drag);
  const shown = ahead?.things ?? things;

  const finishWith = (made: Done) => {
    if (made.full) say(F.full);
    if (made.things === things) return;
    setDrive({ things: made.things });
    pickOnly(made.picks);
  };
  const readyTrack = () => {
    const line = loop([w / 2, h / 2], Math.max(200, w - 400), Math.max(200, h - 400), pen.wide);
    const made = add(things, [{ kind: 'stripes', one: line }]);
    // The robot comes onto its first track by itself.
    if (things.stripes.length) return finishWith(made);
    setDrive({ things: made.things, start: startOn(line) });
    pickOnly(made.picks);
  };
  const finish = (d: Drag) => {
    setDrag(undefined);
    if (d.does === 'band') {
      const inBand = Math.hypot(d.to[0] - d.from[0], d.to[1] - d.from[1]) < 4 * mm ? [] : inBox(things, d.from, d.to);
      return pickOnly(d.more ? [...picks, ...inBand.filter((p) => !picks.some((q) => same(p, q)))] : inBand);
    }
    const { things: next, start, picks: made = picks, full } = outcome(d);
    if (start) return void (start.every((v, i) => v === place.start[i]) || setDrive({ start }));
    if (next) finishWith({ things: next, picks: made, ...(full && { full }) });
  };

  const begin = (at: Point, { tool }: Pen, more: boolean, touch: boolean): Drag => {
    if (tool !== 'pick') {
      const from = isStroke(pen) ? at : snap(inside(at));
      return { does: 'tool', from, to: from, way: [from] };
    }
    const near = NEAR * mm * (touch ? 1.8 : 1);
    const found = hit(things, ...at, near);
    const way: Drag = { does: 'move', from: at, to: at, way: [] };
    // The place where the robot starts lies over the rest, as the robot does.
    if (Math.hypot(at[0] - sx, at[1] - sy) < Math.max(40, near)) return pickOnly([], true), way;
    if (!found) {
      if (!more) pickOnly([]);
      return { ...way, does: 'band', more };
    }
    const already = picks.some((p) => same(p, found));
    if (more) pickOnly(already ? picks.filter((p) => !same(p, found)) : [...picks, found]);
    else if (!already) pickOnly([found]);
    return more && already ? { ...way, does: 'band', more } : way;
  };
  const follow = (d: Drag, to: Point): Drag => {
    if (d.does !== 'tool') return { ...d, to };
    if (!isStroke(pen)) return { ...d, to: snap(inside(to)) };
    const last = d.way.at(-1)!;
    const at = inside(to);
    return Math.hypot(at[0] - last[0], at[1] - last[1]) < Math.max(3, 2 * mm) ? { ...d, to: at } : { ...d, to: at, way: [...d.way, at] };
  };

  const down = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button > 1) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    fingers.current.set(e.pointerId, [e.clientX, e.clientY]);
    setMark(undefined);
    // Two fingers move and zoom the plan.
    if (fingers.current.size > 1) return setDrag(undefined);
    const at = spotOf(e);
    const handle = (e.target as Element).closest<SVGElement>('[data-grip]')?.dataset['grip'];
    if (e.button === 1) setDrag({ does: 'pan', from: [e.clientX, e.clientY], to: at, way: [], eye });
    else if (handle === 'turn') setDrag({ does: 'turn', from: at, to: at, way: [] });
    else if (handle) setDrag({ does: 'pull', from: at, to: at, way: [], corner: handle.split(',').map(Number) as unknown as Point });
    else setDrag(begin(at, pen, e.shiftKey, e.pointerType === 'touch'));
  };
  const go = (e: PointerEvent<HTMLDivElement>) => {
    const was = fingers.current.get(e.pointerId);
    if (!was) return;
    if (fingers.current.size > 1) {
      const other = [...fingers.current].find(([id]) => id !== e.pointerId)![1];
      const apart = (p: Point) => Math.max(20, Math.hypot(p[0] - other[0], p[1] - other[1]));
      setZoom((z) => Math.max(1, Math.min(8, (z * apart([e.clientX, e.clientY])) / apart(was))));
      setEye(([x, y]) => inside([x - ((e.clientX - was[0]) * mm) / 2, y + ((e.clientY - was[1]) * mm) / 2]));
    }
    fingers.current.set(e.pointerId, [e.clientX, e.clientY]);
    const d = held.current;
    if (!d) return;
    if (d.does === 'pan') return setEye(inside([d.eye![0] - (e.clientX - d.from[0]) * mm, d.eye![1] + (e.clientY - d.from[1]) * mm]));
    setDrag(follow(d, spotOf(e)));
  };
  const up = (e: PointerEvent<HTMLDivElement>) => {
    fingers.current.delete(e.pointerId);
    const d = held.current;
    if (!d) return;
    if (d.does === 'pan' || e.type === 'pointercancel') return setDrag(undefined);
    finish(follow(d, spotOf(e)));
  };

  const nearer = (by: number, at?: Point) => {
    const next = Math.max(1, Math.min(8, zoom * by));
    // What is under the pointer stays there.
    if (at) setEye(([x, y]) => inside([at[0] + ((x - at[0]) * zoom) / next, at[1] + ((y - at[1]) * zoom) / next]));
    else if (next === 1) setEye([w / 2, h / 2]);
    setZoom(next);
  };
  const whole = () => (setZoom(1), setEye([w / 2, h / 2]));
  const wheel = useRef(nearer);
  wheel.current = nearer;
  const spot = useRef(spotOf);
  spot.current = spotOf;
  useEffect(() => {
    const it = board.current!;
    const turned = (e: WheelEvent) => (e.preventDefault(), wheel.current(Math.exp(-Math.max(-60, Math.min(60, e.deltaY)) / 250), spot.current(e)));
    it.addEventListener('wheel', turned, { passive: false });
    return () => it.removeEventListener('wheel', turned);
  }, []);

  const key = (e: KeyboardEvent<HTMLDivElement>) => {
    const way = WAYS[e.key];
    const plain = !e.ctrlKey && !e.metaKey && !e.altKey;
    const command = (e.ctrlKey || e.metaKey) && !e.altKey;
    const letter = e.key.toLowerCase();
    const at = mark ?? (pen.start ? [sx, sy] as Point : frame?.at ?? snap(eye));
    const done = () => (e.preventDefault(), e.stopPropagation());
    if (way && plain) {
      done();
      const by = e.shiftKey ? 100 : pen.grid ? STEP : 1;
      const moving = pen.tool === 'pick' && !drag && !mark && (picks.length > 0 || pen.start);
      if (moving) {
        if (pen.start) return setDrive({ start: [...inside([sx + way[0] * by, sy + way[1] * by]), sa] }, 'floor.start');
        return setDrive({ things: move(things, picks, way[0] * by, way[1] * by, place.size) }, `floor.move ${picks.map((p) => `${p.kind} ${p.index}`).join()}`);
      }
      const next = inside([at[0] + way[0] * by, at[1] + way[1] * by]);
      setMark(next);
      if (drag) setDrag(follow(drag, next));
      return;
    }
    if ((e.key === 'Enter' || e.key === ' ') && plain) {
      done();
      if (drag) return finish(drag);
      setMark(at);
      const next = begin(at, pen, e.shiftKey, false);
      // What needs no second place is there at once.
      if (pen.tool === 'pick' || SPOTS.includes(pen.tool as Spot)) return pen.tool === 'pick' ? undefined : finish(next);
      return setDrag(next);
    }
    if (e.key === 'Escape') {
      if (!drag && !mark && pen.tool === 'pick' && !picks.length && !pen.start) return;
      done();
      if (drag) return setDrag(undefined);
      if (pen.tool !== 'pick') return setPen({ tool: 'pick' });
      setMark(undefined);
      return mark ? undefined : pickOnly([]);
    }
    if (plain && (e.key === '+' || e.key === '=' || e.key === '-' || e.key === '0')) return done(), e.key === '0' ? whole() : nearer(e.key === '-' ? 1 / 1.3 : 1.3, mark);
    if (command && letter === 'a') return done(), pickOnly(all(things));
    if (pen.start && plain && letter === 'r') return done(), setDrive({ start: [sx, sy, (sa + (e.shiftKey ? 345 : 15)) % 360] }, 'floor.start');
    if (!picks.length) return;
    if (plain && letter === 'r') return done(), setDrive({ things: turn(things, picks, e.shiftKey ? -15 : 15) }, 'floor.turn');
    if (plain && (e.key === 'Delete' || e.key === 'Backspace')) return done(), pickOnly([]), setDrive({ things: drop(things, picks) });
    if (command && letter === 'd') {
      done();
      finishWith(copy(things, picks, [40, -40]));
    }
  };

  const [x1, y1] = [eye[0] - (cw * mm) / 2, -eye[1] - (ch * mm) / 2];
  const now = ahead?.start ?? place.start;
  const box = picks.length > 1 ? boundsOf(shown, picks) : undefined;
  const chosen = pen.start ? { ...frame!, at: [now[0], now[1]] as Point } : single && frameOf(shown, single);
  const narrow = chosen && !pen.start ? [chosen.half[0] < 16 * mm, chosen.half[1] < 16 * mm] : [false, false];
  const grips: Point[] = !chosen || pen.start || !single || ['lamps', 'finds', 'targets'].includes(single.kind) ? [] : narrow[1] ? [[1, 0], [-1, 0]] : narrow[0] ? [[0, 1], [0, -1]] : [[1, 1], [-1, 1], [-1, -1], [1, -1]];
  const turns = pen.start || (single && !['lamps', 'goals', 'hills', 'targets'].includes(single.kind));
  const far = chosen ? chosen.half[1] + 26 * mm : 0;
  const brush = pen.tool === 'hill' || pen.tool === 'hollow' || pen.tool === 'flat';
  const tip = drag?.to ?? mark;
  const words = pen.start ? text(F.robot) : picks.length > 1 ? text(F.many).replace('{}', String(picks.length)) : single ? text(nameOfThing(things, single)) : '';
  return (
    <div className="floor-editor">
      <FloorTools pen={pen} stays={STAYS.has(fit.body)} onPicture={() => setPhoto(true)} onLoop={readyTrack} />
      <div ref={board} className={`floor-board ${pen.tool === 'pick' ? '' : 'draws'}`} tabIndex={0} role="application" aria-label={text(F.plan)} aria-describedby="floor-keys" onPointerDown={down} onPointerMove={go} onPointerUp={up} onPointerCancel={up} onKeyDown={key} onBlur={() => setMark(undefined)}>
        {cw > 0 && (
          <svg viewBox={`${x1} ${y1} ${cw * mm} ${ch * mm}`} width={cw} height={ch} aria-hidden="true">
            <g transform="scale(1 -1)">
              <rect className="paper" x={0} y={0} width={w} height={h} />
              <FloorThings things={shown} />
              <g className="robot-start" transform={`translate(${now[0]} ${now[1]}) rotate(${now[2]})`}>
                <circle r={40} />
                <path d="M26 0L-16 20L-6 0L-16 -20Z" />
              </g>
              <g className="chosen" strokeWidth={1.6 * mm}>
                {picks.length > 1 && picks.map((p) => <Outline key={`${p.kind}${p.index}`} things={shown} pick={p} />)}
                {box && <rect className="around" x={box.x1} y={box.y1} width={box.x2 - box.x1} height={box.y2 - box.y1} strokeDasharray={`${6 * mm} ${4 * mm}`} />}
                {chosen && (
                  <g transform={`translate(${chosen.at[0]} ${chosen.at[1]}) rotate(${chosen.turned})`}>
                    <rect x={-chosen.half[0]} y={-chosen.half[1]} width={2 * chosen.half[0]} height={2 * chosen.half[1]} />
                    {grips.map(([gx, gy]) => (
                      <circle key={`${gx},${gy}`} className="grip" data-grip={`${gx},${gy}`} cx={gx * chosen.half[0]} cy={gy * chosen.half[1]} r={6 * mm} />
                    ))}
                    {turns && (
                      <g>
                        <path d={`M0 ${chosen.half[1]}V${far - 7 * mm}`} />
                        <circle className="grip turn" data-grip="turn" cx={0} cy={far} r={7 * mm} />
                      </g>
                    )}
                  </g>
                )}
                {drag?.does === 'band' && <rect className="band" x={Math.min(drag.from[0], drag.to[0])} y={Math.min(drag.from[1], drag.to[1])} width={Math.abs(drag.to[0] - drag.from[0])} height={Math.abs(drag.to[1] - drag.from[1])} />}
                {drag?.does === 'tool' && isStroke(pen) && !brush && <path className="way" d={`M${drag.way.map((p) => p.join(' ')).join('L')}`} />}
                {brush && tip && <circle className="brush" cx={tip[0]} cy={tip[1]} r={pen.radius} />}
                {mark && <path className="mark" d={`M${mark[0] - 14 * mm} ${mark[1]}H${mark[0] + 14 * mm}M${mark[0]} ${mark[1] - 14 * mm}V${mark[1] + 14 * mm}`} strokeWidth={2.4 * mm} />}
              </g>
            </g>
          </svg>
        )}
        <div className="zoom" role="group" aria-label={text(F.whole)} onPointerDown={(e) => e.stopPropagation()}>
          <Button look="plain" icon="plus" label={text(F.closer)} onClick={() => nearer(1.4)} />
          <Button look="plain" icon="minus" label={text(F.further)} onClick={() => nearer(1 / 1.4)} />
          <Button look="plain" icon="fit" label={text(F.whole)} onClick={whole} />
        </div>
      </div>
      <p id="floor-keys" className="unseen">{text(F.planHint)}</p>
      <p className="unseen" role="status">{[words, mark && text(F.at).replace('{}', String(Math.round(mark[0]))).replace('{}', String(Math.round(mark[1])))].filter(Boolean).join('. ')}</p>
      {photo && <FloorPicture size={place.size} onClose={() => setPhoto(false)} onPut={(lines, instead) => (setDrive({ things: { ...things, stripes: instead ? lines : [...things.stripes, ...lines] }, ...(instead && { start: startOn(lines[0]!) }) }), setPen({ tool: 'pick' }), pickOnly([]))} />}
    </div>
  );
}

function Outline({ things, pick }: { things: Things; pick: Picked }) {
  const frame = frameOf(things, pick);
  if (!frame) return null;
  const { at, half, turned } = frame;
  return <rect x={-half[0]} y={-half[1]} width={2 * half[0]} height={2 * half[1]} transform={`translate(${at[0]} ${at[1]}) rotate(${turned})`} />;
}

/** The tools, and what can be set about the one in the hand. */
function FloorTools({ pen, stays, onPicture, onLoop }: { pen: Pen; stays: boolean; onPicture: () => void; onLoop: () => void }) {
  const text = useText();
  const { tool } = pen;
  const ground = tool.startsWith('on ') ? tool : '';
  const spot = SPOTS.find((s) => s === tool);
  const take = (next: Tool) => setPen({ tool: next, ...(next !== 'pick' && { picks: [], start: false }) });
  const press = (id: keyof typeof TIPS) => (
    <button key={id} type="button" aria-pressed={tool === id} onClick={() => take(id)}>
      {text(F[id])}
    </button>
  );
  const tip = ground ? (pen.round ? F.outlineTip : F.groundTip) : spot ? F.spotTip : TIPS[tool as keyof typeof TIPS];
  return (
    <div className="floor-tools">
      <div className="floor-row" role="toolbar" aria-label={text(F.tools)}>
        <div className="switch">{(stays ? (['pick', 'wall', 'box', 'track'] as const) : (['pick', 'wall', 'box', 'ramp', 'hill', 'hollow', 'flat', 'track'] as const)).map(press)}</div>
        {!stays && (
          <select className={ground && 'chosen'} aria-label={text(F.ground)} value={ground} onChange={(e) => take((e.target.value || 'pick') as Tool)}>
            <option value="">{text(F.ground)}</option>
            {GROUNDS.map((g) => (
              <option key={g} value={`on ${g}`}>
                {text(F[g])}
              </option>
            ))}
          </select>
        )}
        <select className={spot && 'chosen'} aria-label={text(F.things)} value={spot ?? ''} onChange={(e) => take((e.target.value || 'pick') as Tool)}>
          <option value="">{text(F.things)}</option>
          {SPOTS.map((s) => (
            <option key={s} value={s}>
              {text(F[s])}
            </option>
          ))}
        </select>
      </div>
      <div className="floor-row settings">
        <p className="quiet">{text(tip)}</p>
        {(tool === 'hill' || tool === 'hollow' || tool === 'flat') && <Range label={text(F.brush)} unit="mm" min={40} max={400} step={10} value={2 * pen.radius} onChange={(v) => setPen({ radius: v / 2 })} />}
        {(tool === 'hill' || tool === 'hollow') && <Range label={text(tool === 'hill' ? F.rises : F.sinks)} unit="mm" min={5} max={80} step={5} value={pen.tall} onChange={(tall) => setPen({ tall })} />}
        {tool === 'track' && (
          <>
            <Range label={text(F.lineWide)} unit="mm" min={10} max={60} step={2} value={pen.wide} onChange={(wide) => setPen({ wide })} />
            <Button label={text(F.loop)} onClick={onLoop} />
            <Button icon="picture" label={text(F.fromPicture)} onClick={onPicture} />
          </>
        )}
        {ground && (
          <label className="tick">
            <input type="checkbox" checked={pen.round} onChange={(e) => setPen({ round: e.target.checked })} />
            {text(F.byHand)}
          </label>
        )}
        {!isStroke(pen) && (
          <label className="tick">
            <input type="checkbox" checked={pen.grid} onChange={(e) => setPen({ grid: e.target.checked })} />
            {text(F.grid)}
          </label>
        )}
        <Button look="main" icon="tick" label={text(F.done)} onClick={closePen} />
      </div>
    </div>
  );
}
