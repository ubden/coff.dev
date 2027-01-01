import { checkWorks, type Item, type Works } from '@coff/catalog';
import { describe, expect, it } from 'vitest';
import type { PinHand, Solved } from '../src/index.ts';
import { Desk, load, made, wire } from './desk.ts';

const uno = 'arduino/uno-r3';
const ones = (s: Solved, pins: string[], uid = 'c') => pins.map((p) => ((s.volts(uid, p) ?? 0) > 2.5 ? 1 : 0)).join('');
const list = (name: string, count: number, from = 0) => Array.from({ length: count }, (_, i) => `${name}${i + from}`);

/** A chip that only exists here: the pins its behaviour names, and a supply. */
function chip(works: Omit<Works, 'source' | 'drive'> & { drive?: Works['drive'] | undefined }, outs: string[], others: string[] = []): string {
  const id = `test/${made.size}`;
  const full = { source: 'x', drive: [{ supply: 5, high: [[0.2, 4]], low: [[0.2, 4]] }], ...works } as Works;
  const names = new Set([...Object.values(works.pins ?? {}).flat(), ...Object.entries(works.gates ?? {}).flatMap(([out, [, ...from]]) => [out, ...from]), ...Object.keys(works.frees ?? {}), ...Object.keys(works.gives ?? {}), ...others].filter((n) => !n.startsWith('.')));
  const wrong: string[] = [];
  checkWorks(full, names, new Set(Object.values(works.gives ?? {}).map((g) => g.of)), (what) => wrong.push(what));
  if (wrong.length) throw new Error(wrong.join('\n'));
  const pins = [{ id: 'VCC', kind: 'supply' }, { id: 'GND', kind: 'ground' }, ...[...names].map((n) => ({ id: n, kind: outs.includes(n) ? 'output' : 'input' }))].map((p) => ({ ...p, at: [0, 0] }));
  made.set(id, { ...load('texas-instruments/sn74hc00n'), id, pins, works: full } as unknown as Item);
  return id;
}
/** The chip on a board, each pin of the board with one of its inputs: "D2 A D3 B". */
const on = (id: string, wires: string, more: string[] = [], parts: Record<string, string | [string, Record<string, number>]> = {}) => {
  const words = wires.split(' ').filter(Boolean);
  const pairs = words.flatMap((w, i) => (i % 2 ? [] : [`u:${w} c:${words[i + 1]}`]));
  return new Desk(wire({ u: uno, c: id, ...parts }, ['u:5V c:VCC', 'u:GND1 c:GND', ...pairs, ...more]));
};
const low = (...pins: string[]) => Object.fromEntries(pins.map((p) => [p, 'low' as const]));

