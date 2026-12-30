import { describe, expect, it } from 'vitest';
import { checkProject, fitPart, powerBudget } from '../src/index.ts';
import { build, catalogue } from './fixtures.ts';

const rules = (...args: Parameters<typeof build>) => checkProject(build(...args), catalogue).map((f) => f.rule);

describe('checkProject', () => {
  it('has nothing to say about a correct light', () => expect(rules({ u: 'uno', r: 'resistor', d: 'led' }, 'u.D2-r.1 r.2-d.A d.K-u.GND1')).toEqual([]));
  it('has nothing to say about a correct sensor', () => expect(rules({ e: 'esp', b: 'bme' }, 'e.3V3-b.VCC e.GND-b.GND e.SDA-b.SDA e.SCL-b.SCL')).toEqual([]));
  it('lets a small part hang on a pin', () => expect(rules({ u: 'uno', b: 'bme' }, 'u.D2-b.VCC u.GND1-b.GND')).not.toContain('pin-current'));
  it('has nothing to say about an empty desk or loose parts', () => expect(rules({ u: 'uno', s: 'sonar', d: 'led' })).toEqual([]));

  const cases: [string, Record<string, string>, string][] = [
    ['short', { u: 'uno' }, 'u.5V-u.GND1'],
    ['two-supplies', { u: 'uno' }, 'u.5V-u.3V3'],
    ['led-no-resistor', { u: 'uno', d: 'led' }, 'u.D2-d.A d.K-u.GND1'],
    ['led-reversed', { u: 'uno', r: 'resistor', d: 'led' }, 'u.D2-r.1 r.2-d.K d.A-u.GND1'],
    ['too-many-volts', { e: 'esp', s: 'sonar' }, 'e.5V-s.VCC e.GND-s.GND e.IO4-s.ECHO'],
    ['too-many-volts', { u: 'uno', x: 'button3v' }, 'u.3V3-x.VCC u.GND1-x.GND u.D2-x.IN'],
    ['bus-volts', { u: 'uno', b: 'bme' }, 'u.3V3-b.VCC u.GND1-b.GND u.A4-b.SDA u.A5-b.SCL'],
    ['own-supply', { u: 'uno', l: 'driver' }, 'u.5V-l.VS u.GND1-l.GND u.D3-l.IN'],
    ['pin-current', { u: 'uno', a: 'beeper' }, 'u.D2-a.VCC u.GND1-a.GND'],
    ['power-peak', { u: 'uno', a: 'pump' }, 'u.5V-a.VCC u.GND1-a.GND'],
    ['supply-high', { u: 'uno', b: 'bme' }, 'u.5V-b.VCC u.GND1-b.GND'],
    ['supply-low', { e: 'esp', s: 'sonar' }, 'e.3V3-s.VCC e.GND-s.GND'],
    ['no-supply', { u: 'uno', s: 'sonar' }, 'u.GND1-s.GND u.D2-s.TRIG'],
    ['no-ground', { u: 'uno', s: 'sonar' }, 'u.5V-s.VCC u.D2-s.TRIG'],
    ['motor-on-pin', { u: 'uno', m: 'motor' }, 'u.D2-m.1 m.2-u.GND1'],
    ['motor-on-pin', { u: 'uno', s: 'servo' }, 'u.D2-s.VCC u.D3-s.SIG u.GND1-s.GND'],
    ['power', { u: 'uno', s: 'servo' }, 'u.5V-s.VCC u.D3-s.SIG u.GND1-s.GND'],
    ['no-common-ground', { u: 'uno', b: 'battery', s: 'servo' }, 'b.PLUS-s.VCC b.MINUS-s.GND u.D3-s.SIG'],
    ['swapped-i2c', { e: 'esp', b: 'bme' }, 'e.3V3-b.VCC e.GND-b.GND e.SDA-b.SCL e.SCL-b.SDA'],
    ['same-address', { e: 'esp', a: 'bme', b: 'bme' }, 'e.3V3-a.VCC e.GND-a.GND e.SDA-a.SDA e.SCL-a.SCL a.VCC-b.VCC a.GND-b.GND a.SDA-b.SDA a.SCL-b.SCL'],
    ['pin-note', { e: 'esp', r: 'resistor' }, 'e.IO5-r.1'],
    ['loose-end', { u: 'uno', r: 'resistor', d: 'led' }, 'r.2-d.A d.K-u.GND1'],
    ['same-row', { u: 'uno', d: 'led' }, 'u.D2-d.A d.A-d.K'],
    ['base-no-resistor', { u: 'uno', q: 'npn' }, 'u.D2-q.B q.E-u.GND1'],
    ['gate-weak', { e: 'esp', q: 'mosfet' }, 'e.IO4-q.G q.S-e.GND'],
    ['no-flyback', { u: 'uno', q: 'npn', r: 'resistor', m: 'motor' }, 'u.D2-r.1 r.2-q.B q.E-u.GND1 q.C-m.1 m.2-u.5V'],
    ['diode-short', { u: 'uno', d: 'diode' }, 'u.5V-d.A d.K-u.GND1'],
    ['cap-reversed', { u: 'uno', c: 'elko' }, 'u.3V3-c.- c.+-u.GND1'],
    ['cap-volts', { u: 'uno', c: 'elko' }, 'u.5V-c.+ c.--u.GND1'],
    ['led-no-resistor', { u: 'uno', q: 'npn', d: 'led' }, 'u.5V-d.A d.K-q.C q.E-u.GND1'],
    ['led-no-resistor', { u: 'uno', s: 'shift', d: 'led' }, 'u.5V-s.VCC s.GND-u.GND1 s.QA-d.A d.K-u.GND1'],
  ];
  for (const [rule, parts, wires] of cases) it(`finds "${rule}" in ${wires}`, () => expect(rules(parts, wires)).toContain(rule));

  it('has nothing to say about a motor with a transistor, a resistor and a diode', () =>
    expect(rules({ u: 'uno', q: 'npn', r: 'resistor', m: 'motor', d: 'diode' }, 'u.D2-r.1 r.2-q.B q.E-u.GND1 q.C-m.1 m.2-u.5V d.K-u.5V d.A-q.C')).toEqual([]));

  it('accepts a MOSFET that the board can open, and a capacitor that fits', () => {
    expect(rules({ u: 'uno', q: 'mosfet' }, 'u.D2-q.G q.S-u.GND1')).toEqual([]);
    expect(rules({ u: 'uno', c: 'elko' }, 'u.3V3-c.+ c.--u.GND1')).toEqual([]);
  });

  it('is quiet when the second sensor has another address', () => {
    const wires = 'e.3V3-a.VCC e.GND-a.GND e.SDA-a.SDA e.SCL-a.SCL a.VCC-b.VCC a.GND-b.GND a.SDA-b.SDA a.SCL-b.SCL';
    expect(rules({ e: 'esp', a: 'bme', b: { item: 'bme', props: { address: '0x77' } } }, wires)).toEqual([]);
  });

  it('accepts a divider between a 5 V signal and a 3.3 V pin', () =>
    expect(rules({ e: 'esp', s: 'sonar', a: 'resistor', b: 'resistor' }, 'e.5V-s.VCC e.GND-s.GND s.ECHO-a.1 a.2-e.IO4 a.2-b.1 b.2-e.GND')).toEqual([]));

  it('works out the current of a light', () => {
    const with_ = (ohms: number) => rules({ u: 'uno', r: { item: 'resistor', props: { ohms } }, d: 'led' }, 'u.D2-r.1 r.2-d.A d.K-u.GND1');
    expect(with_(47)).toEqual(['led-current']); // 64 mA
    expect(with_(120)).toEqual(['pin-current']); // 25 mA
    expect(with_(150)).toEqual([]); // 20 mA
    // From the 5V pin only the light itself is the limit.
    expect(rules({ u: 'uno', r: { item: 'resistor', props: { ohms: 120 } }, d: 'led' }, 'u.5V-r.1 r.2-d.A d.K-u.GND1')).toEqual([]);
  });

  it('knows that a blue light needs more volts than a red one', () => {
    const from = (board: string, color: string) => rules({ b: board, r: 'resistor', d: { item: 'led', props: { color } } }, `b.3V3-r.1 r.2-d.A d.K-b.${board === 'uno' ? 'GND1' : 'GND'}`);
    expect(from('esp', 'red')).toEqual([]);
    expect(from('esp', 'blue')).toEqual(['led-dim']);
  });

  it('finds the light without a resistor on a breadboard too', () =>
    expect(rules({ u: 'uno', b: { item: 'board', at: [0, 100] }, d: { item: 'led', at: [2.54 - 1.23, 100 + 2.54 * 2 - 8] } }, 'u.D2-b.e1 u.GND1-b.e2')).toEqual(['led-no-resistor']));

  it('writes numbers the way each language does', () => {
    const [f] = checkProject(build({ e: 'esp', s: 'sonar' }, 'e.5V-s.VCC e.GND-s.GND e.IO4-s.ECHO'), catalogue);
    expect(f?.text.tr).toContain('3,6 V');
    expect(f?.text.en).toContain('3.6 V');
  });
});

