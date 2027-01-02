import '../style-robot.css';
import type { Target } from '@coff/canvas';
import type { Point } from '@coff/catalog';
import { boardOfCable, cableId, type Drive, type Items, type Project } from '@coff/project';
import { degrees, Life, placeFor, STAYS, thingsOf, type Fit, type Pose } from '@coff/robot';
import type { Eyesight, FloorEvents, Ground, Taken } from '@coff/world3d';
import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import type { Driver } from '../driver.ts';
import { useSaving } from '../saving.ts';
import { useApp, useText } from '../store.ts';
import { T } from '../texts.ts';
import { M } from '../texts-motion.ts';
import { R } from '../texts-robot.ts';
import { usePen } from '../floor/pen.ts';
import { FloorEditor } from './FloorEditor.tsx';
import { RobotFacts } from './RobotFacts.tsx';
import { SceneTools } from './SceneTools.tsx';

export interface RobotState {
  project: Project;
  items: Items;
  fit: Fit;
  /** What moves it: the simulated circuit, or a real board. */
  run: Driver | null;
  /** What is picked on the floor. */
  taken: Taken | null;
  setTaken: (t: Taken | null) => void;
  /** The next stroke on the floor becomes a line. */
  inking: boolean;
  setInking: (on: boolean) => void;
  /** Changes what the project knows about its robot. Changes with the same name are undone together. */
  setDrive: (change: Change, name?: string) => void;
}

/** What becomes undefined is as it was at first. */
type Change = { [K in keyof Drive]?: Drive[K] | undefined };

export const changed = (drive: Drive | undefined, change: Change): Drive =>
  Object.fromEntries(Object.entries({ place: 'room', ...drive, ...change }).filter(([, v]) => v !== undefined)) as unknown as Drive;

/** A closed line ends this near to where it began, in millimetres. */
const CLOSES = 120;

const tidy = (v: number): number => Math.round(v);

/** Puts the robot somewhere: the running one for now, a waiting one as its start. */
export function carry({ run, setDrive }: Pick<RobotState, 'run' | 'setDrive'>, from: Pose, to: Partial<Pose>): void {
  if (run?.life) return run.carry(to);
  const { x, y, a } = { ...from, ...to };
  setDrive({ start: [tidy(x), tidy(y), tidy(degrees(a))] }, 'robot.start');
}

