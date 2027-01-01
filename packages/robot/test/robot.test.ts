import type { Item } from '@coff/catalog';
import { Bench, type AllHands, type Drive, type End, type Placed, type Project, type Things } from '@coff/project';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { awayFrom, blockOf, degrees, fitRobot, Life, loadRobot, overlap, placeFor, placeOf, PLACES, placeSuiting, PLATES, radians, rayAt, Rover, shareAt, smooth, type Fit, type Place } from '../src/index.ts';

const items = new Map<string, Item>();
const PLATE = PLATES.wheels;
const load = (path: string): string => {
  const item = JSON.parse(readFileSync(resolve(import.meta.dirname, '../../..', path), 'utf8')) as Item;
  items.set(item.id, item);
  return item.id;
};
const UNO = load('boards/arduino/uno-r3/board.json');
const MOTOR = load('parts/dfrobot/fit0016-gearmotor/part.json');
const FLOOR = load('parts/generic/tcrt5000-module/part.json');
const SONAR = load('parts/generic/hc-sr04/part.json');
const SERVO = load('parts/towerpro/sg90/part.json');
const LIGHT = load('parts/generic/ldr-5mm/part.json');
const CELL = load('parts/generic/battery-holder-18650/part.json');
const BREADBOARD = load('parts/generic/breadboard-400/part.json');
const RESISTOR = load('parts/generic/resistor/part.json');
const ENDLESS = load('parts/feetech/fs90r/part.json');
const CELLS = load('parts/generic/battery-aa-4/part.json');

const put = (uid: string, item: string, x: number, y = 0, rot: Placed['rot'] = 0): Placed => ({ uid, item, at: [x, y], rot });
const project = (placed: Placed[], wires: [End, End][] = [], drive?: Drive): Project => ({ format: 1, name: 't', items: placed, wires: wires.map(([from, to], i) => ({ id: `w${i}`, from, to, color: 'red' })), ...(drive && { drive }) });
const car = (extra: Placed[] = [], drive?: Drive) => project([put('l', MOTOR, 0), put('r', MOTOR, 200), ...extra], [], drive);
const fitOf = (p: Project): Fit => fitRobot(p, items)!;
const straight = () => 90;

describe('shapes', () => {
  it('finds where a ray meets a box, also a turned one', () => {
    const b = blockOf({ at: [100, 0], size: [20, 40] });
    expect(rayAt(b, 0, 0, 1, 0)).toEqual({ distance: 90, straight: 1 });
    expect(rayAt(b, 0, 0, -1, 0)).toBeUndefined();
    expect(rayAt(b, 0, 30, 1, 0)).toBeUndefined();
    const turned = rayAt(blockOf({ at: [100, 0], size: [20, 20], turned: 45 }), 0, 0, 1, 0)!;
    expect(turned.distance).toBeCloseTo(100 - Math.SQRT2 * 10);
    expect(turned.straight).toBeCloseTo(Math.SQRT1_2);
  });

  it('pushes a circle out over the nearest side', () => {
    const b = blockOf({ at: [0, 0], size: [100, 100] });
    expect(overlap(b, 58, 0, 10)).toEqual({ deep: 2, nx: 1, ny: 0 });
    expect(overlap(b, 0, -45, 10)).toEqual({ deep: 15, nx: 0, ny: -1 });
    expect(overlap(b, 61, 0, 10)).toBeUndefined();
  });

  it('measures the way to a line and rounds one off', () => {
    expect(awayFrom([[0, 0], [100, 0]], false, 50, 7)).toBe(7);
    expect(awayFrom([[0, 0], [100, 0]], false, 103, 4)).toBe(5);
    expect(awayFrom([[0, 0], [100, 0], [100, 100], [0, 100]], true, 3, 50)).toBe(3);
    const round = smooth([[0, 0], [100, 0], [100, 100]], false, 4);
    expect(round).toHaveLength(9);
    expect([round[0], round[4], round[8]]).toEqual([[0, 0], [100, 0], [100, 100]]);
  });
});

