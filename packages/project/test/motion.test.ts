import { describe, expect, it } from 'vitest';
import { Bench, emptyProject, meshOf, OWN_ROOM, readOwnRobot, readProject, spotsOf, writeProject, type AllHands, type Drive, type OwnRobot } from '../src/index.ts';
import { build, wire } from './desk.ts';

const project = (drive: unknown) => JSON.stringify({ ...emptyProject('car'), drive });
const base = { at: [0, 0, 0], turned: [0, 0, 0] };
const robot = (more: object = {}): OwnRobot =>
  ({
    name: 'cart',
    meshes: [meshOf([0, 0, 0, 10, 0, 0, 0, 20, 5])],
    links: [{ name: 'base', shapes: [{ ...base, box: [100, 60, 20] }], grams: 500, middle: [0, 0, 10] }, { name: 'wheel', shapes: [{ ...base, mesh: 0, scale: [1, 1, 1], color: '#aabbcc' }] }],
    joints: [{ name: 'axle', kind: 'spins', from: 0, to: 1, ...base, axis: [0, 1, 0], by: 'motor1', flipped: true }],
    eyes: { sonar1: 0 },
    ...more,
  }) as unknown as OwnRobot;

describe('what makes a robot real', () => {
  it('is kept in the project', () => {
    const drive: Drive = {
      place: 'room',
      motion: { load: { grams: 800, high: 120, ahead: -20 }, cells: { left: 40, faster: 60 }, noise: 1.5, unlike: 8 },
      things: { walls: [], stripes: [], lamps: [], free: [{ kind: 'ball', at: [1, 2], size: 60, tall: 60, grams: 30, look: 'red' }, { kind: 'box', at: [3, 4], size: 90, tall: 80, grams: 250, look: 'wood', turned: 15 }] },
      own: robot(),
    };
    expect(readProject(project(drive)).drive).toEqual(drive);
    expect(readProject(writeProject({ ...emptyProject('car'), drive })).drive).toEqual(drive);
    const world: Drive = { place: 'room', world: { code: 'function setup(world) {}' } };
    expect(readProject(project(world)).drive).toEqual(world);
  });

  it.each([
    { motion: 5 }, { motion: { load: { grams: -1, high: 5 } } }, { motion: { load: { grams: 5 } } }, { motion: { cells: { left: 101, faster: 1 } } }, { motion: { cells: { left: 5, faster: 0 } } }, { motion: { noise: '1' } }, { motion: { unlike: 80 } },
    { things: { free: {} } }, { things: { free: [{ kind: 'ghost', at: [0, 0], size: 50, grams: 5 }] } }, { things: { free: [{ kind: 'ball', at: [0], size: 50, grams: 5 }] } }, { things: { free: [{ kind: 'ball', at: [0, 0], size: 50, grams: 0 }] } },
    { world: 'code' }, { world: { code: 5 } },
  ])('is refused when it makes no sense: %j', (bad) => {
    expect(() => readProject(project({ place: 'room', ...bad }))).toThrow('structure');
  });

  it('has an end', () => {
    expect(() => readProject(project({ place: 'room', world: { code: 'x'.repeat(OWN_ROOM.code + 1) } }))).toThrow('too big');
    const free = Array.from({ length: 61 }, () => ({ kind: 'ball', at: [0, 0], size: 50, grams: 5 }));
    expect(() => readProject(project({ place: 'room', things: { free } }))).toThrow('too big');
  });
});

