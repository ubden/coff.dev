import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { limitOf, type Item } from '@coff/catalog';
import { Bench, chipItem, type Lesson, type Project } from '@coff/project';
import { build, Rig, runsLinux } from '@coff/sketch';
import { describe, expect, it } from 'vitest';
import { planSwap } from '../src/swap.ts';

const root = resolve(import.meta.dirname, '../../..');
const items = new Map<string, Item>();
const load = (id: string): Item => {
  if (!items.has(id)) items.set(id, JSON.parse(readFileSync([`boards/${id}/board.json`, `parts/${id}/part.json`].map((f) => resolve(root, f)).find(existsSync)!, 'utf8')) as Item);
  return items.get(id)!;
};
const RESISTOR = load('generic/resistor');
const ESP32 = load('espressif/esp32-devkitc-v4');
const lessons = readdirSync(resolve(root, 'content/lessons')).flatMap((file) => {
  const lesson = JSON.parse(readFileSync(resolve(root, 'content/lessons', file), 'utf8')) as Lesson;
  // Chips that a lesson describes itself are in no catalogue.
  for (const [name, chip] of Object.entries(lesson.project.chips ?? {})) items.set(`own/${name}`, chipItem(name, chip).item!);
  for (const { item } of lesson.project.items) load(item);
  const board = lesson.project.items.find((i) => load(i.item).kind === 'board');
  if (!board || !lesson.code) return [];
  const project: Project = { ...lesson.project, items: lesson.project.items.map((i) => (i === board ? { ...i, code: lesson.code!.en, ...(lesson.files && { files: lesson.files.en }), ...(lesson.language && { language: lesson.language }) } : i)) };
  return [{ id: lesson.id, uid: board.uid, project, board: board.item }];
});

/** What a person is told for these lessons, and rightly so: pins that are worked out from other numbers or stand in a list, a blue LED at 3.3 V, a display that pulls a line up to 5 V, a joystick that gives 5 V, a second board that talks with 5 V, registers of another chip. */
const TOLD: Record<string, { left?: number[]; fresh?: string[]; problem?: string }> = {
  'binary-counter': { left: [5, 11], fresh: ['led-dim'] },
  'guitar-string-made-of-chance': { left: [1], problem: 'I2S.h' },
  'two-claps-not-a-word': { left: [1], problem: 'PDM.h' },
  'breathing-light': { fresh: ['led-dim'] },
  'lcd-uptime': { fresh: ['bus-volts'] },
  'alarm-clock': { fresh: ['too-many-volts', 'bus-volts'] },
  'bike-speedometer': { fresh: ['bus-volts'] },
  'calm-night-light': { fresh: ['led-dim'] },
  'colour-menu': { fresh: ['bus-volts', 'led-dim'] },
  'foggy-window': { fresh: ['led-dim'] },
  'joystick-drawing': { fresh: ['too-many-volts', 'too-many-volts', 'too-many-volts'] },
  'pocket-calculator': { fresh: ['bus-volts'] },
  'remote-dimmer': { fresh: ['led-dim'] },
  'resistor-tester': { fresh: ['bus-volts'] },
  'two-tempos': { fresh: ['led-dim'] },
  'board-that-never-loses': { fresh: ['bus-volts'] },
  'machine-of-luck': { fresh: ['bus-volts'] },
  'times-table-trainer': { fresh: ['bus-volts'] },
  'water-tank-bar': { fresh: ['bus-volts'] },
  'drum-machine': { fresh: ['too-many-volts'] },
  'emergency-stop': { fresh: ['too-many-volts'] },
  'secret-knock': { fresh: ['too-many-volts'] },
  'floor-finder': { fresh: ['bus-volts', 'bus-volts'] },
  'wind-vane': { fresh: ['bus-volts', 'bus-volts'] },
  'hungry-lamp': { fresh: ['bus-volts', 'bus-volts', 'supply-low'] },
  'little-runner': { fresh: ['too-many-volts', 'too-many-volts', 'too-many-volts', 'too-many-volts'] },
  'score-board': { fresh: ['too-many-volts'] },
  'simon-says': { fresh: ['led-dim'] },
  'find-the-speed': { fresh: ['too-many-volts'] },
  // This ESP32 has no light that takes any colour.
  'bluetooth-terminal': { problem: 'RGB_BUILTIN' },
  // The light is measured in time and not in volts, but the sensor can give any voltage.
  'is-the-old-camera-on-time': { fresh: ['not-analog', 'bus-volts'] },
  // The adapter that came in at VSYS of the Pico comes in at the 5 V pin, where USB is joined too.
  'mushrooms-need-air': { fresh: ['own-supply'] },
  'thirty-two-snowflakes': { fresh: ['power-peak'] },
  'inside-the-wire-library': { problem: 'TWCR', left: [1, 36] },
  'one-uno-asks-another': { fresh: ['bus-volts'] },
  // The PIO is a part of the chip of the Pico.
  'pico-guitar-tuner': { problem: 'hardware/clocks.h', left: [1, 2] },
  'swap-a-byte': { fresh: ['too-many-volts', 'too-many-volts', 'too-many-volts', 'too-many-volts'] },
  'three-boards-one-line': { fresh: ['bus-volts'] },
  'own-library': { fresh: ['led-dim'] },
  'card-light-show': { fresh: ['led-dim'] },
  'blind-that-feels-a-hand': { fresh: ['too-many-volts'] },
  'board-that-minds-another': { fresh: ['too-many-volts'] },
  'boat-by-radio': { fresh: ['too-many-volts', 'too-many-volts'] },
  'clock-from-bare-chips': { fresh: ['bus-volts'] },
  'coil-winder': { fresh: ['too-many-volts'] },
  'compass-held-crooked': { fresh: ['bus-volts'] },
  'feeder-that-never-feeds-twice': { fresh: ['bus-volts'] },
  'fridge-cold-enough': { fresh: ['bus-volts'] },
  'honest-oven': { fresh: ['bus-volts'] },
  'is-the-baby-crying': { fresh: ['too-many-volts'] },
  'laundry-is-done': { fresh: ['too-many-volts', 'led-dim'] },
  'motor-with-cruise-control': { fresh: ['too-many-volts'] },
  'music-box-with-a-crank': { fresh: ['too-many-volts', 'too-many-volts'] },
  'recipe-without-touching': { fresh: ['bus-volts'] },
  'tin-or-carton': { fresh: ['led-dim'] },
  'toast-is-burning': { fresh: ['too-many-volts', 'too-many-volts'] },
  'which-magnet-wins': { fresh: ['led-dim'] },
  // WiFiNINA asks the radio for the time, and the radio of the Uno R4 opens its network in its own way.
  'clock-from-the-internet': { problem: 'WiFi' },
  'is-the-garage-free': { problem: 'WiFi' },
  // The USB port of this ESP32 is no keyboard. The message names the library that does it by radio.
  'copy-and-paste-buttons': { problem: 'BleKeyboard.h' },
  'a-mouse-made-of-a-joystick': { problem: 'BleMouse.h' },
  'temperatures-into-a-table': { problem: 'BleKeyboard.h' },
  // Lights, buttons and switches that sit on the old board.
  'colour-code-lamp': { left: [3] },
  'colours-it-learned': { left: [6] },
  'homework-cube': { left: [4] },
  'light-with-a-main-switch': { left: [3, 4] },
  'three-kinds-of-white': { left: [4] },
  'letters-are-numbers': { left: [18] },
  'six-lights-three-pins': { left: [20] },
  'conduct-with-four-lights': { left: [32] },
  'word-cards': { left: [6] },
};

