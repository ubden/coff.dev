import type { Point } from '@coff/catalog';
import type { AllHands } from '@coff/project';
import { degrees, type Rover } from '@coff/robot';
import { describe, expect, it } from 'vitest';
import { drive } from './drive.ts';

/** The button of the remote control that is held from one moment to another. Buttons are counted from 1: "2" is 14, "4" is 16. */
const held = (button: number): AllHands => new Map([['ir', { sense: { remote: button } }]]);

/** How far a point is from a closed line. */
const aside = ([x, y]: Point, line: readonly Point[]): number =>
  Math.min(
    ...line.map(([ax, ay], i) => {
      const [bx, by] = line[(i + 1) % line.length]!;
      const along = ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / ((bx - ax) ** 2 + (by - ay) ** 2 || 1);
      const at = Math.min(1, Math.max(0, along));
      return Math.hypot(ax + at * (bx - ax) - x, ay + at * (by - ay) - y);
    }),
  );

describe('robots that find their way', () => {
  it('robot-ir goes while a button is held and stops when it is let go', () => {
    const orders: [number, number][] = [[0.3, 14], [1.3, 0], [2, 16], [2.5, 0]];
    const seen: number[][] = [];
    let next = 0;
    const { robot } = drive('robot-ir', 3.2, (life, bench) => {
      const [at, button] = orders[next] ?? [Infinity, 0];
      if (bench.time < at) return undefined;
      next++;
      const { x, a } = life.robot.pose;
      seen.push([x, degrees(a), life.robot.pace]);
      return held(button);
    });
    const [begin, letGo, rests] = seen as [number[], number[], number[]];
    expect(letGo[0]! - begin[0]!).toBeGreaterThan(200);
    expect(rests[2]).toBeCloseTo(0);
    expect(rests[0]! - letGo[0]!).toBeLessThan(160);
    expect(degrees(robot.pose.a)).toBeGreaterThan(60);
    expect(robot.spin).toBeCloseTo(0);
    expect((robot as Rover).bumped).toBe(-Infinity);
  }, 60_000);

  it('robot-bluetooth obeys letters, answers them and stops when the phone is gone', () => {
    const orders: [number, string][] = [[0.3, 'phone'], [0.5, 'F'], [1.5, 'L'], [1.9, 'S'], [2.3, 'F'], [3, 'gone']];
    const seen: number[][] = [];
    let next = 0;
    let said = '';
    const { robot } = drive('robot-bluetooth', 4, (life, bench, rig) => {
      const { talk } = rig.talks.find((t) => t.uid === 'bt')!;
      said = talk.said.filter((s) => !s.mine).map((s) => s.words).join('');
      const [at, order] = orders[next] ?? [Infinity, ''];
      if (bench.time < at) return;
      next++;
      const { x, a } = life.robot.pose;
      seen.push([x, degrees(a), life.robot.way]);
      if (order === 'phone' || order === 'gone') talk.connect(order === 'phone');
      else talk.send(order);
    });
    expect(next).toBe(orders.length);
    expect(seen[2]![0]! - seen[1]![0]!).toBeGreaterThan(200);
    expect(seen[4]![1]!).toBeGreaterThan(45);
    expect(said).toBe('ahead\r\nleft\r\nstop\r\nahead\r\n');
    expect(robot.way - seen[5]![2]!).toBeLessThan(100);
    expect(robot.pace).toBeCloseTo(0);
  }, 60_000);

  it('robot-crossings counts its crossings and stops at the address', () => {
    const { robot } = drive('robot-crossings', 9.3);
    // The address is two crossings straight on, left, one more straight on: the eyes reach the last one.
    expect(Math.hypot(robot.pose.x - 1600, robot.pose.y - 1200)).toBeLessThan(60);
    expect(robot.pace).toBeCloseTo(0);
    expect(robot.way).toBeLessThan(2500);
    expect(robot.bumped).toBe(-Infinity);
  }, 60_000);

  it('robot-star draws five equal lines and ends where it began', () => {
    const { robot } = drive('robot-star', 46.3);
    const { x, y, a } = robot.pose;
    expect(Math.hypot(x - 400, y - 750)).toBeLessThan(5);
    expect(robot.way).toBeGreaterThan(1245);
    expect(robot.way).toBeLessThan(1260);
    // Four corners of 144 degrees so far. A star with lines of 250 mm is 238 mm high.
    expect(degrees(a) / 576).toBeCloseTo(1, 1);
    const heights = robot.trail.map((p) => p[1]);
    expect(Math.max(...heights) - Math.min(...heights)).toBeCloseTo(238, -1);
    expect((robot as Rover).writes).toBe(true);
  }, 60_000);

  it('robot-pid finishes a lap sooner than robot-line and stays closer to the line', () => {
    let lap = 0;
    let worst = 0;
    const { robot } = drive('robot-pid', 11.5, ({ robot: { pose, place } }, bench) => {
      // The middle of the five eyes is 105 mm ahead of the wheels.
      const eyes: Point = [pose.x + 105 * Math.cos(pose.a), pose.y + 105 * Math.sin(pose.a)];
      worst = Math.max(worst, aside(eyes, place.stripes[0]!.points));
      if (!lap && bench.time > 5 && Math.hypot(pose.x - 1000, pose.y - 252) < 40) lap = bench.time;
    });
    // With three eyes a lap takes 15 seconds and the eyes get 80 mm away from the line.
    expect(lap).toBeGreaterThan(9);
    expect(lap).toBeLessThan(11.4);
    expect(worst).toBeLessThan(40);
    expect(robot.bumped).toBe(-Infinity);
  }, 60_000);
});
