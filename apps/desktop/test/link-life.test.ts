import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Bench, type Items, type Lesson, type Project } from '@coff/project';
import { fitRobot, Life, LOOK, placeFor, Rover } from '@coff/robot';
import { afterEach, describe, expect, it } from 'vitest';
import { load } from '../../../packages/project/test/desk.ts';
import { LinkLife, LinkPlace } from '../src/link-life.ts';
import { checksum, LinkSource, RealBoard } from '../src/link.ts';
import { openFrame } from '../src/worlds/cell.ts';
import { WorldLife } from '../src/worlds/world-life.ts';
import { pretended } from './worlds.ts';

const CAR = (JSON.parse(readFileSync(resolve(import.meta.dirname, '../../../content/lessons/robot-avoid.json'), 'utf8')) as Lesson).project;
const itemsOf = (project: Project): Items => new Map(project.items.map(({ item }) => [item, load(item)]));

/** Stands in for a board on a cable: it talks as firmware/coff-link/PROTOCOL.md says, also in pieces and with a broken frame. */
class PretendedBoard {
  readonly real = new RealBoard();
  private count = 0;
  private time = 0;
  private frame(kind: 'h' | 's' | 'v', payload: string): string {
    const words = `1${kind}${(this.count++ & 255).toString(16).toUpperCase().padStart(2, '0')}${payload}`;
    return `\x02${words}*${checksum(words)}\n`;
  }
  private send(line: string): void {
    const all = new TextEncoder().encode(line);
    for (let at = 0; at < all.length; at += 5) this.real.hear(all.subarray(at, at + 5), (this.time += 1));
  }
  hello = (): void => this.send(this.frame('h', 'l=0.1.0;n=d;v=5000;b=AVR_UNO;e'));
  pins = (payload: string): void => this.send(`text of the program${this.frame('s', payload)}`);
  values = (payload: string): void => this.send(this.frame('v', payload));
  broken = (): void => this.send(this.frame('s', '9o8O').replace('9o', '9O'));
}

function connected(project: Project) {
  const items = itemsOf(project);
  const board = new PretendedBoard();
  const source = new LinkSource(board.real, project, items, 'uno');
  return { items, board, source, project };
}
/** Pins of the two motors: on at this share, ahead. */
const AHEAD = (share: string) => `9O8o7O6o10P${share}5P${share}`;

