import type { Item } from '@coff/catalog';
import { readDrive, readOwnRobot, spotsOf, type Loose, type OwnRobot, type Placed, type Project } from '@coff/project';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Built, degrees, fewer, fitRobot, MeshError, placeFor, readMesh, readUrdf, type Motors } from '../src/index.ts';

const items = new Map<string, Item>();
const load = (path: string): string => {
  const item = JSON.parse(readFileSync(resolve(import.meta.dirname, '../../..', path), 'utf8')) as Item;
  items.set(item.id, item);
  return item.id;
};
const MOTOR = load('parts/dfrobot/fit0016-gearmotor/part.json');
const SERVO = load('parts/towerpro/sg90/part.json');
const LUNA = load('parts/benewake/tf-luna/part.json');

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);
const file = (name: string, data: string | Uint8Array): Loose => ({ name, data: typeof data === 'string' ? bytes(data) : data });

/** One triangle as a binary STL. */
function stl(triangles: readonly (readonly number[])[]): Uint8Array {
  const data = new DataView(new ArrayBuffer(84 + 50 * triangles.length));
  data.setUint32(80, triangles.length, true);
  triangles.forEach((t, i) => t.forEach((v, k) => data.setFloat32(84 + 50 * i + 12 + 4 * k, v, true)));
  return new Uint8Array(data.buffer);
}

/** A GLB with one mesh, byte by byte as the description of the format says. */
function glb(json: object, bin: ArrayBuffer): Uint8Array {
  const text = JSON.stringify(json).padEnd(Math.ceil(JSON.stringify(json).length / 4) * 4, ' ');
  const out = new Uint8Array(12 + 8 + text.length + 8 + bin.byteLength);
  const view = new DataView(out.buffer);
  [0x46546c67, 2, out.length, text.length, 0x4e4f534a].forEach((v, i) => view.setUint32(4 * i, v, true));
  out.set(bytes(text), 20);
  view.setUint32(20 + text.length, bin.byteLength, true);
  view.setUint32(24 + text.length, 0x004e4942, true);
  out.set(new Uint8Array(bin), 28 + text.length);
  return out;
}

describe('meshes', () => {
  const triangle = [0, 0, 0, 1, 0, 0, 0, 2, 0];
  const why = (name: string, data: Uint8Array) => {
    try {
      readMesh(name, data);
    } catch (error) {
      return (error as MeshError).problem;
    }
    return undefined;
  };

  it('reads both kinds of STL', () => {
    expect([...readMesh('a.STL', stl([triangle]))[0]!.corners]).toEqual(triangle);
    const text = 'solid a\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 1 0 0\nvertex 0 2e0 0\nendloop\nendfacet\nendsolid a';
    expect([...readMesh('a.stl', bytes(text))[0]!.corners]).toEqual(triangle);
    expect(why('a.stl', stl([triangle]).slice(0, 100))).toBe('broken');
    expect(why('a.stl', stl([]))).toBe('empty');
    expect(why('a.stl', stl([[NaN, ...triangle.slice(1)]]))).toBe('broken');
  });

  it('reads OBJ files with faces of any size', () => {
    const square = 'v 0 0 0\nv 1 0 0\nv 1 1 0\nv 0 1 0\nf 1/1/1 2//1 3 4\nf -4 -3 -2';
    expect(readMesh('a.obj', bytes(square))[0]!.corners).toHaveLength(27);
    expect(why('a.obj', bytes('v 0 0 0\nf 1 2 3'))).toBe('broken');
  });

  it('reads a GLB with its nodes and colours, and turns it up', () => {
    const bin = new ArrayBuffer(44);
    new Float32Array(bin, 0, 9).set([0, 0, 0, 1, 0, 0, 0, 1, 0]);
    new Uint16Array(bin, 36, 3).set([0, 1, 2]);
    const json = {
      asset: { version: '2.0' },
      scene: 0,
      scenes: [{ nodes: [0] }],
      nodes: [{ children: [1], scale: [2, 2, 2] }, { mesh: 0, translation: [0, 0, 3] }],
      meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1, material: 0 }] }],
      materials: [{ pbrMetallicRoughness: { baseColorFactor: [1, 0, 0, 1] } }],
      accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' }, { bufferView: 1, componentType: 5123, count: 3, type: 'SCALAR' }],
      bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 36 }, { buffer: 0, byteOffset: 36, byteLength: 6 }],
      buffers: [{ byteLength: 44 }],
    };
    const [mesh] = readMesh('a.glb', glb(json, bin));
    expect(mesh!.color).toBe('#ff0000');
    // y of the file is up, and z of the file comes towards the viewer.
    expect([...mesh!.corners].map((v) => v || 0)).toEqual([0, -6, 0, 2, -6, 0, 0, -6, 2]);
    expect(why('a.glb', glb({ ...json, extensionsRequired: ['KHR_draco_mesh_compression'] }, bin))).toBe('extra');
    expect(why('a.glb', glb({ ...json, accessors: [{ ...json.accessors[0], count: 9 }, json.accessors[1]] }, bin))).toBe('broken');
    expect(why('a.glb', glb({ ...json, nodes: [{ children: [0] }] }, bin))).toBe('big');
    expect(why('a.glb', bytes('glTF'))).toBe('broken');
    expect(why('a.dae', bytes('<COLLADA/>'))).toBe('kind');
  });

  it('makes a fine mesh coarser without losing its shape', () => {
    const many: number[] = [];
    const ball = (u: number, v: number) => [Math.sin(v) * Math.cos(u) * 50, Math.sin(v) * Math.sin(u) * 50, Math.cos(v) * 50];
    for (let i = 0; i < 120; i++) for (let k = 0; k < 60; k++) {
      const [a, b, c, d] = [[i, k], [i + 1, k], [i, k + 1], [i + 1, k + 1]].map(([u, v]) => ball((u! * Math.PI) / 60, (v! * Math.PI) / 60));
      many.push(...a!, ...c!, ...b!, ...b!, ...c!, ...d!);
    }
    const out = fewer(Float32Array.from(many), 2000);
    expect(out.length / 9).toBeLessThanOrEqual(2000);
    expect(out.length / 9).toBeGreaterThan(500);
    expect(out.reduce((most, v) => Math.max(most, v), 0)).toBeGreaterThan(44);
    for (let i = 0; i < out.length; i += 3) expect(Math.hypot(out[i]!, out[i + 1]!, out[i + 2]!)).toBeGreaterThan(43);
  });
});