/** What a board of 3.3 V says about signals, lines and lights that were made for 5 V. */
const LESS_VOLTS = ['too-many-volts', 'bus-volts', 'led-dim'];
/** Names that only the old board has: the pins of its display, its lights, and the library of its radio. */
const onlyThere = (name: string, from: Item): boolean => {
  const knows = (board: Item) => !build(`int pin = ${name};\nvoid setup() {}\nvoid loop() {}\n`, board).problem;
  return name === 'WiFi' || (knows(from) && !knows(ESP32));
};

/** The micro:bit has a Python of its own, which no other board understands. */
const ownPython = ({ uid, project, board }: (typeof lessons)[number]): boolean => board === 'bbc/microbit-v2' && project.items.some((i) => i.uid === uid && i.language === 'python');

describe('the lessons on an ESP32', () => {
  it('say so when they are written in the Python of the micro:bit', () => {
    const school = lessons.filter(ownPython);
    expect(school.length).toBeGreaterThan(5);
    for (const { id, uid, project } of school) expect([id, planSwap(project, items, uid, ESP32, 'en', RESISTOR).silent]).toEqual([id, 'school']);
  });

  // Machine code belongs to one chip, see below.
  const moved = lessons.filter((l) => l.board !== ESP32.id && !runsLinux(load(l.board)) && !ownPython(l) && !l.project.items.some((i) => i.language === 'assembly'));
  let calm = 0;
  for (const { id, uid, project, board } of moved)
    it(`${id} keeps its circuit and its program`, () => {
      const plan = planSwap(project, items, uid, ESP32, 'en', RESISTOR);
      const [told, from] = [TOLD[id], load(board)];
      const problem = plan.problem?.text.en.split('"')[1];
      const fresh = plan.fresh.filter((f) => f.rule !== 'weak-signal').map((f) => f.rule);
      expect(plan.silent).toBeUndefined();
      // Only the batteries that feed the board do not suit this one: 9 V of the robots, 6 V of four cells, 4.5 V of three and the lithium cell of the drones.
      expect(plan.lost.filter((l) => ![9, 6, 4.5, 3.7].includes(l.volts ?? 0))).toEqual([]);
      if (told) return expect([problem, plan.left.map((l) => l.line), fresh]).toEqual([told.problem, told.left ?? [], told.fresh ?? []]);
      if (problem) expect(onlyThere(problem, from), problem).toBe(true);
      if (fresh.length) expect([limitOf(from, 'logicVolts')?.value, fresh.filter((rule) => !LESS_VOLTS.includes(rule))]).toEqual([5, []]);
      // A line stays as it is where it speaks of something that sits on the old board and not on the desk.
      if (plan.left.length) expect(from.aboard ?? from.leds ?? from.contacts ?? from.internal ?? [], from.id).not.toEqual([]);
      calm += Number(!problem && !fresh.length && !plan.left.length);
    });

  it('mostly move without a word', () => {
    expect(calm / (moved.length - Object.keys(TOLD).length)).toBeGreaterThan(0.75);
  });

  it('blink there as they did before', () => {
    const { uid, project } = lessons.find((l) => l.id === 'first-light')!;
    const plan = planSwap(project, items, uid, ESP32, 'en', RESISTOR);
    const bench = new Bench(plan.project, items);
    const rig = new Rig(bench);
    rig.load(uid, build(plan.project.items.find((i) => i.uid === uid)!.code!, ESP32).program);
    const led = plan.project.items.find((i) => i.item.includes('led'))!.uid;
    const seen = new Set<boolean>();
    for (let i = 0; i < 60; i++) {
      rig.run(0.05);
      seen.add((bench.look().light(led, 'A') ?? 0) > 0);
    }
    expect([...seen].sort()).toEqual([false, true]);
  });
});

