import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { Item } from '@coff/catalog';
import { describe, expect, it } from 'vitest';
import { Bench, buildNets, chipItem, deskBox, lessonChips, lessonProject, readProject, solveCircuit, validateKit, validateLesson, waveOf, writeProject, type Contact, type Hands, type Kit, type Lesson } from '../src/index.ts';

const root = resolve(import.meta.dirname, '../../..');
const folder = join(root, 'content/lessons');
const read = <T>(file: string): T => JSON.parse(readFileSync(file, 'utf8')) as T;
const lessons = readdirSync(folder).map((file) => ({ file, lesson: read<Lesson>(join(folder, file)) }));

const items = new Map<string, Item>();
for (const id of new Set(lessons.flatMap((l) => l.lesson.project.items.map((i) => i.item)))) {
  const file = [join(root, 'boards', id, 'board.json'), join(root, 'parts', id, 'part.json')].find(existsSync);
  if (file) items.set(id, read<Item>(file));
}
/** With the chips that the lesson describes itself. */
const itemsOf = ({ project }: Lesson): ReadonlyMap<string, Item> => new Map([...items, ...Object.entries(project.chips ?? {}).map(([name, chip]) => [`own/${name}`, chipItem(name, chip).item!] as const)]);

/** Their switch makes a fault, and that is what they are about: chips end it in a moment, which needs a circuit that runs, or the bench supply limits it. */
const TRIPS = new Set(['a-fuse-with-a-button', 'bodyguard-against-the-wrong-plug']);
/** A lamp of a remote control that only ever gets short bursts: nobody holds its pin high. */
const BURSTS = new Set(['seeed/grove-ir-emitter']);

