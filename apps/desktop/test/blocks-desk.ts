import type { Item } from '@coff/catalog';
import { Bench, fitPart, type Hands, type Picture } from '@coff/project';
import { boardOf, build as compile, Rig, type Controller, type Language } from '@coff/sketch';
import { readdirSync, readFileSync } from 'node:fs';
import { build, load as read, made } from '../../../packages/project/test/desk.ts';
import { pinsOf, slotsIn, slotsOf } from '../src/code/blocks.ts';
import type { Block, Kind, Place } from '../src/code/types.ts';

/** A desk for a block: its parts beside a board, with the wires, resistors and batteries that their guides ask for. */

export const UNO = 'arduino/uno-r3';
export const ESP32 = 'doit/esp32-devkit-v1';
export const PICO = 'raspberry-pi/pico';

const folder = new URL('../../../content/blocks/', import.meta.url);
export const blocks: Block[] = readdirSync(folder).map((f) => JSON.parse(readFileSync(new URL(f, folder), 'utf8')) as Block);
export const blockOf = (id: string): Block => blocks.find((b) => b.id === id)!;

type Parts = Parameters<typeof build>[0];
export interface Wired {
  parts: Parts;
  wires: string[];
}

/** Each file is read once: what is known about a board is kept with it. */
const load = (id: string): Item => {
  if (!made.has(id)) made.set(id, read(id));
  return made.get(id)!;
};
const desk = (parts: Parts, wires: string[]) => {
  for (const p of Object.values(parts)) load(typeof p === 'string' ? p : p[0]);
  return build(parts, wires);
};

/** The first part that a kind names is the usual one. */
const idOf = (kind: Kind): string => kind.ids![0]!;

const ohms = (n: number): [string, Record<string, number>] => ['generic/resistor', { ohms: n }];

/** Parts with legs that do not say what they are for. `at`: the pin of the board. */
const LEGS: Record<string, (uid: string, at: string, rails: { low: string; high: string; five: string }) => Wired> = {
  'generic/led-5mm': (u, at, r) => ({ parts: { [`${u}r`]: ohms(330) }, wires: [`u:${at} ${u}r:1`, `${u}r:2 ${u}:A`, `${u}:K u:${r.low}`] }),
  'generic/push-button-6mm': (u, at, r) => ({ parts: {}, wires: [`u:${at} ${u}:1`, `${u}:3 u:${r.low}`] }),
  'generic/reed-switch': (u, at, r) => ({ parts: {}, wires: [`u:${at} ${u}:1`, `${u}:2 u:${r.low}`] }),
  'generic/potentiometer': (u, at, r) => ({ parts: {}, wires: [`u:${r.high} ${u}:3`, `${u}:2 u:${at}`, `${u}:1 u:${r.low}`] }),
  'generic/ldr-5mm': (u, at, r) => ({ parts: { [`${u}r`]: ohms(10_000) }, wires: [`u:${r.high} ${u}:1`, `${u}:2 u:${at}`, `${u}:2 ${u}r:1`, `${u}r:2 u:${r.low}`] }),
  // The pin of a board is too weak for the coil: a transistor switches it, a diode takes its kick.
  'generic/buzzer-passive': (u, at, r) => ({
    parts: { [`${u}q`]: 'diotec/2n2222a', [`${u}r`]: ohms(1000), [`${u}d`]: 'vishay/1n4148' },
    wires: [`u:${at} ${u}r:1`, `${u}r:2 ${u}q:B`, `${u}q:E u:${r.low}`, `${u}q:C ${u}:-`, `${u}:+ u:${r.five}`, `${u}d:A ${u}:-`, `${u}d:K ${u}:+`],
  }),
  'generic/buzzer-active': (u, at, r) => ({ parts: { [`${u}q`]: 'diotec/2n2222a', [`${u}r`]: ohms(1000) }, wires: [`u:${at} ${u}r:1`, `${u}r:2 ${u}q:B`, `${u}q:E u:${r.low}`, `${u}q:C ${u}:-`, `${u}:+ u:${r.five}`] }),
};