describe('fitRobot', () => {
  it('needs two motors with gears', () => {
    expect(fitRobot(project([put('l', MOTOR, 0)]), items)).toBeUndefined();
    expect(fitOf(car()).wheels.map((w) => [w.uid, w.side])).toEqual([['l', 'left'], ['r', 'right']]);
  });

  it('takes left and right from the desk', () => {
    const fit = fitOf(project([put('a', MOTOR, 200), put('b', MOTOR, 0), put('e2', FLOOR, 50), put('e1', FLOOR, 10), put('e3', FLOOR, 90)]));
    expect(fit.wheels.map((w) => w.uid)).toEqual(['b', 'a']);
    expect(fit.eyes.map((e) => [e.uid, e.at[1]])).toEqual([['e1', 20], ['e2', 0], ['e3', -20]]);
    expect(placeSuiting(fit)).toBe('line');
  });

  it('puts four motors at four corners and a distance sensor on the servo', () => {
    const fit = fitOf(project([...[0, 1, 200, 201].map((x, i) => put(`m${i}`, MOTOR, x)), put('s', SONAR, 50), put('n', SERVO, 90)]));
    expect(fit.wheels.map((w) => [w.side, Math.sign(w.x)])).toEqual([['left', 1], ['left', -1], ['right', 1], ['right', -1]]);
    expect([fit.neck, fit.eyes[0]!.neck]).toEqual(['n', 'n']);
    expect(placeSuiting(fit)).toBe('boxes');
  });

  it('listens to what the person changed', () => {
    const fit = fitOf(car([put('s', SONAR, 50)], { place: 'room', seats: { l: { flipped: true }, s: { at: [-90, 0], turned: 180 } } }));
    expect(fit.wheels[0]!.flipped).toBe(true);
    expect(fit.eyes[0]).toMatchObject({ at: [-90, 0], turned: 180 });
  });
});

describe('loadRobot', () => {
  it('lays everything on plates and nothing over another', () => {
    const p = car([put('u', UNO, 0, 100), put('c1', CELL, 0, 200), put('c2', CELL, 0, 250), put('b', BREADBOARD, 100, 100), put('s', SONAR, 0, 300)]);
    const plates = loadRobot(p, items, fitOf(p));
    expect(plates.flat().map((l) => l.placed.uid).sort()).toEqual(['b', 'c1', 'c2', 'u']);
    for (const plate of plates) {
      const boxes = plate.map((l) => {
        const [w, d] = l.turned ? l.item.size : [l.item.size[1], l.item.size[0]];
        return { front: l.at[0] + w / 2, back: l.at[0] - w / 2, left: l.at[1] + d / 2, right: l.at[1] - d / 2 };
      });
      for (const [i, a] of boxes.entries()) {
        expect(a.front <= PLATE.front && a.back >= PLATE.back && a.left <= PLATE.wide / 2 && a.right >= -PLATE.wide / 2).toBe(true);
        for (const b of boxes.slice(i + 1)) expect(a.front <= b.back || b.front <= a.back || a.left <= b.right || b.left <= a.right).toBe(true);
      }
    }
  });

  it('keeps what is plugged in where it is on its breadboard', () => {
    const board = items.get(BREADBOARD)!;
    const [hole, pin] = [board.pins[0]!, items.get(RESISTOR)!.pins[0]!];
    const p = car([put('b', BREADBOARD, 0, 100), put('ohm', RESISTOR, hole.at[0] - pin.at[0], 100 + hole.at[1] - pin.at[1])]);
    const loads = loadRobot(p, items, fitOf(p)).flat();
    const [bed, ohm] = ['b', 'ohm'].map((uid) => loads.find((l) => l.placed.uid === uid)!);
    expect(ohm!.on).toBe('b');
    // The top of the drawing is in front: up is ahead, and what is left on the drawing stays left.
    const [w, h] = items.get(RESISTOR)!.size;
    expect(ohm!.at[0] - bed!.at[0]).toBeCloseTo(board.size[1] / 2 - (hole.at[1] - pin.at[1] + h / 2));
    expect(ohm!.at[1] - bed!.at[1]).toBeCloseTo(board.size[0] / 2 - (hole.at[0] - pin.at[0] + w / 2));
  });
});