describe('a robot of one\'s own in a file', () => {
  const read = (more: object) => () => readOwnRobot(robot(more));
  const joint = robot().joints[0]!;
  const link = robot().links[1]!;
  it('hangs together as a tree', () => {
    expect(read({ joints: [] })).toThrow('structure');
    expect(read({ joints: [{ ...joint, from: 1, to: 1 }] })).toThrow('structure');
    expect(read({ joints: [{ ...joint, to: 0 }] })).toThrow('structure');
    // Two that hang on each other, and nothing that holds them.
    expect(read({ links: [...robot().links, link], joints: [{ ...joint, from: 2, to: 1 }, { ...joint, from: 1, to: 2 }] })).toThrow('structure');
    expect(read({ links: [] })).toThrow('structure');
    expect(read({ joints: [{ ...joint, kind: 'flies' }] })).toThrow('structure');
  });
  it('has limits for everything', () => {
    expect(read({ links: Array(OWN_ROOM.links + 1).fill(link) })).toThrow('too big');
    expect(read({ links: [robot().links[0]!, { ...link, shapes: Array(OWN_ROOM.shapes + 1).fill({ ...base, ball: 5 }) }] })).toThrow('too big');
    expect(read({ meshes: [{ low: [0, 0, 0], step: 1, spots: 'A'.repeat(OWN_ROOM.spots + 4) }] })).toThrow('too big');
    expect(read({ meshes: [{ low: [0, 0, 0], step: 1, spots: '<script>' }] })).toThrow('structure');
    expect(read({ links: [robot().links[0]!, { ...link, shapes: [{ ...base, mesh: 7 }] }] })).toThrow('structure');
    expect(read({ links: [robot().links[0]!, { ...link, shapes: [{ ...base, at: [0, 0, 1e9], ball: 5 }] }] })).toThrow('structure');
    // A colour that is none is left out, a long name is cut.
    const { links } = readOwnRobot(robot({ links: [robot().links[0]!, { name: 'w'.repeat(500), shapes: [{ ...base, ball: 5, color: 'url(x)' }] }] }));
    expect([links[1]!.name.length, links[1]!.shapes[0]!.color]).toEqual([OWN_ROOM.letters, undefined]);
  });
  it('keeps the corners of a mesh in few letters', () => {
    const corners = Array.from({ length: 9000 }, (_, i) => Math.sin(i) * 100);
    const mesh = meshOf(corners);
    const back = spotsOf(mesh);
    expect(back).toHaveLength(9000);
    // 200 mm in 65535 steps.
    for (let i = 0; i < 9000; i += 97) expect(Math.abs(back[i]! - corners[i]!)).toBeLessThan(0.002);
    expect(mesh.spots.length).toBeLessThan(9000 * 2.7);
    expect(spotsOf(meshOf([]))).toHaveLength(0);
  });
});

describe('a circuit that somebody looks at', () => {
  it('counts what a battery has given, and lets it get weak', () => {
    const { project, items } = build({ b: 'generic/battery-aa-4', r: ['generic/resistor', { ohms: 10 }] }, ['b:+ r:1', 'r:2 b:-']);
    const bench = new Bench(project, items, new Map());
    bench.run(2);
    const amps = bench.probe('b', '+', '-')! / 10;
    expect(bench.drawn('b', '+')).toBeCloseTo(2 * amps, 3);
    expect(bench.drawn('r', '1')).toBe(0);
    const weak: AllHands = new Map([['b', { cell: { volts: 5, ohms: 10 } }]]);
    bench.setHands(weak);
    bench.run(0.01);
    expect(bench.probe('b', '+', '-')).toBeCloseTo(2.5, 1);
  });

  it('tells the mean of a pin that switches by itself, wired or not', () => {
    const bench = wire({ u: 'arduino/uno-r3', r: ['generic/resistor', { ohms: 1000 }] }, ['u:D9 r:1', 'r:2 u:GND1']);
    for (const pin of ['D9', 'D10']) bench.drive('u', pin, { duty: 0.25, hertz: 490 });
    bench.drive('u', 'D13', 'high');
    bench.run(0.003);
    expect(bench.mean('u', 'D9', 'GND1', 5)).toBeCloseTo(1.25, 1);
    expect(bench.mean('u', 'D10', 'GND1', 5)).toBe(1.25);
    expect(bench.mean('u', 'D13', 'GND1', 5)).toBe(5);
    expect(bench.mean('u', 'D12', 'GND1', 5)).toBeUndefined();
  });
});