describe('the plan', () => {
  it('says when a board cannot run the program at all', () => {
    const python = lessons.find((l) => l.project.items.some((i) => i.language === 'python') && !runsLinux(load(l.board)))!;
    expect(planSwap(python.project, items, python.uid, load('arduino/uno-r3'), 'en', RESISTOR).silent).toBe('python');
    const sketch = lessons.find((l) => l.id === 'first-light')!;
    const plan = planSwap(sketch.project, items, sketch.uid, load('raspberry-pi/5'), 'en', RESISTOR);
    // It cannot run there, and the undo button brings it back.
    expect([plan.silent, plan.project.items.find((i) => i.uid === sketch.uid)!.code]).toEqual(['linux', undefined]);
  });
  it('moves machine code only to a board with the same chip', () => {
    const { uid, project } = lessons.find((l) => l.id === 'two-note-siren')!;
    const code = project.items.find((i) => i.uid === uid)!.code;
    const to = (id: string) => planSwap(project, items, uid, load(id), 'en', RESISTOR);
    const nano = to('arduino/nano');
    expect([nano.silent, nano.problem, nano.project.items.find((i) => i.uid === uid)!.code]).toEqual([undefined, undefined, code]);
    expect([to('espressif/esp32-devkitc-v4').silent, to('arduino/mega-2560-rev3').silent]).toEqual(['chip', 'chip']);
  });
  it('leaves the Python of a micro:bit behind, which has other modules', () => {
    const code = 'from microbit import *\ndisplay.show(Image.HEART)\n';
    const project: Project = { format: 1, name: '', items: [{ uid: 'u', item: 'bbc/microbit-v2', at: [0, 0], rot: 0, code, language: 'python' }], wires: [] };
    load('bbc/microbit-v2');
    const plan = planSwap(project, items, 'u', load('raspberry-pi/pico'), 'en', RESISTOR);
    expect([plan.silent, plan.project.items[0]!.code, plan.project.items[0]!.language]).toEqual(['school', undefined, undefined]);
    // An Arduino program goes on.
    const sketch: Project = { ...project, items: [{ uid: 'u', item: 'bbc/microbit-v2', at: [0, 0], rot: 0, code: 'void setup() {}\nvoid loop() {}\n' }] };
    expect(planSwap(sketch, items, 'u', load('raspberry-pi/pico'), 'en', RESISTOR).silent).toBeUndefined();
  });
  it('keeps the program from one Raspberry Pi to another', () => {
    const code = 'from gpiozero import LED\nLED(17).on()';
    const project: Project = { format: 1, name: '', items: [{ uid: 'u', item: 'raspberry-pi/4-model-b', at: [0, 0], rot: 0, code, language: 'python', files: [{ name: 'lamp.py', text: 'PIN = 17\n' }] }], wires: [] };
    load('raspberry-pi/4-model-b');
    const plan = planSwap(project, items, 'u', load('raspberry-pi/zero-2-w'), 'en', RESISTOR);
    expect([plan.silent, plan.problem, plan.project.items[0]!.code]).toEqual([undefined, undefined, code]);
    expect(plan.project.items[0]!.files).toEqual([{ name: 'lamp.py', text: 'PIN = 17\n' }]);
    const pico = planSwap(project, items, 'u', load('raspberry-pi/pico'), 'en', RESISTOR);
    expect(pico).toMatchObject({ silent: 'linux', project: { items: [{ item: 'raspberry-pi/pico' }] } });
    // No file of the program stays behind where nobody sees it.
    expect(Object.keys(pico.project.items[0]!)).not.toContain('files');
  });
  it('names the part at the other end of a wire', () => {
    const { uid, project } = lessons.find((l) => l.id === 'servo')!;
    const plan = planSwap(project, items, uid, ESP32, 'en', RESISTOR);
    expect(plan.moves.find((m) => m.from === 'D9')!.part!.en).toMatch(/servo/i);
  });
});