const wheel = (name: string, y: number) => `
  <link name="${name}"><visual><geometry><cylinder radius="0.03" length="0.02"/></geometry><origin rpy="1.570796 0 0"/><material name="black"/></visual>
    <inertial><mass value="0.05"/><origin xyz="0 0 0"/></inertial></link>
  <joint name="${name}_joint" type="continuous"><parent link="base"/><child link="${name}"/><origin xyz="0 ${y} 0.03"/><axis xyz="0 1 0"/></joint>`;
/** A box on two wheels and a ball, with a mast that turns a lidar. */
const URDF = `<?xml version="1.0"?>
<!-- <link name="ghost"/> -->
<robot name="Scout">
  <material name="black"><color rgba="0.1 0.1 0.1 1"/></material>
  <link name="base"><visual><origin xyz="0 0 0.05"/><geometry><box size="0.2 0.12 0.04"/></geometry><material name="blue"><color rgba="0 0 1 1"/></material></visual>
    <visual><origin xyz="-0.08 0 0.01"/><geometry><sphere radius="0.01"/></geometry></visual>
    <inertial><mass value="0.6"/><origin xyz="-0.01 0 0.04"/></inertial></link>${wheel('left', 0.07)}${wheel('right', -0.07)}
  <link name="lidar"><visual><geometry><mesh filename="package://scout/meshes/head.stl" scale="0.001 0.001 0.001"/></geometry></visual></link>
  <joint name="mast" type="revolute"><parent link="base"/><child link="lidar"/><origin xyz="0.05 0 0.1"/><axis xyz="0 0 1"/><limit lower="-1.57" upper="1.57" effort="1" velocity="1"/></joint>
</robot>`;
const HEAD = stl([[0, -20, 0, 20, 0, 0, 0, 20, 0], [0, -20, 20, 20, 0, 20, 0, 20, 20]]);
const files = [file('scout/urdf/scout.urdf', URDF), file('scout/meshes/head.stl', HEAD)];