describe('what a chip can add to its behaviour', () => {
  it('lets go of outputs and turns pins round', () => {
    const c = chip({ as: 'gates', gates: { '1Y': ['copy', '1A'], '2Y': ['copy', '2A'] }, inverts: ['2A'], frees: { OE: ['1Y'] } }, ['1Y', '2Y']);
    const d = on(c, 'D2 1A D3 2A D4 OE', ['c:1Y r:1', 'r:2 u:GND2'], { r: ['generic/resistor', { ohms: 10_000 }] });
    expect(ones(d.set({ D2: 'high', D3: 'high', D4: 'low' }), ['1Y', '2Y'])).toBe('10');
    expect(ones(d.set({ D3: 'low', D4: 'high' }), ['1Y', '2Y'])).toBe('01');
  });

  it('adds two numbers with gates that use each other', () => {
    const gates: Works['gates'] = {};
    let carry = 'CI';
    for (const n of [0, 1]) {
      Object.assign(gates, { [`.x${n}`]: ['xor', `A${n}`, `B${n}`], [`S${n}`]: ['xor', `.x${n}`, carry], [`.g${n}`]: ['and', `A${n}`, `B${n}`], [`.p${n}`]: ['and', `.x${n}`, carry], [`.c${n}`]: ['or', `.g${n}`, `.p${n}`] });
      carry = `.c${n}`;
    }
    Object.assign(gates, { CO: ['copy', carry] });
    const d = on(chip({ as: 'gates', gates }, ['S0', 'S1', 'CO']), 'D2 A0 D3 A1 D4 B0 D5 B1 D6 CI');
    for (const [a, b, c] of [[0, 0, 0], [1, 1, 0], [3, 1, 0], [2, 1, 1], [3, 3, 1]] as const) {
      const bit = (n: number, i: number) => ((n >> i) & 1 ? 'high' : 'low');
      const s = d.set({ D2: bit(a, 0), D3: bit(a, 1), D4: bit(b, 0), D5: bit(b, 1), D6: bit(c, 0) });
      expect(parseInt(ones(s, ['CO', 'S1', 'S0']), 2)).toBe(a + b + c);
    }
  });

  it('finds mistakes', () => {
    const wrong = (works: object, pins = 'A B Y') => {
      const found: string[] = [];
      checkWorks({ source: 'x', drive: [{ supply: 5, low: [[0.2, 4]] }], ...works } as Works, new Set(pins.split(' ')), new Set(), (w) => found.push(w));
      return found.join('\n');
    };
    expect(wrong({ as: 'gates', gates: { Y: ['copy', '.x'], '.x': ['and', 'A', 'B'] } })).toContain('used before');
    expect(wrong({ as: 'counter', pins: { clock: 'A', out: ['B', 'Y'] }, counts: [10] })).toContain('do not fit');
    expect(wrong({ as: 'gates', gates: { Y: ['copy', 'A'] }, until: 0.5 })).toContain('"until"');
    expect(wrong({ as: 'gates', gates: { Y: ['copy', 'A'] }, frees: { Q: ['Y'] } })).toContain('"Q" does not exist');
    expect(wrong({ as: 'counter', pins: { clock: 'A', out: ['B', 'Y'] }, places: [0, 3] })).toBe('');
  });
});

