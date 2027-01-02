import { Arm, Balancer, Belt, Biped, degrees, Drone, Hand, Plotter, Rover, Turret, Walker, type Robot, type Tally } from '@coff/robot';
import { useText } from '../store.ts';
import { M } from '../texts-motion.ts';
import { R } from '../texts-robot.ts';
import { useNumber, usePercent } from './numbers.ts';

/** What a running robot does right now, in the numbers that matter for its kind. */
export function RobotFacts({ robot }: { robot: Robot }) {
  const text = useText();
  const number = useNumber();
  const percent = usePercent();
  /** `|| 0` turns -0 into 0. */
  const round = (v: number, digits: number) => number(Math.round(v * 10 ** digits) / 10 ** digits || 0);
  const cm = (mm: number) => `${round(mm / 10, 1)} cm`;
  const way: [string, string] = [text(R.way), `${round(robot.way / 1000, 2)} m`];
  const facts: [name: string, value: string][] = [];
  if (robot instanceof Arm) {
    facts.push([text(R.ahead), cm(robot.reach.ahead)], [text(R.height), cm(robot.reach.z)], [text(R.holds), text(robot.holds ? R[`${robot.holds.cube.look}Cube`] : R.nothing)]);
  } else if (robot instanceof Walker) {
    // To the left is above zero, as on the floor.
    const turned = ((((degrees(robot.pose.a - robot.start.a) + 180) % 360) + 360) % 360) - 180;
    facts.push([text(R.feet), robot.feet.map((n) => number(n)).join(' / ')], [text(R.balance), robot.lies ? text(R.lies) : `${round(Math.max(0, robot.balance), 0)} mm`], way, [text(R.heading), `${round(turned, 0)}°`]);
    if (robot instanceof Biped) facts.push([text(R.betweenFeet), text(robot.rubs ? R.feetTouch : R.feetFree)]);
  } else if (robot instanceof Belt) {
    const words = (tally: Tally) => (Object.entries(tally) as [keyof Tally, number][]).map(([look, count]) => `${number(count)} ${text(R[`${look}Cube`])}`).join(', ') || text(R.empty);
    facts.push([text(R.beltSpeed), `${round(robot.speed / 10, 0)} cm/s`]);
    robot.tallies.forEach((tally, i) => facts.push([i === robot.outs.length - 1 ? text(R.lastBox) : text(R.sorted).replace('{}', number(i + 1)), words(tally)]));
  } else if (robot instanceof Balancer) {
    facts.push([text(R.leans), `${round(degrees(robot.lean), 1)}°`], [text(R.stands), robot.held ? text(R.held) : robot.fallen ? text(R.fallen) : `${round(robot.stands, 0)} s`], [text(R.speed), `${round(Math.abs(robot.pace) / 10, 0)} cm/s`], way);
  } else if (robot instanceof Hand) {
    const { sign } = robot;
    facts.push([text(R.fingers), `${number(robot.count)} / ${number(robot.bent.length)}`], ...(sign ? [[text(R.sign), text(R[sign])] as [string, string]] : []));
  } else if (robot instanceof Plotter) {
    facts.push([text(R.pen), text(robot.stuck ? R.penStuck : robot.writes ? R.penDown : R.penUp)], [text(R.penAt), robot.at.map((v) => round(v, 1)).join(' / ') + ' mm'], [text(R.ink), cm(robot.ink)]);
  } else if (robot instanceof Drone) {
    facts.push([text(R.flies), robot.crashed ? text(R.crashed) : cm(robot.z)], [text(R.highest), cm(robot.highest)], [text(R.slope), `${round(degrees(Math.max(Math.abs(robot.pitch), Math.abs(robot.roll))), 0)}°`], [text(R.speed), `${round(Math.hypot(robot.pace, robot.drift) / 10, 0)} cm/s`]);
  } else if (robot instanceof Turret) {
    facts.push([text(R.pan), `${round(degrees(robot.yaw), 0)}°`]);
    if (robot.fit.joints.length > 1) facts.push([text(R.tilt), `${round(degrees(robot.pitch), 0)}°`]);
    if (robot.sun) facts.push([text(R.panelSees), percent(robot.facing())]);
    if (robot.fit.laser) facts.push([text(R.laser), text(!robot.beam ? R.laserOff : robot.beam.meets === undefined ? R.laserPast : R.laserOn)]);
    if (robot.fit.joints.length > 2) facts.push([text(R.ballsLeft), number(robot.left)], [text(R.knocked), number(robot.downs)]);
  } else {
    const { fit, place, cover, drift, dark } = robot;
    const rolls = robot instanceof Rover ? robot : undefined;
    const { load } = place.motion ?? {};
    facts.push([text(R.speed), robot instanceof Rover && robot.falls ? text(R.offTable) : `${round(Math.abs(robot.pace) / 10, 0)} cm/s`], way);
    if (fit.body === 'mecanum') facts.push([text(R.sideways), `${round(Math.abs(drift) / 10, 0)} cm/s`]);
    if (robot instanceof Rover && fit.body === 'car') facts.push([text(R.steer), `${round(robot.steered, 0)}°`]);
    if (robot instanceof Rover && fit.pen) facts.push([text(R.pen), text(robot.writes ? R.penDown : R.penUp)]);
    if (cover) facts.push([text(place.cover === 'grass' ? R.mown : R.cleaned), percent(cover.share)]);
    const candles = place.lamps.filter((l) => l.flame).length;
    if (candles && fit.fans) facts.push([text(R.putOut), `${number(dark.size)} / ${number(candles)}`]);
    // How close it is to falling over matters with a load, on a slope, or when it just happens.
    if (rolls && (load || place.hills?.length || rolls.tilt.angle || rolls.tilt.lies)) facts.push([text(M.stands), rolls.tilt.lies ? text(M.lies) : rolls.tilt.angle ? text(M.lifts) : percent(rolls.tilt.margin)]);
    if (rolls && (load || place.free?.length)) facts.push([text(M.weight), `${round(rolls.weight.grams / 1000, 2)} kg`]);
    if (rolls && load) facts.push([text(M.centre), text(M.high).replace('{}', cm(rolls.weight.high))]);
    if (rolls?.slips) facts.push([text(R.wheelsNow), text(M.slips)]);
    if (robot.place.hills?.length) facts.push([text(R.slope), `${round(degrees(Math.acos(Math.min(1, robot.up[2]))), 0)}°`], [text(R.level), `${round(robot.z, 0)} mm`]);
  }
  if (robot.tasks) facts.push([text(robot.place.goals?.some((g) => g.out) ? R.pushedOut : R.done), `${number(robot.done)} / ${number(robot.tasks)}`]);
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
