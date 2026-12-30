import { senseOf, type Text } from '@coff/catalog';
import { nameOf, type Lamp, type Things, type Wall } from '@coff/project';
import { PLACES, placeFor, placeOf, radians, thingsOf, type Eye, type Fit, type Reading } from '@coff/robot';
import { useText } from '../store.ts';
import { R } from '../texts-robot.ts';
import { Button } from './Button.tsx';
import { Phone } from './Phone.tsx';
import { useNumber, usePercent } from './Pins.tsx';
import { RobotFacts } from './RobotFacts.tsx';
import { carry, type RobotState } from './RobotView.tsx';

/** Millimetres in front of the robot at which something new appears. An arm has to reach it. */
const AHEAD = { wheels: 320, tracks: 320, legs: 320, arm: 150 } as const;
const ASSUMED = { wheels: R.assumed, tracks: R.assumedTracks, arm: R.assumedArm, legs: R.assumedLegs } as const;

interface Props extends RobotState {
  onPick: (uid: string) => void;
  onLeave: () => void;
}

/** Everything about the robot and its floor, next to the scene. */
export function RobotPanel(props: Props) {
  const { project, items, fit, run, taken, setTaken, inking, setInking, setDrive, onPick, onLeave } = props;
  const text = useText();
  const number = useNumber();
  const { drive } = project;
  const place = placeFor(drive);
  const ready = placeOf(drive?.place);
  const { walls, lamps, stripes, cubes = [], goals = [] } = place;
  const robot = run?.life?.robot;
  const [sx, sy, sa] = place.start;
  const pose = robot?.pose ?? { x: sx, y: sy, a: radians(sa) };

  const setThings = (things: Partial<Things>) => setDrive({ things: { ...thingsOf(place), ...things } });
  /** A free place in front of the robot, inside the fence. */
  const spot = (): [number, number] => {
    const edge = fit.body === 'arm' ? 30 : 80;
    const inside = (v: number, size: number) => Math.round(Math.max(edge, Math.min(size - edge, v)));
    return [inside(pose.x + Math.cos(pose.a) * AHEAD[fit.body], place.size[0]), inside(pose.y + Math.sin(pose.a) * AHEAD[fit.body], place.size[1])];
  };
  const addWall = (wall: Omit<Wall, 'at'>) => {
    setThings({ walls: [...walls, { ...wall, at: spot() }] });
    setTaken({ what: 'wall', index: walls.length });
  };
  const addLamp = (lamp: Omit<Lamp, 'at'>) => {
    setThings({ lamps: [...lamps, { ...lamp, at: spot() }] });
    setTaken({ what: 'lamp', index: lamps.length });
  };
  const looks = ['red', 'blue', 'green', 'wood'] as const;
  const placedOf = (uid: string) => project.items.find((p) => p.uid === uid)!;
  const flip = (uid: string, flipped: boolean) => {
    const { flipped: _, ...rest } = drive?.seats?.[uid] ?? {};
    setDrive({ seats: { ...drive?.seats, [uid]: { ...rest, ...(!flipped && { flipped: true as const }) } } });
  };
  const wall = taken?.what === 'wall' ? walls[taken.index] : undefined;
  const lamp = taken?.what === 'lamp' ? lamps[taken.index] : undefined;
  const cube = taken?.what === 'cube' ? cubes[taken.index] : undefined;

  return (
    <div className="robot-panel">
      <header className="card-head">
        <h2>{text(R.robot)}</h2>
      </header>
      <select aria-label={text(R.place)} value={ready.id} onChange={(e) => (setTaken(null), setDrive({ place: e.target.value, start: undefined, things: undefined }))}>
        {PLACES.map((p) => (
          <option key={p.id} value={p.id}>
            {text(p.title)}
          </option>
        ))}
      </select>
      <p className="quiet">{text(ready.tip)}</p>
      {robot ? <RobotFacts robot={robot} /> : <p className="quiet">{text(R.powerFirst)}</p>}
      <div className="presses">
        <Button label={text(R.left)} onClick={() => carry(props, pose, { a: pose.a + radians(15) })} />
        <Button label={text(R.right)} onClick={() => carry(props, pose, { a: pose.a - radians(15) })} />
        {run && <Button label={text(R.home)} onClick={() => run.goHome()} />}
        {run && <Button label={text(R.startHere)} onClick={() => carry({ run: null, setDrive }, pose, {})} />}
      </div>
      {run && <Phone run={run} />}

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

      {fit.wheels.length > 0 && (
        <>
          <h3>{text(R.wheels)}</h3>
          <div className="switch" role="group" aria-label={text(R.rollsOn)}>
            {(['wheels', 'tracks'] as const).map((body) => (
              <button key={body} type="button" aria-pressed={fit.body === body} onClick={() => setDrive({ tracks: body === 'tracks' ? true : undefined })}>
                {text(body === 'tracks' ? R.tracks : R.rolls)}
              </button>
            ))}
          </div>
          <ul className="robot-rows" title={text(R.flipHint)}>
            {fit.wheels.map(({ uid, side, flipped }) => {
              const speed = run?.stands(uid)?.perMinute;
              return (
                <li key={uid}>
                  <button type="button" onClick={() => onPick(uid)}>
                    {text(side === 'left' ? R.leftWheel : R.rightWheel)}: {text(nameOf(placedOf(uid), items.get(placedOf(uid).item)!))}
                  </button>
                  {speed !== undefined && <b>{text(R.perMinute).replace('{}', number(Math.round((flipped ? -1 : 1) * speed) || 0))}</b>}
                  <button type="button" className={`press ${flipped ? 'down' : ''}`} aria-pressed={flipped} onClick={() => flip(uid, flipped)}>
                    {text(R.flip)}
                  </button>
                </li>
              );
            })}
          </ul>
        </>
      )}
      {fit.body === 'arm' && (
        <>
          <h3>{text(R.joints)}</h3>
          <ul className="robot-rows" title={text(R.flipServo)}>
            {fit.joints.map(({ uid, role, flipped }) => (
              <li key={uid}>
                <button type="button" onClick={() => onPick(uid)}>
                  {text(R[role])}: {text(nameOf(placedOf(uid), items.get(placedOf(uid).item)!))}
                </button>
                {run?.life && <b>{number(Math.round(run.life.bearing(uid)))}°</b>}
                <button type="button" className={`press ${flipped ? 'down' : ''}`} aria-pressed={flipped} onClick={() => flip(uid, flipped)}>
                  {text(R.flip)}
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      {fit.body === 'legs' && <LegRows fit={fit} at={(uid) => run?.life?.bearing(uid)} onPick={onPick} />}

      {(wall || lamp || cube) && (
        <>
          <h3>{`${text(R.picked)}: ${text(cube ? R[`${cube.look}Cube`] : lamp ? (lamp.flame ? R.candle : R.lamp) : wall!.look === 'wall' ? R.wall : R.box)}`}</h3>
          <div className="presses">
            {wall && <Button icon="turn" label={text(R.turn)} onClick={() => setThings({ walls: walls.map((w) => (w === wall ? { ...w, turned: ((w.turned ?? 0) + 15) % 360 } : w)) })} />}
            <Button icon="trash" label={text(R.remove)} onClick={() => (setTaken(null), setThings({ walls: walls.filter((w) => w !== wall), lamps: lamps.filter((l) => l !== lamp), ...(cube && { cubes: cubes.filter((c) => c !== cube) }) }))} />
          </div>
        </>
      )}
      <h3>{text(R.floor)}</h3>
      <div className="presses">
        <Button label={text(R.cube)} onClick={() => setThings({ cubes: [...cubes, { at: spot(), size: 30, look: looks[cubes.length % looks.length]! }] })} />
        <Button label={text(R.goal)} onClick={() => setThings({ goals: [...goals, { at: spot(), size: 60 }] })} />
        <Button label={text(R.box)} onClick={() => addWall({ size: [160, 160], tall: 120, look: looks[walls.length % looks.length]! })} />
        <Button label={text(R.wall)} onClick={() => addWall({ size: [400, 14], tall: 100, look: 'wall', turned: 90 })} />
        <Button label={text(R.lamp)} onClick={() => addLamp({ candela: 40 })} />
        <Button label={text(R.candle)} onClick={() => addLamp({ candela: 1, flame: true })} />
        <Button label={text(R.line)} aria-pressed={inking} onClick={() => setInking(!inking)} />
        {stripes.length > 0 && <Button label={text(R.wipe)} onClick={() => setThings({ stripes: [] })} />}
        {drive?.things && <Button label={text(R.asBefore)} onClick={() => (setTaken(null), setDrive({ things: undefined }))} />}
      </div>
      <p className="quiet foot">{text(ASSUMED[fit.body])}</p>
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
  const roles = [...new Set(fit.joints.map((j) => j.role))];
  /** Pairs from the front to the back; two pairs have no middle one. */
  const nameOfLeg = (leg: number) => PLACED[leg % 2 ? 'right' : 'left'][legs.length > 4 ? Math.floor(leg / 2) : leg < 2 ? 0 : 2]!;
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
            <th scope="row">{text(nameOfLeg(leg))}</th>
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
  const [id, value] = Object.entries(reading?.sense ?? {})[0] ?? [];
  const sense = eye.item.senses?.find((s) => s.id === id);
  if (value === undefined || !sense) return null;
  const { unit, max } = senseOf(sense);
  const far = eye.kind === 'sonar' || eye.kind === 'beam';
  return <b>{unit === '%' ? percent(value / 100) : `${far && value >= max ? '> ' : ''}${number(Math.round(value * 10) / 10)}${unit === '°' ? '' : ' '}${unit}`}</b>;
}

/** Left, middle or right among the sensors of its kind. Nothing to say when it is the only one. */
function sideOf(eye: Eye, eyes: readonly Eye[]): Text | undefined {
  const same = eyes.filter((e) => e.kind === eye.kind);
  if (same.length < 2) return undefined;
  const at = eye.at[1] + eye.turned;
  return Math.abs(at) < 1 ? R.middle : at > 0 ? R.leftWheel : R.rightWheel;
}