describe('a robot that a real board drives', () => {
  const drives = () => {
    const all = connected(CAR);
    return { ...all, life: new LinkLife(CAR, all.items, fitRobot(CAR, all.items)!, all.source, () => all.source.driven) };
  };

  it('stands until the board says something, and goes as its pins say', () => {
    const { board, life } = drives();
    const home = { ...life.life.robot.pose };
    life.advance(0.5);
    expect(life.life.robot.pose).toEqual(home);
    board.hello();
    board.pins(AHEAD('8C'));
    life.advance(1);
    const way = Math.hypot(life.life.robot.pose.x - home.x, life.life.robot.pose.y - home.y);
    expect(way).toBeGreaterThan(80);
    expect(Math.abs(life.life.robot.pose.a - home.a)).toBeLessThan(0.02);
    // A frame that arrived broken changes nothing.
    board.broken();
    expect(board.real.frames.broken).toBe(1);
    // One wheel back: it turns on the spot.
    board.pins('9o8O');
    life.advance(0.3);
    const turned = life.life.robot.pose.a;
    life.advance(0.3);
    expect(life.life.robot.pose.a - turned).toBeGreaterThan(0.3);
    // Both halves of the driver on the ground: it brakes.
    board.pins('9o8o7o6o10PFF5PFF');
    life.advance(0.5);
    const stood = { ...life.life.robot.pose };
    life.advance(0.5);
    expect(Math.hypot(life.life.robot.pose.x - stood.x, life.life.robot.pose.y - stood.y)).toBeLessThan(1);
  });

  it('goes as far as the one of the simulator with the same pins', () => {
    const { board, life, items } = drives();
    board.hello();
    board.pins(AHEAD('8C'));
    life.advance(0.8);
    const robot = new Life(fitRobot(CAR, items)!, placeFor(CAR.drive));
    const duty = 0x8c / 255;
    const bench = new Bench(CAR, items, new Map([...robot.hands(new Map()), ['uno', { pins: { D9: 'high', D8: 'low', D7: 'high', D6: 'low', D10: { duty, hertz: 490 }, D5: { duty, hertz: 980 } } }]]));
    for (let i = 0; i < 160; i++) {
      bench.run(LOOK);
      robot.follow(bench, LOOK);
    }
    const way = (to: { x: number; y: number }, from: { x: number; y: number }) => Math.hypot(to.x - from.x, to.y - from.y);
    const home = placeFor(CAR.drive).start;
    const [real, same] = [life.life.robot.pose, robot.robot.pose].map((p) => way(p, { x: home[0], y: home[1] })) as [number, number];
    expect(same).toBeGreaterThan(50);
    expect(Math.abs(real / same - 1)).toBeLessThan(0.05);
  });

  it('shows what its sensors would measure, and says nothing of it to the board', () => {
    const { board, life, source } = drives();
    board.hello();
    board.pins(AHEAD('00'));
    life.advance(0.2);
    expect(life.noticed('ear1')?.sense?.centimetres).toBeGreaterThan(2);
    expect(source.driven!.hands.get('ear1')).toBeUndefined();
    // The person moves it by hand, and it stays where it is put.
    life.carry({ x: 300, y: 300 });
    expect(life.life.robot.pose).toMatchObject({ x: 300, y: 300 });
  });

  it('moves an arm with the servos that the program named', () => {
    const arm = (JSON.parse(readFileSync(resolve(import.meta.dirname, '../../../content/lessons/robot-arm.json'), 'utf8')) as Lesson).project;
    const { items, source, board } = connected(arm);
    const life = new LinkLife(arm, items, fitRobot(arm, items)!, source, () => source.driven);
    board.hello();
    const turnOf = (microseconds: number): number => {
      board.pins(`9S${microseconds.toString(16).toUpperCase().padStart(4, '0')}`);
      life.advance(1.5);
      return life.source.turn!('base')!;
    };
    const [left, middle, right] = [turnOf(1000), turnOf(1500), turnOf(2000)];
    expect(middle - left).toBeCloseTo(right - middle, 0);
    expect(Math.abs(right - left)).toBeGreaterThan(60);
    // Without pulses it stays where it is.
    expect(turnOf(0)).toBeCloseTo(right, 0);
  });

  it('falls over as the simulated one does, and is stood up again', () => {
    const heavy: Project = { ...CAR, drive: { place: 'room', start: [300, 750, 0], things: { walls: [], stripes: [], lamps: [], hills: [{ at: [900, 750], radius: 400, tall: 130 }] }, motion: { load: { grams: 900, high: 240, ahead: -40 } } } };
    const { items, source, board } = connected(heavy);
    const life = new LinkLife(heavy, items, fitRobot(heavy, items)!, source, () => source.driven);
    board.hello();
    board.pins(AHEAD('FF'));
    life.advance(2.5);
    const robot = life.life.robot as Rover;
    expect(robot.tilt.lies).toBe(true);
    board.pins('9o8o7o6o');
    life.carry({});
    expect(robot.tilt.lies).toBe(false);
  });
});

