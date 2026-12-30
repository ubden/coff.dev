import { Arm, Balancer, Belt, degrees, Hand, Turret, Walker, type Robot, type Tally } from '@coff/robot';
import { useText } from '../store.ts';
import { R } from '../texts-robot.ts';
import { useNumber } from './Pins.tsx';

/** What a running robot does right now, in the numbers that matter for its kind. */
export function RobotFacts({ robot }: { robot: Robot }) {
  const text = useText();
  const number = useNumber();
  /** `|| 0` turns -0 into 0. */
  const round = (v: number, digits: number) => number(Math.round(v * 10 ** digits) / 10 ** digits || 0);
  const cm = (mm: number) => `${round(mm / 10, 1)} cm`;
  const way: [string, string] = [text(R.way), `${round(robot.way / 1000, 2)} m`];
  const goals = robot.place.goals?.length ?? 0;
  const facts: [name: string, value: string][] = [];
  if (robot instanceof Arm) {
    facts.push([text(R.ahead), cm(robot.reach.ahead)], [text(R.height), cm(robot.reach.z)], [text(R.holds), text(robot.holds ? R[`${robot.holds.cube.look}Cube`] : R.nothing)]);
  } else if (robot instanceof Walker) {
    // To the left is above zero, as on the floor.
    const turned = ((((degrees(robot.pose.a - robot.start.a) + 180) % 360) + 360) % 360) - 180;
    facts.push([text(R.feet), robot.feet.map((n) => number(n)).join(' / ')], [text(R.balance), robot.lies ? text(R.lies) : `${round(Math.max(0, robot.balance), 0)} mm`], way, [text(R.heading), `${round(turned, 0)}°`]);
  } else if (robot instanceof Belt) {
    const words = (tally: Tally) => (Object.entries(tally) as [keyof Tally, number][]).map(([look, count]) => `${number(count)} ${text(R[`${look}Cube`])}`).join(', ') || text(R.empty);
    facts.push([text(R.beltSpeed), `${round(robot.speed / 10, 0)} cm/s`]);
    robot.tallies.forEach((tally, i) => facts.push([i === robot.outs.length - 1 ? text(R.lastBox) : text(R.sorted).replace('{}', number(i + 1)), words(tally)]));
  } else if (robot instanceof Balancer) {
    facts.push([text(R.leans), `${round(degrees(robot.lean), 1)}°`], [text(R.stands), robot.held ? text(R.held) : robot.fallen ? text(R.fallen) : `${round(robot.stands, 0)} s`], [text(R.speed), `${round(Math.abs(robot.pace) / 10, 0)} cm/s`], way);
  } else if (robot instanceof Hand) {
    const { sign } = robot;
    facts.push([text(R.fingers), `${number(robot.count)} / ${number(robot.bent.length)}`], ...(sign ? [[text(R.sign), text(R[sign])] as [string, string]] : []));
  } else if (robot instanceof Turret) {
    facts.push([text(R.pan), `${round(degrees(robot.yaw), 0)}°`], [text(R.tilt), `${round(degrees(robot.pitch), 0)}°`]);
    if (robot.fit.laser) facts.push([text(R.laser), text(!robot.beam ? R.laserOff : robot.beam.meets === undefined ? R.laserPast : R.laserOn)]);
    if (robot.fit.joints.length > 2) facts.push([text(R.ballsLeft), number(robot.left)], [text(R.knocked), number(robot.downs)]);
  } else {
    facts.push([text(R.speed), `${round(Math.abs(robot.pace) / 10, 0)} cm/s`], way);
    if (robot.place.hills?.length) facts.push([text(R.slope), `${round(degrees(Math.acos(Math.min(1, robot.up[2]))), 0)}°`], [text(R.level), `${round(robot.z, 0)} mm`]);
  }
  if (goals) facts.push([text(R.done), `${number(robot.done)} / ${number(goals)}`]);
  return (
    <dl className="gauges">
      {facts.map(([name, value]) => (
        <div key={name}>
          <dt>{name}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}