describe('chips that remember', () => {
  it('counts, stops, loads and goes back', () => {
    const c = chip({ as: 'counter', pins: { clock: 'CLK', on: ['ENP', 'ENT'], clear: 'CLR', load: 'LD', in: list('D', 4), down: 'DN', out: list('Q', 4), carry: 'CO' }, waits: ['LD'], inverts: ['CLR', 'LD'], counts: 10 }, [...list('Q', 4), 'CO']);
    const d = on(c, 'D2 CLK D3 ENT D4 CLR D5 LD D6 DN', ['u:5V c:ENP', 'u:5V c:D0', 'u:GND2 c:D1', 'u:GND2 c:D2', 'u:5V c:D3']);
    const shows = (s: Solved) => parseInt(ones(s, ['Q3', 'Q2', 'Q1', 'Q0']), 2);
    d.set({ D2: 'low', D3: 'high', D4: 'high', D5: 'high', D6: 'low' });
    expect([1, 2, 3].map(() => shows(d.pulse('D2')))).toEqual([1, 2, 3]);
    // The load waits for the clock.
    expect(shows(d.set({ D5: 'low' }))).toBe(3);
    const s = d.pulse('D2');
    expect([shows(s), ones(s, ['CO'])]).toEqual([9, '1']);
    d.set({ D5: 'high' });
    expect(shows(d.pulse('D2'))).toBe(0);
    d.set({ D6: 'high' });
    expect([shows(d.pulse('D2')), shows(d.pulse('D2'))]).toEqual([9, 8]);
    d.set({ D3: 'low' });
    expect(shows(d.pulse('D2'))).toBe(8);
    expect(shows(d.set({ D4: 'low' }))).toBe(0);
  });

  it('holds two counters, one that divides by two and one by five', () => {
    const c = chip({ as: 'counter', pins: { clock: ['CKA', 'CKB'], clear: ['.r', '.r'], out: ['QA', 'QB', 'QC', 'QD'] }, gates: { '.r': ['and', 'R1', 'R2'] }, inverts: ['CKA', 'CKB'], counts: [2, 5] }, ['QA', 'QB', 'QC', 'QD']);
    const d = on(c, 'D2 CKA D3 R1 D4 R2', ['c:QA c:CKB']);
    d.set({ D2: 'low', D3: 'high', D4: 'low' });
    const seen = list('', 11).map(() => parseInt(ones(d.pulse('D2'), ['QD', 'QC', 'QB', 'QA']), 2));
    expect(seen).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 0, 1]);
    expect(ones(d.set({ D4: 'high' }), ['QD', 'QC', 'QB', 'QA'])).toBe('0000');
  });

  it('counts with a clock for each direction', () => {
    const c = chip({ as: 'counter', pins: { clock: 'UP', back: 'DOWN', out: list('Q', 4), carry: ['CO', 'BO'] }, inverts: ['CO', 'BO'] }, [...list('Q', 4), 'CO', 'BO']);
    const d = on(c, 'D2 UP D3 DOWN');
    d.set({ D2: 'high', D3: 'high' });
    const back = d.set({ D3: 'low' });
    expect(ones(back, ['CO', 'BO'])).toBe('10');
    expect(ones(d.set({ D3: 'high' }), ['Q3', 'Q2', 'Q1', 'Q0', 'CO', 'BO'])).toBe('111111');
    expect(ones(d.set({ D2: 'low' }), ['CO', 'BO'])).toBe('01');
    expect(ones(d.set({ D2: 'high' }), ['Q3', 'Q2', 'Q1', 'Q0'])).toBe('0000');
    // Neither clock counts while the other one is 0.
    d.set({ D2: 'low' });
    d.set({ D3: 'low' });
    expect(ones(d.set({ D2: 'high' }), ['Q3', 'Q2', 'Q1', 'Q0'])).toBe('0000');
    d.set({ D2: 'low' });
    expect(ones(d.set({ D3: 'high' }), ['Q3', 'Q2', 'Q1', 'Q0'])).toBe('0000');
  });

  it('knows its states apart however many inputs it has', () => {
    const many = list('P', 58);
    const c = chip({ as: 'gates', gates: { W: ['or', ...many], Y: ['nor', 'A', 'A'], Z: ['copy', 'B'] } }, ['W', 'Y', 'Z']);
    const d = on(c, 'D2 A', [...many.map((p) => `u:5V c:${p}`), 'c:Y c:B']);
    for (const level of ['high', 'low', 'high', 'low'] as const) expect(ones(d.set({ D2: level }), ['W', 'Y', 'Z'])).toBe(level === 'high' ? '100' : '111');
  });

  it('keeps bytes in latches, with and without set and clear', () => {
    const c = chip({ as: 'latches', pins: { data: ['D0', 'D1'], open: ['LE', 'LE'], out: ['Q0', 'Q1'] }, frees: { OE: ['Q0', 'Q1'] } }, ['Q0', 'Q1']);
    const d = on(c, 'D2 D0 D3 D1 D4 LE D5 OE');
    expect(ones(d.set({ D2: 'high', D3: 'low', D4: 'high', D5: 'low' }), ['Q0', 'Q1'])).toBe('10');
    d.set({ D4: 'low' });
    expect(ones(d.set({ D2: 'low', D3: 'high' }), ['Q0', 'Q1'])).toBe('10');
    expect(ones(d.set({ D4: 'high' }), ['Q0', 'Q1'])).toBe('01');
    const e = on(chip({ as: 'latches', pins: { set: 'S', clear: 'R', out: 'Q' } }, ['Q']), 'D2 S D3 R');
    const steps = [{ D2: 'high' }, { D2: 'low' }, { D3: 'high' }, { D3: 'low' }] as const;
    e.set(low('D2', 'D3'));
    expect(steps.map((s) => ones(e.set(s), ['Q'])).join('')).toBe('1100');
  });

  it('changes a JK flip-flop over', () => {
    const d = on(chip({ as: 'jk-flip-flops', pins: { j: 'J', k: 'K', clock: 'C', clear: 'R', out: 'Q', inverse: 'N' }, inverts: ['R'] }, ['Q', 'N']), 'D2 J D3 K D4 C D5 R');
    d.set(low('D2', 'D3', 'D4', 'D5'));
    const clocked = (j: 'high' | 'low', k: 'high' | 'low') => (d.set({ D2: j, D3: k }), ones(d.pulse('D4'), ['Q', 'N']));
    expect([clocked('high', 'low'), clocked('low', 'low'), clocked('high', 'high'), clocked('high', 'high'), clocked('low', 'high')]).toEqual(['10', '10', '01', '10', '01']);
  });

  it('shifts bits that show at once, or while a pin is 1', () => {
    const d = on(chip({ as: 'shift-out', pins: { data: ['A', 'B'], clock: 'CLK', out: list('Q', 4) } }, list('Q', 4)), 'D2 A D3 B D4 CLK');
    d.set({ D2: 'high', D3: 'high', D4: 'low' });
    d.pulse('D4');
    d.set({ D3: 'low' });
    expect(ones(d.pulse('D4'), list('Q', 4))).toBe('0100');
    const e = on(chip({ as: 'shift-out', pins: { data: 'A', clock: 'CLK', follow: 'STR', out: list('Q', 4) } }, list('Q', 4)), 'D2 A D4 CLK D5 STR');
    e.set({ D2: 'high', D4: 'low', D5: 'low' });
    expect(ones(e.pulse('D4'), list('Q', 4))).toBe('0000');
    expect(ones(e.set({ D5: 'high' }), list('Q', 4))).toBe('1000');
  });

  it('counts on seven segments', () => {
    const c = chip({ as: 'digit-counter', pins: { clock: 'CLK', stop: 'INH', clear: 'RST', on: 'DE', out: [...'abcdefg'], carry: 'CO' }, tails: true }, [...'abcdefg', 'CO']);
    const d = on(c, 'D2 CLK D3 RST D4 INH D5 DE');
    d.set({ D2: 'low', D3: 'low', D4: 'low', D5: 'high' });
    const seen = list('', 7).map(() => ones(d.pulse('D2'), [...'abcdefg', 'CO']));
    expect(seen[0]).toBe('01100001');
    expect(seen[5]).toBe('10111110');
    expect(seen[6]).toBe('11100000');
    expect(ones(d.set({ D5: 'low' }), [...'abcdefg'])).toBe('0000000');
    d.set({ D5: 'high', D4: 'high' });
    expect(ones(d.pulse('D2'), [...'abcdefg'])).toBe('1110000');
    expect(ones(d.set({ D3: 'high' }), [...'abcdefg', 'CO'])).toBe('11111101');
  });

  it('gives a pulse as long as a resistor and a capacitor say', () => {
    const c = chip({ as: 'one-shots', pins: { start: '.t', clear: 'R', timing: 'RC', out: 'Q', inverse: 'N' }, gates: { '.n': ['not', 'B'], '.t': ['or', 'A', '.n'] }, inverts: ['R'], until: 0.632 }, ['Q', 'N', 'RC']);
    const parts = { r: ['generic/resistor', { ohms: 10_000 }], k: ['generic/capacitor-ceramic', { nanofarads: 1000 }] } as Record<string, [string, Record<string, number>]>;
    const d = on(c, 'D2 A', ['u:5V c:B', 'u:5V c:R', 'u:5V r:1', 'r:2 c:RC', 'c:RC k:1', 'k:2 u:GND2'], parts);
    d.set({ D2: 'low' }, 0.1);
    const long = () => {
      let seconds = 0;
      while (ones(d.set({}, 0.0002), ['Q']) === '1' && seconds < 0.1) seconds += 0.0002;
      return seconds;
    };
    expect(ones(d.set({ D2: 'high' }, 0.0002), ['Q', 'N'])).toBe('10');
    const first = long();
    expect(first).toBeGreaterThan(0.0083);
    expect(first).toBeLessThan(0.0105);
    expect(ones(d.set({ D2: 'low' }, 0.02), ['Q'])).toBe('0');
  });
});