/** What else hangs on a part: motors, batteries, pins that must not stay open. `s`: supply for the signals of the board. */
const MORE: Record<string, (uid: string, r: { low: string; high: string; five: string }) => Wired> = {
  'analog-devices/ds18b20': (u, r) => ({ parts: { [`${u}r`]: ohms(4700) }, wires: [`${u}r:1 ${u}:DQ`, `${u}r:2 u:${r.high}`] }),
  'aosong/dht22': (u, r) => ({ parts: { [`${u}r`]: ohms(10_000) }, wires: [`${u}r:1 ${u}:DATA`, `${u}r:2 u:${r.high}`] }),
  'generic/lcd1602-parallel': (u, r) => ({ parts: { [`${u}l`]: ohms(220) }, wires: [`${u}:V0 u:${r.low}`, `${u}:RW u:${r.low}`, `u:${r.five} ${u}l:1`, `${u}l:2 ${u}:A`, `${u}:K u:${r.low}`] }),
  'generic/l298n-module': (u, r) => ({
    parts: { [`${u}b`]: 'generic/battery-aa-4', [`${u}m`]: 'generic/dc-motor-130', [`${u}n`]: 'generic/dc-motor-130' },
    wires: [`${u}b:+ ${u}:12V`, `${u}b:- ${u}:GND`, `${u}:GND u:${r.low}`, `${u}:OUT1 ${u}m:M1`, `${u}:OUT2 ${u}m:M2`, `${u}:OUT3 ${u}n:M1`, `${u}:OUT4 ${u}n:M2`],
  }),
  'adafruit/tb6612-breakout': (u, r) => ({
    parts: { [`${u}b`]: 'generic/battery-aa-4', [`${u}m`]: 'generic/dc-motor-130' },
    wires: [`${u}b:+ ${u}:VM`, `${u}b:- ${u}:GND`, `${u}:GND u:${r.low}`, `${u}:VCC u:${r.high}`, `${u}:AO1 ${u}m:M1`, `${u}:AO2 ${u}m:M2`],
  }),
  'adafruit/drv8833-breakout': (u, r) => ({
    parts: { [`${u}b`]: 'generic/battery-aa-4', [`${u}m`]: 'generic/dc-motor-130' },
    wires: [`${u}b:+ ${u}:VMOTOR`, `${u}b:- ${u}:GND`, `${u}:GND u:${r.low}`, `${u}:SLP u:${r.high}`, `${u}:AOUT1 ${u}m:M1`, `${u}:AOUT2 ${u}m:M2`],
  }),
  'generic/uln2003-stepper-driver': (u, r) => ({
    parts: { [`${u}m`]: 'generic/stepper-28byj-48' },
    wires: [`u:${r.five} ${u}:VIN`, `u:${r.low} ${u}:GND`, ...['A', 'B', 'C', 'D', '+'].map((p) => `${u}:${p} ${u}m:${p}`)],
  }),
  'pololu/a4988-carrier': (u, r) => ({
    parts: { [`${u}b`]: 'generic/battery-9v', [`${u}c`]: 'generic/battery-9v', [`${u}m`]: 'stepperonline/17hs13-0404s1' },
    wires: [`${u}b:+ ${u}:VMOT`, `${u}b:- ${u}c:+`, `${u}c:- ${u}:GND1`, `u:${r.low} ${u}:GND2`, `u:${r.high} ${u}:VDD`, `${u}:1A ${u}m:A+`, `${u}:1B ${u}m:A-`, `${u}:2A ${u}m:B+`, `${u}:2B ${u}m:B-`, `${u}:RST ${u}:SLP`],
  }),
  'generic/relay-module-5v-1': (u, r) => ({ parts: {}, wires: [`u:${r.five} ${u}:DC+`, `u:${r.low} ${u}:DC-`] }),
  'generic/irf520-module': (u, r) => ({
    parts: { [`${u}b`]: 'generic/battery-aa-4', [`${u}m`]: 'generic/dc-motor-130' },
    wires: [`u:${r.low} ${u}:GND1`, `${u}b:+ ${u}:VIN`, `${u}b:- ${u}:GND2`, `${u}:V+ ${u}m:M1`, `${u}:V- ${u}m:M2`],
  }),
  'adafruit/pca9685-servo-driver': (u, r) => ({ parts: { [`${u}s`]: 'towerpro/sg90' }, wires: [`u:${r.high} ${u}:VCC`, `u:${r.five} ${u}:VSERVO`, `u:${r.low} ${u}:GND`, `${u}:PWM0 ${u}s:Signal`, `u:${r.five} ${u}s:VCC`, `u:${r.low} ${u}s:GND`] }),
  'texas-instruments/sn74hc595n': (u, r) => ({
    parts: Object.fromEntries([...'ABCDEFGH'].flatMap((q) => [[`${u}l${q}`, 'generic/led-5mm'], [`${u}r${q}`, ohms(330)]])),
    wires: [`u:${r.high} ${u}:VCC`, `u:${r.low} ${u}:GND`, `u:${r.high} ${u}:SRCLR`, `u:${r.low} ${u}:OE`, ...[...'ABCDEFGH'].flatMap((q) => [`${u}:Q${q} ${u}r${q}:1`, `${u}r${q}:2 ${u}l${q}:A`, `${u}l${q}:K u:${r.low}`])],
  }),
  'kingbright/sc56-11': (u, r) => ({ parts: {}, wires: [`${u}:K1 u:${r.low}`] }),
  'generic/led-rgb-5mm': (u, r) => ({ parts: {}, wires: [`${u}:K u:${r.low}`] }),
  // The resistor of the module is in the way of the current that is measured: a small motor behind it.
  'adafruit/ina219-breakout': (u, r) => ({ parts: { [`${u}l`]: ohms(100) }, wires: [`u:${r.high} ${u}:VCC`, `u:${r.low} ${u}:GND`, `u:${r.high} ${u}:VIN+`, `${u}:VIN- ${u}l:1`, `${u}l:2 u:${r.low}`] }),
};
/** Between a pin of these parts and the board stands a resistor. */
const SHY: Record<string, number> = { 'kingbright/sc56-11': 330, 'generic/led-rgb-5mm': 330 };
/** An echo of 5 V is too much for a board with 3.3 V. */
const LOUD = new Set(['generic/hc-sr04:Echo']);

