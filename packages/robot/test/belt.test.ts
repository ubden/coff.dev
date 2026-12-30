import type { Item } from '@coff/catalog';
import type { Placed, Project } from '@coff/project';
import { describe, expect, it } from 'vitest';
import { Belt, BELT, fitRobot, placeOf, placeSuiting, type Eye, type Fit, type Motors, type Place } from '../src/index.ts';

const STEP = 0.005;
const part = (id: string, works: unknown, senses: string[] = []) => ({ id, kind: 'part', size: [30, 30], pins: [], works, senses: senses.map((s) => ({ id: s })) }) as unknown as Item;
const motor = part('x/motor', { as: 'motor', spins: [[6, 200]] });
const servo = part('x/servo', { as: 'servo' });
const colour = part('x/colour', { as: 'tcs34725' }, ['red', 'green', 'blue', 'lux']);
const sonar = part('x/sonar', { as: 'ranger' }, ['centimetres']);
const trip = part('x/trip', { as: 'sensor' }, ['centimetres']);
const all = new Map([motor, servo, colour, sonar, trip].map((i) => [i.id, i]));
const at = (uid: string, x: number, item: Item): Placed => ({ uid, item: item.id, at: [x, 0], rot: 0 });
const desk = (...items: Placed[]): Project => ({ format: 1, name: '', items, wires: [] });

describe('which circuit is a conveyor', () => {
  it('has one slow motor, and a servo or a sensor beside it', () => {
    const fit = fitRobot(desk(at('m', 0, motor), at('b', 90, servo), at('a', 40, servo), at('eye', 20, colour)), all)!;
    expect(fit.body).toBe('belt');
    expect(fit.joints.map((j) => `${j.uid} ${j.role}`)).toEqual(['a gate', 'b gate']);
    expect(fit.eyes.map((e) => [e.uid, e.kind, e.down])).toEqual([['eye', 'colour', true]]);
    expect(placeSuiting(fit)).toBe('belt');
    expect(fitRobot(desk(at('m', 0, motor)), all)).toBeUndefined();
    expect(fitRobot(desk(at('m', 0, motor), at('n', 90, motor), at('a', 40, servo)), all)!.body).toBe('wheels');
  });
});

describe('conveyor', () => {
  const fit = (...more: Placed[]): Fit => fitRobot(desk(at('m', 0, motor), ...more), all)!;
  const two = fit(at('a', 40, servo), at('b', 90, servo), at('eye', 20, colour));
  const place = placeOf('belt');
  const go = (belt: Belt, seconds: number, degrees: Record<string, number> = {}, perMinute = 100) => {
    const motors: Motors = { perMinute: () => perMinute, degrees: (uid) => degrees[uid] ?? 90 };
    for (let i = Math.round(seconds / STEP); i > 0; i--) belt.run(STEP, motors);
  };
  const row = (n: number): Place => ({ ...place, cubes: place.cubes!.slice(0, n) });

  it('moves as fast as its roller turns', () => {
    const belt = new Belt(two, place);
    go(belt, 2);
    expect(belt.speed).toBeCloseTo((100 / 60) * Math.PI * BELT.roller);
    expect(belt.moved).toBeCloseTo(2 * belt.speed, 0);
    go(belt, 1, {}, -100);
    expect(belt.speed).toBeLessThan(0);
  });
  it('takes a cube to its end when the arms lie beside it', () => {
    const belt = new Belt(two, row(1));
    go(belt, 5);
    expect(belt.tallies).toEqual([{}, {}, { red: 1 }]);
  });
  it('sends a cube into the box of the arm that lies across', () => {
    for (const [arm, tallies] of [['a', [{ red: 1 }, {}, {}]], ['b', [{}, { red: 1 }, {}]]] as const) {
      const belt = new Belt(two, row(1));
      go(belt, 5, { [arm]: 45 });
      expect(belt.tallies).toEqual(tallies);
    }
  });
  it('keeps a cube on the belt while it stands, and gives the next one room', () => {
    const belt = new Belt(two, row(3));
    go(belt, 3, {}, 0);
    expect(belt.cubes.filter((c) => c.z === BELT.up)).toHaveLength(1);
    go(belt, 2.4);
    const riding = belt.cubes.filter((c) => c.z === BELT.up).map((c) => c.x);
    expect(riding).toHaveLength(2);
    expect(riding[0]! - riding[1]!).toBeGreaterThan(300);
  });
  it('empties its boxes and begins again', () => {
    const belt = new Belt(two, row(2));
    go(belt, 14);
    expect(belt.tallies[2]).toEqual({ red: 2, green: 1 });
    belt.reset();
    expect(belt.tallies).toEqual([{}, {}, {}]);
  });
  it('sees the colour of what is below the sensor, and the dark belt otherwise', () => {
    const belt = new Belt(two, row(1));
    const seen = () => belt.feel(() => 90).get('eye')!.sense!;
    expect(seen().red).toBeLessThan(10);
    belt.putCube(0, [belt.pose.x + two.eyes[0]!.at[0], belt.pose.y]);
    expect(seen().red).toBeGreaterThan(4 * seen().blue!);
  });
  it('measures down to a cube, or across the belt', () => {
    const lines = fit(at('trip', 10, trip), at('sonar', 20, sonar));
    const belt = new Belt(lines, row(1));
    const measure = (eye: Eye) => {
      belt.putCube(0, [belt.pose.x + eye.at[0], belt.pose.y]);
      return belt.reach(eye);
    };
    const [across, down] = lines.eyes as [Eye, Eye];
    expect([across.down, down.down]).toEqual([undefined, true]);
    expect(belt.reach(across)).toBe(Infinity);
    expect(belt.reach(down)).toBe(BELT.far);
    expect(measure(across)).toBeCloseTo(BELT.aside - 15);
    expect(measure(down)).toBeCloseTo(BELT.far - 30);
  });
  it('keeps its cubes where they are when another one is added', () => {
    const belt = new Belt(two, row(2));
    go(belt, 1);
    const next = new Belt(two, { ...place, cubes: [...row(2).cubes!, place.cubes![5]!] }, belt);
    expect(next.cubes.slice(0, 2)).toEqual(belt.cubes);
    expect(next.cubes[2]!.x).toBeLessThan(next.cubes[1]!.x);
  });
  it('takes its cubes along when it is moved', () => {
    const belt = new Belt(two, row(1));
    go(belt, 1);
    const [cube] = belt.cubes;
    const before = [cube!.x - belt.pose.x, cube!.y - belt.pose.y];
    belt.put(belt.pose.x + 30, belt.pose.y + 10);
    expect([cube!.x - belt.pose.x, cube!.y - belt.pose.y]).toEqual([expect.closeTo(before[0]!), expect.closeTo(before[1]!)]);
  });
});