describe('chips that connect and choose', () => {
  it('shows the chosen input', () => {
    const c = chip({ as: 'data-selector', pins: { select: 'S', off: ['G', 'G'], in: ['1A', '1B', '2A', '2B'], out: ['1Y', '2Y'] } }, ['1Y', '2Y']);
    const d = on(c, 'D2 S D3 G', ['u:5V c:1A', 'u:GND2 c:1B', 'u:GND2 c:2A', 'u:5V c:2B']);
    expect(ones(d.set({ D2: 'low', D3: 'low' }), ['1Y', '2Y'])).toBe('10');
    expect(ones(d.set({ D2: 'high' }), ['1Y', '2Y'])).toBe('01');
    expect(ones(d.set({ D3: 'high' }), ['1Y', '2Y'])).toBe('00');
  });

  it('joins pins like a switch', () => {
    const drive = [{ supply: 5, high: [[0.5, 4]] as [number, number][] }];
    const c = chip({ as: 'switches', pins: { on: ['S1', 'S2'], one: ['A1', 'A2'], other: ['B1', 'B2'] }, drive }, []);
    const d = on(c, 'D2 S1 D3 S2', ['u:5V c:A1', 'u:5V c:A2', 'c:B1 r:1', 'r:2 u:GND2', 'c:B2 q:1', 'q:2 u:GND2'], { r: ['generic/resistor', { ohms: 1000 }], q: ['generic/resistor', { ohms: 1000 }] });
    const s = d.set({ D2: 'high', D3: 'low' });
    // 125 ohms in front of 1000.
    expect(s.volts('c', 'B1')).toBeCloseTo((5 * 1000) / 1125, 1);
    expect(s.volts('c', 'B2')).toBeCloseTo(0, 2);
    const e = chip({ as: 'changeovers', pins: { select: 'S', off: 'INH', common: 'X', rest: 'X0', way: 'X1' }, drive }, []);
    const x = on(e, 'D2 S D3 INH', ['u:5V c:X0', 'u:3V3 c:X1', 'c:X r:1', 'r:2 u:GND2'], { r: ['generic/resistor', { ohms: 10_000 }] });
    expect(x.set(low('D2', 'D3')).volts('c', 'X')).toBeCloseTo(4.94, 1);
    expect(x.set({ D2: 'high' }).volts('c', 'X')).toBeCloseTo(3.26, 1);
    expect(x.set({ D3: 'high' }).volts('c', 'X')).toBeCloseTo(0, 1);
    const w = chip({ as: 'selector', pins: { select: 'S', common: ['X', 'Y'], ways: ['X0', 'X1', 'Y0', 'Y1'] }, drive }, []);
    const y = on(w, 'D2 S', ['u:5V c:Y1', 'c:Y r:1', 'r:2 u:GND2'], { r: ['generic/resistor', { ohms: 10_000 }] });
    expect(y.set({ D2: 'low' }).volts('c', 'Y')).toBeCloseTo(0, 1);
    expect(y.set({ D2: 'high' }).volts('c', 'Y')).toBeCloseTo(4.94, 1);
  });

  it('gives a buzzer on its board the supply while the signal is 1', () => {
    const like = (limits: object) => {
      const id = chip({ as: 'switched', pins: { in: 'SIG' }, drive: undefined }, []);
      const limit = Object.fromEntries(Object.entries({ supplyVoltsMin: 4, supplyVoltsMax: 5, supplyMilliamps: 30, ...limits }).map(([k, value]) => [k, { value, source: 'x' }]));
      made.set(id, { ...made.get(id)!, category: 'sound', limits: limit } as Item);
      return on(id, 'D9 SIG');
    };
    const own = like({ toneHertz: 2300 });
    expect(own.set({ D9: 'low' }, 0.1).amps('c', 'VCC')).toBeCloseTo(0, 4);
    expect(own.bench.sound('c')).toBeUndefined();
    expect(own.set({ D9: 'high' }, 0.1).amps('c', 'VCC')).toBeCloseTo(0.03, 3);
    expect(own.bench.sound('c')).toEqual({ hertz: 2300, volume: 1 });
    // Only the end of a long time counts, and the pulses of a dimmed pin are one weaker tone.
    own.set({ D9: 'high' }, 0);
    own.bench.run(1);
    own.bench.setHands(new Map([['u', { pins: { D9: 'low' } }]]));
    own.bench.run(0.03);
    expect(own.bench.sound('c')).toBeUndefined();
    own.set({ D9: { hertz: 490, duty: 0.6 } }, 0.1);
    expect(own.bench.sound('c')!.volume).toBeLessThan(0.9);
    const plain = like({});
    plain.set({ D9: 'high' }, 0.1);
    plain.bench.sound('c');
    plain.set({}, 0.1);
    expect(plain.bench.sound('c')).toBeUndefined();
    plain.set({ D9: { hertz: 440, duty: 0.5 } }, 0.1);
    expect(plain.bench.sound('c')?.hertz).toBeCloseTo(440, -1);
    expect(plain.bench.sound('c')?.volume).toBeGreaterThan(0.8);
  });

  it('shows a current that has nothing to do with its own circuit', () => {
    const c = chip({ as: 'current-sensor', pins: { plus: 'IP', minus: 'IM', out: 'O' }, perAmp: 0.037, ohms: 0.01, drive: undefined }, ['O']);
    const d = on(c, '', ['b:+ r:1', 'r:2 c:IP', 'c:IM b:-'], { b: ['generic/battery-9v', {}], r: ['generic/resistor', { ohms: 10 }] });
    const s = d.set({});
    const amps = s.amps('c', 'IP')!;
    expect(amps).toBeGreaterThan(0.4);
    expect(s.volts('c', 'O')).toBeCloseTo(2.5 + amps * 0.185, 2);
  });

  it('jumps when a magnet comes and jumps back when it is far away', () => {
    const id = chip({ as: 'sensor', gives: { O: { of: 'field', at: [[2, 1], [5, 0]], share: true, ohms: 100, snaps: true } }, drive: undefined }, ['O']);
    made.set(id, { ...made.get(id)!, senses: [{ id: 'field' }] });
    const d = on(id, '');
    const at = (field: number) => (d.bench.setHands(new Map([['c', { sense: { field } }]])), d.bench.run(0.001), ones(d.bench.look(), ['O']));
    expect([0, 3, 6, 3, 1].map(at).join('')).toBe('11001');
  });

  it('holds a voltage and amplifies by a fixed number', () => {
    const c = chip({ as: 'shunt', pins: { cathode: 'K', anode: 'A', reference: 'REF' }, volts: 2.5, drive: undefined }, []);
    const d = on(c, '', ['u:5V r:1', 'r:2 c:K', 'c:K c:REF', 'c:A u:GND2'], { r: ['generic/resistor', { ohms: 1000 }] });
    expect(d.set({}).volts('c', 'K')).toBeCloseTo(2.5, 1);
    // As a switch its output only falls to about 2 V, which a pin with 5 V reads as 0 and one with 3.3 V does not.
    const s = wire({ u: uno, c: 'texas-instruments/tl431aclp', r: ['generic/resistor', { ohms: 1000 }] }, ['u:5V r:1', 'r:2 c:CATHODE', 'u:3V3 c:REF', 'c:ANODE u:GND2']);
    s.run(0.01);
    expect(s.look().volts('c', 'CATHODE')).toBeCloseTo(2, 1);
    const a = chip({ as: 'amplifiers', pins: { plus: 'P', minus: 'M', out: 'O' }, gain: 20 }, ['O']);
    const e = on(a, '', ['u:3V3 r:1', 'r:2 c:P', 'c:P q:1', 'q:2 u:GND2', 'u:GND2 c:M'], { r: ['generic/resistor', { ohms: 33_000 }], q: ['generic/resistor', { ohms: 1000 }] });
    const v = e.set({});
    expect(v.volts('c', 'O')).toBeCloseTo(2.5 + 20 * v.volts('c', 'P')!, 1);
  });
});

