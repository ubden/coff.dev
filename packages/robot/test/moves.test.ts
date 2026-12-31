import type { Item } from '@coff/catalog';
import type { Placed, Project } from '@coff/project';
import { describe, expect, it } from 'vitest';
import { Balancer, Biped, degrees, fitRobot, Hand, Legs, placeOf, placesFor, placeSuiting, pressed, type Fit, type Motors } from '../src/index.ts';

const STEP = 0.005;
const servo = { id: 'x/servo', kind: 'part', size: [30, 60], pins: [], works: { as: 'servo' } } as unknown as Item;
const motor = { id: 'x/motor', kind: 'part', size: [30, 60], pins: [], works: { as: 'motor', spins: [[6, 200]] } } as unknown as Item;
const all = new Map([[servo.id, servo], [motor.id, motor]]);
const row = (count: number, item: Item): Placed[] => Array.from({ length: count }, (_, i) => ({ uid: `s${i}`, item: item.id, at: [(i % 6) * 40, Math.floor(i / 6) * 80], rot: 0 }));
const fit = (count: number, item: Item, build?: string): Fit => fitRobot({ format: 1, name: '', items: row(count, item), wires: [], ...(build && { drive: { place: 'walk', build } }) } as Project, all)!;
const hold = (at: Record<string, number>, perMinute: Motors['perMinute'] = () => 0): Motors => ({ perMinute, degrees: (uid) => at[uid] ?? 90 });

describe('which robot somebody builds from the same circuit', () => {
  it('offers what the parts are enough for, and takes the first one unless told otherwise', () => {
    expect(fit(2, motor).builds).toEqual(['wheels', 'tracks', 'balance']);
    expect(fit(4, motor).builds).toEqual(['wheels', 'tracks', 'mecanum']);
    expect(fit(4, servo).body).toBe('arm');
    expect(fit(4, servo, 'biped').body).toBe('biped');
    expect(fit(5, servo, 'hand').joints.map((j) => j.role)).toEqual(['thumb', 'index', 'tall', 'ring', 'small']);
    expect(fit(12, servo, 'six').joints.map((j) => j.leg)).toEqual([0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5]);
    expect(fit(16, servo, 'eight').joints.at(-1)).toMatchObject({ leg: 7, role: 'thigh' });
    // A build that these parts are not enough for.
    expect(fit(4, servo, 'six').body).toBe('arm');
  });
  it('knows a place for each', () => {
    expect([fit(2, motor, 'balance'), fit(5, servo, 'hand'), fit(4, servo, 'biped')].map(placeSuiting)).toEqual(['balance', 'hand', 'walk']);
    expect(placesFor('hand').map((p) => p.id)).toEqual(['hand']);
    expect(placesFor('wheels').some((p) => p.id === 'hand')).toBe(false);
  });
});

describe('a robot on two wheels', () => {
  const stand = () => new Balancer(fit(2, motor, 'balance'), placeOf('balance'));
  const run = (robot: Balancer, seconds: number, speed: () => number) => {
    for (let t = 0; t < seconds; t += STEP) robot.run(STEP, hold({}, speed));
  };

  it('is held until its motors turn, and falls when they do nothing useful', () => {
    const robot = stand();
    run(robot, 2, () => 0);
    expect([robot.held, robot.fallen]).toEqual([true, false]);
    run(robot, 3, () => 40);
    expect([robot.held, robot.fallen]).toEqual([false, true]);
    robot.reset();
    expect([robot.held, robot.fallen, Math.round(degrees(robot.lean))]).toEqual([true, false, 1]);
  });
  it('stays up while its wheels run below its weight, also after a push', () => {
    const robot = stand();
    let speed = 0;
    // Gains speed towards the side where it falls.
    const care = () => (speed += (robot.lean * 60 + robot.swing * 6) * 30 * STEP * 5 + speed * 0.001);
    run(robot, 2, care);
    robot.nudge(1);
    let most = 0;
    for (let i = 0; i < 2 / STEP; i++) {
      run(robot, STEP, care);
      most = Math.max(most, Math.abs(degrees(robot.lean)));
    }
    expect(robot.fallen).toBe(false);
    expect(most).toBeGreaterThan(0.5);
    expect(Math.abs(degrees(robot.lean))).toBeLessThan(5);
  });
});