describe('every lesson', () => {
  for (const { file, lesson } of lessons) {
    it(`${lesson.id} has a circuit without warnings and both languages`, () => {
      expect(file).toBe(`${lesson.id}.json`);
      expect(validateLesson(lesson, itemsOf(lesson))).toEqual([]);
    });
  }

  it('can be opened again after it was saved', () => {
    for (const { lesson } of lessons) expect(readProject(writeProject(lesson.project)).items, lesson.id).toHaveLength(lesson.project.items.length);
  });

  it('keeps every limit with power on, whatever its pins and buttons do', () => {
    for (const { lesson } of lessons) {
      const { project } = lesson;
      if (TRIPS.has(lesson.id)) continue;
      const items = itemsOf(lesson);
      const nets = buildNets(project, items);
      for (const state of [undefined, 'high', 'low'] as const) {
        for (const pressed of [false, true]) {
          const hands = new Map<string, Hands>();
          for (const { uid, item: id } of project.items) {
            const item = items.get(id)!;
            // An output that a button, a sensor or a second pin works against is a mistake in the program, not in the circuit.
            // A sensor may also work against it through the resistors that make its voltage smaller.
            const quiet = (c: Contact) => !c.item.contacts && c.item.works?.as !== 'felt-contact' && c.pin.kind !== 'output' && c.pin.kind !== 'rail';
            const behind = (c: Contact) => (c.item.category === 'passive' ? c.item.pins.filter((p) => p.id !== c.pin.id).flatMap((p) => nets.of(c.placed.uid, p.id)?.contacts ?? []) : []);
            const free = item.pins.filter((p) => {
              const others = (nets.of(uid, p.id)?.contacts ?? []).filter((c) => c.placed.uid !== uid);
              return p.kind === 'io' && others.length > 0 && !others.some((c) => BURSTS.has(c.item.id)) && others.every((c) => quiet(c) && behind(c).every((far) => far.pin.kind !== 'output'));
            });
            hands.set(uid, { ...(state && item.kind === 'board' ? { pins: Object.fromEntries(free.map((p) => [p.id, state])) } : {}), ...(pressed && item.category === 'switch' ? { closed: [0] } : {}) });
          }
          const solved = solveCircuit(project, items, hands);
          expect([lesson.id, state, solved.settled, solved.short, solved.overloads]).toEqual([lesson.id, state, true, undefined, []]);
        }
      }
    }
  }, 120_000);

  it('has no two parts on the same place of the desk', () => {
    for (const { lesson } of lessons) {
      const items = itemsOf(lesson);
      const boxes = lesson.project.items.flatMap((p) => (items.get(p.item)!.category === 'breadboard' ? [] : [{ uid: p.uid, box: deskBox(p, items.get(p.item)!) }]));
      for (const [i, { uid, box: [x, y, w, h] }] of boxes.entries())
        for (const other of boxes.slice(0, i)) {
          // Quarters of a ring: the box around an arc is nearly empty, and the four of them have to meet.
          const arc = (id: string) => /ring-60-quarter$/.test(lesson.project.items.find((p) => p.uid === id)!.item);
          if (arc(uid) && arc(other.uid)) continue;
          const [ox, oy, ow, oh] = other.box;
          // Parts in rows side by side touch: a resistor next to a digit lies 0.7 mm above its edge.
          const both = Math.min(x + w, ox + ow) - Math.max(x, ox) > 0.7 && Math.min(y + h, oy + oh) - Math.max(y, oy) > 0.7;
          expect(both ? [lesson.id, other.uid, uid] : []).toEqual([]);
        }
    }
  });

  it('checks a MicroPython program by its own rules', () => {
    const lesson = lessons.find((l) => l.lesson.language === 'python')!.lesson;
    const sketch = lessons.find((l) => l.lesson.code && !l.lesson.language)!.lesson.code!;
    expect(validateLesson({ ...lesson, code: sketch }, items).join()).toMatch(/while True/);
    const { language: _, ...unmarked } = lesson;
    expect(validateLesson(unmarked, items).join()).toMatch(/setup\(\)/);
    const sunny = { ...lesson, project: { ...lesson.project, scene: { place: 'garage', weather: 'sunny' as 'clear' } } };
    expect(validateLesson(sunny, items).join()).toMatch(/its scene cannot be read/);
  });
  it('compares two programs without their texts and comments', () => {
    const lesson = lessons.find((l) => l.lesson.code && !l.lesson.language)!.lesson;
    const check = (tr: string, en: string) => validateLesson({ ...lesson, code: { tr: `${tr}\nvoid setup() {}\nvoid loop() {}`, en: `${en}\nvoid setup() {}\nvoid loop() {}` } }, items);
    expect(check('const char PAGE[] = R"html(<a href="/sol">Sol</a>)html";  // sayfa', 'const char PAGE[] = R"html(<a href="/left">Left</a>)html";')).toEqual([]);
    expect(check('String a = "http://a.b/ev"; int n = 1;', 'String a = "http://a.b/home"; int n = 2;').join()).toMatch(/differ/);
  });
  it('compares the indentation and the texts of MicroPython programs', () => {
    const lesson = lessons.find((l) => l.lesson.language === 'python')!.lesson;
    const check = (tr: string, en: string) => validateLesson({ ...lesson, code: { tr, en } }, items);
    const tr = 'while True:\n    if n:\n        n = 0\n    go()\n';
    expect(check(tr, tr.replace('    go()', '        go()')).join()).toMatch(/differ/);
    expect(check('while True:\n    print("#", n)\n', 'while True:\n    print("#", led)\n').join()).toMatch(/differ/);
    expect(check("while True:\n    print('Merhaba')  # selam\n", "while True:\n    print('Hello')\n")).toEqual([]);
  });
  it('wants the program of an own chip with comments in both languages', () => {
    const { lesson } = lessons.find((l) => l.lesson.id === 'own-dice-chip')!;
    const check = (chips: Lesson['chips']) => validateLesson({ ...lesson, ...(chips ? { chips } : {}) }, itemsOf(lesson)).join();
    const { chips, ...without } = lesson;
    expect(check({ dice: chips!.dice!.replace('% 6 + 1', '% 6 + 2') })).toMatch(/the chip "dice" needs the same program/);
    expect(check({ ...chips, other: 'x' })).toMatch(/the chip "other"/);
    expect(validateLesson(without, itemsOf(lesson)).join()).toMatch(/the chip "dice"/);
    expect([lessonChips(lesson, 'tr')!.dice!.program, lessonChips(lesson, 'en')]).toEqual([chips!.dice, lesson.project.chips]);
  });
  it('has the program of a further board in both languages', () => {
    const { lesson } = lessons.find((l) => l.lesson.id === 'boat-by-radio')!;
    const boat = (lang: 'tr' | 'en') => lessonProject(lesson, lang).items.find((i) => i.uid === 'boat')!.code;
    expect([boat('tr'), boat('en')]).toEqual([expect.stringContaining('// sol çark'), expect.stringContaining('// left wheel')]);
    const check = (others: Lesson['others']) => validateLesson({ ...lesson, others: others! }, itemsOf(lesson)).join();
    expect(check({ boat: lesson.others!.boat!.replace('500', '5000') })).toMatch(/the programs of "boat" in the project and in "others" differ/);
    expect(check({ ...lesson.others, motor: 'x' })).toMatch(/"others" has a program for "motor"/);
  });
  it('needs a program only where there is a board', () => {
    const lesson = lessons.find((l) => l.lesson.id === 'first-light')!.lesson;
    const { code: _, ...without } = lesson;
    expect(validateLesson(without, items)).toEqual(['first-light: has a board and needs a program for it']);
    expect(lessons.find((l) => l.lesson.id === 'battery-light')!.lesson.code).toBeUndefined();
  });
  it('knows the topics and levels a lesson may name, and what a day is', () => {
    const lesson = lessons.find((l) => l.lesson.id === 'first-light')!.lesson;
    expect(validateLesson({ ...lesson, topic: 'light', level: 'first', added: '2027-02-28' }, items)).toEqual([]);
    expect(validateLesson({ ...lesson, topic: 'cooking' as 'light', level: 'hard' as 'first', added: '2027-02-30' }, items)).toEqual([
      'first-light: has the unknown topic "cooking"',
      'first-light: has the unknown level "hard"',
      'first-light: was added on "2027-02-30", which is no day like 2027-01-15',
    ]);
    expect(validateLesson({ ...lesson, added: 'yesterday' }, items)).toHaveLength(1);
    expect(validateLesson({ ...lesson, view: 'blocks' }, items)).toEqual([]);
    expect(validateLesson({ ...lesson, view: 'text' as 'blocks' }, items)).toEqual(['first-light: has the unknown view "text"']);
  });
  it('has its own place in the list', () => expect(new Set(lessons.map((l) => l.lesson.order)).size).toBe(lessons.length));
});