export function RobotView(props: RobotState & { floor: RefObject<Ground | null>; /** The item or pin whose cables stand out. */ picked: Target | null; onPick: (target: Target | null) => void; /** Shows its numbers in the scene. */ facts?: boolean; beside?: boolean; onBeside?: (on: boolean) => void }) {
  const { project, items, fit, run, taken, inking, picked } = props;
  const text = useText();
  const look = useApp((s) => s.look);
  const editing = usePen().on;
  const host = useRef<HTMLDivElement>(null);
  const [scene, setScene] = useState<Ground | null>(null);
  const [failed, setFailed] = useState(false);
  /** This computer has no 3D graphics, so the floor is a flat drawing. */
  const [flat, setFlat] = useState(false);
  const [sight, setSight] = useState<Eyesight>('free');
  const [apart, setApart] = useState(0);
  const [cables, setCables] = useState(true);
  const place = useMemo(() => placeFor(project.drive), [project.drive]);
  // Without power it only stands there.
  const waiting = useMemo(() => new Life(fit, place), [fit, place]);
  const life = run?.life ?? waiting;
  const latest = useRef({ ...props, life, place });
  latest.current = { ...props, life, place };

  useEffect(() => {
    let gone = false;
    let made: Ground | null = null;
    import('@coff/world3d')
      .then(({ Floor, FlatFloor }) => {
        if (gone) return;
        const events: FloorEvents = {
          pick(what) {
            const { setTaken, onPick } = latest.current;
            setTaken(!what || what.what === 'item' ? null : what);
            const uid = what?.what === 'item' ? what.uid : null;
            const board = uid && boardOfCable(uid);
            onPick(uid && board ? { type: uid === board ? 'item' : 'feed', uid: board } : null);
          },
          move(what, at, done) {
            const { life, place, setDrive, run } = latest.current;
            if (what.what === 'robot') {
              if (run?.life) run.carry({ x: at[0], y: at[1] });
              else {
                life.robot.put(at[0], at[1]);
                made?.setLife(life, null);
                if (done) carry({ run, setDrive }, life.robot.pose, {});
              }
              return;
            }
            if (what.what === 'cube' && run?.life) return run.putCube(what.index, at);
            if (what.what === 'target' && run?.life) return run.putTarget(what.index, at);
            if (what.what === 'free' && run?.life) return run.putFree(what.index, at);
            if (!done) return;
            const moved = <P extends { at: Point }>(list: readonly P[]) => list.map((o, i): P => (i === what.index ? { ...o, at: [tidy(at[0]), tidy(at[1])] } : o));
            const things = thingsOf(place);
            if (what.what === 'cube') setDrive({ things: { ...things, cubes: moved(things.cubes ?? []) } });
            else if (what.what === 'free') setDrive({ things: { ...things, free: moved(things.free ?? []) } });
            else if (what.what === 'target')
              setDrive({
                things: {
                  ...things,
                  targets: (things.targets ?? []).map((g, i) => {
                    if (i !== what.index) return g;
                    const by = (p: Point): Point => [tidy(p[0] + at[0] - g.at[0]), tidy(p[1] + at[1] - g.at[1])];
                    return { ...g, at: by(g.at), ...(g.to && { to: by(g.to) }) };
                  }),
                },
              });
            else if (what.what === 'wall') setDrive({ things: { ...things, walls: moved(things.walls) } });
            else setDrive({ things: { ...things, lamps: moved(things.lamps) } });
          },
          draw(points) {
            const { place, setDrive, setInking } = latest.current;
            const [first, last] = [points[0]!, points.at(-1)!];
            const closed = points.length > 8 && Math.hypot(first[0] - last[0], first[1] - last[1]) < CLOSES;
            const things = thingsOf(place);
            setDrive({ things: { ...things, stripes: [...things.stripes, { points: points.map(([x, y]): Point => [tidy(x), tidy(y)]), width: 20, ...(closed && { closed: true as const }) }] } });
            setInking(false);
          },
        };
        try {
          made = new Floor(host.current!, events);
        } catch {
          // React put the word "loading" there and takes it away itself.
          for (const left of host.current!.querySelectorAll('canvas')) left.remove();
          made = new FlatFloor(host.current!, events);
          setFlat(true);
        }
        latest.current.floor.current = made;
        setScene(made);
      })
      .catch(() => !gone && setFailed(true));
    return () => {
      gone = true;
      made?.destroy();
      latest.current.floor.current = null;
    };
  }, []);

  useEffect(() => scene?.setLook(look), [scene, look]);
  useEffect(() => {
    scene?.setLife(life, run?.source ?? null);
    scene?.show(project, items, fit, place, taken);
  }, [scene, project, items, fit, place, taken, life, run]);
  useEffect(() => scene?.setSight(sight), [scene, sight]);
  useEffect(() => scene?.setInking(inking), [scene, inking]);
  useEffect(() => scene?.setApart(apart), [scene, apart]);
  useEffect(() => scene?.setCables(cables), [scene, cables]);
  useEffect(() => {
    if (picked?.type === 'feed') scene?.light(cableId(picked.uid));
    else if (picked && 'uid' in picked) scene?.light(picked.uid, picked.type === 'pin' ? picked.pin : undefined);
    else scene?.light();
  }, [scene, picked]);

  useSaving(flat ? null : scene, !!run);

  const sights: [Eyesight, string][] = flat ? [['top', text(R.top)], ['follow', text(R.follow)]] : [
    ['free', text(R.free)],
    ['follow', text(R.follow)],
    ['top', text(R.top)],
    ...(STAYS.has(fit.body) && fit.body !== 'turret' ? [] : [['eyes', text(M.eyes)] satisfies [Eyesight, string]]),
  ];
  return (
    <>
      <div className="drawing" ref={host}>
        {!scene && <p className="empty">{text(failed ? T.noGraphics : T.loading)}</p>}
      </div>
      <div className="sights">
        <div className="switch" role="group">
          {sights.map(([id, label]) => (
            <button key={id} type="button" aria-pressed={sight === id || (flat && id === 'top' && sight === 'free')} onClick={() => setSight(id)}>
              {label}
            </button>
          ))}
        </div>
        {!flat && <label className="apart">
          {text(R.apart)}
          <input type="range" min={0} max={1} step={0.01} value={apart} onChange={(e) => setApart(+e.target.value)} />
        </label>}
        {!flat && !fit.own && <label className="cables">
          <input type="checkbox" checked={cables} onChange={(e) => setCables(e.target.checked)} />
          {text(R.cables)}
        </label>}
      </div>
      {scene && <SceneTools scene={scene} name={project.name} beside={props.beside} onBeside={props.onBeside} />}
      {flat && !inking && <p className="ribbon">{text(M.flatOnly)}</p>}
      {props.facts && run?.life && <RobotFacts robot={run.life.robot} />}
      {inking && <p className="ribbon">{text(R.lineHint)}</p>}
      {editing && <FloorEditor {...props} />}
    </>
  );
}