describe('Rover', () => {
  const drive = (rover: Rover, seconds: number, left: number, right: number) => {
    for (let t = 0; t < seconds - 1e-9; t += 0.005) rover.run(0.005, { perMinute: (uid) => (uid === 'l' ? left : right), degrees: () => 90 });
  };

  it('goes as far as its wheels roll', () => {
    const rover = new Rover(fitOf(car()), placeOf('room'));
    drive(rover, 2, 60, 60);
    expect(rover.pose.x - rover.start.x).toBeCloseTo(2 * Math.PI * 65, 3);
    expect(rover.pose.y).toBeCloseTo(rover.start.y);
    expect(rover.rolled.get('l')).toBeCloseTo(2);
    expect(rover.pace).toBeCloseTo(Math.PI * 65);
  });

  it('turns on the spot, to the left when the right wheel goes forward', () => {
    const rover = new Rover(fitOf(car()), placeOf('room'));
    // Half a turn needs half of the circle between the wheels.
    drive(rover, 1, -(60 * 135) / 2 / 65, (60 * 135) / 2 / 65);
    expect(degrees(rover.pose.a)).toBeCloseTo(180, 0);
    expect(Math.hypot(rover.pose.x - rover.start.x, rover.pose.y - rover.start.y)).toBeLessThan(0.1);
  });

  it('stops at the wall and says so', () => {
    const rover = new Rover(fitOf(car()), placeOf('room'));
    expect(rover.bumped).toBe(-Infinity);
    drive(rover, 12, 120, 120);
    expect(rover.pose.x).toBeGreaterThan(1850);
    expect(rover.pose.x).toBeLessThan(1900);
    expect(rover.time - rover.bumped).toBeLessThan(0.1);
    expect(Math.abs(rover.pace)).toBeLessThan(1);
    rover.reset();
    expect(rover.pose).toEqual(rover.start);
    expect(rover.way).toBe(0);
  });

  it('measures the way to the wall, but hears no echo from a slanting one', () => {
    const fit = fitOf(car([put('s', SONAR, 50)]));
    const rover = new Rover(fit, placeOf('room'));
    rover.put(1000, 750, 0);
    expect(rover.feel(straight).get('s')!.sense!.centimetres).toBeCloseTo((2000 - 1000 - PLATE.front) / 10, 0);
    const slanting: Place = { ...placeOf('room'), size: [20_000, 20_000], walls: [{ at: [1500, 750], size: [20, 900], turned: 75, tall: 100, look: 'wall' }] };
    const far = new Rover(fit, slanting);
    far.put(1000, 750, 0);
    expect(far.feel(straight).get('s')!.sense!.centimetres).toBe(400);
  });

  it('looks where the servo turns it', () => {
    const fit = fitOf(car([put('s', SONAR, 50), put('n', SERVO, 90)]));
    const rover = new Rover(fit, placeOf('room'));
    rover.put(1000, 500, 0);
    const at = (bearing: number) => rover.feel(() => bearing).get('s')!.sense!.centimetres!;
    expect(at(180)).toBeCloseTo(100, 0);
    expect(at(0)).toBeCloseTo(50, 0);
  });

  it('sees the line on the floor', () => {
    const rover = new Rover(fitOf(car([put('a', FLOOR, 0), put('b', FLOOR, 50), put('c', FLOOR, 90)])), placeOf('line'));
    const white = () => ['a', 'b', 'c'].map((uid) => rover.feel(straight).get(uid)!.sense!.white!);
    const [left, middle, right] = white();
    expect(middle).toBeLessThan(20);
    expect(left).toBeGreaterThan(50);
    expect(right).toBeGreaterThan(50);
  });

  it('gives the light sensor on the side of the lamp more light', () => {
    const rover = new Rover(fitOf(car([put('a', LIGHT, 0), put('b', LIGHT, 90)])), placeOf('lamp'));
    rover.put(1000, 500, 0);
    const seen = () => ['a', 'b'].map((uid) => rover.feel(straight).get(uid)!.turned!);
    expect(seen()[0]).toBeGreaterThan(seen()[1]!);
    // The other way round the lamp is on its right side.
    rover.put(1000, 500, radians(100));
    expect(seen()[0]).toBeLessThan(seen()[1]!);
    const { steps } = items.get(LIGHT)!.varies!;
    expect(shareAt(steps, 10)).toBeLessThan(shareAt(steps, 100));
    // Outside in the sun half of the light still makes a difference.
    expect(shareAt(steps, 40_000) - shareAt(steps, 20_000)).toBeGreaterThan(0.05);
    expect(shareAt(steps, 40_000)).toBeLessThan(1);
  });

  it('stays where it is while the circuit changes', () => {
    const fit = fitOf(car());
    const rover = new Rover(fit, placeOf('room'));
    drive(rover, 1, 60, 60);
    expect(new Rover(fit, placeOf('room'), rover).pose).toEqual(rover.pose);
    expect(new Rover(fit, placeOf('line'), rover).pose).not.toEqual(rover.pose);
  });
});

