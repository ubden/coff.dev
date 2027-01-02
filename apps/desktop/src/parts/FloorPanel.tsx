import '../style-floor.css';
import type { Text } from '@coff/catalog';
import { GROUNDS, WALL_LOOKS, type Things } from '@coff/project';
import { placeFor, placesFor, thingsOf } from '@coff/robot';
import { useId, useRef, useState } from 'react';
import { align, all, change, copy, drop, frameOf, move, raise, resize, same, thingAt, turn, type Done, type Picked, type Side } from '../floor/plan.ts';
import { pickOnly, setPen, usePen } from '../floor/pen.ts';
import { dropFloor, fileOfFloor, FLOOR_FILE, freeName, keepFloor, openFloor, useFloors, writeFloor, type OwnFloor } from '../floor/shelf.ts';
import { LOOK_NAMES, nameOfThing } from '../floor/strokes.ts';
import { handOver } from '../save.ts';
import { say, useText } from '../store.ts';
import { F } from '../texts-floor.ts';
import { R } from '../texts-robot.ts';
import { T } from '../texts.ts';
import { Button } from './Button.tsx';
import { NumberField } from './NumberField.tsx';
import type { RobotState } from './RobotView.tsx';
import { useNumber } from './numbers.ts';

type Props = Pick<RobotState, 'project' | 'fit' | 'setDrive'>;
const SIDES: readonly { title: Text; sides: readonly Side[] }[] = [
  { title: F.across, sides: ['left', 'middle', 'right'] },
  { title: F.along, sides: ['top', 'centre', 'bottom'] },
];

const EMPTY: Things = { walls: [], stripes: [], lamps: [], cubes: [], goals: [], hills: [], targets: [], free: [], areas: [], ramps: [], finds: [] };

/** What is picked on the floor, everything that lies there, and floors of one's own. It takes the place of the robot's panel while the floor is edited. */
export function FloorPanel(props: Props) {
  const { project, fit, setDrive } = props;
  const text = useText();
  const pen = usePen();
  const place = placeFor(project.drive);
  const things = thingsOf(place);
  const picks = pen.picks.filter((p) => thingAt(things, p));
  const setThings = (next: Things, name?: string) => next !== things && setDrive({ things: next }, name);
  const made = (done: Done) => {
    if (done.full) say(F.full);
    setThings(done.things);
    pickOnly(done.picks);
  };
  /** Steps of the same field on the same things are undone together. */
  const step = (what: string) => `floor.${what} ${picks.map((p) => `${p.kind} ${p.index}`).join()}`;
  const everything = all(things);
  const single = picks.length === 1 ? picks[0] : undefined;
  return (
    <div className="robot-panel floor-panel">
      <header className="card-head">
        <h2>{text(F.title)}</h2>
      </header>
      {!picks.length && !pen.start && <p className="quiet">{text(F.nothing)}</p>}
      {pen.start && <StartFields {...props} />}
      {picks.length > 0 && (
        <>
          <h3>{single ? text(nameOfThing(things, single)) : text(F.many).replace('{}', String(picks.length))}</h3>
          {single && <Fields {...props} things={things} pick={single} step={step} />}
          <div className="presses">
            <Button label={text(F.turnLeft)} onClick={() => setThings(turn(things, picks, 15), step('turn'))} />
            <Button label={text(F.turnRight)} onClick={() => setThings(turn(things, picks, -15), step('turn'))} />
            <Button icon="copy" label={text(F.copy)} onClick={() => made(copy(things, picks, [40, -40]))} />
            {picks.some((p) => p.kind === 'areas') && (things.areas?.length ?? 0) > 1 && <Button label={text(F.raise)} onClick={() => made(raise(things, picks))} />}
            <Button icon="trash" label={text(F.drop)} onClick={() => (pickOnly([]), setThings(drop(things, picks)))} />
          </div>
          {picks.length > 1 &&
            SIDES.map(({ title, sides }) => (
              <div key={title.en} className="floor-align" role="group" aria-label={`${text(F.align)}: ${text(title)}`}>
                <span className="quiet">{`${text(F.align)}, ${text(title).toLowerCase()}`}</span>
                <div className="presses">
                  {sides.map((side) => (
                    <Button key={side} label={text(F[side])} onClick={() => setThings(align(things, picks, side))} />
                  ))}
                </div>
              </div>
            ))}
        </>
      )}
      <h3>{text(F.all)}</h3>
      {everything.length === 0 && <p className="quiet">{text(F.empty)}</p>}
      <ul className="floor-list">
        <li>
          <button type="button" aria-pressed={pen.start} onClick={() => (setPen({ tool: 'pick' }), pickOnly([], !pen.start))}>
            {text(F.robot)}
          </button>
        </li>
        {everything.map((p) => (
          <ThingRow key={`${p.kind}${p.index}`} things={things} pick={p} picked={picks.some((q) => same(p, q))} onPick={(more) => (setPen({ tool: 'pick' }), pickOnly(more ? (picks.some((q) => same(p, q)) ? picks.filter((q) => !same(p, q)) : [...picks, p]) : [p]))} />
        ))}
      </ul>
      <div className="presses">
        {everything.length > 0 && <Button icon="trash" label={text(F.clear)} onClick={() => (pickOnly([]), setDrive({ things: EMPTY }))} />}
        {project.drive?.things && <Button label={text(R.asBefore)} onClick={() => (pickOnly([]), setDrive({ things: undefined, start: undefined }))} />}
      </div>
      <Shelf project={project} fit={fit} setDrive={setDrive} />
    </div>
  );
}