describe('a robot on two legs', () => {
  it('stands on both feet, and on one when it leans', () => {
    const robot = new Biped(fit(4, servo, 'biped'), placeOf('walk'));
    const go = (at: Record<string, number>) => {
      for (let t = 0; t < 1; t += STEP) robot.run(STEP, hold(at));
    };
    go({});
    expect([robot.feet, robot.lies]).toEqual([[2, 2], false]);
    const calm = robot.balance;
    go({ s2: 110, s3: 128 });
    expect([robot.feet, robot.lies]).toEqual([[1, 2], false]);
    // It leans to its left and has less room before it falls.
    expect(robot.up[1]).toBeLessThan(-0.2);
    expect(robot.balance).toBeLessThan(calm);
  });

  it('cannot turn one foot through the other', () => {
    const robot = new Biped(fit(4, servo, 'biped'), placeOf('walk'));
    const go = (at: Record<string, number>) => {
      for (let t = 0; t < 1; t += STEP) robot.run(STEP, hold(at));
      return robot.steps.map((s) => Math.round(degrees(s.yaw)));
    };
    // Both the same way, and a little apart: there is room for that.
    expect([go({ s0: 115, s1: 115 }), robot.rubs]).toEqual([[25, 25], false]);
    expect([go({ s0: 97, s1: 83 }), robot.rubs]).toEqual([[7, -7], false]);
    const [left, right] = go({ s0: 130, s1: 50 });
    expect(robot.rubs).toBe(true);
    expect(left! - right!).toBeGreaterThan(14);
    expect(left! - right!).toBeLessThan(30);
    expect(pressed(robot.steps)).toBeLessThan(1.6);
    // With one foot in the air the other way is free.
    expect(go({ s0: 110, s1: 70, s2: 110, s3: 128 })).toEqual([20, -20]);
    expect(robot.rubs).toBe(false);
  });
});

describe('six legs', () => {
  it('stand on the three that are down', () => {
    const robot = new Legs(fit(12, servo, 'six'), placeOf('walk'));
    const lift = Object.fromEntries([0, 3, 4].map((leg) => [`s${2 * leg + 1}`, 60]));
    for (let t = 0; t < 1; t += STEP) robot.run(STEP, hold({}));
    expect(robot.feet).toEqual([6, 6]);
    const low = Object.fromEntries([0, 3, 4].map((leg) => [`s${2 * leg + 1}`, 120]));
    const counts = [lift, low].map((at) => {
      for (let t = 0; t < 1; t += STEP) robot.run(STEP, hold(at));
      return robot.feet[0];
    });
    // One of the two ways is up; the legs stay on the floor either way.
    expect(counts).toContain(3);
    expect(robot.lies).toBe(false);
  });
});

describe('a hand', () => {
  it('says what it shows', () => {
    const hand = new Hand(fit(5, servo, 'hand'), placeOf('hand'));
    const show = (...up: number[]) => {
      hand.run(STEP, hold(Object.fromEntries(up.map((u, i) => [`s${i}`, u ? 20 : 160]))));
      return hand.sign;
    };
    expect(show(0, 0, 0, 0, 0)).toBe('rock');
    expect(show(0, 1, 1, 0, 0)).toBe('scissors');
    expect(show(1, 1, 1, 1, 1)).toBe('paper');
    expect(hand.count).toBe(5);
    expect(show(1, 0, 0, 0, 0)).toBe('thumbUp');
    expect(show(0, 1, 0, 0, 1)).toBe('horns');
    hand.run(STEP, hold({}));
    expect(hand.sign).toBeUndefined();
  });
});
