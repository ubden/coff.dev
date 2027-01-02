import { senseOf, type Text } from '@coff/catalog';
import { nameOf, type Free, type Lamp, type Target, type Things, type Wall } from '@coff/project';
import { Balancer, fitRobot, placeFor, placeOf, placesFor, placeSuiting, radians, ROLLS, Rover, STAYS, thingsOf, type Body, type Build, type Eye, type Fit, type Reading } from '@coff/robot';
import { Run } from '../run.ts';
import { useText } from '../store.ts';
import { ASSUMES, M } from '../texts-motion.ts';
import { R } from '../texts-robot.ts';
import { setPen, usePen } from '../floor/pen.ts';
import { F } from '../texts-floor.ts';
import { useFresh } from '../use-link-life.ts';
import { Button } from './Button.tsx';
import { FeltRows } from './FeltRows.tsx';
import { FloorPanel } from './FloorPanel.tsx';
import { MotionPanel } from './MotionPanel.tsx';
import { JointRows, OwnRobotPanel } from './OwnRobot.tsx';
import { Phone } from './Phone.tsx';
import { useNumber, usePercent } from './numbers.ts';
import { RobotFacts } from './RobotFacts.tsx';
import { carry, type RobotState } from './RobotView.tsx';

/** Millimetres in front of the robot at which something new appears. An arm has to reach it. */
const AHEAD: Partial<Record<Body, number>> = { arm: 150, belt: 150, turret: 360 };
const ASSUMED = { wheels: R.assumed, tracks: R.assumedTracks, mecanum: R.assumedMecanum, car: R.assumedCar, plotter: R.assumedPlotter, drone: R.assumedDrone, balance: R.assumedBalance, arm: R.assumedArm, hand: R.assumedHand, legs: R.assumedLegs, biped: R.assumedBiped, belt: R.assumedBelt, turret: R.assumedTurret, own: M.assumedOwn } as const satisfies Record<Body, Text>;
const FIRST: Partial<Record<Body, Text>> = { belt: R.beltFirst, turret: R.turretFirst, hand: R.handFirst, plotter: R.plotterFirst, drone: R.droneFirst };
const BUILT = { wheels: R.rolls, tracks: R.tracks, mecanum: R.mecanum, car: R.car, plotter: R.plotter, belt: R.belt, balance: R.balancing, arm: R.arm, biped: R.biped, hand: R.hand, four: R.four, six: R.six, eight: R.eight } as const satisfies Record<Build, Text>;

interface Props extends RobotState {
  onPick: (uid: string) => void;
  onLeave: () => void;
}