function ThingRow({ things, pick, picked, onPick }: { things: Things; pick: Picked; picked: boolean; onPick: (more: boolean) => void }) {
  const text = useText();
  const number = useNumber();
  const [x, y] = frameOf(things, pick)!.at;
  return (
    <li>
      <button type="button" aria-pressed={picked} onClick={(e) => onPick(e.shiftKey || e.ctrlKey || e.metaKey)}>
        {text(nameOfThing(things, pick))} <small>{`${number(Math.round(x))}, ${number(Math.round(y))}`}</small>
      </button>
    </li>
  );
}

function StartFields({ project, setDrive }: Props) {
  const text = useText();
  const { start: [x, y, a], size: [w, h] } = placeFor(project.drive);
  const put = (to: [number, number, number]) => setDrive({ start: to }, 'floor.start');
  return (
    <>
      <h3>{text(F.robot)}</h3>
      <div className="floor-fields">
        <NumberField label={text(F.x)} unit="mm" value={Math.round(x)} min={0} max={w} onChange={(v) => put([v, y, a])} />
        <NumberField label={text(F.y)} unit="mm" value={Math.round(y)} min={0} max={h} onChange={(v) => put([x, v, a])} />
        <NumberField label={text(F.turned)} unit="°" value={Math.round(a)} min={-360} max={360} onChange={(v) => put([x, y, v])} />
      </div>
    </>
  );
}

/** The numbers and looks of one thing. */
function Fields({ project, setDrive, things, pick, step }: Props & { things: Things; pick: Picked; step: (what: string) => string }) {
  const text = useText();
  const { size: [w, h] } = placeFor(project.drive);
  const frame = frameOf(things, pick)!;
  const one = thingAt(things, pick)! as { tall?: number; look?: (typeof WALL_LOOKS)[number]; turned?: number; grams?: number; candela?: number; flame?: true; kind?: string; width?: number };
  const put = (next: Things, what: string) => setDrive({ things: next }, step(what));
  const set = (what: object, name: string) => put(change(things, [pick], what), name);
  const { kind } = pick;
  const [wide, long] = [Math.round(2 * frame.half[0]), Math.round(2 * frame.half[1])];
  const field = (label: Text, unit: string, value: number, min: number, max: number, onChange: (v: number) => void) => <NumberField key={label.en} label={text(label)} unit={unit} value={Math.round(value * 10) / 10} min={min} max={max} onChange={onChange} />;
  const sides = kind === 'walls' || kind === 'ramps' || kind === 'areas';
  const oneSize = { cubes: [10, 200], goals: [20, 1000], targets: [20, 400], hills: [60, 2000], free: [10, 400] }[kind as string];
  const heights = { walls: [5, 600], ramps: [5, 400], targets: [20, 400], hills: [-300, 300], free: [10, 400] }[kind as string];
  return (
    <>
      <div className="floor-fields">
        {field(F.x, 'mm', frame.at[0], 0, w, (v) => put(move(things, [pick], v - frame.at[0], 0, [w, h]), 'x'))}
        {field(F.y, 'mm', frame.at[1], 0, h, (v) => put(move(things, [pick], 0, v - frame.at[1], [w, h]), 'y'))}
        {sides && field(F.wide, 'mm', wide, 10, 6000, (v) => put(resize(things, pick, [v, long]), 'wide'))}
        {sides && field(F.long, 'mm', long, 10, 6000, (v) => put(resize(things, pick, [wide, v]), 'long'))}
        {oneSize && field(F.size, 'mm', long, oneSize[0]!, oneSize[1]!, (v) => put(resize(things, pick, [v, v]), 'size'))}
        {heights && one.tall !== undefined && field(F.tall, 'mm', one.tall, heights[0]!, heights[1]!, (tall) => set({ tall }, 'tall'))}
        {['walls', 'ramps', 'cubes', 'free', 'finds'].includes(kind) && field(F.turned, '°', one.turned ?? 0, 0, 360, (turned) => set({ turned }, 'turned'))}
        {kind === 'stripes' && field(F.lineWide, 'mm', one.width!, 5, 100, (width) => set({ width }, 'width'))}
        {kind === 'free' && field(F.weight, 'g', one.grams!, 1, 5000, (grams) => set({ grams }, 'grams'))}
        {kind === 'lamps' && !one.flame && field(F.light, 'cd', one.candela!, 1, 2000, (candela) => set({ candela }, 'candela'))}
      </div>
      {kind === 'areas' && (
        <div className="switch" role="group" aria-label={text(F.ground)}>
          {GROUNDS.map((g) => (
            <button key={g} type="button" aria-pressed={one.kind === g} onClick={() => set({ kind: g }, 'ground')}>
              {text(F[g])}
            </button>
          ))}
        </div>
      )}
      {['walls', 'cubes', 'targets', 'free', 'stripes'].includes(kind) && (
        <div className="switch" role="group" aria-label={text(F.looks)}>
          {WALL_LOOKS.map((look) => {
            // A line without a colour is black, and a white one would not be seen.
            const black = kind === 'stripes' && look === 'wall';
            return (
              <button key={look} type="button" aria-pressed={black ? !one.look : one.look === look} onClick={() => set({ look: black ? undefined : look }, 'look')}>
                <i className={`floor-dot ${black ? 'black' : look}`} />
                {text(black ? F.black : LOOK_NAMES[look])}
              </button>
            );
          })}
        </div>
      )}
    </>
  );
}

