import '../style-robot.css';
import type { Point } from '@coff/catalog';
import type { Drive, Items, Project } from '@coff/project';
import { degrees, Life, placeFor, type Fit, type Pose } from '@coff/robot';
import type { Eyesight, Floor, Taken } from '@coff/world3d';
import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import type { Run } from '../run.ts';
import { useApp, useText } from '../store.ts';
import { T } from '../texts.ts';
import { R } from '../texts-robot.ts';

export interface RobotState {
  project: Project;
  items: Items;
  fit: Fit;
  run: Run | null;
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

export function RobotView(props: RobotState & { floor: RefObject<Floor | null>; onPick: (uid: string | null) => void }) {
  const { project, items, fit, run, taken, inking } = props;
  const text = useText();
  const look = useApp((s) => s.look);
  const host = useRef<HTMLDivElement>(null);
  const [scene, setScene] = useState<Floor | null>(null);
  const [failed, setFailed] = useState(false);
  const [sight, setSight] = useState<Eyesight>('free');
  const place = useMemo(() => placeFor(project.drive), [project.drive]);
  // Without power it only stands there.
  const waiting = useMemo(() => new Life(fit, place), [fit, place]);
  const life = run?.life ?? waiting;
  const latest = useRef({ ...props, life, place });
  latest.current = { ...props, life, place };

  useEffect(() => {
    let gone = false;
    let made: Floor | null = null;
    import('@coff/world3d')
      .then(({ Floor }) => {
        if (gone) return;
        made = new Floor(host.current!, {
          pick(what) {
            const { setTaken, onPick } = latest.current;
            setTaken(!what || what.what === 'item' ? null : what);
            onPick(what?.what === 'item' ? what.uid : null);
          },
          move(what, at, done) {
            const { life, place, setDrive, run } = latest.current;
            if (what.what === 'robot') {
              if (run?.life) run.carry({ x: at[0], y: at[1] });
              else {
                life.rover.put(at[0], at[1]);
                made?.setLife(life, null);
                if (done) carry({ run, setDrive }, life.rover.pose, {});
              }
              return;
            }
            if (!done) return;
            const moved = <P extends { at: Point }>(list: readonly P[]) => list.map((o, i): P => (i === what.index ? { ...o, at: [tidy(at[0]), tidy(at[1])] } : o));
            const { walls, lamps, stripes } = place;
            setDrive({ things: { walls: what.what === 'wall' ? moved(walls) : walls, lamps: what.what === 'lamp' ? moved(lamps) : lamps, stripes } });
          },
          draw(points) {
            const { place, setDrive, setInking } = latest.current;
            const [first, last] = [points[0]!, points.at(-1)!];
            const closed = points.length > 8 && Math.hypot(first[0] - last[0], first[1] - last[1]) < CLOSES;
            const { walls, lamps, stripes } = place;
            setDrive({ things: { walls, lamps, stripes: [...stripes, { points: points.map(([x, y]): Point => [tidy(x), tidy(y)]), width: 20, ...(closed && { closed: true as const }) }] } });
            setInking(false);
          },
        });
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

  const sights: [Eyesight, string][] = [
    ['free', text(R.free)],
    ['follow', text(R.follow)],
    ['top', text(R.top)],
  ];
  return (
    <>
      <div className="drawing" ref={host}>
        {!scene && <p className="empty">{text(failed ? T.noGraphics : T.loading)}</p>}
      </div>
      <div className="switch sights" role="group">
        {sights.map(([id, label]) => (
          <button key={id} type="button" aria-pressed={sight === id} onClick={() => setSight(id)}>
            {label}
          </button>
        ))}
      </div>
      {inking && <p className="ribbon">{text(R.lineHint)}</p>}
    </>
  );
}