describe('an everyday place that a real board brings to life', () => {
  const placed = (id: string) => {
    const { project } = JSON.parse(readFileSync(resolve(import.meta.dirname, `../../../content/lessons/${id}.json`), 'utf8')) as Lesson;
    const all = connected(project);
    return { ...all, life: new LinkPlace(project, all.items, all.source, () => all.source.driven) };
  };
  const says = ({ scene }: LinkPlace, fact: string) => scene.model.facts().find((f) => f.name.en === fact)!.value as number;

  it('waits for its pins, and then opens and shuts the door of a garage', () => {
    const { life, board } = placed('garage-door-knows-its-ends');
    life.advance(1);
    expect(says(life, 'Door open')).toBe(0);
    board.hello();
    board.pins('5O6o7O');
    life.advance(1.5);
    const open = says(life, 'Door open');
    expect(open).toBeGreaterThan(40);
    // Both halves of the driver on: it brakes.
    board.pins('5O6O');
    life.advance(0.5);
    const stood = says(life, 'Door open');
    life.advance(0.5);
    expect(says(life, 'Door open')).toBe(stood);
    board.pins('5o6O');
    life.advance(3);
    expect(says(life, 'Door open')).toBeLessThan(5);
    // The magnet on the door, as the screen shows it. The board is not told.
    expect(life.noticed('bottom')).toEqual({ closed: [0] });
  });

  it('lights the lamps of a street as bright as the pins are, and follows the hands on the screen', () => {
    const { life, board, project, items } = placed('street-lamps-that-save');
    board.hello();
    board.pins('9PFF10P4011o');
    life.advance(1);
    const [one, two, three] = ['lamp1', 'lamp2', 'lamp3'].map((job) => life.scene.powers.get(job)!.share);
    expect(one).toBeGreaterThan(0.9);
    expect(two).toBeGreaterThan(0.1);
    expect(two).toBeLessThan(0.6);
    expect(three).toBe(0);
    life.inScene(({ model }) => void (model.sky.hour = 23));
    expect(says(life, 'Light of the sky')).toBeLessThan(10);
    // Another change in the project leaves the evening as it is.
    life.adopt({ ...project, scene: { ...project.scene!, weather: 'rain' } }, items);
    expect(says(life, 'Light of the sky')).toBeLessThan(10);
  });
});

describe('a world that a real board drives', () => {
  afterEach(() => void (WorldLife.open = openFrame));
  const CODE = `let lamp;
function setup(world) { lamp = world.ball({ size: 40 }); }
function step(world, time) {
  lamp.glow = world.pin('9') / 5;
  lamp.color = world.pin('12') > 2 ? 'red' : 'blue';
  world.sense('HC-SR04', 77);
}`;

  it('reads its pins, and keeps what it gives to sensors away from it', () => {
    WorldLife.open = pretended();
    const project: Project = { ...CAR, drive: { place: 'room', world: { code: CODE } } };
    const { items, source, board } = connected(project);
    const world = new WorldLife(project, items);
    const on = (steps: number) => {
      for (let i = 0; i < steps; i++) expect(world.goOn(source)).toBe(true);
    };
    on(5);
    expect([...world.toys.values()][0]).toMatchObject({ glow: 0, color: '#2f7fd1' });
    board.hello();
    board.pins('9P8012O');
    on(5);
    expect([...world.toys.values()][0]!.glow).toBeCloseTo(0x80 / 255, 2);
    expect([...world.toys.values()][0]!.color).toBe('#d9382c');
    expect(world.readings.get('ear1')?.sense).toEqual({ centimetres: 77 });
    expect(source.driven!.hands.get('ear1')).toBeUndefined();
    expect(world.trouble).toBeUndefined();
  });

  it('waits for a program that is slow to answer', () => {
    const later: (() => void)[] = [];
    WorldLife.open = pretended(later);
    const project: Project = { ...CAR, drive: { place: 'room', world: { code: CODE } } };
    const { items, source } = connected(project);
    const world = new WorldLife(project, items);
    expect(world.goOn(source)).toBe(false);
    later.shift()!();
    // Three steps are asked before the first answer has to be there.
    expect([1, 2, 3, 4].map(() => world.goOn(source))).toEqual([true, true, true, false]);
    later.shift()!();
    expect(world.goOn(source)).toBe(true);
  });
});