/** The parts of a block, wired to the pins that it would take beside this program. */
export function wireUp(block: Block, boardId: string, language: Language, code = ''): Wired {
  const board = load(boardId);
  const chip = boardOf(board)!;
  const pin = (kind: string, volts?: number) => board.pins.find((p) => p.kind === kind && (volts === undefined || p.volts === volts))?.id;
  const logic = board.limits.logicVolts?.value ?? 5;
  const rails = { low: pin('ground')!, high: pin('rail', logic)!, five: pin('rail', 5) ?? board.pins.find((p) => p.volts === 5)!.id };
  const parts: Parts = { u: boardId };
  const wires: string[] = [];
  const add = (more: Wired) => (Object.assign(parts, more.parts), wires.push(...more.wires));

  // Several slots with the same words mean several parts.
  const slots = slotsIn(block, language);
  const seen = new Map<string, number>();
  const uids = slots.map((s) => {
    const kind = s.on ?? block.parts;
    if (!s.part || !kind) return undefined;
    const key = JSON.stringify([kind, s.part]);
    const nth = seen.get(key) ?? 0;
    seen.set(key, nth + 1);
    const uid = `${idOf(kind).replace(/\W/g, '')}${Object.values(kind.props ?? {}).join('')}${nth || ''}`;
    parts[uid] = kind.props ? [idOf(kind), kind.props] : idOf(kind);
    return uid;
  });
  if (block.parts && !uids.length) parts['part'] = idOf(block.parts);
  const theirs = Object.keys(parts).filter((uid) => uid !== 'u');

  const loose = desk(parts, []);
  const chosen = slotsOf(block, place(loose, language, code)).map((s) => s.choices[0]!);
  for (const [i, s] of slots.entries()) {
    const at = chosen[i]!;
    const uid = uids[i];
    if (!uid) {
      if (s.can === 'analog') {
        parts['knob'] = 'generic/potentiometer';
        add(LEGS['generic/potentiometer']!('knob', at, rails));
      }
      continue;
    }
    const item = load(typeof parts[uid] === 'string' ? parts[uid] : parts[uid]![0]);
    const legs = LEGS[item.id];
    const [leg] = pinsOf(item, s.part!);
    if (!leg) throw new Error(`${block.id}: ${item.id} has no pin ${s.part}`);
    if (legs) add(legs(uid, at, rails));
    else if (SHY[item.id]) add({ parts: { [`${uid}r${leg.id}`]: ohms(SHY[item.id]!) }, wires: [`u:${at} ${uid}r${leg.id}:1`, `${uid}r${leg.id}:2 ${uid}:${leg.id}`] });
    else if (logic < 5 && LOUD.has(`${item.id}:${leg.id}`)) add({ parts: { [`${uid}r1`]: ohms(1000), [`${uid}r2`]: ohms(2000) }, wires: [`${uid}:${leg.id} ${uid}r1:1`, `${uid}r1:2 u:${at}`, `u:${at} ${uid}r2:1`, `${uid}r2:2 u:${rails.low}`] });
    else add({ parts: {}, wires: [`u:${at} ${uid}:${leg.id}`] });
  }
  for (const uid of theirs) {
    const id = typeof parts[uid] === 'string' ? parts[uid] : parts[uid]![0];
    const item = load(id);
    const more = MORE[id]?.(uid, rails);
    if (more) add(more);
    const feeds = new Set(item.pins.filter((p) => p.kind === 'supply' || p.kind === 'ground').map((p) => p.id));
    if (!LEGS[id] && !more?.wires.some((w) => w.split(' ').some((end) => end.startsWith(`${uid}:`) && feeds.has(end.slice(uid.length + 1))))) for (const [a, b] of fitPart(item, board).wiring) if (feeds.has(a)) wires.push(`u:${b} ${uid}:${a}`);
    // The lines of SPI are always the same on a board.
    const { sck, mosi, miso } = chip.chip.lines;
    for (const [job, n] of [['SPI SCK', sck], ['SPI MOSI', mosi], ['SPI MISO', miso]] as const) {
      const p = item.pins.find((x) => x.functions?.includes(job)) ?? (block.slots?.length === slots.length ? undefined : item.pins.find((x) => x.id === { 'SPI SCK': 'CLK', 'SPI MOSI': 'DIN' }[job as string]));
      if (p && n !== undefined && !wires.some((w) => w.endsWith(` ${uid}:${p.id}`))) wires.push(`u:${chip.ids.get(n)![0]} ${uid}:${p.id}`);
    }
  }
  return { parts, wires };
}