/** Floors that the person keeps, and files with them. */
function Shelf({ project, fit, setDrive }: Props) {
  const text = useText();
  const mine = useFloors();
  const place = placeFor(project.drive);
  const [name, setName] = useState('');
  const [message, setMessage] = useState<string>();
  const file = useRef<HTMLInputElement>(null);
  const id = useId();
  const title = name.trim();
  const known = mine.some((f) => f.name === title);
  const keep = () => {
    const floor: OwnFloor = { name: title || freeName(text(F.firstName), mine.map((f) => f.name)), place: place.id, things: thingsOf(place), ...(project.drive?.start && { start: project.drive.start }) };
    const done = keepFloor(floor);
    setMessage(done ? text(F.kept).replace('{}', floor.name) : text(F.noRoom));
    if (done) setName('');
  };
  const open = (floor: OwnFloor) => {
    if (!placesFor(fit.body).some((p) => p.id === floor.place)) return setMessage(text(F.notHere).replace('{}', floor.name));
    pickOnly([]);
    setMessage(undefined);
    setDrive({ place: floor.place, things: floor.things, start: floor.start });
  };
  const take = async (from: File | undefined) => {
    if (!from) return;
    try {
      const floor = await openFloor(from);
      const named = { ...floor, name: freeName(floor.name, mine.map((f) => f.name)) };
      if (!keepFloor(named)) say(F.noRoom);
      open(named);
    } catch {
      setMessage(text(F.badFile));
    }
  };
  return (
    <section className="floor-shelf">
      <h3>{text(F.mine)}</h3>
      <p className="quiet">{text(F.mineHint)}</p>
      <form
        className="floor-keep"
        onSubmit={(e) => {
          e.preventDefault();
          keep();
        }}
      >
        <label htmlFor={id} className="unseen">{text(F.name)}</label>
        <input id={id} type="text" maxLength={60} placeholder={text(F.name)} value={name} onChange={(e) => setName(e.target.value)} />
        <Button type="submit" label={text(F.keep)} />
      </form>
      {known && <p className="quiet">{text(F.sameName)}</p>}
      {message && <p role="status">{message}</p>}
      <ul className="robot-rows">
        {mine.map((floor) => (
          <li key={floor.name}>
            <button type="button" aria-label={text(F.openOne).replace('{}', floor.name)} onClick={() => open(floor)}>
              {floor.name}
            </button>
            <Button look="plain" icon="save" label={text(F.saveOne).replace('{}', floor.name)} onClick={() => handOver(new Blob([writeFloor(floor)], { type: 'application/json' }), fileOfFloor(floor))} />
            <Button look="plain" icon="trash" label={text(F.dropOne).replace('{}', floor.name)} onClick={() => dropFloor(floor.name) && say({ tr: F.gone.tr.replace('{}', floor.name), en: F.gone.en.replace('{}', floor.name) }, { label: T.undo, run: () => (keepFloor(floor), say(null)) })} />
          </li>
        ))}
      </ul>
      <div className="presses">
        <Button icon="open" label={text(F.file)} onClick={() => file.current?.click()} />
      </div>
      <input
        ref={file}
        type="file"
        accept={`${FLOOR_FILE},.json`}
        aria-label={text(F.file)}
        hidden
        onChange={(e) => {
          const [f] = e.target.files ?? [];
          e.target.value = '';
          void take(f);
        }}
      />
    </section>
  );
}

/** A slider with its value beside it. */
export function Range({ label, unit, min, max, step, value, onChange }: { label: string; unit: string; min: number; max: number; step: number; value: number; onChange: (v: number) => void }) {
  const number = useNumber();
  return (
    <label className="floor-range">
      <span>{label}</span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(+e.target.value)} />
      <b>{`${number(value)} ${unit}`}</b>
    </label>
  );
}
