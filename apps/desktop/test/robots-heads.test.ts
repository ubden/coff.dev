import type { Picture } from '@coff/project';
import { degrees, type Legs, type Robot, type Turret } from '@coff/robot';
import { describe, expect, it } from 'vitest';
import { drive } from './drive.ts';

/** Red, green and blue of a dot of a display, 0 to 255. */
const dot = ({ pixels, width }: Picture, x: number, y: number) => [...pixels.slice((y * width + x) * 4, (y * width + x) * 4 + 3)] as [number, number, number];
/** How many dots around a place on the picture are red. */
function redAround(picture: Picture, x: number, y: number, reach = 7): number {
  let red = 0;
  for (let j = -reach; j <= reach; j++)
    for (let i = -reach; i <= reach; i++) {
      const [r, g] = dot(picture, Math.round(x) + i, Math.round(y) + j);
      if (r > 200 && g < 60) red++;
    }
  return red;
}

describe('the robots with an ESP32 that walk, look around and follow the sun', { timeout: 60_000 }, () => {
  it('robot-octopod walks on four legs at a time', () => {
    let least = 8;
    const { robot } = drive('robot-octopod', 6, (life) => life.robot.time > 2 && (least = Math.min(least, (life.robot as Legs).feet[0])));
    expect((robot as Legs).legs.length).toBe(8);
    expect(least).toBeGreaterThanOrEqual(3);
    expect((robot as Legs).lies).toBe(false);
    expect(robot.pose.x - robot.start.x).toBeGreaterThan(200);
  });

  it('robot-bug walks and turns as the phone says, and stops when the phone is gone', () => {
    // When the phone does what, in seconds, and where the robot is then.
    type Moment = { x: number; turned: number };
    const seen: Moment[] = [];
    const orders: [number, string][] = [[2.5, '/ahead'], [5, '/right'], [7, '/back'], [9, '/left'], [11, 'gone'], [12, '']];
    let least = 6;
    const { robot } = drive('robot-bug', 12.5, (life, bench, { net }) => {
      if (bench.time > 1) least = Math.min(least, (life.robot as Legs).feet[0]);
      if (bench.time > 1.5 && !net.phone.wish && !seen.length) net.joins(net.phone, 'Coff-Bug', 'your-password', bench.time, 0.5);
      const [at, order] = orders[seen.length] ?? [Infinity, ''];
      if (bench.time < at) return;
      seen.push({ x: life.robot.pose.x, turned: degrees(life.robot.pose.a) });
      if (order === 'gone') net.parts(net.phone);
      else if (order) net.ask(net.phone, { address: `http://192.168.4.1${order}` }, bench.time);
    });
    expect(least).toBeGreaterThanOrEqual(3);
    const [begin, ahead, right, back, left, gone] = seen as [Moment, Moment, Moment, Moment, Moment, Moment];
    expect(ahead.x - begin.x).toBeGreaterThan(130);
    expect(Math.abs(ahead.turned)).toBeLessThan(10);
    expect(right.turned).toBeLessThan(-50);
    expect(Math.abs(back.turned - right.turned)).toBeLessThan(20);
    expect(left.turned - back.turned).toBeGreaterThan(50);
    expect(Math.abs(degrees(robot.pose.a) - gone.turned)).toBeLessThan(2);
  });

  it('robot-radar draws every board where it stands, and wipes one that has moved', () => {
    /** Where this target belongs on the radar: its middle at 120, 120 and 1.4 dots for a centimetre. */
    const place = ({ aims, pose }: Robot, i: number) => {
      const [dx, dy] = [aims[i]!.x - pose.x, aims[i]!.y - pose.y];
      return [120 - dy * 0.14, 120 - dx * 0.14] as const;
    };
    let first: number[] = [];
    let empty = -1;
    let moved: readonly [number, number] | undefined;
    let last: number[] = [];
    drive('robot-radar', 16.5, ({ robot }, bench, { wiring }) => {
      if (bench.time < 6 || (first.length && bench.time < 16)) return;
      const picture = wiring.picture('screen')!;
      const all = robot.aims.map((_, i) => redAround(picture, ...place(robot, i)));
      if (first.length) [last, empty] = [all, redAround(picture, ...moved!)];
      else {
        [first, moved] = [all, place(robot, 1)];
        robot.putTarget(1, [560, 560]);
      }
    });
    for (const red of [...first, ...last]) expect(red).toBeGreaterThan(20);
    expect(empty).toBe(0);
  });

  it('robot-sun keeps its panel within a few degrees of the sun', () => {
    let widest = 0;
    let volts = 0;
    const turned: number[] = [];
    const { robot, readings } = drive('robot-sun', 14, (life, bench, { controllers }) => {
      const head = life.robot as Turret;
      if (bench.time > 1.5) widest = Math.max(widest, degrees(Math.acos(Math.min(1, head.facing()))));
      turned.push(degrees(head.yaw));
      volts = Number(/panel (.*) V\s*$/.exec(controllers[0]!.text)?.[1] ?? volts);
    });
    expect(widest).toBeLessThan(5);
    // It went all the way from the left with the sun, 50 degrees in this time.
    expect(Math.max(...turned) - degrees((robot as Turret).yaw)).toBeGreaterThan(35);
    expect(readings.get('panel')!.sense!.lux).toBeGreaterThan(39_000);
    expect(volts).toBeGreaterThan(6);
    expect(volts).toBeLessThan(6.5);
  });

  it('robot-guard turns to what is new, and beeps as long as it stays', () => {
    /** Where a target stands, seen from the head: degrees to the left. */
    const bearing = ({ aims, pose }: Robot, i: number) => degrees(Math.atan2(aims[i]!.y - pose.y, aims[i]!.x - pose.x) - pose.a);
    // When the second target goes where, in seconds: close to the left, back to its place, close to the right.
    const puts: [number, [number, number]][] = [[4.5, [560, 560]], [8, [880, 520]], [11, [560, 380]]];
    /** Moments with sound and the widest miss, before the first target came and after each one was put. */
    const beeps = [0, 0, 0, 0];
    const misses = [0, 0, 0, 0];
    let put = 0;
    const { robot } = drive('robot-guard', 15, ({ robot }, bench) => {
      const next = puts[put];
      if (next && bench.time > next[0]) {
        robot.putTarget(1, next[1]);
        put++;
      }
      // The beep that has begun may end.
      if (!bench.sound('buzz') || bench.time < (puts[put - 1]?.[0] ?? 0) + 0.3) return;
      beeps[put]!++;
      misses[put] = Math.max(misses[put]!, Math.abs(degrees((robot as Turret).yaw) - bearing(robot, 1)));
    });
    expect([beeps[0], beeps[2]]).toEqual([0, 0]);
    for (const i of [1, 3]) {
      expect(beeps[i]).toBeGreaterThan(10);
      expect(misses[i]).toBeLessThan(13);
    }
    expect(bearing(robot, 1)).toBeLessThan(-20);
  });
});
