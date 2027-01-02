import type { Text } from '@coff/catalog';
import { meshOf, OWN_ROOM, readOwnRobot, textOf, type Loose, type OwnJoint, type OwnLink, type OwnMesh, type OwnRobot, type OwnShape } from '@coff/project';
import { fewer, hex, MeshError, readMesh, type Mesh } from './mesh.ts';
import { restOf } from './own-fit.ts';

// A URDF is a text that says which pieces a robot has and where they hang on each other. Written from its description in
// the documentation of ROS. Lengths are metres there and millimetres here, angles are radians in both.

/** What stands in the way of a robot, or what is left out of it. */
export interface Note {
  /** False: the robot can be used without it. */
  stops: boolean;
  text: Text;
}
export interface OwnRead {
  robot?: OwnRobot;
  notes: Note[];
}

interface Tag {
  name: string;
  has: Record<string, string>;
  inside: Tag[];
}

const ROOM = { letters: 4_000_000, tags: 20_000, depth: 40 } as const;
const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

/** Where a piece of a document that is no tag begins and ends. */
const ASIDE = [['<!--', '-->'], ['<?', '?>'], ['<![CDATA[', ']]>']] as const;

/**
 * Reads tags with their properties. Words between them and everything that a document could define for itself are left
 * out. Every letter is looked at once, so that no file can keep the reader busy. `broken` gets the line that is wrong.
 */
