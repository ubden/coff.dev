import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { Item } from '@coff/catalog';
import type { Drive, End, Items, Placed, Project, WireColor } from '@coff/project';

const root = resolve(import.meta.dirname, '../../..');
const read = (path: string): unknown => JSON.parse(readFileSync(path, 'utf8'));

const all = new Map<string, Item>();
for (const [folder, file] of [['boards', 'board.json'], ['parts', 'part.json']] as const)
  for (const maker of readdirSync(join(root, folder), { withFileTypes: true }))
    if (maker.isDirectory())
      for (const name of readdirSync(join(root, folder, maker.name))) {
        const item = read(join(root, folder, maker.name, name, file)) as Item;
        all.set(item.id, item);
      }
export const items: Items = all;

/** The circuits of all lessons with a robot. */
export const LESSONS = new Map<string, Project>();
for (const file of readdirSync(join(root, 'content/lessons'))) {
  const text = readFileSync(join(root, 'content/lessons', file), 'utf8');
  const { project } = JSON.parse(text) as { project?: Project };
  if (file.startsWith('robot-') && project?.drive) LESSONS.set(file.replace('.json', ''), project);
}

const UNO = 'arduino/uno-r3';
const DRIVER = 'generic/l298n-module';
const MOTOR = 'dfrobot/fit0016-gearmotor';
const SERVO = 'towerpro/sg90';
const SMALL = 'generic/uln2003-stepper-driver';
const CELLS = 'generic/battery-aa-4';
type Wire = `${string}:${string} ${string}:${string} ${WireColor}`;
const made = (name: string, parts: [uid: string, item: string, x: number, y: number][], wires: Wire[], drive: Drive): Project => ({
  format: 1,
  name,
  items: parts.map(([uid, item, x, y]): Placed => ({ uid, item, at: [x, y], rot: 0 })),
  wires: wires.map((w, i) => {
    const [from, to, color] = w.split(' ') as [string, string, WireColor];
    return { id: `w${i}`, from: from.split(':') as unknown as End, to: to.split(':') as unknown as End, color };
  }),
  drive,
});
const power: Wire[] = ['b:+ h:12V red', 'b:- h:GND black', 'h:GND u:GND1 black', 'h:5V u:5V red'];
const servo = (uid: string, pin: string): Wire[] => [`${uid}:Signal u:${pin} orange`, `${uid}:VCC h:5V red`, `${uid}:GND h:GND black`] as Wire[];
const drives = (uid: string, a: string, b: string): Wire[] => [`${uid}:M1 h:${a} white`, `${uid}:M2 h:${b} blue`] as Wire[];

