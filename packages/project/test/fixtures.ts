import type { Item, Pin, PinKind } from '@coff/catalog';
import type { Items, Placed, Project, Wire } from '../src/index.ts';

const source = { id: 's', title: 'test', url: 'https://example.org', accessed: '2026-12-30' };
const text = { tr: 'x', en: 'x' };

export function item(id: string, over: Partial<Item> & { pins: Pin[]; volts?: Record<string, number> }): Item {
  const { volts, ...rest } = over;
  return {
    format: 1, id, kind: 'part', brand: 'Test', name: id, category: 'sensor', summary: text, size: [20, 10], drawing: [],
    limits: Object.fromEntries(Object.entries(volts ?? {}).map(([k, value]) => [k, { value, source: 's' }])),
    sources: [source], drawingSource: 'test', review: { state: 'draft', date: '2026-12-30' }, ...rest,
  };
}
export const pin = (id: string, kind: PinKind, at: [number, number], more: Partial<Pin> = {}): Pin => ({ id, kind, at, ...more });

const holes = Array.from({ length: 5 }, (_, r) => Array.from({ length: 10 }, (_, c) => pin(`${'abcde'[r]}${c + 1}`, 'passive', [2.54 * (c + 1), 2.54 * (r + 1)], { style: 'contact' }))).flat();