describe('inputs that do not reach as far as the supply', () => {
  const seen = (as: 'amplifiers' | 'comparators', wires: string[], pins: Record<string, PinHand>) =>
    new Desk(wire({ u: uno, a: chip({ as, pins: { plus: ['P'], minus: ['M'], out: ['O'] }, reach: [1, 1.5] }, ['O']) }, ['u:5V a:VCC', 'u:GND1 a:GND', ...wires])).set(pins).overloads.filter((o) => o.uid === 'a').map(({ kind, pin, value, max }) => [kind, pin, Math.round(value * 10) / 10 + 0, Math.round(max * 10) / 10]);

  it('an amplifier says which one is too near to ground or to the supply', () => {
    const wires = ['u:D8 a:P', 'a:O a:M'];
    expect(seen('amplifiers', wires, { D8: 'low' })).toEqual([['under', 'P', 0, 1]]);
    expect(seen('amplifiers', wires, { D8: 'high' })).toEqual([['over', 'P', 5, 3.5]]);
    expect(seen('amplifiers', ['u:3V3 a:P', 'a:O a:M'], {})).toEqual([]);
  });

  it('a comparator is right while one of its two inputs is where it should be', () => {
    expect(seen('comparators', ['u:D8 a:P', 'u:3V3 a:M'], { D8: 'high' })).toEqual([]);
    expect(seen('comparators', ['u:D8 a:P', 'u:D9 a:M'], { D8: 'high', D9: 'low' })).toEqual([['over', 'P', 5, 3.5]]);
  });
});