export function place({ project, items }: ReturnType<typeof build>, language: Language, code = ''): Place {
  const board = project.items.find((p) => p.uid === 'u')!;
  return { project, items, board: { ...board, code }, item: items.get(board.item) as Item, language };
}

export const placeOf = ({ parts, wires }: Wired, language: Language, code = ''): Place => place(desk(parts, wires), language, code);

/** The program at work on that desk. */
export class Play {
  readonly rig: Rig;
  private hands = new Map<string, Hands>();
  constructor(wired: Wired, code: string, language: Language) {
    const { project, items } = desk(wired.parts, wired.wires);
    const built = compile(code, items.get(wired.parts['u'] as string)!, language);
    if (built.problem) throw new Error(`${built.problem.line}: ${built.problem.text.en}`);
    this.rig = new Rig(new Bench(project, items), new Map([['u', built.program]]));
  }
  run(seconds: number): this {
    for (let t = 0; t < seconds - 1e-9; t += 0.1) {
      this.rig.run(Math.min(0.1, seconds - t));
      if (this.board.problem) throw new Error(`${this.board.problem.line}: ${this.board.problem.text.en}\n${this.text}`);
    }
    return this;
  }
  hold(uid: string, hands: Hands): this {
    this.hands = new Map(this.hands).set(uid, { ...this.hands.get(uid), ...hands });
    this.rig.bench.setHands(this.hands);
    return this;
  }
  sense(uid: string, values: Record<string, number>): this {
    return this.hold(uid, { sense: { ...this.hands.get(uid)?.sense, ...values } });
  }
  get board(): Controller {
    return this.rig.controllers[0]!;
  }
  get text(): string {
    return this.board.text.replace(/\r/g, '').trimEnd();
  }
  get notes(): string[] {
    return [...this.board.notes.values()].map((n) => n.text.en);
  }
  picture(uid: string): Picture | undefined {
    return this.rig.wiring.picture(uid);
  }
  /** How many dots of a display shine. */
  dots(uid: string): number {
    const p = this.picture(uid);
    let n = 0;
    if (p) for (let i = 0; i < p.pixels.length; i += 4) if (p.pixels[i + 3]! > 40 && p.pixels[i]! + p.pixels[i + 1]! + p.pixels[i + 2]! > 60) n++;
    return n;
  }
  /** Milliamperes through a light, the mean of a moment. */
  lit(uid: string, leg = 'A', seconds = 0.02): number {
    this.rig.bench.look();
    return (this.run(seconds).rig.bench.look().light(uid, leg) ?? 0) * 1000;
  }
  turn(uid: string): number {
    return this.rig.bench.turn(uid)?.turn ?? 0;
  }
  perMinute(uid: string): number {
    return this.rig.bench.turn(uid)?.perMinute ?? 0;
  }
}