export const catalogue: Items = new Map(
  [
    item('uno', {
      kind: 'board', category: 'board', size: [60, 50], volts: { supplyVoltsMin: 7, supplyVoltsMax: 12, logicVolts: 5, ioVoltsMax: 5.5, inputHighVoltsMin: 3, ioMilliampsSafe: 20, ioMilliampsMax: 40, railMilliampsMax: 400 },
      pins: [pin('5V', 'rail', [1, 1], { volts: 5 }), pin('3V3', 'rail', [1, 4], { volts: 3.3, limits: { railMilliampsMax: { value: 50, source: 's' } } }), pin('GND1', 'ground', [1, 7]), pin('GND2', 'ground', [1, 10]), pin('D2', 'io', [1, 13]), pin('D3', 'io', [1, 16], { functions: ['PWM'] }), pin('A4', 'io', [1, 19], { functions: ['ADC4', 'I2C SDA'] }), pin('A5', 'io', [1, 22], { functions: ['ADC5', 'I2C SCL'] }), pin('A0', 'io', [1, 25], { functions: ['ADC0'] }), pin('VIN', 'supply', [1, 28], { volts: 9 })],
      joined: [['GND1', 'GND2']],
    }),
    item('esp', {
      kind: 'board', category: 'board', size: [30, 50], volts: { logicVolts: 3.3, ioVoltsMax: 3.6, inputHighVoltsMin: 2.475, ioMilliampsSafe: 20 },
      pins: [pin('5V', 'rail', [1, 1], { volts: 5 }), pin('3V3', 'rail', [1, 4], { volts: 3.3 }), pin('GND', 'ground', [1, 7]), pin('IO4', 'io', [1, 10], { functions: ['ADC0', 'PWM'] }), pin('IO5', 'io', [1, 13], { functions: ['PWM'], notes: [{ level: 'danger', text: { tr: 'Tehlike', en: 'Danger' }, source: 's' }] }), pin('SDA', 'io', [1, 16], { functions: ['I2C SDA'] }), pin('SCL', 'io', [1, 19], { functions: ['I2C SCL'] })],
    }),
    item('led', { category: 'led', size: [5, 10], limits: { forwardVolts: { value: 2, source: 's', by: { prop: 'color', values: { blue: 3.3 } } }, forwardMilliampsMax: { value: 30, source: 's' } }, props: { color: { type: 'choice', label: text, default: 'red', options: [{ value: 'red', label: text }, { value: 'blue', label: text }] } }, pins: [pin('A', 'passive', [1.23, 8], { style: 'lead' }), pin('K', 'passive', [3.77, 8], { style: 'lead' })] }),
    item('resistor', { category: 'passive', size: [12, 3], pins: [pin('1', 'passive', [0.92, 1.5], { style: 'lead' }), pin('2', 'passive', [11.08, 1.5], { style: 'lead' })], props: { ohms: { type: 'number', label: text, unit: 'Ω', default: 220, min: 1, max: 1e6 } } }),
    item('press', { category: 'switch', pins: [pin('1', 'passive', [1, 1]), pin('2', 'passive', [1, 8]), pin('3', 'passive', [6, 1]), pin('4', 'passive', [6, 8])], joined: [['1', '2'], ['3', '4']], contacts: [['1', '3']] }),
    item('slide', { category: 'switch', pins: [pin('1', 'passive', [1, 1]), pin('2', 'passive', [3, 1]), pin('3', 'passive', [5, 1])], contacts: [['2', '1'], ['2', '3']] }),
    item('knob', { category: 'passive', pins: [pin('1', 'passive', [1, 1]), pin('2', 'passive', [3, 1], { functions: ['ANALOG OUT'] }), pin('3', 'passive', [5, 1])], contacts: [['2', '1'], ['2', '3']], props: { ohms: { type: 'number', label: text, unit: 'Ω', default: 10000, min: 1000, max: 1e6 } } }),
    item('ldr', { category: 'passive', pins: [pin('1', 'passive', [1, 1]), pin('2', 'passive', [3, 1])] }),
    item('regulator', { category: 'chip', volts: { supplyVoltsMin: 7, supplyVoltsMax: 35 }, pins: [pin('IN', 'supply', [1, 1]), pin('GND', 'ground', [3, 1]), pin('OUT', 'rail', [5, 1], { volts: 5 })] }),
    item('sonar', { volts: { supplyVoltsMin: 4.5, supplyVoltsMax: 5.5, supplyMilliamps: 15 }, pins: [pin('VCC', 'supply', [1, 9]), pin('TRIG', 'input', [3, 9]), pin('ECHO', 'output', [5, 9]), pin('GND', 'ground', [7, 9])] }),
    item('bme', { volts: { supplyVoltsMin: 1.71, supplyVoltsMax: 3.6, supplyMilliamps: 1, ioVoltsMax: 3.6 }, i2c: { addresses: ['0x76', '0x77'], source: 's' }, pins: [pin('VCC', 'supply', [1, 9]), pin('GND', 'ground', [3, 9]), pin('SCL', 'input', [5, 9], { functions: ['I2C SCL'] }), pin('SDA', 'io', [7, 9], { functions: ['I2C SDA'] }), pin('INT', 'output', [9, 9], { optional: true })] }),
    item('warm', { volts: { supplyVoltsMin: 4, supplyVoltsMax: 30, supplyMilliamps: 1 }, pins: [pin('VCC', 'supply', [1, 9]), pin('OUT', 'output', [3, 9], { functions: ['ANALOG OUT'], limits: { outputVoltsMax: { value: 1, source: 's' } } }), pin('GND', 'ground', [5, 9])] }),
    item('button3v', { volts: { supplyVoltsMin: 3, supplyVoltsMax: 3.6, ioVoltsMax: 3.6 }, pins: [pin('VCC', 'supply', [1, 9]), pin('GND', 'ground', [3, 9]), pin('IN', 'input', [5, 9])] }),
    item('driver', { category: 'driver', volts: { supplyVoltsMin: 5, supplyVoltsMax: 35, ioVoltsMax: 7 }, pins: [pin('VS', 'supply', [1, 9], { ownSupply: true }), pin('GND', 'ground', [3, 9]), pin('IN', 'input', [5, 9], { functions: ['PWM'] })] }),
    item('beeper', { category: 'sound', volts: { supplyVoltsMin: 4, supplyVoltsMax: 7, supplyMilliamps: 30 }, pins: [pin('VCC', 'supply', [1, 9]), pin('GND', 'ground', [3, 9])] }),
    item('pump', { volts: { supplyVoltsMin: 4, supplyVoltsMax: 6, supplyMilliamps: 300, supplyMilliampsPeak: 700 }, pins: [pin('VCC', 'supply', [1, 9]), pin('GND', 'ground', [3, 9])] }),
    item('servo', { category: 'motor', volts: { supplyVoltsMin: 4.8, supplyVoltsMax: 6, supplyMilliampsPeak: 700 }, pins: [pin('GND', 'ground', [1, 9]), pin('VCC', 'supply', [3, 9]), pin('SIG', 'input', [5, 9], { functions: ['PWM'] })] }),
    item('motor', { category: 'motor', pins: [pin('1', 'passive', [1, 9]), pin('2', 'passive', [3, 9])] }),
    item('npn', { category: 'semiconductor', volts: { switchMilliampsMax: 600 }, pins: [pin('E', 'passive', [1, 9]), pin('B', 'passive', [3, 9], { functions: ['BASE'] }), pin('C', 'passive', [5, 9], { functions: ['SINK'] })] }),
    item('mosfet', { category: 'semiconductor', volts: { turnOnVolts: 4.5 }, pins: [pin('G', 'passive', [1, 9], { functions: ['GATE'] }), pin('D', 'passive', [3, 9], { functions: ['SINK'] }), pin('S', 'passive', [5, 9])] }),
    item('diode', { category: 'semiconductor', pins: [pin('A', 'passive', [1, 9]), pin('K', 'passive', [3, 9])] }),
    item('elko', { category: 'passive', volts: { voltsMax: 4 }, pins: [pin('+', 'passive', [1, 9]), pin('-', 'passive', [3, 9])] }),
    item('gate', { category: 'chip', limits: { supplyVoltsMin: { value: 2, source: 's' }, supplyVoltsMax: { value: 6, source: 's' }, inputHighVoltsMin: { value: 3.5, source: 's', ofSupply: 0.7 }, ioVoltsMax: { value: 5, source: 's', ofSupply: 1 } }, pins: [pin('VCC', 'supply', [1, 9]), pin('GND', 'ground', [3, 9]), pin('IN', 'input', [5, 9])] }),
    item('shift', { category: 'chip', volts: { supplyVoltsMin: 2, supplyVoltsMax: 6 }, pins: [pin('VCC', 'supply', [1, 9]), pin('GND', 'ground', [3, 9]), pin('QA', 'output', [5, 9], { optional: true })] }),
    item('relay', { category: 'module', volts: { supplyVoltsMin: 4.5, supplyVoltsMax: 5.5 }, contacts: [['COM', 'NC'], ['COM', 'NO']], pins: [pin('VCC', 'supply', [1, 9]), pin('GND', 'ground', [3, 9]), pin('IN', 'input', [5, 9]), pin('NO', 'passive', [1, 1]), pin('COM', 'passive', [3, 1]), pin('NC', 'passive', [5, 1])] }),
    item('opto', { category: 'chip', volts: { forwardVolts: 1.2, forwardMilliampsMax: 50 }, leds: [['A', 'K']], contacts: [['C', 'E']], pins: [pin('A', 'passive', [1, 1]), pin('K', 'passive', [1, 4]), pin('E', 'passive', [8, 4]), pin('C', 'passive', [8, 1], { functions: ['SINK'] })] }),
    item('rgb', { category: 'led', volts: { forwardVolts: 3.2, forwardMilliampsMax: 20 }, leds: [['R', 'K'], ['G', 'K'], ['B', 'K']], pins: [pin('R', 'passive', [1, 9], { limits: { forwardVolts: { value: 2, source: 's' } } }), pin('K', 'passive', [3, 9]), pin('G', 'passive', [5, 9]), pin('B', 'passive', [7, 9])] }),
    item('open', { category: 'chip', volts: { supplyVoltsMin: 2, supplyVoltsMax: 36 }, pins: [pin('VCC', 'supply', [1, 9]), pin('GND', 'ground', [3, 9]), pin('OUT', 'output', [5, 9], { functions: ['SINK'] })] }),
    item('memory', { category: 'chip', volts: { supplyVoltsMin: 2.5, supplyVoltsMax: 5.5 }, i2c: { addresses: ['0x50', '0x51', '0x52', '0x53'], legs: ['A0', 'A1'], source: 's' }, pins: [pin('A0', 'input', [1, 1]), pin('A1', 'input', [1, 4]), pin('GND', 'ground', [1, 9]), pin('VCC', 'supply', [8, 1]), pin('SCL', 'input', [8, 4], { functions: ['I2C SCL'] }), pin('SDA', 'io', [8, 7], { functions: ['I2C SDA'] })] }),
    item('thermo', { category: 'chip', volts: { supplyVoltsMin: 2.5, supplyVoltsMax: 5.5 }, i2c: { addresses: ['0x48', '0x49', '0x4a', '0x4b'], leg: { pin: 'A0', ground: '0x48', plus: '0x49', sda: '0x4a', scl: '0x4b' }, bare: true, source: 's' }, pins: [pin('A0', 'input', [1, 1]), pin('GND', 'ground', [1, 9]), pin('VCC', 'supply', [8, 1]), pin('SCL', 'input', [8, 4], { functions: ['I2C SCL'] }), pin('SDA', 'io', [8, 7], { functions: ['I2C SDA'] })] }),
    item('spin', { category: 'motor', volts: { supplyVoltsMin: 3, supplyVoltsMax: 6, supplyMilliamps: 300 }, pins: [pin('1', 'passive', [1, 9]), pin('2', 'passive', [3, 9])] }),
    item('light', { category: 'sensor', varies: { what: text, steps: [{ label: text, ohms: 1_000_000 }, { label: text, ohms: 10_000 }, { label: text, ohms: 100 }], source: 's' }, pins: [pin('1', 'passive', [1, 9]), pin('2', 'passive', [3, 9])] }),
    item('speaker', { category: 'sound', volts: { coilOhms: 8, powerWattsMax: 0.5 }, pins: [pin('+', 'passive', [1, 9]), pin('-', 'passive', [3, 9])] }),
    item('buzzer', { category: 'sound', volts: { supplyVoltsMin: 3, supplyVoltsMax: 5, supplyMilliamps: 35, coilOhms: 42 }, pins: [pin('+', 'supply', [1, 9]), pin('-', 'ground', [3, 9])] }),
    item('zener', { category: 'semiconductor', volts: { forwardVolts: 1, zenerVolts: 5.1, powerWattsMax: 0.5 }, pins: [pin('A', 'passive', [1, 9]), pin('K', 'passive', [3, 9])] }),
    item('expander', { category: 'chip', volts: { supplyVoltsMin: 2.5, supplyVoltsMax: 6, ioMilliampsSafe: 10, ioMilliampsUp: 0.3 }, pins: [pin('VCC', 'supply', [1, 9]), pin('GND', 'ground', [3, 9]), pin('P0', 'io', [5, 9], { optional: true })] }),
    item('adjust', { category: 'power', volts: { supplyVoltsMin: 4, supplyVoltsMax: 40, dropoutVolts: 3 }, pins: [pin('ADJ', 'passive', [1, 9]), pin('OUT', 'rail', [3, 9], { adjustable: { pin: 'ADJ', volts: 1.25 } }), pin('IN', 'supply', [5, 9])] }),
    item('screw', { category: 'power', volts: { supplyVoltsMin: 4, supplyVoltsMax: 30 }, props: { volts: { type: 'number', label: text, unit: 'V', default: 5, min: 1.25, max: 26 } }, pins: [pin('IN', 'supply', [1, 9]), pin('GND', 'ground', [3, 9]), pin('OUT', 'rail', [5, 9], { converts: 'down', adjustable: { prop: 'volts' } })] }),
    item('cap', { category: 'passive', volts: { voltsMax: 25 }, props: { microfarads: { type: 'number', label: text, unit: 'µF', default: 100, min: 0.0001, max: 10000 } }, pins: [pin('+', 'passive', [1, 9]), pin('-', 'passive', [3, 9])] }),
    item('timer', {
      category: 'chip', volts: { supplyVoltsMin: 4.5, supplyVoltsMax: 16 },
      works: { as: 'timer', source: 's', pins: { trigger: 'TRIG', threshold: 'THRES', control: 'CONT', reset: 'RESET', discharge: 'DISCH', out: 'OUT' }, drive: [{ supply: 5, high: [[1.2, 0], [1.7, 100]], low: [[0.1, 5], [0.15, 8]] }] },
      pins: [pin('GND', 'ground', [1, 9]), pin('TRIG', 'input', [3, 9]), pin('OUT', 'output', [5, 9]), pin('RESET', 'control', [7, 9]), pin('CONT', 'passive', [7, 1]), pin('THRES', 'input', [5, 1]), pin('DISCH', 'output', [3, 1], { functions: ['SINK'] }), pin('VCC', 'supply', [1, 1])],
    }),
    item('counter', {
      category: 'chip', volts: { supplyVoltsMin: 3, supplyVoltsMax: 18 },
      works: { as: 'ring-counter', source: 's', pins: { clock: 'CLK', stop: 'EN', reset: 'RST', out: ['0', '1', '2', '3'], carry: 'CO' }, drive: [{ supply: 5, high: [[0.4, 1], [2.5, 3.2]], low: [[0.4, 1]] }, { supply: 10, high: [[0.5, 2.6]], low: [[0.5, 2.6]] }] },
      pins: [pin('VDD', 'supply', [1, 1]), pin('VSS', 'ground', [3, 1]), pin('CLK', 'input', [5, 1]), pin('EN', 'control', [7, 1]), pin('RST', 'control', [9, 1]), ...['0', '1', '2', '3', 'CO'].map((id, i) => pin(id, 'output', [1 + 2 * i, 9]))],
    }),
    item('mains', { category: 'power', pins: [pin('PLUS', 'rail', [1, 9], { volts: 12 }), pin('MINUS', 'ground', [3, 9])] }),
    item('battery', { category: 'power', pins: [pin('PLUS', 'rail', [1, 9], { volts: 6 }), pin('MINUS', 'ground', [3, 9])] }),
    item('twosided', { category: 'module', pins: [pin('SDA', 'io', [1.27, 1.27]), pin('OUT', 'output', [1.27, 8.89]), pin('GND1', 'ground', [3.81, 1.27]), pin('GND2', 'ground', [3.81, 8.89])] }),
    item('board', { category: 'breadboard', size: [30, 15], pins: holes, joined: Array.from({ length: 10 }, (_, c) => [...'abcde'].map((r) => `${r}${c + 1}`)) }),
  ].map((i) => [i.id, i]),
);

/** Items far apart, and wires written as "u1.D2-r1.1". */
export function build(parts: Record<string, string | (Partial<Placed> & { item: string })>, wires = ''): Project {
  return {
    format: 1,
    name: 'test',
    items: Object.entries(parts).map(([uid, p], i): Placed => ({ uid, at: [i * 100, 0], rot: 0, ...(typeof p === 'string' ? { item: p } : p) })),
    wires: wires.split(/\s+/).filter(Boolean).map((w, i): Wire => {
      const [, a, pinA, b, pinB] = /^(\w+)\.(.+?)-(\w+)\.(.+)$/.exec(w)!;
      return { id: `w${i + 1}`, from: [a!, pinA!], to: [b!, pinB!], color: 'green' };
    }),
  };
}
