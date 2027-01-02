import { zip } from '@coff/project';
import type { Toy } from '@coff/world3d';
import { describe, expect, it } from 'vitest';
import { sidesOf } from '../../../packages/world3d/src/flat-toys.ts';
import { robotIn } from '../src/own-robot-file.ts';
import { Easing } from '../src/easing.ts';
import { Thrift } from '../src/thrift.ts';

describe('a computer that draws slowly', () => {
  /** Pictures of a scene at this rate for so many seconds. */
  const draw = (thrift: Thrift, rate: number, seconds: number, from = 0) => {
    let at = from;
    for (let i = 0; i < rate * seconds; i++) thrift.note((at = from + (i * 1000) / rate));
    return at;
  };
  it('is noticed after two looks, and only then', () => {
    const told: number[] = [];
    const thrift = new Thrift((rate) => told.push(Math.round(rate)));
    let at = draw(thrift, 60, 10);
    expect([told, Math.round(thrift.rate)]).toEqual([[], 60]);
    at = draw(thrift, 12, 2.5, at);
    at = draw(thrift, 60, 5, at);
    expect(told).toEqual([]);
    draw(thrift, 12, 6, at);
    expect(told).toEqual([12]);
  });
  it('is not one whose window was away', () => {
    const told: number[] = [];
    const thrift = new Thrift((rate) => told.push(rate));
    // Hidden pages draw once a second.
    for (let i = 0; i < 60; i++) thrift.note(i * 1000);
    expect(told).toEqual([]);
  });
});

describe('an easier drawing of a circuit', () => {
  /** What was set and told while these many pictures a second were seen. */
  const see = (rates: (saving: number) => number, looks: number) => {
    const [set, told]: [number[], [number, number][]] = [[], []];
    const easing = new Easing(0, (s) => set.push(s), (s, before) => told.push([s, before]));
    for (let i = 0; i < looks; i++) easing.look(rates(easing.now));
    return { set, told };
  };
  it('is kept when it helps', () => {
    expect(see((saving) => [10, 30, 60][saving]!, 20)).toEqual({ set: [1], told: [[1, 10]] });
    expect(see((saving) => [8, 14, 25][saving]!, 20)).toEqual({ set: [1, 2], told: [[1, 8], [2, 14]] });
  });
  it('goes away again when something else is slow', () => {
    expect(see(() => 9, 20)).toEqual({ set: [1, 0], told: [] });
    expect(see((saving) => [8, 14, 15][saving]!, 20)).toEqual({ set: [1, 2, 1], told: [[1, 8]] });
  });
  it('is not tried where there are pictures enough', () => {
    expect(see(() => 50, 20)).toEqual({ set: [], told: [] });
  });
});

describe('the file of a robot', () => {
  const URDF = '<robot name="cart"><link name="base"><visual><geometry><box size="0.1 0.06 0.02"/></geometry></visual></link><link name="w"><visual><geometry><mesh filename="package://cart/wheel.stl"/></geometry></visual></link><joint name="axle" type="continuous"><parent link="base"/><child link="w"/><axis xyz="0 1 0"/></joint></robot>';
  const text = new TextEncoder();
  const STL = text.encode('solid w\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 0.01 0 0\nvertex 0 0.01 0\nendloop\nendfacet\nendsolid w');
  const file = (name: string, data: Uint8Array | string) => new File([data as BlobPart], name);

  it('comes alone, or with its meshes in an archive', async () => {
    const alone = await robotIn([file('cart.urdf', URDF)]);
    expect(alone.robot?.links).toHaveLength(2);
    expect(alone.notes.map((n) => n.en)).toEqual([expect.stringContaining('wheel.stl')]);
    const packed = await robotIn([file('cart.zip', zip(new Map<string, string | Uint8Array>([['cart/urdf/cart.urdf', URDF], ['cart/meshes/wheel.stl', STL], ['cart/run.sh', 'rm']])))]);
    expect(packed.notes).toEqual([]);
    expect(packed.robot?.meshes).toHaveLength(1);
  });

  it('says what is wrong, and leaves everything as it was', async () => {
    for (const bad of [file('a.zip', 'PK\x03\x04 broken'), file('a.urdf', '<robot'), file('a.urdf', ''), file('a.zip', zip(new Map([['readme.txt', 'hi']])))]) {
      const { robot, notes } = await robotIn([bad]);
      expect(robot).toBeUndefined();
      expect(notes.length).toBeGreaterThan(0);
      for (const n of notes) expect([n.tr.length > 5, n.en.length > 5]).toEqual([true, true]);
    }
    const huge = { name: 'a.zip', size: 1e12, webkitRelativePath: '' } as File;
    expect((await robotIn([huge])).notes[0]!.en).toMatch(/At most 24 MB and 2000 files .* one file can have 8 MB/);
  });

  it('tells the truth about a file of a folder that is too large to be read', async () => {
    const inFolder = (path: string, text: string) => Object.assign(new File([text], path.split('/').at(-1)!), { webkitRelativePath: `bot/${path}` });
    const text = '<robot name="a"><link name="a"><visual><geometry><mesh filename="package://a/body.stl"/></geometry></visual></link></robot>';
    const heavy = inFolder('meshes/body.stl', '');
    Object.defineProperty(heavy, 'size', { value: 9e6 });
    const { robot, notes } = await robotIn([inFolder('a.urdf', text), heavy]);
    expect(robot!.links).toHaveLength(1);
    expect(notes.map((n) => n.en).join()).toMatch(/body\.stl is too large/);
    expect((await robotIn([inFolder('a.urdf', text)])).notes.map((n) => n.en).join()).toMatch(/body\.stl is not among the files/);
  });
});

describe('a world without 3D', () => {
  const toy = (more: Partial<Toy> = {}): Toy => ({ id: 1, kind: 'box', x: 0, y: 0, z: 0, turned: 0, tilted: 0, color: '#ffffff', glow: 0, seen: true, size: [100, 50, 20], text: '', ...more });
  const reach = (t: Toy, axis: 0 | 1) => {
    const all = sidesOf(t).flatMap((s) => s.ring.map((p) => p[axis]));
    return [Math.min(...all), Math.max(...all)];
  };
  it('draws the sides that the eye sees', () => {
    // From the front and above: the top and the front of a box.
    expect(sidesOf(toy())).toHaveLength(2);
    expect(sidesOf(toy({ turned: 30 }))).toHaveLength(3);
    const [top, front] = sidesOf(toy());
    expect(top!.light).toBeGreaterThan(front!.light);
  });
  it('has what is higher and further away above', () => {
    expect(reach(toy(), 0)).toEqual([-50, 50]);
    const [low, far, high] = [toy(), toy({ y: 200 }), toy({ z: 200 })].map((t) => reach(t, 1)[0]!) as [number, number, number];
    expect(far).toBeLessThan(low);
    expect(high).toBeLessThan(low);
    // Turned by 90 degrees it is as wide as it was deep.
    expect(reach(toy({ turned: 90 }), 0).map(Math.round)).toEqual([-25, 25]);
  });
});