/** Bodies that no lesson has, and more parts on those that one has. */
export const OTHERS = new Map<string, Project>([
  made('car', [['m', MOTOR, 0, 0], ['s', SERVO, 90, 0], ['e', 'generic/hc-sr04', 150, 0], ['h', DRIVER, 200, 150], ['u', UNO, 0, 150], ['b', CELLS, 100, 150]], [...power, ...drives('m', 'OUT1', 'OUT2'), ...servo('s', 'D9'), 'h:IN1 u:D5 green', 'h:IN2 u:D6 yellow', 'e:VCC u:3V3 red', 'e:Trig u:D11 blue', 'e:Echo u:D12 purple', 'e:GND u:GND2 black'], { place: 'track', build: 'car' }),
  made('mecanum', [['a', MOTOR, 0, 0], ['c', MOTOR, 0, 60], ['d', MOTOR, 200, 0], ['e', MOTOR, 200, 60], ['h', DRIVER, 200, 150], ['g', DRIVER, 260, 150], ['u', UNO, 0, 150], ['b', CELLS, 100, 150]], [...power, ...drives('a', 'OUT1', 'OUT2'), ...drives('c', 'OUT3', 'OUT4'), 'd:M1 g:OUT1 white', 'd:M2 g:OUT2 blue', 'e:M1 g:OUT3 white', 'e:M2 g:OUT4 blue', 'g:12V h:12V red', 'g:GND h:GND black', 'h:IN1 u:D2 green', 'h:IN2 u:D3 green', 'h:IN3 u:D4 yellow', 'h:IN4 u:D5 yellow', 'g:IN1 u:D6 orange', 'g:IN2 u:D7 orange', 'g:IN3 u:D8 purple', 'g:IN4 u:D9 purple'], { place: 'garden', build: 'mecanum' }),
  made('plotter', [['x', 'generic/stepper-28byj-48', 0, 0], ['y', 'generic/stepper-28byj-48', 70, 0], ['p', SERVO, 150, 0], ['i', SMALL, 220, 0], ['k', SMALL, 260, 0], ['h', DRIVER, 200, 150], ['u', UNO, 0, 150], ['b', CELLS, 100, 150]], [...power, ...servo('p', 'D10'), ...(['A', 'B', 'C', 'D', '+'] as const).flatMap((pin, i): Wire[] => [`x:${pin} i:${pin} ${(['blue', 'purple', 'yellow', 'orange', 'red'] as const)[i]!}`, `y:${pin} k:${pin} ${(['blue', 'purple', 'yellow', 'orange', 'red'] as const)[i]!}`]), 'i:IN1 u:D2 green', 'i:IN2 u:D3 green', 'k:IN1 u:D6 yellow', 'k:IN2 u:D7 yellow', 'i:VIN h:5V red', 'i:GND h:GND black', 'k:VIN i:VIN red', 'k:GND i:GND black'], { place: 'paper', build: 'plotter' }),
  made('drone', [['a', 'generic/coreless-motor-8520', 0, 0], ['c', 'generic/coreless-motor-8520', 0, 90], ['d', 'generic/coreless-motor-8520', 90, 0], ['e', 'generic/coreless-motor-8520', 90, 90], ['g', 'generic/gy-521', 40, 40], ['s', 'pololu/vl53l0x-carrier', 40, 80], ['u', 'espressif/esp32-devkitc-v4', 0, 200], ['b', 'generic/battery-holder-18650', 100, 200]], ['b:+ u:5V red', 'b:- u:GND1 black', 'g:VCC u:3V3 red', 'g:GND u:GND2 black', 'g:SDA u:GPIO21 blue', 'g:SCL u:GPIO22 yellow', 's:VIN u:3V3 red', 's:GND u:GND3 black', 's:SDA u:GPIO21 blue', 's:SCL u:GPIO22 yellow', 'a:+ b:+ red', 'c:+ b:+ red', 'd:+ b:+ red', 'e:+ b:+ red', 'a:- u:GPIO25 black', 'c:- u:GPIO26 black', 'd:- u:GPIO27 black', 'e:- u:GPIO14 black'], { place: 'sky' }),
  made('sun', [['p', SERVO, 0, 0], ['q', SERVO, 60, 0], ['a', 'generic/ldr-5mm', 120, 0], ['c', 'generic/ldr-5mm', 140, 0], ['d', 'generic/ldr-5mm', 120, 40], ['e', 'generic/ldr-5mm', 140, 40], ['k', 'voltaic/p123-solar-panel', 200, 0], ['h', DRIVER, 200, 150], ['u', UNO, 0, 150], ['b', CELLS, 100, 150]], [...power, ...servo('p', 'D9'), ...servo('q', 'D10'), ...(['a', 'c', 'd', 'e'] as const).flatMap((uid, i): Wire[] => [`${uid}:1 u:5V red`, `${uid}:2 u:A${i} yellow`]), 'k:+ h:12V red', 'k:- h:GND black'], { place: 'sun' }),
  made('radar', [['p', SERVO, 0, 0], ['e', 'generic/hc-sr04', 60, 0], ['h', DRIVER, 200, 150], ['u', UNO, 0, 150], ['b', CELLS, 100, 150]], [...power, ...servo('p', 'D9'), 'e:VCC u:5V red', 'e:Trig u:D11 blue', 'e:Echo u:D12 purple', 'e:GND u:GND2 black'], { place: 'around' }),
  made('pen', [['l', MOTOR, 0, 0], ['r', MOTOR, 200, 0], ['p', SERVO, 100, 0], ['h', DRIVER, 200, 150], ['u', UNO, 0, 150], ['b', CELLS, 100, 150]], [...power, ...drives('l', 'OUT1', 'OUT2'), ...drives('r', 'OUT3', 'OUT4'), ...servo('p', 'D10'), 'h:IN1 u:D5 green', 'h:IN2 u:D6 green'], { place: 'room' }),
  made('fan', [['l', MOTOR, 0, 0], ['r', MOTOR, 200, 0], ['f', 'generic/dc-motor-130', 100, 0], ['e', 'generic/hc-sr04', 100, 60], ['n', SERVO, 150, 60], ['h', DRIVER, 200, 150], ['u', UNO, 0, 150], ['b', CELLS, 100, 150]], [...power, ...drives('l', 'OUT1', 'OUT2'), ...drives('r', 'OUT3', 'OUT4'), ...servo('n', 'D10'), 'f:M1 h:12V red', 'f:M2 u:D3 black', 'e:VCC u:5V red', 'e:Trig u:D11 blue', 'e:Echo u:D12 purple', 'e:GND u:GND2 black'], { place: 'fire' }),
].map((p) => [p.name, p]));