export function readXml(text: string, broken?: (line: number) => void): Tag | undefined {
  if (text.length > ROOM.letters) return undefined;
  const top: Tag = { name: '', has: {}, inside: [] };
  const open = [top];
  let [count, defined] = [0, false];
  let at = text.indexOf('<');
  const wrong = () => void broken?.(text.slice(0, at).split('\n').length);
  const next = (pattern: RegExp): RegExpExecArray | null => {
    pattern.lastIndex = at;
    const found = pattern.exec(text);
    if (found) at = pattern.lastIndex;
    return found;
  };
  for (; at >= 0; at = text.indexOf('<', at)) {
    const aside = ASIDE.find(([begin]) => text.startsWith(begin, at));
    if (aside) {
      const end = text.indexOf(aside[1], at + aside[0].length);
      if (end < 0) return wrong();
      at = end + aside[1].length;
    } else if (text.startsWith('<!', at)) {
      // What a document defines for itself stands once, before its first tag. It may have brackets with tags of their own in them.
      let end = text.indexOf('>', at);
      const inside = text.slice(at, end).indexOf('[');
      if (inside >= 0) end = text.indexOf('>', Math.max(at, text.indexOf(']', at + inside)));
      if (end < 0 || defined || open.length > 1 || top.inside.length) return wrong();
      [defined, at] = [true, end + 1];
    } else if (text.startsWith('</', at)) {
      const from = at;
      const name = next(/<\/\s*([^\s>]+)\s*>/y)?.[1];
      if (name === undefined || open.length < 2 || open.at(-1)!.name !== name) return void ((at = from), wrong());
      open.pop();
    } else {
      const from = at;
      const name = next(/<([^\s/>]+)/y)?.[1];
      const has: Record<string, string> = Object.create(null) as Record<string, string>;
      for (let one = next(OWN); one; one = next(OWN)) has[one[1]!] = (one[2] ?? one[3] ?? '').replace(/&(?:#x([0-9a-f]+)|#(\d+)|(\w+));/gi, (all, x: string, d: string, n: string) => (x ?? d ? String.fromCodePoint(Math.min(0x10ffff, parseInt(x ?? d, x ? 16 : 10))) : (NAMED[n] ?? all)));
      const end = name === undefined ? null : next(/\s*(\/?)>/y);
      if (!end || ++count > ROOM.tags || open.length > ROOM.depth) return void ((at = from), wrong());
      const tag: Tag = { name: name!, has, inside: [] };
      open.at(-1)!.inside.push(tag);
      if (!end[1]) open.push(tag);
    }
  }
  at = text.length;
  return open.length === 1 && top.inside.length === 1 ? top.inside[0] : wrong();
}
/** One property of a tag. */
const OWN = /\s+([^\s=/>"'<]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/y;

const child = (tag: Tag | undefined, name: string): Tag | undefined => tag?.inside.find((t) => t.name === name);
const all = (tag: Tag | undefined, name: string): Tag[] => tag?.inside.filter((t) => t.name === name) ?? [];

/** Reads the numbers of one document. What should be numbers and is something else goes into `odd`. */
function reader(odd: string[]) {
  /** Numbers with spaces between them. */
  const numbers = (text: string | undefined, usual: readonly number[], times = 1): number[] => {
    const found = text?.trim().split(/\s+/).map(Number);
    const good = found?.length === usual.length && found.every(Number.isFinite);
    if (text !== undefined && !good) odd.push(text);
    return (good ? found : usual).map((v) => Math.round(v * times * 1e6) / 1e6);
  };
  const three = (text: string | undefined, usual: readonly number[], times = 1) => numbers(text, usual, times) as [number, number, number];
  const where = (tag: Tag | undefined) => ({ at: three(child(tag, 'origin')?.has.xyz, [0, 0, 0], 1000), turned: three(child(tag, 'origin')?.has.rpy, [0, 0, 0]) });
  return { numbers, three, where };
}

const note = (tr: string, en: string, stops = false): Note => ({ stops, text: { tr, en } });
const stop = (tr: string, en: string): OwnRead => ({ notes: [note(tr, en, true)] });

const WHY: Record<MeshError['problem'], (name: string) => Note> = {
  kind: (n) => note(`${n}: bu tür çizim dosyası okunmuyor. STL, OBJ ya da GLB olarak kaydet.`, `${n}: this kind of drawing cannot be read. Save it as STL, OBJ or GLB.`),
  broken: (n) => note(`${n} bozuk, o parça çizilmedi.`, `${n} is broken, so that piece is not drawn.`),
  big: (n) => note(`${n} çok büyük, o parça çizilmedi. Çizim programında üçgen sayısını azalt.`, `${n} is too large, so that piece is not drawn. Use fewer triangles in your drawing program.`),
  extra: (n) => note(`${n} sıkıştırılmış bir GLB. Sıkıştırmadan kaydet.`, `${n} is a GLB with compressed meshes. Save it without compression.`),
  empty: (n) => note(`${n} içinde yüzey yok.`, `${n} has no surfaces in it.`),
};

/** A name from a URDF and the files that came with it: the one whose path ends most like it. */
function fileOf<F extends { name: string }>(name: string, files: readonly F[]): F | undefined {
  let plain = name.replace(/\\/g, '/').replace(/^[a-z]+:\/\//i, '');
  try {
    plain = decodeURIComponent(plain);
  } catch {
    // The name has a percent sign of its own.
  }
  const parts = plain.toLowerCase().split('/').filter((p) => p && p !== '.' && p !== '..');
  let [best, most] = [undefined as F | undefined, 0];
  for (const file of files) {
    const own = file.name.toLowerCase().split('/');
    let same = 0;
    while (same < parts.length && same < own.length && parts.at(-1 - same) === own.at(-1 - same)) same++;
    if (same > most) [best, most] = [file, same];
  }
  return best;
}

const KINDS: Record<string, OwnJoint['kind']> = { fixed: 'fixed', revolute: 'turns', continuous: 'spins', prismatic: 'slides' };

/** Many write a huge number where a joint has no end. */
const end = (v: number): number => Math.max(-1e5, Math.min(1e5, v));
/** So many sentences about one robot can be read. */
const NOTES = 12;
/** Millimetres: larger or smaller than that is no robot for a table or a room, but a mistake in the units. */
const SIZES = { least: 10, most: 5000 } as const;

/** Puts a robot together from a URDF and the files around it. The first URDF with a robot in it counts. `heavy`: files that are too large to be read. */
export function readUrdf(files: readonly Loose[], heavy: readonly { name: string }[] = []): OwnRead {
  const found = files.filter((f) => /\.urdf$/i.test(f.name)).sort((a, b) => a.name.length - b.name.length)[0] ?? files.find((f) => /\.xml$/i.test(f.name) && /<robot[\s>]/.test(textOf(f.data, true) ?? ''));
  if (!found) {
    if (files.some((f) => /\.xacro$/i.test(f.name))) return stop('Burada yalnız bir xacro kalıbı var. ROS\'taki "xacro" komutuyla URDF yap, sonra onu aç.', 'There is only a xacro template here. Turn it into a URDF with the "xacro" command of ROS, then open that.');
    return stop('Burada .urdf dosyası yok. Robotun .urdf dosyasını ve çizimlerini bir .zip içinde ya da klasör olarak aç.', 'There is no .urdf file here. Open the .urdf of the robot and its drawings as a .zip or as a folder.');
  }
  if (!found.data.length) return stop('Bu URDF dosyası boş.', 'This URDF is an empty file.');
  let line: number | undefined;
  const robot = readXml(textOf(found.data, true) ?? '', (at) => (line = at));
  if (!robot && line) return stop(`URDF dosyası okunamadı: ${line}. satırda bir etiket bozuk ya da kapanmamış.`, `The URDF could not be read: a tag in line ${line} is broken or not closed.`);
  if (robot?.name !== 'robot') return stop('Bu dosya bir robotu anlatmıyor. URDF dosyası <robot> ile başlar.', 'This file describes no robot. A URDF begins with <robot>.');
  const notes: Note[] = [];
  const odd: string[] = [];
  const { numbers, three, where } = reader(odd);
  if (Object.keys(robot.has).some((k) => k.startsWith('xmlns:')) && /<xacro:/.test(textOf(found.data, true) ?? '')) return stop('Bu dosya bir xacro kalıbı. ROS\'taki "xacro" komutuyla URDF yap, sonra onu aç.', 'This file is a xacro template. Turn it into a URDF with the "xacro" command of ROS, then open that.');

  const tags = all(robot, 'link');
  const hinges = all(robot, 'joint').filter((j) => child(j, 'parent') && child(j, 'child'));
  if (!tags.length) return stop("URDF'de hiç parça (link) yok.", 'The URDF has no links in it.');
  if (tags.length > OWN_ROOM.links) return stop(`URDF'de çok fazla parça var. En çok ${OWN_ROOM.links} olabilir.`, `The URDF has too many links. ${OWN_ROOM.links} are the most.`);

  // From the link that hangs on nothing outwards, so that each link comes after the one that it hangs on.
  const names = new Map(tags.map((t) => [t.has.name ?? '', t]));
  const hung = new Set(hinges.map((j) => child(j, 'child')!.has.link));
  const tops = tags.filter((t) => !hung.has(t.has.name ?? ''));
  const order = [tops[0]?.has.name ?? ''];
  const used: Tag[] = [];
  for (let i = 0; i < order.length; i++)
    for (const j of hinges) {
      const to = child(j, 'child')!.has.link ?? '';
      if (child(j, 'parent')!.has.link !== order[i] || !names.has(to) || order.includes(to)) continue;
      order.push(to);
      used.push(j);
    }
  if (!tops.length) return stop("URDF'deki eklemler bir halka oluyor. Her parça yalnız bir parçaya bağlı olmalı.", 'The joints in the URDF go round in a ring. Each link has to hang on one link only.');
  if (order.length < tags.length) notes.push(note(`${tags.length - order.length} parça hiçbir ekleme bağlı değil, onlar çizilmedi.`, `${tags.length - order.length} links hang on no joint, so they are not drawn.`));

  const paints = new Map(all(robot, 'material').flatMap((m) => (child(m, 'color') ? [[m.has.name ?? '', child(m, 'color')!] as const] : [])));
  const paint = (visual: Tag): string | undefined => {
    const own = child(visual, 'material');
    const rgba = (child(own, 'color') ?? paints.get(own?.has.name ?? ''))?.has.rgba;
    return rgba === undefined ? undefined : hex(numbers(rgba, [0.7, 0.7, 0.7, 1]));
  };
  const drawn: (Mesh & { file: string })[] = [];
  const known = new Map<string, number[]>();
  const meshesOf = (name: string): number[] => {
    const file = fileOf(name, files);
    const key = file?.name ?? name;
    const before = known.get(key);
    if (before) return before;
    let made: number[] = [];
    const large = file ? undefined : fileOf(name, heavy);
    if (large) notes.push(WHY.big(large.name.split('/').at(-1)!));
    else if (!file) notes.push(note(`${name.split('/').at(-1)} dosyalar arasında yok, o parça çizilmedi.`, `${name.split('/').at(-1)} is not among the files, so that piece is not drawn.`));
    else
      try {
        const meshes = readMesh(file.name, file.data);
        if (drawn.length + meshes.length > OWN_ROOM.meshes) throw new MeshError('big');
        made = meshes.map((mesh) => drawn.push({ ...mesh, file: file.name }) - 1);
      } catch (error) {
        notes.push(WHY[error instanceof MeshError ? error.problem : 'broken'](file.name.split('/').at(-1)!));
      }
    known.set(key, made);
    return made;
  };

  let shapes = 0;
  const links = order.map((name): OwnLink => {
    const tag = names.get(name)!;
    // What collides is drawn when nothing else is said about the looks.
    const seen = all(tag, 'visual').length ? all(tag, 'visual') : all(tag, 'collision');
    const mass = numbers(child(child(tag, 'inertial'), 'mass')?.has.value, [0])[0]!;
    return {
      name: name.slice(0, OWN_ROOM.letters),
      shapes: seen.flatMap((visual): OwnShape[] => {
        const geometry = child(visual, 'geometry');
        const color = paint(visual);
        const base = { ...where(visual), ...(color && { color }) };
        const [box, cylinder, sphere, mesh] = (['box', 'cylinder', 'sphere', 'mesh'] as const).map((n) => child(geometry, n));
        const made: OwnShape[] = box ? [{ ...base, box: three(box.has.size, [0.01, 0.01, 0.01], 1000) }]
          : cylinder ? [{ ...base, cylinder: [Math.abs(numbers(cylinder.has.radius, [0.01], 1000)[0]!), Math.abs(numbers(cylinder.has.length, [0.01], 1000)[0]!)] }]
          : sphere ? [{ ...base, ball: Math.abs(numbers(sphere.has.radius, [0.01], 1000)[0]!) }]
          : mesh?.has.filename ? meshesOf(mesh.has.filename).map((i) => ({ ...base, ...(drawn[i]!.color && !color && { color: drawn[i]!.color }), mesh: i, ...(mesh.has.scale && { scale: three(mesh.has.scale, [1, 1, 1]) }) })) : [];
        shapes += made.length;
        return shapes > OWN_ROOM.shapes ? [] : made;
      }),
      ...(mass > 0 && mass < 1000 && { grams: mass * 1000, middle: where(child(tag, 'inertial')).at }),
    };
  });
  if (shapes > OWN_ROOM.shapes) notes.push(note(`Çizilecek çok fazla şekil var. İlk ${OWN_ROOM.shapes} tanesi çizildi.`, `There are too many shapes to draw. The first ${OWN_ROOM.shapes} are drawn.`));

  const sorted = inOrder(used, order[0]!);
  const numberOf = new Map(sorted.map((j, i) => [j.has.name ?? '', i]));
  const joints = sorted.map((j, i): OwnJoint => {
    const limit = child(j, 'limit');
    let kind = KINDS[j.has.type ?? ''];
    if (!kind) {
      notes.push(note(`${j.has.name}: "${j.has.type}" türü eklem yok, sabit duruyor. Dönen ya da kayan bir eklem kullan.`, `${j.has.name}: joints of the kind "${j.has.type}" do not exist here, so it stays fixed. Use one that turns or slides.`));
      kind = 'fixed';
    }
    const axis = numbers(child(j, 'axis')?.has.xyz, [1, 0, 0]);
    const long = Math.hypot(...axis) || 1;
    const size = kind === 'slides' ? 1000 : 1;
    const mimic = child(j, 'mimic');
    const leads = mimic && numberOf.get(mimic.has.joint ?? '');
    if (mimic && !(leads !== undefined && leads < i)) notes.push(note(`${j.has.name} eklemi "${mimic.has.joint}" eklemini izliyor, ama o yok ya da o da bunu izliyor. Bu eklem izlemeden duruyor.`, `The joint ${j.has.name} follows "${mimic.has.joint}", which is not there or follows it back. It does not follow anything.`));
    return {
      name: (j.has.name ?? '').slice(0, OWN_ROOM.letters),
      kind,
      from: order.indexOf(child(j, 'parent')!.has.link!),
      to: order.indexOf(child(j, 'child')!.has.link!),
      ...where(j),
      axis: axis.map((v) => v / long) as [number, number, number],
      ...((kind === 'turns' || kind === 'slides') && { low: end(numbers(limit?.has.lower, [0], size)[0]!), high: end(numbers(limit?.has.upper, [0], size)[0]!) }),
      // A joint that slides follows one that turns by metres for each radian.
      ...(leads !== undefined && leads < i && { like: { joint: leads, times: numbers(mimic!.has.multiplier, [1])[0]!, plus: numbers(mimic!.has.offset, [0], size)[0]! } }),
    };
  });
  for (const { like, kind } of joints) if (like && (kind === 'slides') !== (joints[like.joint]!.kind === 'slides')) like.times *= kind === 'slides' ? 1000 : 1e-3;

  // All meshes together may have so many triangles. Small ones keep theirs, large ones give some away.
  const counts = drawn.map((m) => m.corners.length / 9);
  let each = OWN_ROOM.triangles;
  while (counts.reduce((sum, n) => sum + Math.min(n, each), 0) > OWN_ROOM.triangles) each *= 0.8;
  if (counts.some((n) => n > each)) notes.push(note('Çizimlerde çok üçgen var. Büyük olanlar biraz kabalaştırıldı.', 'The drawings have many triangles. The large ones were made a little coarser.'));
  // A mesh is kept in the units of its file; its shape says how large a unit is.
  const meshes: OwnMesh[] = drawn.map((m) => meshOf(fewer(m.corners, Math.floor(each))));
  for (const link of links)
    for (const shape of link.shapes) {
      if (shape.mesh === undefined) continue;
      const [a, b, c] = shape.scale ?? [1, 1, 1];
      shape.scale = [a * 1000, b * 1000, c * 1000];
    }
  if (odd.length) notes.unshift(note(`URDF'de ${odd.length} yerde sayı okunamadı, ilki "${odd[0]!.slice(0, 40)}". Ondalık için nokta, sayıların arasına boşluk koy.`, `Numbers could not be read in ${odd.length} places of the URDF, the first one is "${odd[0]!.slice(0, 40)}". Use a point for decimals and spaces between the numbers.`));
  const own: OwnRobot = { name: (robot.has.name || 'robot').slice(0, OWN_ROOM.letters), links, joints, meshes };
  try {
    // A project with it has to open again, also on another computer.
    readOwnRobot(own);
  } catch {
    return stop('Bu robot buraya sığmayacak kadar büyük. URDF\'de uzunluklar metredir: 12 cm için 0.12 yaz.', 'This robot is too large for this place. Lengths in a URDF are metres: write 0.12 for 12 cm.');
  }
  const { front, back, left, right, top } = restOf(own);
  const long = Math.max(front - back, left - right, top);
  if (long > SIZES.most || long < SIZES.least) {
    const [size, name] = [Number((long / 1000).toPrecision(2)), drawn[0]?.file.split('/').at(-1)];
    notes.unshift(
      name === undefined
        ? note(`Robot ${size} metre boyunda çıktı. URDF'de uzunluklar metredir: 12 cm için 0.12 yaz.`, `The robot turned out ${size} metres long. Lengths in a URDF are metres: write 0.12 for 12 cm.`)
        : note(`Robot ${size} metre boyunda çıktı. ${name} gibi çizimler milimetreyse URDF'de mesh içine scale="0.001 0.001 0.001" yaz, metreyse scale yazma.`, `The robot turned out ${size} metres long. When drawings such as ${name} are in millimetres, write scale="0.001 0.001 0.001" into the mesh of the URDF; when they are in metres, leave scale out.`),
    );
  }
  const more = notes.length - NOTES;
  return { robot: own, notes: more > 1 ? [...notes.slice(0, NOTES), note(`${more} uyarı daha var.`, `There are ${more} more of these.`)] : notes };
}

/** Joints in an order in which each one comes after the joint that it hangs on and after the one that it follows. */
function inOrder(joints: readonly Tag[], first: string): Tag[] {
  const [left, out, links, names] = [[...joints], [] as Tag[], new Set([first]), new Set(joints.map((j) => j.has.name))];
  const leads = (j: Tag) => child(j, 'mimic')?.has.joint;
  while (left.length) {
    const hangs = left.filter((j) => links.has(child(j, 'parent')!.has.link!));
    const next = hangs.find((j) => !names.has(leads(j)) || out.some((o) => o.has.name === leads(j))) ?? hangs[0]!;
    left.splice(left.indexOf(next), 1);
    links.add(child(next, 'child')!.has.link!);
    out.push(next);
  }
  return out;
}
