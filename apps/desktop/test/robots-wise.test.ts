import type { Rover } from '@coff/robot';
import { describe, expect, it } from 'vitest';
import { drive } from './drive.ts';

/** What the program has written so far, line by line. */
const linesOf = (text: string): string[] => text.trim().split('\n').map((l) => l.trim()).filter(Boolean);

// A robot that drives for half a minute takes its time on a busy computer.
describe('robots that know where they are', { timeout: 120_000 }, () => {
  it('robot-stops halts once at every stop and names it', () => {
    let said = '';
    const halts: string[] = [];
    drive('robot-stops', 16, ({ robot, readings }, _bench, rig) => {
      said = rig.controllers[0]!.text;
      const { red = 0, green = 0, blue = 0 } = readings.get('color')!.sense!;
      const most = Math.max(red, green, blue);
      const below = most < 1.5 * Math.min(red, green, blue) ? 'nothing' : most === red ? 'Red stop' : most === green ? 'Green stop' : 'Blue stop';
      if (Math.abs((robot as Rover).pace) < 1 && robot.time > 1 && halts.at(-1) !== below) halts.push(below);
    });
    expect(halts).toEqual(['Red stop', 'Green stop', 'Blue stop']);
    expect(linesOf(said)).toEqual(halts);
  });

  it('robot-park passes the narrow gap and stands inside the wide one', () => {
    let said = '';
    const { robot } = drive('robot-park', 9.5, (_life, _bench, rig) => (said = rig.controllers[0]!.text));
    expect(linesOf(said).at(-1)).toBe('Parked.');
    expect(robot.bumped).toBe(-Infinity);
    expect(robot.pace).toBeCloseTo(0);
    const boxes = robot.place.walls.filter((w) => w.look === 'blue' || w.look === 'green');
    const [from, to] = [boxes[0]!.at[0] + boxes[0]!.size[0] / 2, boxes[1]!.at[0] - boxes[1]!.size[0] / 2];
    // Its nose points to the wall, and its tail does not look out between the boxes.
    const tail = [robot.pose.x - 95 * Math.cos(robot.pose.a), robot.pose.y - 95 * Math.sin(robot.pose.a)] as const;
    expect(tail[1]).toBeLessThan(250);
    expect(tail[0]).toBeGreaterThan(from + 78);
    expect(tail[0]).toBeLessThan(to - 78);
  });

  it('robot-hills turns up the slope and stops on top of the hill', () => {
    let said = '';
    const { robot } = drive('robot-hills', 5, (_life, _bench, rig) => (said = rig.controllers[0]!.text));
    expect(said).toContain('On top');
    expect(robot.pace).toBeCloseTo(0);
    const [hill] = robot.place.hills!;
    expect(Math.hypot(robot.pose.x - hill!.at[0], robot.pose.y - hill!.at[1])).toBeLessThan(40);
    // Straight on it would have passed the top at more than 100 mm.
    const { start } = robot.place;
    const [dx, dy, a] = [hill!.at[0] - start[0], hill!.at[1] - start[1], (start[2] * Math.PI) / 180];
    expect(Math.abs(dy * Math.cos(a) - dx * Math.sin(a))).toBeGreaterThan(100);
  });

  it('robot-square comes back to its start although one motor is weak', () => {
    let said = '';
    const { robot } = drive('robot-square', 14.5, (_life, _bench, rig) => (said = rig.controllers[0]!.text));
    const off = linesOf(said).map((line) => Number(line.split(': ')[1]));
    expect(off).toHaveLength(4);
    for (const degrees of off) expect(Math.abs(degrees)).toBeLessThan(4);
    const { start } = robot.place;
    expect(robot.pace).toBeCloseTo(0);
    expect(Math.hypot(robot.pose.x - start[0], robot.pose.y - start[1])).toBeLessThan(40);
    // It was a square and not a turn on the spot.
    const [xs, ys] = [robot.trail.map(([x]) => x), robot.trail.map(([, y]) => y)];
    for (const way of [xs, ys]) expect(Math.max(...way) - Math.min(...way)).toBeGreaterThan(450);
  });

  it('robot-mecanum goes to every side without turning, and turns on the spot', () => {
    // What the page asks for: ahead, left and turn.
    const orders = [[1, 0, 0], [0, 1, 0], [-1, 0, 0], [0, -1, 0], [1, 1, 0], [-1, -1, 0], [1, -1, 0], [-1, 1, 0], [0, 0, 1], [0, 0, 0]] as const;
    const seen: number[][] = [];
    const { robot } = drive('robot-mecanum', 12, ({ robot }, bench, { net }) => {
      if (bench.time > 0.5 && !net.phone.wish && !seen.length) net.joins(net.phone, 'Coff-Mecanum', 'your-password', bench.time, 0.5);
      if (seen.length === orders.length || bench.time < 1.5 + seen.length) return;
      const [ahead, left, turn] = orders[seen.length]!;
      seen.push([robot.pose.x, robot.pose.y, robot.pose.a]);
      net.ask(net.phone, { address: `http://192.168.4.1/go?ahead=${ahead}&left=${left}&turn=${turn}` }, bench.time);
    });
    expect(seen).toHaveLength(orders.length);
    seen.slice(1).forEach(([x, y, a], i) => {
      const [ahead, left, turn] = orders[i]!;
      const [x0, y0, a0] = seen[i]! as [number, number, number];
      // It starts by looking along x, so ahead is x and left is y. It needs a moment to change its way.
      if (!turn) {
        expect(Math.abs(a! - a0)).toBeLessThan(0.05);
        expect((x! - x0) * ahead + (y! - y0) * left).toBeGreaterThan(200);
        if (!ahead) expect(Math.abs(x! - x0)).toBeLessThan(60);
        if (!left) expect(Math.abs(y! - y0)).toBeLessThan(60);
      } else {
        expect(a! - a0).toBeGreaterThan(1);
        expect(Math.hypot(x! - x0, y! - y0)).toBeLessThan(60);
      }
    });
    expect(robot.pace).toBeCloseTo(0);
  });

  it('robot-race drives a whole lap between the walls and slows down in the bends', () => {
    // How far it has come around the middle of the track.
    let [round, last] = [0, NaN];
    const paces: { straight: number[]; bend: number[] } = { straight: [], bend: [] };
    const { robot } = drive('robot-race', 16, ({ robot }, bench) => {
      const [wide, deep] = robot.place.size;
      const at = Math.atan2(robot.pose.y - deep / 2, robot.pose.x - wide / 2);
      if (!Number.isNaN(last)) round += Math.atan2(Math.sin(at - last), Math.cos(at - last));
      last = at;
      const { steered, pace } = robot as Rover;
      if (bench.time > 2) (Math.abs(steered) > 20 ? paces.bend : Math.abs(steered) < 3 ? paces.straight : []).push(pace);
    });
    expect(round).toBeGreaterThan(2 * Math.PI);
    expect(robot.bumped).toBe(-Infinity);
    const mean = (list: number[]) => list.reduce((sum, n) => sum + n, 0) / list.length;
    expect(mean(paces.bend)).toBeLessThan(0.9 * mean(paces.straight));
  });
});