describe('places', () => {
  it('starts everywhere without touching anything', () => {
    for (const place of PLACES) {
      const rover = new Rover(fitOf(car()), place);
      rover.put(rover.pose.x, rover.pose.y);
      expect([place.id, rover.bumped]).toEqual([place.id, -Infinity]);
    }
  });

  it('takes what the person put there', () => {
    const things: Things = { walls: [], stripes: [], lamps: [{ at: [1, 2], candela: 3 }] };
    expect(placeFor({ place: 'boxes', start: [100, 200, 90], things })).toMatchObject({ id: 'boxes', start: [100, 200, 90], ...things });
    expect(placeFor({ place: 'nowhere' }).id).toBe('room');
  });
});

describe('Life', () => {
  it('drives with the voltage at the motors and tells the sensors what is there', () => {
    // Both motors at 5 V; the right one the wrong way round.
    const p = car([put('u', UNO, 0, 100), put('s', SONAR, 50, 200)], { place: 'room', seats: { r: { flipped: true } } });
    p.wires = ([[['l', 'M1'], ['u', '5V']], [['l', 'M2'], ['u', 'GND1']], [['r', 'M2'], ['u', '5V']], [['r', 'M1'], ['u', 'GND1']]] as [End, End][]).map(([from, to], i) => ({ id: `w${i}`, from, to, color: 'red' }));
    const hands: AllHands = new Map();
    const life = new Life(fitOf(p), placeFor(p.drive));
    const bench = new Bench(p, items, life.hands(hands));
    const before = bench.sense('s', 'centimetres');
    let news = 0;
    for (let i = 0; i < 400; i++) {
      bench.run(0.005);
      if (life.follow(bench, 0.005)) (news++, bench.setHands(life.hands(hands)));
    }
    expect(life.robot.pace).toBeGreaterThan(50);
    expect(Math.abs(degrees(life.robot.pose.a))).toBeLessThan(1);
    expect(news).toBeGreaterThan(10);
    expect(bench.sense('s', 'centimetres')).toBeLessThan(before - 5);
  });

  it('drives on two servos without an end, which look outwards and so get opposite pulses', () => {
    const placed = [put('l', ENDLESS, 0, 0), put('r', ENDLESS, 200, 0), put('u', UNO, 0, 100), put('b', CELLS, 100, 200)];
    const wires: [End, End][] = [...['l', 'r'].flatMap((uid): [End, End][] => [[[uid, 'VCC'], ['b', '+']], [[uid, 'GND'], ['b', '-']]]), [['u', 'GND1'], ['b', '-']], [['u', 'D9'], ['l', 'Signal']], [['u', 'D10'], ['r', 'Signal']]];
    const p = project(placed, wires, { place: 'room' });
    const fit = fitOf(p);
    expect([fit.body, fit.wheels.map((w) => [w.uid, w.side, w.flipped])]).toEqual(['wheels', [['l', 'left', false], ['r', 'right', true]]]);
    const drives = (left: number, right: number) => {
      const pulse = (us: number) => ({ hertz: 50, duty: us / 20_000 });
      const hands: AllHands = new Map([['u', { pins: { D9: pulse(left), D10: pulse(right) } }]]);
      const life = new Life(fit, placeFor(p.drive));
      const bench = new Bench(p, items, life.hands(hands));
      const from = life.robot.pose.a;
      for (let i = 0; i < 200; i++) (bench.run(0.005), life.follow(bench, 0.005));
      return [life.robot.pace, degrees(life.robot.pose.a - from)];
    };
    const [pace, turned] = drives(2300, 700) as [number, number];
    expect(pace).toBeGreaterThan(50);
    expect(Math.abs(turned)).toBeLessThan(1);
    expect(Math.abs(drives(2300, 2300)[1]!)).toBeGreaterThan(40);
  });
});