describe('readUrdf', () => {
  it('reads links, joints, colours and meshes in millimetres', () => {
    const { robot, notes } = readUrdf(files);
    expect(notes).toEqual([]);
    expect(robot!.name).toBe('Scout');
    expect(robot!.links.map((l) => [l.name, l.shapes.length, l.grams])).toEqual([['base', 2, 600], ['left', 1, 50], ['right', 1, 50], ['lidar', 1, undefined]]);
    expect(robot!.links[0]!.shapes[0]).toEqual({ at: [0, 0, 50], turned: [0, 0, 0], color: '#0000ff', box: [200, 120, 40] });
    expect(robot!.links[1]!.shapes[0]).toMatchObject({ color: '#1a1a1a', cylinder: [30, 20] });
    expect(robot!.joints.map((j) => [j.name, j.kind, j.from, j.to])).toEqual([['left_joint', 'spins', 0, 1], ['right_joint', 'spins', 0, 2], ['mast', 'turns', 0, 3]]);
    expect(robot!.joints[2]).toMatchObject({ at: [50, 0, 100], low: -1.57, high: 1.57 });
    const [spots, { scale }] = [spotsOf(robot!.meshes[0]!), robot!.links[3]!.shapes[0]!];
    expect(Math.max(...spots) * scale![0]).toBeCloseTo(20, 1);
    // What is kept can be read again, letter by letter.
    expect(readOwnRobot(JSON.parse(JSON.stringify(robot)))).toEqual(robot);
  });

  it('says what is missing or cannot be used', () => {
    const text = (found: readonly Loose[]) => readUrdf(found).notes.map((n) => n.text.en).join(' ');
    expect(text([file('a.stl', HEAD)])).toMatch('no .urdf');
    expect(text([file('a.urdf.xacro', URDF)])).toMatch('xacro');
    expect(text([file('a.urdf', '<robot><link name="a">')])).toMatch('could not be read');
    expect(text([file('a.urdf', '')])).toMatch('empty');
    expect(text([file('a.urdf', '<robot name="a"/>')])).toMatch('no links');
    const lost = readUrdf([files[0]!]);
    expect(lost.notes[0]!.text.en).toMatch('head.stl is not among the files');
    expect(lost.robot!.links).toHaveLength(4);
    expect(text([file('a.urdf', URDF.replace('head.stl', 'head.dae')), file('meshes/head.dae', '<COLLADA/>')])).toMatch('STL, OBJ or GLB');
    const ring = '<robot name="a"><link name="a"/><link name="b"/><joint name="1" type="fixed"><parent link="a"/><child link="b"/></joint><joint name="2" type="fixed"><parent link="b"/><child link="a"/></joint></robot>';
    expect(text([file('a.urdf', ring)])).toMatch('ring');
    expect(readUrdf([file('a.urdf', URDF.replace('type="revolute"', 'type="planar"')), files[1]!]).notes[0]!.text.en).toMatch('stays fixed');
  });

  const plain = (inside: string, size = '0.2 0.1 0.05') => `<robot name="a"><link name="base"><visual><geometry><box size="${size}"/></geometry></visual></link>${inside}</robot>`;
  const arm = (name: string, type: string, more = '') => `<link name="${name}"><visual><geometry><box size="0.1 0.02 0.02"/></geometry></visual></link><joint name="to_${name}" type="${type}"><parent link="base"/><child link="${name}"/>${more}</joint>`;
  const one = (text: string, ...others: Loose[]) => readUrdf([file('a.urdf', text), ...others]);

  it('never gives a robot that a project could not open again', () => {
    const again = (text: string, ...others: Loose[]) => {
      const { robot, notes } = one(text, ...others);
      if (robot) expect(readDrive({ place: 'room', own: JSON.parse(JSON.stringify(robot)) as unknown }).own).toEqual(robot);
      return [!!robot, notes.map((n) => n.text.en).join(' ')] as const;
    };
    // Somebody took millimetres for metres.
    for (const text of [plain('', '200 120 40'), plain(arm('b', 'fixed', '<origin xyz="120 0 50"/>')), plain('').replace('<visual>', '<inertial><mass value="999"/><origin xyz="1000 0 0"/></inertial><visual>')]) expect(again(text)).toEqual([false, expect.stringMatching(/write 0\.12 for 12 cm/)]);
    const mesh = (scale: string) => `<robot name="a"><link name="base"><visual><geometry><mesh filename="head.stl"${scale}/></geometry></visual></link></robot>`;
    expect(again(mesh(' scale="0.001 0.001 0.001"'), file('head.stl', HEAD))).toEqual([true, '']);
    expect(again(mesh(''), file('head.stl', HEAD))).toEqual([true, expect.stringMatching(/40 metres long.*head\.stl.*scale="0\.001/)]);
    expect(again(mesh(' scale="1000 1000 1000"'), file('head.stl', HEAD))[0]).toBe(false);
    // A joint without an end often has a huge number there.
    expect(again(plain(arm('b', 'revolute', '<limit lower="-1e16" upper="1e16"/>')))).toEqual([true, '']);
  });

  it('puts the pieces of one colour together, so that a drawing with many pieces fits', () => {
    const bin = new ArrayBuffer(36);
    new Float32Array(bin).set([0, 0, 0, 0.1, 0, 0, 0, 0.1, 0]);
    const scene = (pieces: number, stride = {}, count = 3) => file('m.glb', glb({ scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }], meshes: [{ primitives: Array.from({ length: pieces }, (_, i) => ({ attributes: { POSITION: 0 }, material: i % 2 })) }], materials: [{ pbrMetallicRoughness: { baseColorFactor: [1, 0, 0, 1] } }, { pbrMetallicRoughness: { baseColorFactor: [0, 0, 1, 1] } }], accessors: [{ bufferView: 0, componentType: 5126, count, type: 'VEC3' }], bufferViews: [{ buffer: 0, byteLength: 36, ...stride }] }, bin));
    const text = '<robot name="a"><link name="base"><visual><geometry><mesh filename="m.glb"/></geometry></visual></link></robot>';
    const { robot, notes } = one(text, scene(300));
    expect([robot!.meshes.length, notes]).toEqual([2, []]);
    expect(spotsOf(robot!.meshes[0]!)).toHaveLength(150 * 9);
    // A small file that names the same numbers a hundred times.
    const begin = performance.now();
    expect(one(text, scene(100, { byteStride: 0 }, 1_500_000)).notes[0]!.text.en).toMatch('too large');
    expect(performance.now() - begin).toBeLessThan(5000);
  });

  it('reads a broken text quickly and says where it is broken', () => {
    for (const piece of ['<!--', '<?', '<![CDATA[', '<!DOCTYPE', '<!DOCTYPE [', '<a <a=""', '<a b=""', '</a', '&a', '<']) {
      const begin = performance.now();
      expect(readUrdf([file('a.urdf', `<robot>\n${piece.repeat(300_000)}`)]).robot).toBeUndefined();
      expect(performance.now() - begin).toBeLessThan(2000);
    }
    expect(one(plain('\n\n<link name="x">\n<visual').replace('</robot>', '')).notes[0]!.text).toEqual({ tr: expect.stringContaining('4. satırda'), en: expect.stringContaining('line 4') });
    expect(one(plain('\n<link name=x/>')).notes[0]!.text.en).toMatch('line 2');
  });

  it('tells about numbers that it cannot read', () => {
    const { robot, notes } = one(plain('', '0,2 0,1 0,05'));
    expect(robot!.links[0]!.shapes[0]!.box).toEqual([10, 10, 10]);
    expect(notes[0]!.text.en).toMatch(/1 places.*"0,2 0,1 0,05"/);
    expect(readUrdf([files[0]!], [{ name: 'scout/meshes/head.stl' }]).notes[0]!.text.en).toMatch('head.stl is too large');
  });

  it('lets a joint follow one that is described later', () => {
    const mimic = (name: string, more = '') => `<mimic joint="${name}" ${more}/><limit lower="-3" upper="3"/>`;
    const of = (text: string) => one(text).robot!.joints.map((j) => [j.name, j.like?.joint, j.like?.times]);
    expect(of(plain(arm('b', 'revolute', mimic('to_c', 'multiplier="-2"')) + arm('c', 'revolute')))).toEqual([['to_c', undefined, undefined], ['to_b', 0, -2]]);
    // Metres for each radian, and radians for each metre.
    expect(of(plain(arm('b', 'revolute') + arm('c', 'prismatic', mimic('to_b', 'multiplier="0.05"'))))[1]).toEqual(['to_c', 0, 50]);
    expect(of(plain(arm('b', 'prismatic') + arm('c', 'revolute', mimic('to_b', 'multiplier="20"'))))[1]).toEqual(['to_c', 0, 0.02]);
    const both = one(plain(arm('b', 'revolute', mimic('to_c')) + arm('c', 'revolute', mimic('to_b'))));
    expect(both.robot!.joints.map((j) => j.like?.joint)).toEqual([undefined, 0]);
    expect(both.notes.map((n) => n.text.en).join()).toMatch('to_b follows "to_c"');
  });

  it('takes nothing from a document that it defines for itself', () => {
    const bomb = `<!DOCTYPE robot [<!ENTITY a "x">]>${URDF.replace('<?xml version="1.0"?>', '').replace('name="Scout"', 'name="&a;&amp;"')}`;
    expect(readUrdf([file('a.urdf', bomb), files[1]!]).robot!.name).toBe('&a;&');
    expect(readUrdf([file('a.urdf', `<robot name="a">${'<link name="x">'.repeat(60)}${'</link>'.repeat(60)}</robot>`)]).robot).toBeUndefined();
  });
});

describe('a robot of one’s own in a project', () => {
  const own = readUrdf(files).robot!;
  const put = (uid: string, item: string, x: number): Placed => ({ uid, item, at: [x, 0], rot: 0 });
  const projectOf = (robot: OwnRobot): Project => ({ format: 1, name: 't', items: [put('l', MOTOR, 0), put('r', MOTOR, 200), put('s', SERVO, 100), put('luna', LUNA, 120)], wires: [], drive: { place: 'room', own: robot } });
  const motors = (l: number, r: number, s = 90): Motors => ({ degrees: () => s, perMinute: (uid) => (uid === 'l' ? l : uid === 'r' ? r : 0) });
  const built = (robot = own) => new Built(fitRobot(projectOf(robot), items)!, placeFor({ place: 'room' }));
  const go = (robot: Built, m: Motors, seconds: number) => {
    for (let i = 0; i < Math.round(seconds / 5e-3); i++) robot.run(5e-3, m);
  };

  it('gives the motors to the wheels and the servo to the mast', () => {
    const fit = fitRobot(projectOf(own), items)!;
    expect(fit.own!.moves).toEqual([{ uid: 'l', joint: 0, flipped: false, servo: false }, { uid: 'r', joint: 1, flipped: false, servo: false }, { uid: 's', joint: 2, flipped: false, servo: true }]);
    expect(fit.wheels.map((w) => [w.uid, w.side, Math.round(w.across!)])).toEqual([['l', 'left', 60], ['r', 'right', 60]]);
    expect(fit.eyes[0]!.link).toBe(3);
    expect([fit.weight!.grams, Math.round(fit.weight!.ahead)]).toEqual([700, -9]);
    const other = { ...own, joints: own.joints.map((j, i) => ({ ...j, ...(i < 2 && { by: i ? 'l' : 'r' }) })) };
    expect(fitRobot(projectOf(other), items)!.own!.moves.map((m) => m.uid)).toEqual(['r', 'l', 's']);
  });

  it('rolls as its own wheels make it', () => {
    const robot = built();
    go(robot, motors(60, 60), 1);
    expect(robot.pose.x - 400).toBeCloseTo(Math.PI * 60, 0);
    expect(robot.pose.y).toBeCloseTo(750, 0);
    // Against each other they turn it on the spot: the wheels are 140 mm apart.
    const turns = built();
    go(turns, motors(-30, 30), 1);
    expect(degrees(turns.pose.a)).toBeCloseTo(((Math.PI * 30) / 70) * (180 / Math.PI), 0);
    expect(Math.abs(turns.pose.x - 400)).toBeLessThan(1);
  });

  it('measures the room with a lidar that a servo turns', () => {
    const robot = built();
    const look = (s: number) => {
      robot.run(5e-3, motors(0, 0, s));
      return robot.feel(() => s).get('luna')!.sense!.centimetres!;
    };
    // From 450 to the wall at 2000, and from 750 to the walls at 0 and 1500.
    expect(look(90)).toBeCloseTo(155, 0);
    expect(look(180)).toBeCloseTo(75, 0);
    expect(look(0)).toBeCloseTo(75, 0);
  });

  it('follows the joint that leads it', () => {
    const text = URDF.replace('</robot>', '<link name="flag"/><joint name="nod" type="revolute"><parent link="lidar"/><child link="flag"/><limit lower="-3" upper="3"/><mimic joint="mast" multiplier="-0.5" offset="0.1"/></joint></robot>');
    const robot = built(readUrdf([file('a.urdf', text), files[1]!]).robot);
    robot.run(5e-3, motors(0, 0, 120));
    expect(robot.joints[2]).toBeCloseTo(Math.PI / 6);
    expect(robot.joints[3]).toBeCloseTo(0.1 - Math.PI / 12);
  });

  it('is thrown away when it is not what it says', () => {
    const drive = (change: (own: OwnRobot) => unknown) => () => readDrive({ place: 'room', own: change(JSON.parse(JSON.stringify(own)) as OwnRobot) });
    expect(drive((o) => o)).not.toThrow();
    expect(drive((o) => ({ ...o, joints: [{ ...o.joints[0], from: 2, to: 1 }, ...o.joints.slice(1)] }))).toThrow('structure');
    expect(drive((o) => ({ ...o, links: [] }))).toThrow('structure');
    expect(drive((o) => ({ ...o, meshes: [{ ...o.meshes[0], spots: '<img>' }] }))).toThrow('structure');
    expect(drive((o) => ({ ...o, links: Array.from({ length: 500 }, () => o.links[0]) }))).toThrow('too big');
  });
});
