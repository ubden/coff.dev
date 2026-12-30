import type { Item } from '@coff/catalog';
import type { Placed, Project } from '@coff/project';
import { describe, expect, it } from 'vitest';
import { degrees, fitRobot, liftFor, placeOf, placeSuiting, Turret, type Fit, type Motors, type Place } from '../src/index.ts';

const STEP = 0.005;
const part = (id: string, works: unknown, senses: string[] = []) => ({ id, kind: 'part', size: [30, 30], pins: [], works, senses: senses.map((s) => ({ id: s })) }) as unknown as Item;
const servo = part('x/servo', { as: 'servo' });
const sonar = part('x/sonar', { as: 'ranger' }, ['centimetres']);
const laser = part('x/laser', { as: 'laser', pins: { plus: 'S', minus: 'GND' } });
const quick = part('x/quick', { as: 'motor', spins: [[6, 10_000]] });
const all = new Map([servo, sonar, laser, quick].map((i) => [i.id, i]));
const at = (uid: string, x: number, item: Item): Placed => ({ uid, item: item.id, at: [x, 0], rot: 0 });
const desk = (...items: Placed[]): Project => ({ format: 1, name: '', items, wires: [] });
const HEAD = [at('pan', 0, servo), at('tilt', 40, servo)];
const PUSH = at('push', 80, servo);
const fit = (...more: Placed[]): Fit => fitRobot(desk(...HEAD, ...more), all)!;

describe('which circuit is a turret', () => {
  it('has up to three servos and something to look or to aim with', () => {
    const eyes = fit(at('b', 60, sonar), at('a', 50, sonar), PUSH);
    expect(eyes.body).toBe('turret');
    expect(eyes.joints.map((j) => `${j.uid} ${j.role}`)).toEqual(['pan pan', 'tilt tilt', 'push push']);
    expect(eyes.eyes.map((e) => [e.uid, e.at[1] > 0, e.turned > 0])).toEqual([['a', true, true], ['b', false, false]]);
    expect(placeSuiting(eyes)).toBe('range');
    expect(placeSuiting(fit(at('l', 50, laser)))).toBe('aim');
    expect(fit(at('l', 50, laser)).laser).toEqual({ uid: 'l', plus: 'S', minus: 'GND' });
    expect(fitRobot(desk(...HEAD), all)).toBeUndefined();
    expect(fitRobot(desk(HEAD[0]!), all)).toBeUndefined();
    expect(fitRobot(desk(at('a', 50, sonar)), all)).toBeUndefined();
  });
});

describe('turret', () => {
  const place: Place = { ...placeOf('range'), targets: [{ at: [740, 490], size: 90, tall: 130, look: 'red' }] };
  const go = (turret: Turret, seconds: number, at: Record<string, number> = {}, more: Partial<Motors> = {}) => {
    const motors: Motors = { perMinute: () => 0, degrees: (uid) => at[uid] ?? 90, ...more };
    for (let i = Math.round(seconds / STEP); i > 0; i--) turret.run(STEP, motors);
  };
  const shoot = (turret: Turret, tilt: number, more?: Partial<Motors>) => {
    go(turret, 0.1, { tilt, push: 40 }, more);
    go(turret, 1, { tilt, push: 130 }, more);
  };

  it('turns to the left above 90 degrees, and its barrel has an end to its way', () => {
    const turret = new Turret(fit(PUSH, at('a', 50, sonar)), place);
    go(turret, 0.1, { pan: 120, tilt: 179 });
    expect(degrees(turret.yaw)).toBeCloseTo(30);
    expect(degrees(turret.pitch)).toBeCloseTo(50);
  });
  it('sees a target that is in front of it, until it has fallen', () => {
    const turret = new Turret(fit(PUSH, at('a', 50, sonar)), place);
    const far = () => turret.feel(() => 90).get('a')!.sense!.centimetres!;
    expect(far()).toBeCloseTo((740 - 290 - 34 - 7) / 10, 0);
    go(turret, 0.1, { pan: 150 });
    expect(far()).toBeGreaterThan(100);
    go(turret, 0.1);
    shoot(turret, 90 + liftFor(450, 70)!);
    expect([turret.downs, turret.left]).toEqual([1, 19]);
    expect(far()).toBeGreaterThan(100);
  });
  it('has to look up a little, because the ball falls on its way', () => {
    expect(liftFor(450, 70)!).toBeGreaterThan(liftFor(250, 70)!);
    expect(liftFor(5000, 70)).toBeUndefined();
    const turret = new Turret(fit(PUSH, at('a', 50, sonar)), { ...place, targets: [{ ...place.targets![0]!, at: [890, 490], tall: 60 }] });
    shoot(turret, 120);
    expect([turret.shots, turret.downs]).toEqual([1, 0]);
  });
  it('throws once each time the pusher has been drawn back', () => {
    const turret = new Turret(fit(PUSH, at('a', 50, sonar)), place);
    go(turret, 0.5, { push: 130 });
    expect(turret.shots).toBe(0);
    shoot(turret, 90);
    go(turret, 1, { push: 90 });
    go(turret, 1, { push: 130 });
    expect(turret.shots).toBe(1);
  });
  it('throws with two quick wheels only while they turn', () => {
    const turret = new Turret(fit(PUSH, at('a', 50, sonar), at('m', 100, quick), at('n', 120, quick)), place);
    expect(turret.fit.throwers).toEqual(['m', 'n']);
    shoot(turret, 90);
    expect(turret.shots).toBe(0);
    shoot(turret, 90, { perMinute: () => 9000 });
    expect(turret.shots).toBe(1);
  });
  it('lets its targets stand up again when all have been down for a while', () => {
    const turret = new Turret(fit(PUSH, at('a', 50, sonar)), place);
    shoot(turret, 90 + liftFor(450, 70)!);
    expect(turret.aims[0]!.hit).toBe(true);
    go(turret, 3);
    expect(turret.aims[0]).toMatchObject({ hit: false, down: 0 });
    expect(turret.left).toBe(20);
  });
  it('shows where its laser goes', () => {
    const turret = new Turret(fit(at('l', 50, laser)), place);
    go(turret, 0.1);
    expect(turret.beam).toBeUndefined();
    go(turret, 0.1, {}, { lit: () => true });
    expect(turret.beam!.meets).toBe(0);
    expect(turret.beam!.to[0]).toBeCloseTo(740 - 7, 0);
    go(turret, 0.1, { pan: 130 }, { lit: () => true });
    expect(turret.beam!.meets).toBeUndefined();
    go(turret, 0.1, { tilt: 84 }, { lit: () => true });
    expect(turret.beam!.to[2]).toBeCloseTo(44, 0);
  });
  it('moves a target to and fro until somebody takes it', () => {
    const turret = new Turret(fit(at('l', 50, laser)), { ...place, targets: [{ ...place.targets![0]!, to: [740, 690], seconds: 4 }] });
    go(turret, 2);
    expect(turret.aims[0]!.y).toBeCloseTo(690, 0);
    turret.putTarget(0, [600, 300]);
    go(turret, 1);
    expect([turret.aims[0]!.x, turret.aims[0]!.y]).toEqual([600, 300]);
  });
});
