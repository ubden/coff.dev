import { AVR, compile, CORE, Ear, fromBytes, Machine, MACROS, Net, WIDE, type Bus, type Chip, type Library, type World } from '../src/index.ts';

/** A board without a circuit, for what a program only works out and prints. */
export function plain(source: string, { wide = false, ms = 1000, input = '', libraries = {} }: { wide?: boolean; ms?: number; input?: string; libraries?: Record<string, Library> } = {}) {
  const { code, warnings } = compile(source, { sizes: wide ? WIDE : AVR, libraries: { '': CORE, ...libraries }, macros: MACROS, names: { A0: 14, LED_BUILTIN: 13 } });
  let out = '';
  const notes: string[] = [];
  const pins = new Map(Array.from({ length: 20 }, (_, i) => [i, { id: i < 14 ? `D${i}` : `A${i - 14}`, analog: i > 13, pwm: [3, 5, 6, 9, 10, 11].includes(i), touch: false, dac: false, hertz: 490 }]));
  const chip: Chip = { kind: wide ? 'fast' : 'avr', family: wide ? 'esp32' : 'avr', model: wide ? 'esp32' : 'atmega328p', pins, volts: 5, adcBits: 10, adcVolts: 5, lines: { sda: 18, scl: 19, mosi: 11, miso: 12, sck: 13, ss: 10 }, uarts: [] };
  const bus: Bus = { send: () => 2, ask: () => undefined, swap: (_lines, bytes) => Array.from(bytes, () => 255), at: () => [], wired: () => false, listen: (_pin, baud, room) => new Ear(baud, room, () => 0), leave: () => undefined, say: () => undefined };
  const world: World = { uid: 'u', chip, bus, net: new Net(), talks: [], sync: () => undefined, drive: () => undefined, level: () => 0, volts: () => undefined, print: (b) => void (out += b), inbox: Array.from(input, (c) => c.charCodeAt(0)), chance: () => 0.5, note: (key) => void notes.push(key), touched: () => false, restart: () => undefined };
  const machine = new Machine(code, world, chip.kind);
  machine.run(ms * 1000);
  return { out: fromBytes(out).replace(/\r/g, ''), machine, problem: machine.problem, warnings, notes };
}
