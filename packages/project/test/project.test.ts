import { describe, expect, it } from 'vitest';
import { buildNets, emptyProject, freshId, painted, pluggedHoles, readProject, record, redo, snap, startHistory, toDesk, toItem, undo, writeProject, type Drive, type Placed, type Project, type Turn } from '../src/index.ts';
import { build, catalogue } from './fixtures.ts';

const get = (id: string) => catalogue.get(id)!;

describe('places on the desk', () => {
  it('turns a point there and back', () => {
    for (const rot of [0, 90, 180, 270] as Turn[]) {
      const p: Placed = { uid: 'a', item: 'led', at: [12, 34], rot };
      const [x, y] = toItem(p, get('led'), toDesk(p, get('led'), [1.23, 8]));
      expect(x).toBeCloseTo(1.23);
      expect(y).toBeCloseTo(8);
    }
  });

  it('drops a part into the holes of a breadboard', () => {
    const project = build({ b: { item: 'board', at: [0, 100] } });
    const p: Placed = { uid: 'd', item: 'led', at: [2.54 * 3 - 1.23 + 0.9, 100 + 2.54 * 2 - 8 - 0.8], rot: 0 };
    const at = snap(p, get('led'), project, catalogue);
    const nets = buildNets({ ...project, items: [...project.items, { ...p, at }] }, catalogue);
    expect(nets.of('d', 'A')).toBe(nets.of('b', 'a3'));
    expect(nets.of('d', 'K')).toBe(nets.of('b', 'e4'));
    expect(nets.of('d', 'A')).not.toBe(nets.of('d', 'K'));
  });

  it('finds the hole although the position is off by a rounding error', () => {
    const project = build({ b: { item: 'board', at: [0, 100] } });
    for (const by of [-1e-9, 0, 1e-9]) {
      const p: Placed = { uid: 'd', item: 'led', at: [2.54 * 3 - 1.23 + by, 100 + 2.54 - 8 + by], rot: 0 };
      expect(pluggedHoles(p, get('led'), project.items[0]!, get('board'))).toEqual([['A', 'a3'], ['K', 'a4']]);
    }
  });

  it('uses the grid elsewhere', () => expect(snap({ uid: 'd', item: 'led', at: [1.4, 2.4], rot: 0 }, get('led'), emptyProject(''), catalogue)).toEqual([1.27, 2.54]));
});

describe('buildNets', () => {
  it('follows wires and the wires inside an item', () => {
    const nets = buildNets(build({ u: 'uno', r: 'resistor' }, 'u.GND1-r.1'), catalogue);
    expect(nets.of('u', 'GND2')).toBe(nets.of('r', '1'));
    expect(nets.of('r', '2')).toBeUndefined();
  });
  it('ignores wires to pins that do not exist', () => expect(buildNets(build({ u: 'uno', r: 'resistor' }, 'u.D99-r.1'), catalogue).list).toEqual([]));
});