describe('circuits without a program do what their lesson says', () => {
  const start = (id: string) => {
    const bench = new Bench(lessons.find((l) => l.lesson.id === id)!.lesson.project, items, new Map());
    const now = () => (bench.look(), bench.look());
    return {
      run: (seconds: number) => bench.run(seconds),
      hold: (hands: Record<string, Hands>) => bench.setHands(new Map(Object.entries(hands))),
      now,
      milliamps: (led: string) => (now().light(led, 'A') ?? 0) * 1000,
      hertz: (uid: string, pin: string, seconds: number) => {
        const [trace, from] = [bench.record([[uid, pin]]), bench.time];
        bench.run(seconds);
        return waveOf(trace, (i) => trace.volts(0, i), from, bench.time)?.hertz;
      },
    };
  };
  const pressed: Hands = { closed: [0] };

  it('battery-light: 12 mA while the button is held', () => {
    const c = start('battery-light');
    expect(c.milliamps('led')).toBe(0);
    c.hold({ b1: pressed });
    c.run(0.01);
    expect(c.milliamps('led')).toBeCloseTo(12.3, 0);
  });
  it('fading-light: about five seconds until it is dark', () => {
    const c = start('fading-light');
    c.hold({ b1: pressed });
    c.run(1e-4);
    expect(c.now().amps('b1', '1') * 1000).toBeLessThan(27.3);
    c.run(1);
    expect(c.milliamps('led')).toBeGreaterThan(3);
    c.hold({});
    c.run(2);
    expect(c.milliamps('led')).toBeGreaterThan(0.4);
    c.run(3);
    expect(c.milliamps('led')).toBeLessThan(0.1);
  });
  it('dark-light: on in the dark, weak in a dim room, off in the light', () => {
    const c = start('dark-light');
    const at = (turned: number) => (c.hold({ ldr: { turned } }), c.run(0.01), c.milliamps('led'));
    expect(at(0)).toBeGreaterThan(5);
    // 10 lux is the second of its six steps.
    expect(at(0.2)).toBeGreaterThan(0.1);
    expect(at(0.2)).toBeLessThan(1);
    expect(at(0.4)).toBeLessThan(0.001);
    expect(at(1)).toBeLessThan(0.001);
  });
  it('stairs-light: 5 seconds after a touch', () => {
    const c = start('stairs-light');
    c.run(1);
    expect(c.milliamps('led')).toBeLessThan(0.01);
    c.hold({ b1: pressed });
    c.run(0.1);
    c.hold({});
    c.run(4.7);
    expect(c.milliamps('led')).toBeGreaterThan(5);
    c.run(0.7);
    expect(c.milliamps('led')).toBeLessThan(0.01);
  });
  it('police-lights: from less than once to close to 50 times a second, one at a time', () => {
    const c = start('police-lights');
    c.hold({ pot: { turned: 1 } });
    expect(c.hertz('ic', 'OUT', 6)).toBeCloseTo(0.7, 1);
    for (let i = 0; i < 8; i++) {
      c.run(0.2);
      expect([c.milliamps('red'), c.milliamps('blue')].filter((x) => x > 1)).toHaveLength(1);
    }
    c.hold({ pot: { turned: 0 } });
    expect(c.hertz('ic', 'OUT', 0.5)).toBeGreaterThan(40);
    expect(c.hertz('ic', 'OUT', 0.5)).toBeLessThan(50);
  });
  it('walking-light: six lights in order, one at a time', () => {
    const c = start('walking-light');
    const seen: number[] = [];
    for (let i = 0; i < 400 && seen.length < 13; i++) {
      c.run(0.01);
      const on = [1, 2, 3, 4, 5, 6].filter((n) => c.milliamps(`led${n}`) > 1);
      expect(on.length).toBeLessThan(2);
      if (on.length && on[0] !== seen.at(-1)) seen.push(on[0]!);
    }
    expect(seen).toHaveLength(13);
    for (let i = 1; i < seen.length; i++) expect(seen[i]).toBe((seen[i - 1]! % 6) + 1);
  });
  it('both-ways: about 4 V one way or the other, nothing with both buttons', () => {
    const c = start('both-ways');
    const turn = (hands: Record<string, Hands>) => (c.hold(hands), c.run(1), c.now(), c.run(0.01), c.now().amps('motor', 'M1') * 1000);
    expect(turn({})).toBeCloseTo(0, 3);
    expect(turn({ b1: pressed })).toBeCloseTo(-110, -1);
    expect(turn({ b2: pressed })).toBeCloseTo(110, -1);
    expect(turn({ b1: pressed, b2: pressed })).toBeCloseTo(0, 3);
  });
});

describe('every kit', () => {
  const kits = readdirSync(join(root, 'content/kits')).map((file) => ({ file, kit: read<Kit>(join(root, 'content/kits', file)) }));
  for (const { file, kit } of kits) {
    it(`${kit.id} names lessons that exist, all for one board`, () => {
      expect(file).toBe(`${kit.id}.json`);
      expect(validateKit(kit, lessons.map((l) => l.lesson), items)).toEqual([]);
    });
  }
});