/** Everything about the robot and its floor, next to the scene. */
export function RobotPanel(props: Props) {
  const { project, items, fit, run, taken, setTaken, inking, setInking, setDrive, onPick, onLeave } = props;
  const text = useText();
  const number = useNumber();
  const editing = usePen().on;
  const { drive } = project;
  const place = placeFor(drive);
  const ready = placeOf(drive?.place);
  const belt = fit.body === 'belt';
  const turret = fit.body === 'turret';
  const plotter = fit.body === 'plotter';
  /** Nothing can be put in front of these. */
  const alone = fit.body === 'hand' || plotter;
  const sunny = !!place.sun;
  const radar = turret && fit.joints.length === 1;
  const real = !!run && !(run instanceof Run);
  useFresh(real);
  const seated = [...(STAYS.has(fit.body) || fit.body === 'car' ? fit.joints : []), ...(fit.pen ? [{ uid: fit.pen, role: 'pen' as const, flipped: undefined }] : [])];
  const suiting = placesFor(fit.body);
  const places = suiting.includes(ready) ? suiting : [ready, ...suiting];
  const { builds = [] } = fit;
  const { walls, lamps, stripes, cubes = [], goals = [], targets = [], free = [] } = place;
  const robot = run?.life?.robot;
  const [sx, sy, sa] = place.start;
  const pose = robot?.pose ?? { x: sx, y: sy, a: radians(sa) };

  const setThings = (things: Partial<Things>) => setDrive({ things: { ...thingsOf(place), ...things } });
  /** A free place in front of the robot, inside the fence. */
  const spot = (): [number, number] => {
    const edge = fit.body === 'arm' ? 30 : 80;
    const inside = (v: number, size: number) => Math.round(Math.max(edge, Math.min(size - edge, v)));
    const ahead = AHEAD[fit.body] ?? 320;
    return [inside(pose.x + Math.cos(pose.a) * ahead, place.size[0]), inside(pose.y + Math.sin(pose.a) * ahead, place.size[1])];
  };
  const addWall = (wall: Omit<Wall, 'at'>) => {
    setThings({ walls: [...walls, { ...wall, at: spot() }] });
    setTaken({ what: 'wall', index: walls.length });
  };
  const addLamp = (lamp: Omit<Lamp, 'at'>) => {
    setThings({ lamps: [...lamps, { ...lamp, at: spot() }] });
    setTaken({ what: 'lamp', index: lamps.length });
  };
  const addTarget = (more: Partial<Target>) => {
    const at = spot();
    setThings({ targets: [...targets, { at, size: 90, tall: 130, look: looks[targets.length % looks.length]!, ...(more.seconds && { to: [at[0], place.size[1] - at[1]] }), ...more }] });
    setTaken({ what: 'target', index: targets.length });
  };
  const looks = ['red', 'blue', 'green', 'wood'] as const;
  const placedOf = (uid: string) => project.items.find((p) => p.uid === uid)!;
  /** What the seat says counts here: some motors already turn the other way on one side. */
  const flip = (uid: string) => {
    const { flipped, ...rest } = drive?.seats?.[uid] ?? {};
    setDrive({ seats: { ...drive?.seats, [uid]: { ...rest, ...(!flipped && { flipped: true as const }) } } });
  };
  /** The usual robot needs no word. Its place goes with it when the new one cannot use it. */
  const rebuild = (build: Build) => {
    setTaken(null);
    const next = fitRobot({ ...project, drive: { place: ready.id, ...drive, build } }, items);
    const stays = !next || placesFor(next.body).includes(ready);
    setDrive({ build: build === builds[0] ? undefined : build, ...(!stays && { place: placeSuiting(next), start: undefined, things: undefined }) });
  };
  const wall = taken?.what === 'wall' ? walls[taken.index] : undefined;
  const lamp = taken?.what === 'lamp' ? lamps[taken.index] : undefined;
  const cube = taken?.what === 'cube' ? cubes[taken.index] : undefined;
  const target = taken?.what === 'target' ? targets[taken.index] : undefined;
  const loose = taken?.what === 'free' ? free[taken.index] : undefined;
  const addFree = (kind: Free['kind'], more: Omit<Free, 'kind' | 'at' | 'look'>) => {
    setThings({ free: [...free, { kind, at: spot(), look: looks[free.length % looks.length]!, ...more }] });
    setTaken({ what: 'free', index: free.length });
  };

  if (editing) return <FloorPanel {...props} />;
  return (
    <div className="robot-panel">
      <header className="card-head">
        <h2>{text(R.robot)}</h2>
      </header>
      {real && (
        <p className="quiet">
          {[run.life ? M.real : M.realWaits, ...(fit.eyes.length ? [M.realSenses] : []), ...(fit.joints.length || fit.neck ? [M.realServos] : [])].map((w) => text(w)).join(' ')}
        </p>
      )}
      {builds.length > 1 && !fit.own && (
        <div className="switch" role="group" aria-label={text(R.build)}>
          {builds.map((build) => (
            <button key={build} type="button" aria-pressed={fit.build === build} onClick={() => fit.build !== build && rebuild(build)}>
              {text(BUILT[build])}
            </button>
          ))}
        </div>
      )}
      {places.length > 1 && (
        <select aria-label={text(R.place)} value={ready.id} onChange={(e) => (setTaken(null), setDrive({ place: e.target.value, start: undefined, things: undefined }))}>
          {places.map((p) => (
            <option key={p.id} value={p.id}>
              {text(p.title)}
            </option>
          ))}
        </select>
      )}
      <p className="quiet">{text(ready.tip)}</p>
      {robot ? <RobotFacts robot={robot} /> : <p className="quiet">{text(sunny ? R.sunFirst : radar ? R.radarFirst : FIRST[fit.body] ?? R.powerFirst)}</p>}
      <div className="presses">
        {!plotter && (
          <>
            <Button label={text(R.left)} onClick={() => carry(props, pose, { a: pose.a + radians(15) })} />
            <Button label={text(R.right)} onClick={() => carry(props, pose, { a: pose.a - radians(15) })} />
          </>
        )}
        {robot instanceof Balancer && (
          <>
            <Button label={text(R.nudge)} onClick={() => robot.nudge(1)} />
            <Button label={text(R.nudgeBack)} onClick={() => robot.nudge(-1)} />
            <Button label={text(R.liftUp)} onClick={() => run!.carry({})} />
          </>
        )}
        {robot instanceof Rover && robot.tilt.lies && <Button label={text(M.standUp)} onClick={() => run!.carry({})} />}
        {run && <Button label={text(plotter ? R.newPaper : R.home)} onClick={() => run.goHome()} />}
        {run && !plotter && fit.body !== 'drone' && <Button label={text(R.startHere)} onClick={() => carry({ run: null, setDrive }, pose, {})} />}
      </div>
      {run instanceof Run && <Phone run={run} />}
      {fit.own && <JointRows {...props} />}

      {run && fit.eyes.length > 0 && (
        <>
          <h3>{text(R.feels)}</h3>
          <ul className="robot-rows">
            {fit.eyes.map((eye) => (
              <li key={eye.uid}>
                <button type="button" onClick={() => onPick(eye.uid)}>
                  {[sideOf(eye, fit.eyes), nameOf(placedOf(eye.uid), eye.item)].filter((w) => !!w).map((w) => text(w!)).join(': ')}
                </button>
                <Seen eye={eye} reading={run.noticed(eye.uid)} />
              </li>
            ))}
          </ul>
        </>
      )}

      {run && <FeltRows {...props} />}

      {fit.wheels.length > 0 && !fit.own && (
        <>
          <h3>{text(R.wheels)}</h3>
          <ul className="robot-rows" title={text(R.flipHint)}>
            {fit.wheels.map(({ uid, side, x, flipped }, i) => {
              const speed = run?.stands(uid)?.perMinute;
              return (
                <li key={uid}>
                  <button type="button" onClick={() => onPick(uid)}>
                    {belt || fit.body === 'car' ? '' : `${plotter ? 'XY'[i] : text(fit.body === 'drone' ? (x > 0 ? (side === 'left' ? R.leftFront : R.rightFront) : side === 'left' ? R.leftBack : R.rightBack) : side === 'left' ? R.leftWheel : R.rightWheel)}: `}{text(nameOf(placedOf(uid), items.get(placedOf(uid).item)!))}
                  </button>
                  {speed !== undefined && <b>{text(R.perMinute).replace('{}', number(Math.round((flipped ? -1 : 1) * speed) || 0))}</b>}
                  <button type="button" className={`press ${flipped ? 'down' : ''}`} aria-pressed={flipped} onClick={() => flip(uid)}>
                    {text(R.flip)}
                  </button>
                </li>
              );
            })}
          </ul>
        </>
      )}
      {seated.length > 0 && !fit.own && (
        <>
          <h3>{text(belt ? R.gates : fit.body === 'arm' || fit.body === 'hand' ? R.joints : R.servos)}</h3>
          <ul className="robot-rows" title={text(R.flipServo)}>
            {seated.map(({ uid, role, flipped }) => (
              <li key={uid}>
                <button type="button" onClick={() => onPick(uid)}>
                  {role === 'gate' || role === 'own' ? '' : `${text(R[role])}: `}{text(nameOf(placedOf(uid), items.get(placedOf(uid).item)!))}
                </button>
                {run?.life && <b>{number(Math.round(run.life.bearing(uid)))}°</b>}
                {flipped !== undefined && (
                  <button type="button" className={`press ${flipped ? 'down' : ''}`} aria-pressed={flipped} onClick={() => flip(uid)}>
                    {text(R.flip)}
                  </button>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
      {(fit.body === 'legs' || fit.body === 'biped') && <LegRows fit={fit} at={(uid) => run?.life?.bearing(uid)} onPick={onPick} />}

      {(wall || lamp || cube || target || loose) && (
        <>
          <h3>{`${text(R.picked)}: ${text(loose ? { ball: M.ball, box: M.crate, can: M.can }[loose.kind] : target ? R.target : cube ? R[`${cube.look}Cube`] : lamp ? (lamp.flame ? R.candle : R.lamp) : wall!.look === 'wall' ? R.wall : R.box)}`}</h3>
          <div className="presses">
            {wall && <Button icon="turn" label={text(R.turn)} onClick={() => setThings({ walls: walls.map((w) => (w === wall ? { ...w, turned: ((w.turned ?? 0) + 15) % 360 } : w)) })} />}
            <Button icon="trash" label={text(R.remove)} onClick={() => (setTaken(null), setThings({ walls: walls.filter((w) => w !== wall), lamps: lamps.filter((l) => l !== lamp), ...(cube && { cubes: cubes.filter((c) => c !== cube) }), ...(target && { targets: targets.filter((g) => g !== target) }), ...(loose && { free: free.filter((f) => f !== loose) }) }))} />
          </div>
        </>
      )}
      {!alone && !sunny && <h3>{text(belt ? R.row : R.floor)}</h3>}
      <div className="presses" hidden={alone || sunny}>
        {!belt && <Button icon="pen" label={text(F.edit)} onClick={() => (setTaken(null), setInking(false), setPen({ on: true }))} />}
        {(turret || ROLLS.has(fit.body)) && (
          <>
            <Button label={text(R.target)} onClick={() => addTarget({})} />
            <Button label={text(R.movingTarget)} onClick={() => addTarget({ seconds: 12 })} />
          </>
        )}
        {!turret && <Button label={text(R.cube)} onClick={() => setThings({ cubes: [...cubes, { at: spot(), size: 30, look: looks[cubes.length % looks.length]! }] })} />}
        {!belt && !turret && (
          <>
            <Button label={text(R.goal)} onClick={() => setThings({ goals: [...goals, { at: spot(), size: 60 }] })} />
            <Button label={text(R.box)} onClick={() => addWall({ size: [160, 160], tall: 120, look: looks[walls.length % looks.length]! })} />
            <Button label={text(R.wall)} onClick={() => addWall({ size: [400, 14], tall: 100, look: 'wall', turned: 90 })} />
            <Button label={text(R.lamp)} onClick={() => addLamp({ candela: 40 })} />
            <Button label={text(R.candle)} onClick={() => addLamp({ candela: 1, flame: true })} />
            <Button label={text(M.ball)} onClick={() => addFree('ball', { size: 60, tall: 60, grams: 30 })} />
            <Button label={text(M.crate)} onClick={() => addFree('box', { size: 90, tall: 80, grams: 250 })} />
            <Button label={text(M.can)} onClick={() => addFree('can', { size: 66, tall: 115, grams: 350 })} />
            <Button label={text(R.line)} aria-pressed={inking} onClick={() => setInking(!inking)} />
          </>
        )}
        {stripes.length > 0 && <Button label={text(R.wipe)} onClick={() => setThings({ stripes: [] })} />}
        {drive?.things && <Button label={text(R.asBefore)} onClick={() => (setTaken(null), setDrive({ things: undefined }))} />}
      </div>
      <MotionPanel {...props} />
      <OwnRobotPanel {...props} />
      <p className="quiet foot">{text(sunny ? R.assumedSun : radar ? R.assumedRadar : ASSUMES[fit.body] ?? ASSUMED[fit.body])}</p>
      <div className="presses">
        <Button label={text(R.leave)} onClick={onLeave} />
      </div>
    </div>
  );
}

const PLACED = { left: [R.leftFront, R.leftMiddle, R.leftBack], right: [R.rightFront, R.rightMiddle, R.rightBack] } as const;

/** A row for each leg with the degrees of its servos. */
function LegRows({ fit, at, onPick }: { fit: Fit; at: (uid: string) => number | undefined; onPick: (uid: string) => void }) {
  const text = useText();
  const number = useNumber();
  const legs = [...new Set(fit.joints.map((j) => j.leg!))];
  const roles = [...new Set(fit.joints.map((j) => j.role as 'hip' | 'thigh' | 'knee' | 'foot'))];
  /** Pairs from the front to the back; two pairs have no middle one. */
  const nameOfLeg = (leg: number): string => {
    const side = text(leg % 2 ? R.rightWheel : R.leftWheel);
    const pair = Math.floor(leg / 2);
    if (legs.length < 4) return side;
    return legs.length > 6 ? `${side} ${number(pair + 1)}` : text(PLACED[leg % 2 ? 'right' : 'left'][legs.length > 4 ? pair : 2 * pair]!);
  };
  return (
    <table>
      <thead>
        <tr>
          <th>{text(R.leg)}</th>
          {roles.map((role) => (
            <th key={role}>{text(R[role])}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {legs.map((leg) => (
          <tr key={leg}>
            <th scope="row">{nameOfLeg(leg)}</th>
            {fit.joints
              .filter((j) => j.leg === leg)
              .map(({ uid }) => (
                <td key={uid}>
                  <button type="button" onClick={() => onPick(uid)}>
                    {number(Math.round(at(uid) ?? 90))}°
                  </button>
                </td>
              ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** What a sensor of the robot notices right now. */
function Seen({ eye, reading }: { eye: Eye; reading: Reading | undefined }) {
  const number = useNumber();
  const percent = usePercent();
  if (reading?.turned !== undefined) return <meter min={0} max={1} value={reading.turned} />;
  if (eye.kind === 'colour') {
    const { red = 0, green = 0, blue = 0 } = reading?.sense ?? {};
    // As bright as it looks to an eye, not as much light as there is.
    const shade = (share: number) => Math.round(255 * (share / 100) ** 0.45);
    return <i className="swatch" title={[red, green, blue].map((v) => percent(v / 100)).join(' ')} style={{ background: `rgb(${shade(red)} ${shade(green)} ${shade(blue)})` }} />;
  }
  const [id, value] = Object.entries(reading?.sense ?? {})[0] ?? [];
  const sense = eye.item.senses?.find((s) => s.id === id);
  if (value === undefined || !sense) return null;
  const { unit, max } = senseOf(sense);
  const far = eye.kind === 'sonar' || eye.kind === 'beam';
  return <b>{unit === '%' ? percent(value / 100) : `${far && value >= max ? '> ' : ''}${number(Math.round(value * 10) / 10 || 0)}${unit === '°' ? '' : ' '}${unit}`}</b>;
}

/** Left, middle or right among the sensors of its kind. Nothing to say when it is the only one. */
function sideOf(eye: Eye, eyes: readonly Eye[]): Text | undefined {
  const same = eyes.filter((e) => e.kind === eye.kind);
  if (same.length < 2) return undefined;
  const at = eye.at[1] + eye.turned;
  return Math.abs(at) < 1 ? R.middle : at > 0 ? R.leftWheel : R.rightWheel;
}
