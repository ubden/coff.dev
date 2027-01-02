import { readFileSync, writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { heatVolts } from '../src/spice-devices.ts';
import { chipItem, measureOf, modelChip, spiceFile, type AllHands, type Measured, type Placed } from '../src/index.ts';
import { made, wire } from './desk.ts';

// Circuits whose answer can be worked out with a pencil. Each has its formula, where the formula comes from, and how far
// the simulator may be away from it. docs/accuracy.md shows the same table, and the last test compares the two.

interface Known {
  circuit: string;
  /** As it stands in a book. */
  formula: string;
  from: string;
  unit: string;
  /** The answer of the formula. */
  hand: number;
  /** Largest difference, as a share of that answer. */
  within: number;
  is: () => number;
}

type Parts = Parameters<typeof wire>[0];
type One = [string, Placed['props']];
const ohms = (value: number): One => ['generic/resistor', { ohms: value }];
const nano = (value: number): One => ['generic/capacitor-ceramic', { nanofarads: value }];
const micro = (value: number): One => ['generic/capacitor-electrolytic', { microfarads: value }];
const coil = (value: number): One => ['generic/inductor-100uh', { ohms: value }];
const volts = (value: number): One => ['korad/ka3005d', { volts: value, milliamps: 5000 }];
const wave = (shape: string, hertz: number, height: number, middle = 0): One => ['uni-t/utg932e', { shape, hertz, volts: height, middle }];
const [opamp, timer] = ['texas-instruments/opa340pa', 'texas-instruments/tlc555cp'];

/** Puts a model on the desk under the name own/<name>. */
function model(name: string, text: string): string {
  const { item } = chipItem(name, modelChip(text, spiceFile(text).found[0]!));
  made.set(item!.id, item!);
  return item!.id;
}
const diode = model('pencil', '.model pencil D(IS=1e-14 N=1)');
const npn = model('even', '.model even NPN(IS=1e-14 BF=100)');
const nmos = model('square', '.model square NMOS(LEVEL=1 VTO=2 KP=0.5)');
const VT = heatVolts(27);

/** Volts between two places once the circuit is at rest. */
const at = (parts: Parts, wires: string[], red: string, black?: string): number => {
  const s = wire(parts, wires).rest();
  const of = (name: string) => s.volts(...(name.split(':') as [string, string]))!;
  return of(red) - (black ? of(black) : 0);
};
/** Amperes into a pin at rest. */
const into = (parts: Parts, wires: string[], pin: string): number => wire(parts, wires).rest().amps(...(pin.split(':') as [string, string]));

/** What a pin does between two seconds after the power came. */
function seen(parts: Parts, wires: string[], pin: string, from: number, to: number, black?: string, hands?: AllHands): Measured & { at(time: number): number; peak(from: number, to: number, way: 1 | -1): [after: number, volts: number] } {
  const bench = wire(parts, wires);
  const ends = [pin, ...(black ? [black] : [])].map((name) => name.split(':') as [string, string]);
  if (hands) bench.setHands(hands);
  const before = Math.max(0, from);
  if (before) bench.run(before);
  const trace = bench.record(ends);
  bench.run(to - before);
  const read = (i: number) => trace.volts(0, i) - (black ? trace.volts(1, i) : 0);
  const measured = measureOf(trace, read, from, to)!;
  return {
    ...measured,
    peak: (a, b, way) => {
      let best = trace.find(a);
      for (let i = best; i <= trace.find(b); i++) if (way * read(i) > way * read(best)) best = i;
      return [trace.time(best) - from, read(best)];
    },
    at: (time) => {
      const i = Math.min(Math.max(1, trace.find(time)), trace.length - 1);
      const [a, b] = [trace.time(i - 1), trace.time(i)];
      return read(i - 1) + ((read(i) - read(i - 1)) * (time - a)) / (b - a || 1);
    },
  };
}
/** Current of a diode behind a resistor: E = I·R + N·Vt·ln(I/IS + 1), solved step by step. */
function through(e: number, r: number, is: number, n = 1): number {
  let v = 0.6;
  for (let i = 0; i < 200; i++) v = n * VT * Math.log((e - v) / r / is + 1);
  return (e - v) / r;
}
const parallel = (...all: number[]): number => 1 / all.reduce((sum, r) => sum + 1 / r, 0);
const { PI, E, SQRT1_2, LN2 } = Math;

const OHM = "Ohm's law";
const KIRCHHOFF = "Kirchhoff's laws";
const SUPERPOSITION = 'superposition (Millman)';
const CHARGE = 'dV/dt = I/C';
const OPAMP = 'an op-amp keeps its two inputs equal';

/** Two supplies of 2.5 V with the ground in the middle, and an op-amp on them. */
const SPLIT: Parts = { p: volts(2.5), n: volts(2.5), u: opamp };
const RAILS = ['p:- n:+', 'p:+ u:V+', 'n:- u:V-'];
const BLINKS: [Parts, string[]] = [{ e: volts(5), u: timer, a: ohms(10e3), b: ohms(47e3), c: nano(100) }, ['e:+ u:VDD', 'e:- u:GND', 'u:RESET e:+', 'e:+ a:1', 'a:2 u:DISCH', 'u:DISCH b:1', 'b:2 u:THRES', 'u:THRES u:TRIG', 'u:TRIG c:1', 'c:2 e:-']];
/** Both bases take from the current that comes: I = IC·(1+2/BF). */
const mirror = (): number => through(10, 10e3, 1e-14 * 1.02) / 1.02;
/** Volts at the emitter with a resistor below it: VE = VB − Vt·ln(VE/R·BF/(BF+1)/IS+1). */
function emitter(base: number, r: number): number {
  let v = base - 0.6;
  for (let i = 0; i < 200; i++) v = base - VT * Math.log(v / r / 1.01 / 1e-14 + 1);
  return v;
}
const gain = (): number => -(10e3 / 1.01) / (1e3 + VT / (emitter(1.65, 1e3) / 1e3));
/** 5 V that are there 3 tenths of the time, behind 10 k and 1 µF, after eight RC. */
const pwm = () => seen({ u: 'arduino/uno-r3', r: ohms(9975), c: nano(1000) }, ['u:D9 r:1', 'r:2 c:1', 'c:2 u:GND1'], 'c:1', 0.08, 0.09, undefined, new Map([['u', { pins: { D9: { hertz: 1000, duty: 0.3 } } }]]));

/** The ends of a swing: seconds after the power came, and volts at the capacitor. */
const swing = (n: 1 | 2): [number, number] => seen({ e: 'generic/battery-aa-4', r: ohms(2), l: coil(0.05), c: nano(1000) }, ['e:+ r:1', 'r:2 l:1', 'l:2 c:1', 'c:2 e:-'], 'c:1', 0, 1e-4).peak((n - 1) * 45e-6, n * 45e-6, n === 1 ? 1 : -1);

const KNOWN: Known[] = [
  // Resistors
  { circuit: 'Divider, 10 k and 10 k at 5 V', formula: 'E·R2/(R1+R2)', from: OHM, unit: 'V', hand: 2.5, within: 0.001, is: () => at({ e: volts(5), a: ohms(10e3), b: ohms(10e3) }, ['e:+ a:1', 'a:2 b:1', 'b:2 e:-'], 'b:1') },
  { circuit: 'The same divider with 10 k as load', formula: 'E·(R2∥RL)/(R1+R2∥RL)', from: OHM, unit: 'V', hand: 5 / 3, within: 0.001, is: () => at({ e: volts(5), a: ohms(10e3), b: ohms(10e3), l: ohms(10e3) }, ['e:+ a:1', 'a:2 b:1', 'b:2 e:-', 'a:2 l:1', 'l:2 e:-'], 'b:1') },
  { circuit: '100 Ω beside 220 Ω at 12 V', formula: 'E/(R1∥R2)', from: OHM, unit: 'A', hand: 12 / parallel(100, 220), within: 0.002, is: () => into({ e: volts(12), a: ohms(100), b: ohms(220) }, ['e:+ a:1', 'a:2 e:-', 'e:+ b:1', 'b:2 e:-'], 'a:1') + into({ e: volts(12), a: ohms(100), b: ohms(220) }, ['e:+ a:1', 'a:2 e:-', 'e:+ b:1', 'b:2 e:-'], 'b:1') },
  { circuit: 'Wheatstone bridge, 1 k : 2 k against 1 k : 1 k', formula: 'E·(R2/(R1+R2) − R4/(R3+R4))', from: KIRCHHOFF, unit: 'V', hand: 10 * (2 / 3 - 1 / 2), within: 0.001, is: () => at({ e: volts(10), a: ohms(1e3), b: ohms(2e3), c: ohms(1e3), d: ohms(1e3) }, ['e:+ a:1', 'a:2 b:1', 'b:2 e:-', 'e:+ c:1', 'c:2 d:1', 'd:2 e:-'], 'b:1', 'd:1') },
  {
    circuit: 'The same bridge with 500 Ω across it', formula: 'U0/(R1∥R2 + R3∥R4 + RG)', from: "Thévenin's theorem", unit: 'mA', hand: (1000 * 10 * (2 / 3 - 1 / 2)) / (parallel(1e3, 2e3) + 500 + 500), within: 0.001,
    is: () => 1000 * into({ e: volts(10), a: ohms(1e3), b: ohms(2e3), c: ohms(1e3), d: ohms(1e3), g: ohms(500) }, ['e:+ a:1', 'a:2 b:1', 'b:2 e:-', 'e:+ c:1', 'c:2 d:1', 'd:2 e:-', 'a:2 g:1', 'g:2 c:2'], 'g:1'),
  },
  {
    circuit: 'Ladder of four 1 k and 2 k steps (R-2R), two highest bits on', formula: 'E·12/16', from: SUPERPOSITION, unit: 'V', hand: (5 * 12) / 16, within: 0.001,
    is: () => at({ e: volts(5), t: ohms(2e3), a: ohms(2e3), b: ohms(2e3), c: ohms(2e3), d: ohms(2e3), x: ohms(1e3), y: ohms(1e3), z: ohms(1e3) }, ['t:1 e:-', 'a:1 e:-', 'b:1 e:-', 'c:1 e:+', 'd:1 e:+', 't:2 a:2', 'a:2 x:1', 'x:2 b:2', 'b:2 y:1', 'y:2 c:2', 'c:2 z:1', 'z:2 d:2'], 'd:2'),
  },
  // Several sources
  { circuit: '9 V over 1 k and 5 V over 2 k onto 1 k', formula: '(E1/R1+E2/R2)/(1/R1+1/R2+1/R3)', from: SUPERPOSITION, unit: 'V', hand: (9 / 1e3 + 5 / 2e3) * parallel(1e3, 2e3, 1e3), within: 0.001, is: () => at({ e: volts(9), f: volts(5), a: ohms(1e3), b: ohms(2e3), c: ohms(1e3) }, ['e:- f:-', 'e:+ a:1', 'f:+ b:1', 'a:2 c:1', 'b:2 c:1', 'c:2 e:-'], 'c:1') },
  { circuit: 'The same onto 3 k, with the 5 V turned round', formula: '(E1/R1−E2/R2)/(1/R1+1/R2+1/R3)', from: SUPERPOSITION, unit: 'V', hand: (9 / 1e3 - 5 / 2e3) * parallel(1e3, 2e3, 3e3), within: 0.001, is: () => at({ e: volts(9), f: volts(5), a: ohms(1e3), b: ohms(2e3), c: ohms(3e3) }, ['e:- f:+', 'e:+ a:1', 'f:- b:1', 'a:2 c:1', 'b:2 c:1', 'c:2 e:-'], 'c:1', 'c:2') },
  {
    circuit: '12 V, 6 V and 3 V over 1 k, 2 k and 3 k onto 200 Ω', formula: '(E1/R1+E2/R2+E3/R3)/(1/R1+1/R2+1/R3+1/R4)', from: SUPERPOSITION, unit: 'V', hand: (12 / 1e3 + 6 / 2e3 + 3 / 3e3) * parallel(1e3, 2e3, 3e3, 200), within: 0.001,
    is: () => at({ e: volts(12), f: volts(6), g: volts(3), a: ohms(1e3), b: ohms(2e3), c: ohms(3e3), d: ohms(200) }, ['e:- f:-', 'f:- g:-', 'e:+ a:1', 'f:+ b:1', 'g:+ c:1', 'a:2 b:2', 'b:2 c:2', 'c:2 d:1', 'd:2 e:-'], 'd:1'),
  },
  {
    circuit: 'A wave of 2 V on top of 6 V, both over 10 k', formula: '½·û1 + ½·E', from: SUPERPOSITION, unit: 'V', hand: 4, within: 0.005,
    is: () => seen({ g: wave('sine', 1000, 4), e: volts(6), a: ohms(10e3), b: ohms(9950) }, ['g:GND1 e:-', 'g:CH1 b:1', 'e:+ a:1', 'a:2 b:2'], 'a:2', 0.001, 0.005).high,
  },
  // Capacitors
  { circuit: 'Capacitor of 1 µF behind 1 k, after one RC', formula: 'E·(1−1/e)', from: 'i = C·du/dt', unit: 'V', hand: 5 * (1 - 1 / E), within: 0.004, is: () => seen({ e: volts(5), r: ohms(1e3), c: nano(1000) }, ['e:+ r:1', 'r:2 c:1', 'c:2 e:-'], 'c:1', 0, 0.002).at(0.001) },
  { circuit: 'The same after five RC', formula: 'E·(1−e⁻⁵)', from: 'i = C·du/dt', unit: 'V', hand: 5 * (1 - E ** -5), within: 0.002, is: () => seen({ e: volts(5), r: ohms(1e3), c: nano(1000) }, ['e:+ r:1', 'r:2 c:1', 'c:2 e:-'], 'c:1', 0, 0.006).at(0.005) },
  { circuit: 'Low pass, 1.6 k and 100 nF, at its corner of 995 Hz', formula: 'û/√2', from: '1/√(1+(ωRC)²)', unit: 'V', hand: SQRT1_2, within: 0.005, is: () => seen({ g: wave('sine', 1 / (2 * PI * 1600 * 100e-9), 2), r: ohms(1550), c: nano(100) }, ['g:CH1 r:1', 'r:2 c:1', 'c:2 g:GND1'], 'c:1', 0.005, 0.01).height / 2 },
  { circuit: 'The same one decade higher', formula: 'û/√101', from: '1/√(1+(ωRC)²)', unit: 'V', hand: 1 / Math.sqrt(101), within: 0.01, is: () => seen({ g: wave('sine', 10 / (2 * PI * 1600 * 100e-9), 2), r: ohms(1550), c: nano(100) }, ['g:CH1 r:1', 'r:2 c:1', 'c:2 g:GND1'], 'c:1', 0.005, 0.006).height / 2 },
  { circuit: 'High pass of the same parts, one octave above', formula: 'û·2/√5', from: 'ωRC/√(1+(ωRC)²)', unit: 'V', hand: (2 / Math.sqrt(5)) * (1600 / 1600), within: 0.005, is: () => (seen({ g: wave('sine', 2 / (2 * PI * 1600 * 100e-9), 2), r: ohms(1550), c: nano(100) }, ['g:CH1 c:1', 'c:2 r:1', 'r:2 g:GND1'], 'c:2', 0.005, 0.01).height / 2) * (1600 / 1550) },
  { circuit: 'Two capacitors, 100 nF and 300 nF, in a row for a wave', formula: 'û·C1/(C1+C2)', from: 'equal charge in both', unit: 'V', hand: 0.25, within: 0.006, is: () => seen({ g: wave('sine', 1000, 2), a: nano(100), b: nano(300), r: ohms(1e7) }, ['g:CH1 a:1', 'a:2 b:1', 'b:2 g:GND1', 'b:1 r:1', 'r:2 g:GND1'], 'b:1', 0.005, 0.01).height / 2 },
  // Coils
  { circuit: 'Coil of 100 µH behind 100 Ω, after one L/R', formula: '(E/R)·(1−1/e)', from: 'u = L·di/dt', unit: 'mA', hand: 50 * (1 - 1 / E), within: 0.01, is: () => 10 * seen({ e: volts(5), r: ohms(99.95), l: coil(0.05) }, ['e:+ l:1', 'l:2 r:1', 'r:2 e:-'], 'r:1', 0, 4e-6).at(1e-6) },
  // The battery gives and takes, so that the coil and the capacitor can swing. 2 Ω of a resistor, 0.05 Ω each of the battery and the coil.
  { circuit: 'Coil of 100 µH and 1 µF behind 2 Ω, how fast they swing', formula: '1/(2π·√(LC))', from: "Thomson's formula", unit: 'kHz', hand: 1e-3 / (2 * PI * Math.sqrt(100e-6 * 1e-6)), within: 0.015, is: () => 1e-3 / 2 / (swing(2)[0] - swing(1)[0]) },
  { circuit: 'How high the first of these swings is above 6 V', formula: 'E·e^(−π·R/(2·√(L/C−R²/4)))', from: 'damped oscillation', unit: 'V', hand: 6 * Math.exp((-PI * 2.1) / 2 / Math.sqrt(100 - 2.1 ** 2 / 4)), within: 0.02, is: () => swing(1)[1] - 6 },
  // Diodes
  { circuit: 'Diode (IS = 10 fA) behind 1 k at 5 V', formula: 'E = I·R + Vt·ln(I/IS+1)', from: "Shockley's equation", unit: 'mA', hand: 1000 * through(5, 1e3, 1e-14), within: 0.001, is: () => 1000 * into({ e: volts(5), r: ohms(1e3), d: diode }, ['e:+ r:1', 'r:2 d:A', 'd:K e:-'], 'd:A') },
  {
    circuit: 'The same diode with ten times the current', formula: 'Vt·ln 10 more', from: "Shockley's equation", unit: 'mV', hand: 1000 * VT * Math.log(through(10, 200, 1e-14) / through(10, 2e3, 1e-14)), within: 0.002,
    is: () => 1000 * (at({ e: volts(10), r: ohms(200), d: diode }, ['e:+ r:1', 'r:2 d:A', 'd:K e:-'], 'd:A') - at({ e: volts(10), r: ohms(2e3), d: diode }, ['e:+ r:1', 'r:2 d:A', 'd:K e:-'], 'd:A')),
  },
  { circuit: 'Red LED behind 220 Ω at 5 V', formula: '(E−1.9 V)/R', from: 'data sheet of the LED', unit: 'mA', hand: (1000 * (5 - 1.9)) / 220, within: 0.05, is: () => 1000 * into({ e: volts(5), r: ohms(220), d: 'generic/led-5mm' }, ['e:+ r:1', 'r:2 d:A', 'd:K e:-'], 'd:A') },
  {
    circuit: 'Rectifier with one diode, 10 µF and 1 M, ripple', formula: '(û−0.5 V)/(R·f·C)', from: CHARGE, unit: 'mV', hand: (1000 * 9.5) / 1e6 / (50 * 10e-6), within: 0.12,
    is: () => 1000 * seen({ g: wave('sine', 50, 20), d: 'vishay/1n4007', c: micro(10), r: ohms(1e6) }, ['g:CH1 d:A', 'd:K c:+', 'c:- g:GND1', 'c:+ r:1', 'r:2 g:GND1'], 'c:+', 1, 1.04).height,
  },
  {
    circuit: 'Rectifier with four diodes, the same load, ripple', formula: '(û−1 V)/(R·2f·C)', from: CHARGE, unit: 'mV', hand: (1000 * 9) / 1e6 / (100 * 10e-6), within: 0.2,
    is: () => 1000 * seen({ g: wave('sine', 50, 20), a: 'vishay/1n4007', b: 'vishay/1n4007', i: 'vishay/1n4007', k: 'vishay/1n4007', c: micro(10), r: ohms(1e6) }, ['g:CH1 a:A', 'a:K c:+', 'g:GND1 b:A', 'b:K c:+', 'i:K g:CH1', 'k:K g:GND1', 'i:A c:-', 'k:A c:-', 'c:+ r:1', 'r:2 c:-'], 'c:+', 1, 1.04, 'c:-').height,
  },
  { circuit: 'Zener diode 1N4733A behind 100 Ω at 10 V', formula: 'Vz ≈ 5.1 V at 49 mA', from: 'data sheet of the 1N4733A', unit: 'V', hand: 5.1, within: 0.01, is: () => at({ e: volts(10), r: ohms(100), d: 'vishay/1n4733a' }, ['e:+ r:1', 'r:2 d:K', 'd:A e:-'], 'd:K') },
  // Transistors
  { circuit: 'Transistor as a switch, 1 k at 12 V', formula: '(E−0.1 V)/RC', from: OHM, unit: 'mA', hand: 11.9, within: 0.01, is: () => 1000 * into({ e: volts(12), f: volts(5), b: ohms(4700), c: ohms(1e3), q: 'onsemi/2n3904' }, ['e:- f:-', 'f:+ b:1', 'b:2 q:B', 'q:E e:-', 'e:+ c:1', 'c:2 q:C'], 'c:1') },
  {
    circuit: 'Current gain of 100, base behind 1 M at 10 V', formula: '100·(E−VBE)/RB', from: 'IC = BF·IB (Gummel-Poon)', unit: 'mA', hand: 1000 * 100 * through(10, 1e6, 1e-16), within: 0.002,
    is: () => 1000 * into({ e: volts(10), b: ohms(1e6), c: ohms(1e3), q: npn }, ['e:+ b:1', 'b:2 q:B', 'q:E e:-', 'e:+ c:1', 'c:2 q:C'], 'c:1'),
  },
  {
    circuit: 'Current mirror of two equal transistors', formula: 'I·1/(1+2/BF)', from: KIRCHHOFF, unit: 'mA', hand: 1000 * mirror(), within: 0.002,
    is: () => 1000 * into({ e: volts(10), r: ohms(10e3), l: ohms(1e3), a: npn, b: npn }, ['e:+ r:1', 'r:2 a:C', 'a:C a:B', 'a:B b:B', 'a:E e:-', 'b:E e:-', 'e:+ l:1', 'l:2 b:C'], 'l:1'),
  },
  {
    circuit: 'Emitter follower, base at 5 V, 1 k below', formula: 'VB−Vt·ln(IC/IS+1)', from: "Shockley's equation", unit: 'V', hand: emitter(5, 1e3), within: 0.001,
    is: () => at({ e: volts(10), f: volts(5), r: ohms(1e3), q: npn }, ['e:- f:-', 'f:+ q:B', 'e:+ q:C', 'q:E r:1', 'r:2 e:-'], 'q:E'),
  },
  {
    circuit: 'Amplifier with one transistor, 10 k above and 1 k below', formula: '−RC·α/(RE+re), re = Vt/IE', from: 'small signals', unit: '×', hand: gain(), within: 0.02,
    is: () => {
      const b = wire({ e: volts(20), g: wave('sine', 1000, 0.1, 1.65), c: ohms(10e3), r: ohms(1e3), q: npn }, ['e:- g:GND1', 'g:CH1 q:B', 'e:+ c:1', 'c:2 q:C', 'q:E r:1', 'r:2 e:-']);
      b.run(0.001);
      const trace = b.record([['q', 'C'], ['g', 'CH1']]);
      b.run(0.005);
      const height = (k: number) => measureOf(trace, (i) => trace.volts(k, i), 0.001, 0.006)!.height;
      return -height(0) / height(1);
    },
  },
  // Field effect transistors
  { circuit: 'MOSFET (VTO = 2 V, KP = 0.5) with 3 V at its gate', formula: '½·KP·(VGS−VTO)²', from: 'Shichman and Hodges, level 1', unit: 'A', hand: 0.25, within: 0.001, is: () => into({ e: volts(10), f: volts(3), r: ohms(10), q: nmos }, ['e:- f:-', 'f:+ q:G', 'q:S e:-', 'e:+ r:1', 'r:2 q:D'], 'r:1') },
  { circuit: 'IRLZ44N as a switch, 12 Ω at 12 V, 4 V at the gate', formula: 'E/(R+Ron)', from: 'data sheet: 35 mΩ at most at 4 V', unit: 'A', hand: 12 / 12.035, within: 0.005, is: () => into({ e: volts(12), f: volts(4), r: ohms(12), q: 'infineon/irlz44n' }, ['e:- f:-', 'f:+ q:G', 'q:S e:-', 'e:+ r:1', 'r:2 q:D'], 'r:1') },
  // Current and voltage sources
  { circuit: 'LM317 with 240 Ω and 720 Ω', formula: '1.25 V·(1+R2/R1) + 50 µA·R2', from: 'data sheet of the LM317', unit: 'V', hand: 1.25 * 4 + 50e-6 * 720, within: 0.01, is: () => at({ e: volts(12), q: 'texas-instruments/lm317t', a: ohms(240), b: ohms(720), l: ohms(1e3) }, ['e:+ q:IN', 'q:OUT a:1', 'a:2 q:ADJ', 'q:ADJ b:1', 'b:2 e:-', 'q:OUT l:1', 'l:2 e:-'], 'q:OUT') },
  { circuit: 'LM317 as a current source with 12.5 Ω', formula: '1.25 V/R', from: 'data sheet of the LM317', unit: 'mA', hand: 100, within: 0.01, is: () => 1000 * into({ e: volts(12), q: 'texas-instruments/lm317t', a: ohms(12.5), l: ohms(10) }, ['e:+ q:IN', 'q:OUT a:1', 'a:2 q:ADJ', 'q:ADJ l:1', 'l:2 e:-'], 'l:1') },
  {
    circuit: 'Current source of an op-amp and a MOSFET, 1 V over 100 Ω', formula: 'E/R', from: OPAMP, unit: 'mA', hand: 10, within: 0.005,
    is: () => 1000 * into({ e: volts(5), f: volts(1), u: opamp, q: 'onsemi/2n7000', r: ohms(100), l: ohms(220) }, ['e:- f:-', 'e:+ u:V+', 'e:- u:V-', 'f:+ u:+IN', 'u:OUT q:G', 'q:S r:1', 'r:2 e:-', 'u:-IN q:S', 'e:+ l:1', 'l:2 q:D'], 'l:1'),
  },
  // Op-amps. Ground lies in the middle of two supplies of 2.5 V
  { circuit: 'Op-amp, 10 k and 20 k, turns round', formula: '−E·R2/R1', from: OPAMP, unit: 'V', hand: -1, within: 0.002, is: () => at({ ...SPLIT, f: volts(0.5), a: ohms(10e3), b: ohms(20e3) }, [...RAILS, 'f:- p:-', 'f:+ a:1', 'a:2 u:-IN', 'u:-IN b:1', 'b:2 u:OUT', 'u:+IN p:-'], 'u:OUT', 'p:-') },
  { circuit: 'Op-amp, 10 k and 20 k, same way round', formula: 'E·(1+R2/R1)', from: OPAMP, unit: 'V', hand: 1.5, within: 0.002, is: () => at({ ...SPLIT, f: volts(0.5), a: ohms(10e3), b: ohms(20e3) }, [...RAILS, 'f:- p:-', 'f:+ u:+IN', 'p:- a:1', 'a:2 u:-IN', 'u:-IN b:1', 'b:2 u:OUT'], 'u:OUT', 'p:-') },
  {
    circuit: 'Op-amp that adds 0.5 V and 1 V', formula: '−(E1·RF/R1 + E2·RF/R2)', from: OPAMP, unit: 'V', hand: -(0.5 * 2 + 1 * 0.5), within: 0.002,
    is: () => at({ ...SPLIT, f: volts(0.5), g: volts(1), a: ohms(10e3), b: ohms(40e3), c: ohms(20e3) }, [...RAILS, 'f:- p:-', 'g:- p:-', 'f:+ a:1', 'g:+ b:1', 'a:2 u:-IN', 'b:2 u:-IN', 'u:-IN c:1', 'c:2 u:OUT', 'u:+IN p:-'], 'u:OUT', 'p:-'),
  },
  {
    circuit: 'Op-amp that takes 0.5 V away from 1 V, twice', formula: '(E2−E1)·R2/R1', from: OPAMP, unit: 'V', hand: 1, within: 0.003,
    is: () => at({ ...SPLIT, f: wave('flat', 1, 0.5, 0.5), g: volts(1), a: ohms(9950), b: ohms(20e3), c: ohms(10e3), d: ohms(20e3) }, [...RAILS, 'f:GND1 p:-', 'g:- p:-', 'f:CH1 a:1', 'a:2 u:-IN', 'u:-IN b:1', 'b:2 u:OUT', 'g:+ c:1', 'c:2 u:+IN', 'u:+IN d:1', 'd:2 p:-'], 'u:OUT', 'p:-'),
  },
  {
    circuit: 'Op-amp that adds up over time, 10 k and 100 nF', formula: '−E·t/(R·C)', from: CHARGE, unit: 'V', hand: -1, within: 0.01,
    is: () => {
      const s = seen({ ...SPLIT, f: volts(1), a: ohms(10e3), c: nano(100) }, [...RAILS, 'f:- p:-', 'f:+ a:1', 'a:2 u:-IN', 'u:-IN c:1', 'c:2 u:OUT', 'u:+IN p:-'], 'u:OUT', 0, 0.002, 'p:-');
      return s.at(0.0015) - s.at(0.0005);
    },
  },
  {
    circuit: 'Op-amp that swings by itself, 10 k and 100 nF', formula: '1/(2RC·ln(1+2R1/R2))', from: CHARGE, unit: 'Hz', hand: 1 / (2 * 1e4 * 1e-7 * Math.log(3)), within: 0.02,
    is: () => seen({ ...SPLIT, r: ohms(10e3), c: nano(100), a: ohms(100e3), b: ohms(100e3) }, [...RAILS, 'u:OUT r:1', 'r:2 u:-IN', 'u:-IN c:1', 'c:2 p:-', 'u:OUT b:1', 'b:2 u:+IN', 'u:+IN a:1', 'a:2 p:-'], 'u:OUT', 0.02, 0.06, 'p:-').hertz!,
  },
  // Timers
  { circuit: '555 that blinks, 10 k, 47 k and 100 nF', formula: '1/(ln 2·(RA+2RB)·C)', from: 'data sheet of the 555', unit: 'Hz', hand: 1 / (LN2 * 104e3 * 100e-9), within: 0.02, is: () => seen(...BLINKS, 'u:OUT', 0.02, 0.1).hertz! },
  { circuit: 'The same one, share of the time at 1', formula: '(RA+RB)/(RA+2RB)', from: 'data sheet of the 555', unit: '%', hand: (100 * 57) / 104, within: 0.02, is: () => 100 * seen(...BLINKS, 'u:OUT', 0.02, 0.1).duty! },
  {
    circuit: '555 as a timer, 100 k and 100 nF', formula: 'ln 3·R·C', from: 'data sheet of the 555', unit: 'ms', hand: Math.log(3) * 10, within: 0.02,
    is: () => {
      // A short fall at TRIG begins it.
      const b = wire({ e: volts(5), u: timer, r: ohms(100e3), c: nano(100), h: ohms(10e3), s: 'generic/push-button-6mm' }, ['e:+ u:VDD', 'e:- u:GND', 'u:RESET e:+', 'e:+ r:1', 'r:2 u:THRES', 'u:THRES u:DISCH', 'u:THRES c:1', 'c:2 e:-', 'e:+ h:1', 'h:2 u:TRIG', 'u:TRIG s:1', 's:3 e:-']);
      b.run(0.01);
      const trace = b.record([['u', 'OUT']]);
      b.setHands(new Map([['s', { closed: [0] }]]));
      b.run(0.001);
      b.setHands(new Map([['s', { closed: [] }]]));
      b.run(0.03);
      const high = Array.from({ length: trace.length }, (_, i) => i).filter((i) => trace.volts(0, i) > 2.5);
      return 1000 * (trace.time(high.at(-1)! + 1) - trace.time(high[0]!));
    },
  },
  // Waves
  { circuit: 'PWM of 1 kHz and 30 % behind 10 k and 1 µF, mean', formula: 'E·D', from: 'the mean current of a capacitor is zero', unit: 'V', hand: 1.5, within: 0.01, is: () => pwm().mean },
  { circuit: 'The same one, ripple', formula: 'E·D·(1−D)/(f·R·C)', from: CHARGE, unit: 'mV', hand: (1000 * 5 * 0.3 * 0.7) / (1000 * 1e4 * 1e-6), within: 0.02, is: () => 1000 * pwm().height },
  { circuit: 'Sine of 4 V from top to bottom, RMS', formula: 'û/√2', from: 'the same heat as a steady voltage', unit: 'V', hand: 2 * SQRT1_2, within: 0.002, is: () => seen({ g: wave('sine', 1000, 4), r: ohms(1e6) }, ['g:CH1 r:1', 'r:2 g:GND1'], 'r:1', 0.001, 0.006).rms },
  { circuit: 'Triangle of 4 V from top to bottom, RMS', formula: 'û/√3', from: 'the same heat as a steady voltage', unit: 'V', hand: 2 / Math.sqrt(3), within: 0.002, is: () => seen({ g: wave('triangle', 1000, 4), r: ohms(1e6) }, ['g:CH1 r:1', 'r:2 g:GND1'], 'r:1', 0.001, 0.006).rms },
];

/** How the doc writes a number: four digits, and no more zeros than there are. */
const written = (n: number, unit: string): string => `${Number(n.toPrecision(4))}${unit && ` ${unit}`}`.replace('-', '−');
const percent = (share: number): string => `${(100 * share).toFixed(share < 0.0095 ? 2 : 1)} %`;

const DOC = new URL('../../../docs/accuracy.md', import.meta.url);
const [BEGIN, END] = ['<!-- table: written by packages/project/test/accuracy.test.ts -->\n', '\n<!-- end of the table -->'];

describe('circuits that can be worked out with a pencil', () => {
  const rows: string[] = [];
  it.each(KNOWN.map((k) => [k.circuit, k] as const))('%s', (_, { circuit, formula, from, unit, hand, within, is }) => {
    const found = is();
    const off = Math.abs(found / hand - 1);
    rows.push(`| ${circuit} | ${formula} | ${from} | ${written(hand, unit)} | ${written(found, unit)} | ${percent(off)} | ${percent(within)} |`);
    expect(off, `${found} instead of ${hand}`).toBeLessThan(within);
  });
  it('stand in docs/accuracy.md as they come out here', () => {
    expect(KNOWN.length).toBeGreaterThanOrEqual(30);
    const table = ['| Circuit | Formula | From | By hand | Coff.dev | Difference | Allowed |', '|---|---|---|---|---|---|---|', ...rows].join('\n');
    const doc = readFileSync(DOC, 'utf8').replace(/\r\n/g, '\n');
    const [begin, end] = [doc.indexOf(BEGIN) + BEGIN.length, doc.indexOf(END)];
    expect(Math.min(begin - BEGIN.length, end)).toBeGreaterThan(0);
    // After a change that makes sense: WRITE=1 npx vitest run packages/project/test/accuracy.test.ts
    if (process.env['WRITE']) writeFileSync(DOC, doc.slice(0, begin) + table + doc.slice(end));
    else expect(doc.slice(begin, end)).toBe(table);
  });
});