describe('files', () => {
  it('reads what it wrote', () => {
    const p = build({ u: 'uno', r: { item: 'resistor', props: { ohms: 330 }, rot: 90 } }, 'u.D2-r.1');
    expect(readProject(writeProject(p))).toEqual(p);
  });
  it('refuses other files', () => {
    for (const bad of ['{}', '[]', 'null', '{"format":2}', '{"format":1,"name":"a","items":[{"uid":"a"}],"wires":[]}']) expect(() => readProject(bad), bad).toThrow();
  });
  it('refuses a name or settings of the wrong kind', () => {
    const with_ = (more: object) => JSON.stringify({ format: 1, name: 'a', items: [{ uid: 'a', item: 'led', at: [0, 0], rot: 0, ...more }], wires: [] });
    expect(() => readProject(with_({ name: {} }))).toThrow();
    expect(() => readProject(with_({ props: [] }))).toThrow();
    expect(() => readProject(with_({ props: null }))).toThrow();
    for (const keys of [null, 'a', { 'press:0': 5 }]) expect(() => readProject(with_({ keys }))).toThrow();
    expect(readProject(with_({ props: { color: 'pink' } })).items).toHaveLength(1);
    expect(() => readProject(with_({ code: 5 }))).toThrow();
    expect(readProject(with_({ code: 'void loop() {}' })).items[0]!.code).toBe('void loop() {}');
  });

  it('keeps the floor of a robot and refuses one that is something else', () => {
    const drive: Drive = {
      place: 'line',
      start: [100, 200, 90],
      things: { walls: [{ at: [1, 2], size: [3, 4], tall: 5, look: 'red', turned: 6 }], stripes: [{ points: [[0, 0], [10, 0]], width: 20, closed: true }, { points: [[5, 0], [5, 9]], width: 90, look: 'red' }], lamps: [{ at: [7, 8], candela: 9, flame: true }], goals: [{ at: [1, 2], size: 60, look: 'blue' }, { at: [3, 4], size: 500, out: true }] },
      seats: { a: { at: [1, 2], turned: 3 }, b: { flipped: true } },
    };
    const p = { ...emptyProject('car'), drive };
    expect(readProject(writeProject(p))).toEqual(p);
    for (const bad of [5, {}, { place: 1 }, { place: 'line', start: [1] }, { place: 'line', things: [] }, { place: 'line', things: { walls: 5 } }, { place: 'line', things: { walls: [{ at: [1, 2] }], stripes: [], lamps: [] } }, { place: 'line', seats: { a: { at: ['x', 1] } } }])
      expect(() => readProject(JSON.stringify({ ...p, drive: bad })), JSON.stringify(bad)).toThrow();
    // Who writes a file by hand names only what stands on the floor.
    const cubes = [{ at: [1, 2], size: 30, look: 'red' }];
    expect(readProject(JSON.stringify({ ...p, drive: { place: 'belt', things: { cubes } } })).drive!.things).toEqual({ walls: [], stripes: [], lamps: [], cubes });
  });
  it('is refused when it would hold the page for minutes or hide its parts', () => {
    const many = (items: number, wires: number, at = 0) => JSON.stringify({ format: 1, name: '', items: Array.from({ length: items }, (_, i) => ({ uid: `u${i}`, item: 'uno', at: [at, 0], rot: 0 })), wires: Array.from({ length: wires }, () => ({ from: ['u0', '1'], to: ['u1', '1'] })) });
    expect(() => readProject(many(10_001, 0))).toThrow('too big');
    expect(() => readProject(many(2, 50_001))).toThrow('too big');
    expect(() => readProject(many(1, 0, 1e300))).toThrow('structure');
    for (const end of [['u0'], ['u0', {}], 'u0', null]) expect(() => readProject(many(2, 1).replace('["u0","1"]', JSON.stringify(end)))).toThrow();
    const { wires } = readProject(many(2, 20_000));
    expect(new Set(wires.map((w) => w.id)).size).toBe(20_000);
  });
  it('gives every wire an id of its own', () => {
    const wire = (id?: unknown) => ({ id, from: ['u', 'D2'], to: ['u', 'D3'], color: 'red' });
    const p = readProject(JSON.stringify({ format: 1, name: 'a', items: [{ uid: 'u', item: 'uno', at: [0, 0], rot: 0 }], wires: [wire('w1'), wire('w1'), wire(), wire(7), wire('w2')] }));
    expect(new Set(p.wires.map((w) => w.id)).size).toBe(5);
    expect(p.wires[4]!.id).toBe('w2');
  });
  it('drops wires that lead nowhere', () => {
    const p = build({ u: 'uno' }, 'u.D2-x.1');
    expect(readProject(writeProject(p)).wires).toEqual([]);
  });
});

describe('history', () => {
  it('goes back and forth', () => {
    let h = record(record(startHistory(1), 2), 3);
    h = undo(undo(h));
    expect(h.now).toBe(1);
    expect(undo(h)).toBe(h);
    h = redo(h);
    expect(h.now).toBe(2);
    expect(redo(record(h, 9)).now).toBe(9);
  });
});

it('gives ids that are free', () => expect(freshId(build({ i1: 'uno', i3: 'led' }), 'i')).toBe('i2'));

it('paints one wire and leaves the others', () => {
  const project: Project = { format: 1, name: '', items: [], wires: [{ id: 'w1', from: ['a', '1'], to: ['b', '1'], color: 'red' }, { id: 'w2', from: ['a', '2'], to: ['b', '2'], color: 'red' }] };
  expect(painted(project, 'w2', 'blue').wires.map((w) => w.color)).toEqual(['red', 'blue']);
  expect(project.wires[1]!.color).toBe('red');
});