describe('powerBudget', () => {
  it('adds up what hangs on a power pin', () => {
    const [b] = powerBudget(build({ u: 'uno', s: 'sonar', m: 'servo' }, 'u.5V-s.VCC u.5V-m.VCC'), catalogue);
    expect(b).toMatchObject({ pin: '5V', volts: 5, max: 400, total: 715, unknown: 0 });
  });

  it('uses the limit of the pin when it has its own', () => {
    const [b] = powerBudget(build({ u: 'uno', s: 'bme' }, 'u.3V3-s.VCC'), catalogue);
    expect(b).toMatchObject({ pin: '3V3', max: 50 });
  });
});

describe('fitPart', () => {
  const get = (id: string) => catalogue.get(id)!;
  it('connects a 5 V sensor to a 5 V board', () => {
    const f = fitPart({ ...get('sonar'), limits: { ...get('sonar').limits, ioVoltsMax: { value: 5.5, source: 's' } } }, get('uno'));
    expect(f.level).toBe('ok');
    expect(f.wiring).toContainEqual(['VCC', '5V']);
  });
  it('asks for a divider between a 5 V sensor and a 3.3 V board', () => expect(fitPart(get('sonar'), get('esp')).level).toBe('extra'));
  it('wires a 3.3 V I2C sensor to its bus', () => {
    const f = fitPart(get('bme'), get('esp'));
    expect(f.level).toBe('ok');
    expect(f.wiring).toEqual([['VCC', '3V3'], ['GND', 'GND'], ['SCL', 'SCL'], ['SDA', 'SDA']]);
  });
  it('never says ok when data is missing', () => {
    const { ioVoltsMax: _, ...limits } = get('button3v').limits;
    expect(fitPart({ ...get('button3v'), limits }, get('uno')).level).toBe('unknown');
  });
  it('accepts a signal that does not exceed the supply of the part', () => expect(fitPart(get('sonar'), get('uno')).level).toBe('ok'));
  it('never feeds a motor driver from the board', () => {
    const f = fitPart(get('driver'), get('uno'));
    expect(f.level).toBe('extra');
    expect(f.wiring).toEqual([['GND', 'GND1'], ['IN', 'D3']]);
  });
  it('leaves pins alone that usually stay empty', () => expect(fitPart(get('bme'), get('esp')).wiring.map(([p]) => p)).not.toContain('INT'));
});
