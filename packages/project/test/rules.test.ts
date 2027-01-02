import { describe, expect, it } from 'vitest';
import { checkProject, fitPart, freeHole, powerBudget } from '../src/index.ts';
import { build as desk, load } from './desk.ts';
import { build, catalogue } from './fixtures.ts';

const rules = (...args: Parameters<typeof build>) => checkProject(build(...args), catalogue).map((f) => f.rule);

describe('a part that measures the current of another', () => {
  const rules = (parts: Parameters<typeof desk>[0], wires: string[]) => {
    const { project, items } = desk(parts, wires);
    return checkProject(project, items).map((f) => f.rule);
  };
  const meter = ['u:5V m:VCC', 'u:GND1 m:GND', 'u:A4 m:SDA', 'u:A5 m:SCL', 'u:5V m:VIN+'];
  it('is as good as a wire', () => {
    expect(rules({ u: 'arduino/uno-r3', m: 'adafruit/ina219-breakout', s: 'generic/hc-sr04' }, [...meter, 'm:VIN- s:VCC', 'u:GND1 s:GND', 'u:D2 s:Trig', 'u:D3 s:Echo'])).toEqual([]);
    expect(rules({ u: 'arduino/uno-r3', m: 'adafruit/ina219-breakout' }, [...meter, 'm:VIN- u:GND2'])).toContain('short');
    expect(rules({ u: 'arduino/uno-r3', m: 'adafruit/ina219-breakout', d: 'generic/led-5mm' }, [...meter, 'm:VIN- d:A', 'd:K u:GND2'])).toContain('led-no-resistor');
  });
});

describe('an output that only joins with ground', () => {
  const TI = 'texas-instruments/';
  const uno = 'arduino/uno-r3';
  const ohms = (value: number): [string, { ohms: number }] => ['generic/resistor', { ohms: value }];
  const about = (parts: Parameters<typeof desk>[0], wires: string[]) => {
    const { project, items } = desk(parts, wires);
    return checkProject(project, items).filter((f) => f.rule === 'open-output');
  };
  const chips: [string, string, string[]][] = [
    ['lm339n', '1OUT', ['u:5V c:VCC', 'u:GND1 c:GND']],
    ['lm393p', '1OUT', ['u:5V c:VCC', 'u:GND1 c:GND']],
    ['lm311p', 'COLOUT', ['u:5V c:VCC+', 'u:GND1 c:VCC-', 'u:GND2 c:EMITOUT']],
    ['drv5023ajqlpg', 'OUT', ['u:5V c:VCC', 'u:GND1 c:GND']],
  ];

  it.each(chips)('%s leaves the pin that reads it in the air', (chip, out, supply) => {
    const wires = [...supply, `c:${out} u:D2`];
    const [found, ...more] = about({ u: uno, c: TI + chip }, wires);
    expect(more).toEqual([]);
    expect(found).toMatchObject({ level: 'info', pins: [['c', out], ['u', 'D2']] });
    for (const said of [found!.text.tr, found!.text.en]) expect(said).toMatch(/10 kΩ.*INPUT_PULLUP/s);
    expect(about({ u: uno, c: TI + chip, r: ohms(10_000) }, [...wires, 'u:D2 r:1', 'r:2 u:5V'])).toEqual([]);
  });

  it('is quiet where the board of the output carries the resistor itself', () => {
    expect(about({ u: uno, d: 'pololu/drv8825-carrier' }, ['u:GND1 d:GND1', 'd:FLT u:D2'])).toEqual([]);
    expect(about({ u: uno, d: 'adafruit/drv8833-breakout' }, ['u:GND1 d:GND', 'd:FLT u:D2'])).toHaveLength(1);
  });

  it('is told more clearly where the pin has no resistor inside', () => {
    const [found] = about({ e: 'espressif/esp32-devkitc-v4', c: `${TI}drv5023ajqlpg` }, ['e:3V3 c:VCC', 'e:GND1 c:GND', 'c:OUT e:GPIO34']);
    expect(found?.level).toBe('caution');
    expect(found!.text.tr).toContain('3,3 V');
    for (const said of [found!.text.tr, found!.text.en]) expect(said).not.toContain('INPUT_PULLUP');
  });

  it('says nothing where something else lifts the wire, or where nobody reads it', () => {
    const wires = ['u:5V c:VCC', 'u:GND1 c:GND', 'c:OUT u:D2'];
    expect(about({ u: uno, c: `${TI}drv5023ajqlpg`, r: ohms(330), d: 'generic/led-5mm' }, [...wires, 'u:5V r:1', 'r:2 d:A', 'd:K u:D2'])).toEqual([]);
    expect(about({ u: uno, c: `${TI}drv5023ajqlpg`, r: ohms(330), d: 'generic/led-5mm' }, ['u:5V c:VCC', 'u:GND1 c:GND', 'u:5V r:1', 'r:2 d:A', 'd:K c:OUT'])).toEqual([]);
  });
});

describe('a loose input of a chip', () => {
  const TI = 'texas-instruments/';
  const loose = (chip: string, wires: string[], board = 'arduino/uno-r3') => {
    const { project, items } = desk({ u: board, c: TI + chip }, wires);
    return checkProject(project, items).filter((f) => f.rule === 'loose-input');
  };
  const register = ['u:5V c:VCC', 'u:GND1 c:GND', 'u:D2 c:SER', 'u:D3 c:SRCLK', 'u:D4 c:RCLK'];

  it('is named with the chip, in both languages', () => {
    const [found, ...more] = loose('sn74hc595n', register);
    expect(more).toEqual([]);
    expect(found).toMatchObject({ level: 'caution' });
    expect(found!.pins.map(([, pin]) => pin).sort()).toEqual(['OE', 'SRCLR']);
    expect(found!.text.tr).toMatch(/OE.*boşta/i);
    expect(found!.text.en).toMatch(/OE.*random/);
  });
  it('is quiet when every input has a wire', () => expect(loose('sn74hc595n', [...register, 'u:5V c:SRCLR', 'u:GND2 c:OE'])).toEqual([]));
  it('is not made better by joining two loose ones', () => expect(loose('sn74hc595n', [...register, 'c:SRCLR c:OE'])).toHaveLength(1));
  it('waits until the chip has its supply', () => expect(loose('sn74hc595n', ['u:D2 c:SER'])).toEqual([]));
  it('is no trouble for an old TTL chip, which reads it as 1', () => expect(loose('sn74ls00n', ['u:5V c:VCC', 'u:GND1 c:GND', 'u:D2 c:1A'])).toEqual([]));
});

describe('a diode that holds a pin below its limit', () => {
  const ohms = (value: number): [string, { ohms: number }] => ['generic/resistor', { ohms: value }];
  const high = (parts: Parameters<typeof desk>[0], wires: string[]) => {
    const { project, items } = desk(parts, wires);
    return checkProject(project, items).some((f) => f.rule === 'too-many-volts');
  };
  const nine = (diode?: string, ...wires: string[]) => high({ u: 'arduino/uno-r3', b: 'generic/battery-9v', r: ohms(1000), ...(diode ? { d: diode } : {}) }, ['b:- u:GND1', 'b:+ r:1', 'r:2 u:D2', ...wires]);

  it('may be a Zener diode to ground or a Schottky diode to the supply', () => {
    expect(nine()).toBe(true);
    expect(nine('vishay/1n4732a', 'd:K u:D2', 'd:A u:GND2')).toBe(false);
    expect(nine('vishay/bat85s', 'd:A u:D2', 'd:K u:5V')).toBe(false);
  });
  it('has to sit the right way round and must not drop too much', () => {
    expect(nine('vishay/bat85s', 'd:K u:D2', 'd:A u:5V')).toBe(true);
    // 0.7 V and more above 5 V are too much for this pin.
    expect(nine('vishay/1n4148', 'd:A u:D2', 'd:K u:5V')).toBe(true);
  });
  it('holds less with more current', () => {
    const esp = (r: number) => high({ e: 'espressif/esp32-devkitc-v4', r: ohms(r), d: 'vishay/bat85s' }, ['e:5V r:1', 'r:2 e:GPIO4', 'd:A e:GPIO4', 'd:K e:3V3']);
    expect([esp(10_000), esp(1000), esp(100)]).toEqual([false, false, true]);
  });
});

describe('checkProject', () => {
  it('has nothing to say about a correct light', () => expect(rules({ u: 'uno', r: 'resistor', d: 'led' }, 'u.D2-r.1 r.2-d.A d.K-u.GND1')).toEqual([]));
  it('has nothing to say about a correct sensor', () => expect(rules({ e: 'esp', b: 'bme' }, 'e.3V3-b.VCC e.GND-b.GND e.SDA-b.SDA e.SCL-b.SCL')).toEqual([]));
  it('lets a sensor with a low output measure on a 3.3 V board', () => expect(rules({ e: 'esp', w: 'warm' }, 'e.5V-w.VCC e.GND-w.GND e.IO4-w.OUT')).toEqual([]));
  it('measures the inputs of a chip by its own supply', () => {
    expect(rules({ e: 'esp', g: 'gate' }, 'e.3V3-g.VCC e.GND-g.GND e.IO4-g.IN')).toEqual([]);
    expect(rules({ u: 'uno', g: 'gate' }, 'u.5V-g.VCC u.GND1-g.GND u.D2-g.IN')).toEqual([]);
  });
  it('lets a small part hang on a pin', () => expect(rules({ u: 'uno', b: 'bme' }, 'u.D2-b.VCC u.GND1-b.GND')).not.toContain('pin-current'));
  it('lets a buzzer with a coil hang on a pin through a resistor', () => expect(rules({ u: 'uno', r: 'resistor', b: 'buzzer' }, 'u.D2-r.1 r.2-b.+ b.--u.GND1')).not.toContain('no-supply'));
  it('warns of measuring next to WiFi only where something is measured', () => {
    const esp = catalogue.get('esp')!;
    const board = { ...esp, pins: esp.pins.map((p) => (p.id === 'IO4' ? { ...p, notes: [{ level: 'caution' as const, text: { tr: 'WiFi', en: 'Analog reading does not work on this pin while WiFi is on.' }, source: 'x' }] } : p)) };
    const items = new Map([...catalogue, ['esp', board]]);
    const about = (part: string, pin: string) => checkProject(build({ e: 'esp', p: part }, `e.IO4-p.${pin}`), items).some((f) => f.rule === 'pin-note');
    expect([about('gate', 'IN'), about('sonar', 'ECHO'), about('warm', 'OUT'), about('resistor', '1')]).toEqual([false, false, true, true]);
  });
  it('has nothing to say about an empty desk or loose parts', () => expect(rules({ u: 'uno', s: 'sonar', d: 'led' })).toEqual([]));

  const cases: [string, Parameters<typeof build>[0], string][] = [
    ['short', { u: 'uno' }, 'u.5V-u.GND1'],
    ['two-supplies', { u: 'uno' }, 'u.5V-u.3V3'],
    ['led-no-resistor', { u: 'uno', d: 'led' }, 'u.D2-d.A d.K-u.GND1'],
    ['led-reversed', { u: 'uno', r: 'resistor', d: 'led' }, 'u.D2-r.1 r.2-d.K d.A-u.GND1'],
    ['too-many-volts', { e: 'esp', s: 'sonar' }, 'e.5V-s.VCC e.GND-s.GND e.IO4-s.ECHO'],
    ['too-many-volts', { u: 'uno', x: 'button3v' }, 'u.3V3-x.VCC u.GND1-x.GND u.D2-x.IN'],
    ['bus-volts', { u: 'uno', b: 'bme' }, 'u.3V3-b.VCC u.GND1-b.GND u.A4-b.SDA u.A5-b.SCL'],
    ['own-supply', { u: 'uno', l: 'driver' }, 'u.5V-l.VS u.GND1-l.GND u.D3-l.IN'],
    ['weak-signal', { e: 'esp', g: 'gate' }, 'e.5V-g.VCC e.GND-g.GND e.IO4-g.IN'],
    ['too-many-volts', { u: 'uno', g: 'gate' }, 'u.3V3-g.VCC u.GND1-g.GND u.D2-g.IN'],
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
    ['pin-current', { u: 'uno', s: 'speaker' }, 'u.D2-s.+ s.--u.GND1'],
    ['coil-hot', { u: 'uno', s: 'speaker' }, 'u.5V-s.+ s.--u.GND1'],
    ['coil-hot', { u: 'uno', q: 'npn', s: 'speaker' }, 'u.5V-s.+ s.--q.C q.E-u.GND1'],
    ['no-flyback', { u: 'uno', q: 'npn', s: 'speaker' }, 'u.5V-s.+ s.--q.C q.E-u.GND1'],
    ['coil-steady', { u: 'uno', b: 'buzzer' }, 'u.5V-b.+ b.--u.GND1'],
    ['zener-current', { m: 'mains', z: 'zener' }, 'm.PLUS-z.K z.A-m.MINUS'],
    ['zener-current', { m: 'mains', r: { item: 'resistor', props: { ohms: 47 } }, z: 'zener' }, 'm.PLUS-r.1 r.2-z.K z.A-m.MINUS'],
    ['weak-up', { u: 'uno', x: 'expander', r: { item: 'resistor', props: { ohms: 1000 } }, d: 'led' }, 'u.5V-x.VCC u.GND1-x.GND x.P0-r.1 r.2-d.A d.K-u.GND1'],
    ['dropout', { u: 'uno', a: 'adjust', r: { item: 'resistor', props: { ohms: 240 } }, s: { item: 'resistor', props: { ohms: 720 } } }, 'u.5V-a.IN a.OUT-r.1 r.2-a.ADJ a.ADJ-s.1 s.2-u.GND1'],
  ];
  for (const [rule, parts, wires] of cases) it(`finds "${rule}" in ${wires}`, () => expect(rules(parts, wires)).toContain(rule));

  it('lets the contacts of a relay module switch a circuit with a ground of its own', () => {
    const items = new Map([...catalogue, ['relays', load('generic/relay-module-5v-2')]]);
    const told = (more: string) => checkProject(build({ u: 'uno', b: 'battery', x: 'relays', m: 'motor', n: 'motor' }, `u.5V-x.VCC u.GND1-x.GND1 u.D2-x.IN1 b.PLUS-x.COM1 x.NO1-m.1 m.2-b.MINUS ${more}`), items).map((f) => f.rule);
    expect(told('')).not.toContain('no-common-ground');
    // The second relay of the module switches something of the board. That still joins nothing.
    expect(told('u.3V3-x.COM2 x.NO2-n.1 n.2-u.GND2')).not.toContain('no-common-ground');
    expect(told('b.PLUS-x.IN2')).toContain('no-common-ground');
  });
  it('accepts a speaker and a buzzer on a transistor with resistor and diode', () => {
    expect(rules({ u: 'uno', q: 'npn', b: 'resistor', r: { item: 'resistor', props: { ohms: 100 } }, s: 'speaker', d: 'diode' }, 'u.5V-r.1 r.2-s.+ s.--q.C q.E-u.GND1 u.D2-b.1 b.2-q.B d.K-s.+ d.A-s.-')).toEqual([]);
    expect(rules({ u: 'uno', q: 'npn', b: 'resistor', s: 'buzzer', d: 'diode' }, 'u.5V-s.+ s.--q.C q.E-u.GND1 u.D2-b.1 b.2-q.B d.K-s.+ d.A-s.-')).toEqual([]);
  });
  it('accepts a light that an expander connects to ground', () =>
    expect(rules({ u: 'uno', x: 'expander', r: { item: 'resistor', props: { ohms: 1000 } }, d: 'led' }, 'u.5V-x.VCC u.GND1-x.GND u.5V-r.1 r.2-d.A d.K-x.P0')).toEqual([]));
  it('knows that a Zener diode protects a pin', () => {
    const parts = { u: 'uno', m: 'mains', r: { item: 'resistor', props: { ohms: 1000 } } };
    expect(rules(parts, 'm.PLUS-r.1 r.2-u.D2 m.MINUS-u.GND1')).toContain('too-many-volts');
    expect(rules({ ...parts, z: 'zener' }, 'm.PLUS-r.1 r.2-u.D2 m.MINUS-u.GND1 z.K-u.D2 z.A-u.GND2')).toEqual([]);
  });
  it('works out what an adjustable regulator gives', () => {
    const parts = (ohms: number) => ({ m: 'mains', a: 'adjust', r: { item: 'resistor', props: { ohms: 240 } }, s: { item: 'resistor', props: { ohms } }, b: 'bme' });
    const wires = 'm.PLUS-a.IN a.OUT-r.1 r.2-a.ADJ a.ADJ-s.1 s.2-m.MINUS a.OUT-b.VCC b.GND-m.MINUS';
    expect(rules(parts(390), wires)).toEqual([]);
    const [high] = checkProject(build(parts(720), wires), catalogue);
    expect(high).toMatchObject({ rule: 'supply-high' });
    expect(high!.text.en).toContain('5 V');
    // Without the resistors nobody knows, and nothing is claimed.
    expect(rules({ m: 'mains', a: 'adjust', b: 'bme' }, 'm.PLUS-a.IN a.OUT-b.VCC b.GND-m.MINUS')).toEqual([]);
  });
  it('believes the voltage that was set with a screw', () => {
    const wires = 'm.PLUS-s.IN m.MINUS-s.GND s.OUT-b.VCC b.GND-m.MINUS';
    expect(rules({ m: 'mains', s: 'screw', b: 'bme' }, wires)).toEqual(['supply-high']);
    expect(rules({ m: 'mains', s: { item: 'screw', props: { volts: 3.3 } }, b: 'bme' }, wires)).toEqual([]);
  });

  it('writes whole sentences in both languages', () => {
    // The names in the test catalogue are written small.
    const names = [...catalogue.values()].flatMap((i) => [i.name, ...i.pins.map((p) => p.id)]);
    for (const [, parts, wires] of cases) for (const { title, text } of checkProject(build(parts, wires), catalogue)) for (const said of [title.tr, title.en, text.tr, text.en]) if (!names.some((n) => said.startsWith(n))) expect(said).toMatch(/^[^a-zçğıöşü].*[^\s]$/);
  });

  it('has nothing to say about a motor with a transistor, a resistor and a diode', () =>
    expect(rules({ u: 'uno', q: 'npn', r: 'resistor', m: 'motor', d: 'diode' }, 'u.D2-r.1 r.2-q.B q.E-u.GND1 q.C-m.1 m.2-u.5V d.K-u.5V d.A-q.C')).toEqual([]));

  it('accepts a MOSFET that the board can open, and a capacitor that fits', () => {
    expect(rules({ u: 'uno', q: 'mosfet' }, 'u.D2-q.G q.S-u.GND1')).toEqual([]);
    expect(rules({ u: 'uno', c: 'elko' }, 'u.3V3-c.+ c.--u.GND1')).toEqual([]);
  });

  const ohm = (ohms: number) => ({ item: 'resistor', props: { ohms } });
  const more: [string, string[], Parameters<typeof build>[0], string][] = [
    // The board can hurt itself with its own 5 V pin
    ['5 V on a 3.3 V pin of the same board', ['too-many-volts'], { e: 'esp' }, 'e.5V-e.IO4'],
    ['5 V on a 5 V pin', [], { u: 'uno' }, 'u.5V-u.D2'],
    // Buttons, switches and knobs
    ['a button between 5V and GND', ['short-closed'], { u: 'uno', b: 'press' }, 'u.5V-b.1 b.3-u.GND1'],
    ['a button between 5V and a pin that is tied to GND', ['short-closed'], { u: 'uno', b: 'press' }, 'u.5V-b.1 b.3-u.D2 u.D2-u.GND1'],
    ['a button and a switch in a row that short the supply', ['short-closed'], { u: 'uno', b: 'press', s: 'slide' }, 'u.5V-b.1 b.3-s.2 s.1-u.GND1'],
    ['a switch that chooses between 5V and GND', [], { u: 'uno', s: 'slide' }, 'u.5V-s.1 u.GND1-s.3 s.2-u.D2'],
    ['a button with a resistor to GND', [], { u: 'uno', b: 'press', r: ohm(10000) }, 'u.5V-b.1 b.3-u.D2 u.D2-r.1 r.2-u.GND1'],
    ['the same with 5 V on a 3.3 V board', ['too-many-volts'], { e: 'esp', b: 'press', r: ohm(10000) }, 'e.5V-b.1 b.3-e.IO4 e.IO4-r.1 r.2-e.GND'],
    ['a knob between 5V and GND on a 3.3 V board', ['too-many-volts'], { e: 'esp', p: 'knob' }, 'e.5V-p.1 p.3-e.GND p.2-e.IO4'],
    ['a knob between 3V3 and GND', [], { e: 'esp', p: 'knob' }, 'e.3V3-p.1 p.3-e.GND p.2-e.IO4'],
    ['a knob whose wiper sits on GND', ['short-closed'], { u: 'uno', p: 'knob' }, 'u.5V-p.1 p.2-u.GND1'],
    ['a button turned by 90 degrees', ['same-row'], { u: 'uno', b: 'press' }, 'u.D2-b.1 u.GND1-b.4 b.1-b.3 u.D3-b.2'],
    ['a button with both wires on one end', ['loose-end'], { u: 'uno', b: 'press' }, 'u.D2-b.1 b.2-u.D3'],
    ['a switch with its legs in one row', ['same-row'], { u: 'uno', s: 'slide' }, 'u.D2-s.1 s.1-s.2 s.2-s.3'],
    // Resistors on the way to a pin
    ['a pull-up to 5 V on a 3.3 V pin', ['too-many-volts'], { e: 'esp', r: ohm(10000) }, 'e.5V-r.1 r.2-e.IO4'],
    ['a divider that divides too little', ['too-many-volts'], { e: 'esp', a: ohm(1000), b: ohm(10000) }, 'e.5V-a.1 a.2-e.IO4 a.2-b.1 b.2-e.GND'],
    ['a divider of 1 k and 2 k', [], { e: 'esp', a: ohm(1000), b: ohm(2000) }, 'e.5V-a.1 a.2-e.IO4 a.2-b.1 b.2-e.GND'],
    ['a light sensor on 5 V and a 3.3 V pin', ['too-many-volts'], { e: 'esp', l: 'ldr', r: ohm(10000) }, 'e.5V-l.1 l.2-e.IO4 e.IO4-r.1 r.2-e.GND'],
    ['a light sensor on 3.3 V', [], { e: 'esp', l: 'ldr', r: ohm(10000) }, 'e.3V3-l.1 l.2-e.IO4 e.IO4-r.1 r.2-e.GND'],
    // Lights
    ['a light behind a switch', ['led-no-resistor'], { b: 'battery', s: 'slide', d: 'led' }, 'b.PLUS-s.2 s.1-d.A d.K-b.MINUS'],
    ['a light with a switch in the minus wire', ['led-no-resistor'], { u: 'uno', s: 'press', d: 'led' }, 'u.5V-d.A d.K-s.1 s.3-u.GND1'],
    ['two lights in a row without a resistor', ['led-no-resistor'], { b: 'battery', c: 'led', d: 'led' }, 'b.PLUS-c.A c.K-d.A d.K-b.MINUS'],
    ['two blue lights in a row on 5 V', ['led-dim'], { u: 'uno', r: 'resistor', c: { item: 'led', props: { color: 'blue' } }, d: { item: 'led', props: { color: 'blue' } } }, 'u.5V-r.1 r.2-c.A c.K-d.A d.K-u.GND1'],
    ['a light held by a transistor with a resistor at its foot', [], { b: 'battery', q: 'npn', r: ohm(330), p: ohm(100000), d: 'led' }, 'b.PLUS-d.A d.K-q.C q.E-r.1 r.2-b.MINUS b.PLUS-p.1 p.2-q.B'],
    ['a light on the wiper of a knob', ['led-no-resistor'], { u: 'uno', p: 'knob', d: 'led' }, 'u.5V-p.1 p.3-u.GND1 p.2-d.A d.K-u.GND1'],
    ['a light with a small resistor behind a switch', ['led-current'], { b: 'battery', s: 'slide', r: ohm(47), d: 'led' }, 'b.PLUS-s.2 s.1-r.1 r.2-d.A d.K-b.MINUS'],
    ['a light from 5V to a pin', ['led-no-resistor'], { u: 'uno', d: 'led' }, 'u.5V-d.A d.K-u.D2'],
    ['the same with a resistor', [], { u: 'uno', d: 'led', r: 'resistor' }, 'u.5V-r.1 r.2-d.A d.K-u.D2'],
    ['the same the wrong way round', ['led-reversed'], { u: 'uno', d: 'led', r: 'resistor' }, 'u.5V-r.1 r.2-d.K d.A-u.D2'],
    ['a light between two pins', ['led-no-resistor'], { u: 'uno', d: 'led' }, 'u.D2-d.A d.K-u.D3'],
    ['a pin that measures the voltage of a light', [], { u: 'uno', d: 'led', r: 'resistor' }, 'u.5V-r.1 r.2-d.A d.K-u.GND1 u.A0-d.A'],
    ['a pin that measures at the minus leg', [], { u: 'uno', d: 'led', r: 'resistor' }, 'u.5V-d.A d.K-r.1 r.2-u.GND1 u.A0-d.K'],
    ['a pin that measures a light which another pin feeds', [], { u: 'uno', d: 'led', r: ohm(10000) }, 'u.A0-r.1 r.2-d.A d.K-u.GND1 u.A1-d.A'],
    ['a light between two such pins without a resistor', ['led-no-resistor'], { u: 'uno', d: 'led' }, 'u.A0-d.A d.K-u.GND1'],
    ['two resistors side by side', ['pin-current'], { u: 'uno', a: 'resistor', b: 'resistor', d: 'led' }, 'u.D2-a.1 u.D2-b.1 a.2-d.A b.2-d.A d.K-u.GND1'],
    ['a weak resistor beside a strong one', ['led-current'], { u: 'uno', a: ohm(10000), b: ohm(10), d: 'led' }, 'u.D2-a.1 u.D2-b.1 a.2-d.A b.2-d.A d.K-u.GND1'],
    ['a pull-down beside a missing resistor', ['led-current'], { u: 'uno', a: ohm(10000), b: ohm(10), d: 'led' }, 'a.1-d.A a.2-u.GND1 u.D2-b.1 b.2-d.A d.K-u.GND1'],
    // One pin, several parts
    ['three lights on one pin', ['pin-current'], { u: 'uno', a: 'resistor', b: 'resistor', c: 'resistor', x: 'led', y: 'led', z: 'led' }, 'u.D2-a.1 a.2-x.A x.K-u.GND1 u.D2-b.1 b.2-y.A y.K-u.GND1 u.D2-c.1 c.2-z.A z.K-u.GND1'],
    ['two lights behind one resistor', [], { u: 'uno', a: 'resistor', x: 'led', y: 'led' }, 'u.D2-a.1 a.2-x.A a.2-y.A x.K-u.GND1 y.K-u.GND1'],
    // Supplies
    ['a beeper behind a switch', [], { b: 'battery', s: 'slide', a: 'beeper' }, 'b.PLUS-s.2 s.1-a.VCC a.GND-b.MINUS'],
    ['a beeper with a switch in the minus wire', [], { b: 'battery', s: 'slide', a: 'beeper' }, 'b.PLUS-a.VCC a.GND-s.2 s.1-b.MINUS'],
    ['a beeper on a transistor', [], { u: 'uno', q: 'npn', r: ohm(1000), a: 'beeper' }, 'u.D2-r.1 r.2-q.B q.E-u.GND1 u.5V-a.VCC a.GND-q.C'],
    ['plus and minus swapped', ['swapped-supply'], { u: 'uno', a: 'beeper' }, 'u.5V-a.GND u.GND1-a.VCC'],
    ['too few volts for the board', ['supply-low'], { u: 'uno', b: 'battery' }, 'b.PLUS-u.VIN b.MINUS-u.GND1'],
    ['two batteries in a row for the board', [], { u: 'uno', a: 'battery', b: 'battery' }, 'a.MINUS-b.PLUS a.PLUS-u.VIN b.MINUS-u.GND1'],
    ['three batteries in a row for the board', ['supply-high'], { u: 'uno', a: 'battery', b: 'battery', c: 'battery' }, 'a.MINUS-b.PLUS b.MINUS-c.PLUS a.PLUS-u.VIN c.MINUS-u.GND1'],
    ['two batteries in a ring', ['short'], { a: 'battery', b: 'battery' }, 'a.MINUS-b.PLUS a.PLUS-b.MINUS'],
    ['a regulator between battery and sensor', [], { a: 'battery', b: 'battery', r: 'regulator', s: 'beeper' }, 'a.MINUS-b.PLUS a.PLUS-r.IN r.GND-b.MINUS r.OUT-s.VCC s.GND-b.MINUS'],
    ['a regulator without ground', ['no-ground'], { a: 'battery', b: 'battery', r: 'regulator' }, 'a.MINUS-b.PLUS a.PLUS-r.IN'],
    ['a relay that switches a circuit of its own', [], { u: 'uno', k: 'relay', b: 'battery', m: 'motor' }, 'u.5V-k.VCC u.GND1-k.GND u.D2-k.IN b.PLUS-k.COM k.NO-m.1 m.2-b.MINUS'],
    // Lights inside a part
    ['a coloured light with one resistor for each colour', [], { u: 'uno', a: 'resistor', b: 'resistor', c: 'resistor', l: 'rgb' }, 'u.D2-a.1 a.2-l.R u.D3-b.1 b.2-l.G u.A0-c.1 c.2-l.B l.K-u.GND1'],
    ['one colour without a resistor', ['led-no-resistor'], { u: 'uno', a: 'resistor', l: 'rgb' }, 'u.D2-a.1 a.2-l.R u.D3-l.G l.K-u.GND1'],
    ['an optocoupler that keeps two circuits apart', [], { u: 'uno', r: 'resistor', o: 'opto', b: 'battery', q: ohm(1000), d: 'led' }, 'u.D2-r.1 r.2-o.A o.K-u.GND1 b.PLUS-q.1 q.2-d.A d.K-o.C o.E-b.MINUS'],
    ['an optocoupler without a resistor', ['led-no-resistor'], { u: 'uno', o: 'opto' }, 'u.D2-o.A o.K-u.GND1'],
    // Open outputs only pull down
    ['an open output of a 5 V chip with a pull-up to 3.3 V', [], { e: 'esp', o: 'open', r: ohm(10000) }, 'e.5V-o.VCC e.GND-o.GND e.3V3-r.1 r.2-o.OUT o.OUT-e.IO4'],
    ['an input on GND beside a voltage divider', [], { e: 'esp', a: ohm(10000), b: ohm(10000) }, 'e.5V-a.1 a.2-b.1 b.2-e.GND e.GND-e.IO4'],
    // Legs choose the address
    ['two memories with the same address legs', ['same-address'], { e: 'esp', a: 'memory', b: 'memory' }, 'e.3V3-a.VCC e.GND-a.GND e.SDA-a.SDA e.SCL-a.SCL e.3V3-b.VCC e.GND-b.GND e.SDA-b.SDA e.SCL-b.SCL b.A1-e.GND'],
    ['two memories with different address legs', [], { e: 'esp', a: 'memory', b: 'memory' }, 'e.3V3-a.VCC e.GND-a.GND e.SDA-a.SDA e.SCL-a.SCL e.3V3-b.VCC e.GND-b.GND e.SDA-b.SDA e.SCL-b.SCL b.A1-e.3V3'],
    // One leg with an address for each thing it is joined to
    ['two chips with the same address leg', ['same-address'], { e: 'esp', a: 'thermo', b: 'thermo', r: ohm(4700), s: ohm(4700) }, 'e.3V3-a.VCC e.GND-a.GND e.SDA-a.SDA e.SCL-a.SCL e.3V3-b.VCC e.GND-b.GND e.SDA-b.SDA e.SCL-b.SCL e.3V3-r.1 r.2-e.SDA e.3V3-s.1 s.2-e.SCL b.A0-e.GND'],
    ['two chips, one with its address leg at plus', [], { e: 'esp', a: 'thermo', b: 'thermo', r: ohm(4700), s: ohm(4700) }, 'e.3V3-a.VCC e.GND-a.GND e.SDA-a.SDA e.SCL-a.SCL e.3V3-b.VCC e.GND-b.GND e.SDA-b.SDA e.SCL-b.SCL e.3V3-r.1 r.2-e.SDA e.3V3-s.1 s.2-e.SCL b.A0-e.3V3'],
    ['two chips, one with its address leg at SDA', [], { e: 'esp', a: 'thermo', b: 'thermo', r: ohm(4700), s: ohm(4700) }, 'e.3V3-a.VCC e.GND-a.GND e.SDA-a.SDA e.SCL-a.SCL e.3V3-b.VCC e.GND-b.GND e.SDA-b.SDA e.SCL-b.SCL e.3V3-r.1 r.2-e.SDA e.3V3-s.1 s.2-e.SCL b.A0-b.SDA'],
    ['two chips, one with its address leg at SCL', [], { e: 'esp', a: 'thermo', b: 'thermo', r: ohm(4700), s: ohm(4700) }, 'e.3V3-a.VCC e.GND-a.GND e.SDA-a.SDA e.SCL-a.SCL e.3V3-b.VCC e.GND-b.GND e.SDA-b.SDA e.SCL-b.SCL e.3V3-r.1 r.2-e.SDA e.3V3-s.1 s.2-e.SCL a.A0-a.SCL'],
    ['a chip without resistors on its I2C lines', ['no-pull-up'], { e: 'esp', a: 'thermo' }, 'e.3V3-a.VCC e.GND-a.GND e.SDA-a.SDA e.SCL-a.SCL'],
    ['such a chip beside a module that brings them', [], { e: 'esp', a: 'thermo', b: 'bme' }, 'e.3V3-a.VCC e.GND-a.GND e.SDA-a.SDA e.SCL-a.SCL e.3V3-b.VCC e.GND-b.GND e.SDA-b.SDA e.SCL-b.SCL'],
    ['two circuits that do not touch', [], { u: 'uno', r: 'resistor', d: 'led', b: 'battery', q: ohm(330), e: 'led' }, 'u.D2-r.1 r.2-d.A d.K-u.GND1 b.PLUS-q.1 q.2-e.A e.K-b.MINUS'],
  ];
  for (const [what, want, parts, wires] of more) it(`says ${want.join(', ') || 'nothing'} about ${what}`, () => expect(rules(parts, wires)).toEqual(want));

  it('warns only a little when the current stays small', () => {
    const level = (...args: Parameters<typeof build>) => checkProject(build(...args), catalogue).find((f) => f.rule === 'too-many-volts')?.level;
    expect(level({ e: 'esp', r: ohm(10000) }, 'e.5V-r.1 r.2-e.IO4')).toBe('caution');
    expect(level({ e: 'esp', b: 'press' }, 'e.5V-b.1 b.3-e.IO4')).toBe('danger');
  });

  it('calls it a danger when a pin gives more than it survives', () => {
    const [f] = checkProject(build({ u: 'uno', a: 'beeper', b: 'beeper' }, 'u.D2-a.VCC u.D2-b.VCC u.GND1-a.GND u.GND1-b.GND'), catalogue);
    expect(f).toMatchObject({ rule: 'pin-current', level: 'danger' });
    expect(f?.text.en).toContain('60 mA');
  });

  it('does not contradict itself when it rounds', () => {
    // 5 V, 2 V and 150 Ω make exactly the 20 mA that are allowed.
    for (const ohms of [146, 147, 148, 150]) for (const f of checkProject(build({ u: 'uno', r: ohm(ohms), d: 'led' }, 'u.D2-r.1 r.2-d.A d.K-u.GND1'), catalogue)) expect(f.text.en).not.toContain('About 20 mA');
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

  it('notices that the rows of a breadboard join both sides of a module', () => {
    const at = (x: number, y: number) => checkProject(build({ b: { item: 'board', at: [0, 100] }, m: { item: 'twosided', at: [x, y] } }, ''), catalogue);
    const found = at(1.27, 101.27).filter((f) => f.rule === 'same-row');
    expect(found.map((f) => f.pins)).toEqual([[['m', 'SDA'], ['m', 'OUT']]]);
    // Pushed in with one side only.
    expect(at(1.27, 101.27 + 2.54 * 3).filter((f) => f.rule === 'same-row')).toEqual([]);
  });

  it('lets only one end into a hole of a breadboard', () => {
    const two = build({ u: 'uno', b: { item: 'board', at: [0, 100] }, d: { item: 'led', at: [2.54 - 1.23, 100 + 2.54 * 2 - 8] } }, 'u.D2-b.e1 u.GND1-b.e1');
    expect(checkProject(two, catalogue).filter((f) => f.rule === 'full-hole').map((f) => f.pins)).toEqual([[['b', 'e1']]]);
    // A new wire goes into the closest hole of the row that is free, and into the meant one when it is free itself.
    const next = freeHole(two, catalogue, ['b', 'e1']);
    expect(next[1]).toMatch(/^[a-d]1$/);
    expect(freeHole(two, catalogue, next)).toBe(next);
    expect(freeHole(two, catalogue, ['u', 'D2'])).toEqual(['u', 'D2']);
  });

  it('writes numbers the way each language does', () => {
    const [f] = checkProject(build({ e: 'esp', s: 'sonar' }, 'e.5V-s.VCC e.GND-s.GND e.IO4-s.ECHO'), catalogue);
    expect(f?.text.tr).toContain('3,6 V');
    expect(f?.text.en).toContain('3.6 V');
  });
});

describe('circuits that are fine', () => {
  const UNO = 'arduino/uno-r3';
  const ADAPTER = 'mean-well/gst25a12-p1j';
  const rules = (parts: Parameters<typeof desk>[0], wires: string[]) => {
    const { project, items } = desk(parts, wires);
    return checkProject(project, items).map((f) => f.rule);
  };

  it.each(['sparkfun/tb6612fng-driver', 'adafruit/tb6612-breakout'])('counts the signals of %s by the supply of its chip, not by that of the motors', (driver) => {
    const wires = ['b:+ d:VM', 'b:- d:GND', 'u:5V d:VCC', 'u:GND1 d:GND2', 'u:D3 d:PWMA', 'u:D4 d:AIN1', 'u:D5 d:AIN2', 'u:D6 d:STBY', 'm:M1 d:AO1', 'm:M2 d:AO2'];
    expect(rules({ u: UNO, b: 'generic/battery-aa-4', d: driver, m: 'generic/dc-motor-130' }, wires)).not.toContain('weak-signal');
    expect(rules({ u: 'raspberry-pi/pico', b: 'generic/battery-aa-4', d: driver, m: 'generic/dc-motor-130' }, ['b:+ d:VM', 'b:- d:GND', 'u:VBUS d:VCC', 'u:GND1 d:GND2', 'u:GP3 d:PWMA', 'm:M1 d:AO1', 'm:M2 d:AO2'])).toContain('weak-signal');
  });

  it('lets a driver feed a part, and looks at the volts it passes on', () => {
    const fan = (supply: string) => rules({ u: UNO, b: supply, s: 'seeed/grove-mosfet', f: 'sunon/mf40100v1-1000u-a99' }, ['b:+ s:VIN', 'b:- s:GND2', 'u:D3 s:SIG', 'u:5V s:VCC', 'u:GND1 s:GND', 'f:+ s:OUT', 'f:- s:GND3']);
    expect(fan('generic/battery-aa-4')).not.toContain('no-supply');
    expect(fan(ADAPTER)).toContain('supply-high');
  });

  it('knows that a pin on ground stays there when a button joins it with another one', () => {
    const wires = ['u:5V a:VS', 'u:GND1 a:GND', 'u:GND1 a:-INPUT', 'u:D2 k:1', 'k:3 u:GND2'];
    expect(rules({ u: UNO, a: 'texas-instruments/lm386n', k: 'generic/push-button-6mm' }, wires)).not.toContain('too-many-volts');
    expect(rules({ u: UNO, a: 'texas-instruments/lm386n', k: 'generic/push-button-6mm' }, ['u:5V a:VS', 'u:GND1 a:GND', 'a:-INPUT k:3', 'u:5V k:1'])).toContain('too-many-volts');
  });

  it.each([
    ['m5stack/unit-color', ['SDA', 'SCL'], []],
    ['m5stack/unit-dual-button', ['RED', 'BLUE'], []],
    ['m5stack/unit-limit', ['OUT'], []],
    ['m5stack/unit-tof', ['SDA', 'SCL'], ['bus-volts']],
    ['generic/hc-sr04', ['Echo'], ['too-many-volts']],
  ])('knows how many volts the signals of %s have when it gets 5 V', (part, pins, expected) => {
    const supply = load(part).pins.find((p) => p.kind === 'supply')!.id;
    const ground = load(part).pins.find((p) => p.kind === 'ground')!.id;
    const found = rules({ u: 'espressif/esp32-devkitc-v4', p: part }, [`u:5V p:${supply}`, `u:GND1 p:${ground}`, ...pins.map((pin, i) => `u:${['GPIO21', 'GPIO22'][i]} p:${pin}`)]);
    expect(found.filter((rule) => rule === 'bus-volts' || rule === 'too-many-volts')).toEqual(expected);
  });

  it('asks for no common ground where a contact or a light keeps two circuits apart', () => {
    const reed = ['u:5V s:VCC', 'u:GND1 s:GND', 'u:D3 s:SIG', 'b:+ s:SW1', 's:SW2 r:1', 'r:2 d:A', 'd:K b:-'];
    expect(rules({ u: UNO, s: 'seeed/grove-dry-reed-relay', b: 'generic/battery-aa-4', r: 'generic/resistor', d: 'generic/led-5mm' }, reed)).not.toContain('no-common-ground');
    const steps = ['b:+ s:VCC', 'b:- s:GND', 'u:D3 s:PUL+', 'u:D4 s:DIR+', 'u:GND1 s:PUL-', 'u:GND1 s:DIR-', 'm:A+ s:A+', 'm:A- s:A-', 'm:B+ s:B+', 'm:B- s:B-'];
    expect(rules({ u: UNO, b: ADAPTER, s: 'dfrobot/tb6600-driver', m: 'stepperonline/17hs13-0404s1' }, steps)).not.toContain('no-common-ground');
    // The switches of a chip have one ground with it.
    const chip = ['u:5V s:VDD', 'u:GND1 s:VSS', 'u:D3 s:CONTROL A', 'b:+ s:SIG A IN/OUT', 's:SIG A OUT/IN r:1', 'r:2 b:-'];
    expect(rules({ u: UNO, s: 'texas-instruments/cd4066be', b: 'generic/battery-aa-4', r: 'generic/resistor' }, chip)).toContain('no-common-ground');
    // Light switches a triac, a field tells the current, and a relay on the board itself has contacts of its own.
    const load = { b: 'generic/battery-aa-4', m: 'generic/dc-motor-130' };
    const apart: [Record<string, string>, string[]][] = [
      [{ u: UNO, r: 'generic/resistor', s: 'onsemi/moc3021m', ...load }, ['u:D3 r:1', 'r:2 s:A', 's:K u:GND1', 'b:+ m:M1', 'm:M2 s:MT2', 's:MT1 b:-']],
      [{ u: UNO, s: 'generic/acs712-module', ...load }, ['u:5V s:VCC', 'u:GND1 s:GND', 'u:A0 s:OUT', 'b:+ s:IPP', 's:IPN m:M1', 'm:M2 b:-']],
      [{ u: 'olimex/esp32-evb', ...load }, ['b:+ u:COM1', 'u:NO1 m:M1', 'm:M2 b:-']],
    ];
    for (const [parts, wires] of apart) expect(rules(parts, wires), wires.join()).not.toContain('no-common-ground');
  });

  it('counts the adapter and not the board when both lie on one line', () => {
    const five = { u: UNO, b: 'mean-well/sga12e05-p1j', s: 'towerpro/sg90', p: 'adafruit/pca9685-servo-driver' };
    const wires = ['b:+ u:5V', 'b:- u:GND1', 'b:+ s:VCC', 'b:- s:GND', 'u:D9 s:Signal', 'b:+ p:VSERVO', 'b:- p:GNDSERVO', 'u:5V p:VCC', 'u:GND2 p:GND'];
    expect(rules(five, wires).filter((rule) => /supply|power/.test(rule))).toEqual([]);
    expect(rules(five, wires.filter((w) => !/^b:\+ u:|^b:. s:|^b:\+ p/.test(w)).concat('u:5V p:VSERVO'))).toContain('own-supply');
  });

  it('does not call a light dim behind a circuit that makes more volts than it gets', () => {
    const esp = 'espressif/esp32-devkitc-v4';
    const lamp: [string, Record<string, string>] = ['generic/led-5mm', { color: 'blue' }];
    const pump = { u: esp, d: 'onsemi/1n5819', e: 'onsemi/1n5819', c: 'generic/capacitor-electrolytic', f: 'generic/capacitor-electrolytic', r: 'generic/resistor', l: lamp };
    const wires = ['u:3V3 d:A', 'd:K c:+', 'c:- u:GPIO25', 'd:K e:A', 'e:K f:+', 'f:- u:GND1', 'e:K r:1', 'r:2 l:A', 'l:K u:GND2'];
    expect(rules(pump, wires)).not.toContain('led-dim');
    // Without the pin that moves the capacitor nothing lifts it.
    expect(rules(pump, wires.map((w) => (w === 'c:- u:GPIO25' ? 'c:- u:GND1' : w)))).toContain('led-dim');
  });
});

describe('powerBudget', () => {
  it('adds up what hangs on a power pin', () => {
    const [b] = powerBudget(build({ u: 'uno', s: 'sonar', m: 'servo' }, 'u.5V-s.VCC u.5V-m.VCC'), catalogue);
    expect(b).toMatchObject({ pin: '5V', volts: 5, max: 400, total: 715, unknown: 0 });
  });

  it('counts a bare motor or coil, whatever switches it', () => {
    const uses = (parts: Record<string, string>, wires: string[]) => {
      const { project, items } = desk(parts, wires);
      return powerBudget(project, items).flatMap((b) => b.uses.filter((u) => u.uid === 'm').map((u) => [b.uid, b.pin, u.milliamps]));
    };
    // A module with a transistor, a bare transistor below the motor, a driver with two bridges.
    expect(uses({ b: 'mean-well/gst25a12-p1j', s: 'adafruit/mosfet-driver', m: 'adafruit/412-solenoid-12v' }, ['b:+ s:V+', 'b:- s:GND', 'm:+ s:OUT+', 'm:- s:OUT-'])).toEqual([['b', '+', 300]]);
    expect(uses({ b: 'generic/battery-aa-4', s: 'infineon/irlz44n', m: 'generic/dc-motor-130' }, ['b:+ m:M1', 'm:M2 s:D', 's:S b:-'])).toEqual([['b', '+', 250]]);
    expect(uses({ u: 'arduino/uno-r3', b: 'generic/battery-aa-4', s: 'generic/l298n-module', m: 'generic/dc-motor-130' }, ['b:+ s:12V', 'b:- s:GND', 'u:GND1 s:GND', 'm:M1 s:OUT1', 'm:M2 s:OUT2'])).toEqual([['b', '+', 250]]);
    // A driver that chops takes an unknown part of what flows in the coils.
    expect(uses({ b: 'mean-well/gst25a12-p1j', s: 'pololu/a4988-carrier', m: 'stepperonline/17hs13-0404s1' }, ['b:+ s:VMOT', 'b:- s:GND1', 'm:A+ s:1A', 'm:A- s:1B'])).toEqual([['b', '+', undefined]]);
  });

  it('leaves it to the program how much a motor on its own supply takes, but not on the pin of a board', () => {
    const rules = (parts: Record<string, string>, wires: string[]) => {
      const { project, items } = desk(parts, wires);
      return checkProject(project, items).filter((f) => f.rule.startsWith('power')).map((f) => `${f.rule} ${f.level}`);
    };
    const bridge = { s: 'generic/bts7960-module', m: 'tsl-motor/rs-775-1280' };
    expect(rules({ p: 'korad/ka3005d', ...bridge }, ['p:+ s:B+', 'p:- s:B-', 'm:M1 s:M+', 'm:M2 s:M-'])).toEqual(['power-peak info']);
    expect(rules({ u: 'arduino/uno-r3', s: 'infineon/irlz44n', m: 'generic/dc-motor-130' }, ['u:5V m:M1', 'm:M2 s:D', 's:S u:GND1', 's:G u:D9'])).toEqual(['power-peak caution']);
  });

  it('looks through a closed switch', () => {
    const [b] = powerBudget(build({ u: 'uno', s: 'slide', a: 'beeper' }, 'u.5V-s.2 s.1-a.VCC'), catalogue);
    expect(b).toMatchObject({ pin: '5V', total: 30 });
  });

  /** Servos on the regulator for 5 A, or right on a battery. */
  const servos = (count: number, servo: string, on?: string) => {
    const uids = Array.from({ length: count }, (_, i) => `s${i}`);
    const from = on ? ['b:+', 'b:-'] : ['r:OUT', 'r:GND2'];
    const { project, items } = desk({ b: on ?? 'generic/battery-holder-18650-2s', ...(on ? {} : { r: 'pololu/d24v50f5' }), ...Object.fromEntries(uids.map((u) => [u, servo])) }, [...(on ? [] : ['b:+ r:VIN', 'b:- r:GND1']), ...uids.flatMap((u) => [`${from[0]} ${u}:VCC`, `${from[1]} ${u}:GND`])]);
    const { steady, total } = powerBudget(project, items).find((b) => b.uses.length === count)!;
    return [steady, total, ...checkProject(project, items).filter((f) => /power|battery/.test(f.rule)).map((f) => `${f.rule} ${f.level}`)];
  };
  it('lets only two of many motors strain at the same time', () => {
    expect(servos(2, 'towerpro/mg90s')).toEqual([500, 2000]);
    expect(servos(12, 'towerpro/mg90s')).toEqual([3000, 4500]);
    expect(servos(16, 'towerpro/mg90s')).toEqual([4000, 5500, 'power-peak caution']);
  });
  it('warns when all servos together are too much, and calls it too weak when half of them are', () => {
    expect(servos(12, 'towerpro/sg90')).toEqual([6000, 9000, 'power-peak caution']);
    expect(servos(24, 'towerpro/sg90')).toEqual([12000, 15000, 'power danger']);
  });
  it('says that small cells do not hold the current of many servos', () => {
    expect(servos(4, 'towerpro/sg90', 'generic/battery-aa-4')).toEqual([2000, 5000]);
    expect(servos(12, 'towerpro/sg90', 'generic/battery-aa-4')).toEqual([6000, 9000, 'battery-weak info']);
    // The maker of this cell names a current.
    expect(servos(12, 'towerpro/sg90', 'generic/battery-holder-18650')).toEqual([6000, 9000, 'power-peak caution']);
  });

  it('uses the limit of the pin when it has its own', () => {
    const [b] = powerBudget(build({ u: 'uno', s: 'bme' }, 'u.3V3-s.VCC'), catalogue);
    expect(b).toMatchObject({ pin: '3V3', max: 50 });
  });
});

describe('sensors with the same address', () => {
  const check = (wires: string[], count = 2) => {
    const uids = ['a', 'b', 'c'].slice(0, count);
    const { project, items } = desk({ u: 'espressif/esp32-devkitc-v4', ...Object.fromEntries(uids.map((u) => [u, 'adafruit/vl53l0x-breakout'])) }, [...uids.flatMap((u) => [`u:3V3 ${u}:VIN`, `u:GND1 ${u}:GND`, `u:GPIO21 ${u}:SDA`, `u:GPIO22 ${u}:SCL`]), ...wires]);
    return checkProject(project, items).filter((f) => ['same-address', 'wake-in-turn'].includes(f.rule));
  };
  it('are fine when the program can wake them one after the other', () => {
    expect(check(['u:GPIO25 a:XSHUT', 'u:GPIO26 b:XSHUT']).map((f) => [f.rule, f.level])).toEqual([['wake-in-turn', 'info']]);
    // One of them may stay awake.
    expect(check(['u:GPIO25 a:XSHUT']).map((f) => f.rule)).toEqual(['wake-in-turn']);
    expect(check(['u:GPIO25 a:XSHUT', 'u:GPIO26 b:XSHUT'], 3).map((f) => f.rule)).toEqual(['wake-in-turn']);
  });
  it('are a mistake when nobody can wake one alone', () => {
    const [f] = check([]);
    expect(f).toMatchObject({ rule: 'same-address', level: 'caution' });
    expect(f!.text.en).toContain('XSHUT');
    // Two that wake together answer together.
    expect(check(['u:GPIO25 a:XSHUT', 'u:GPIO25 b:XSHUT']).map((x) => x.rule)).toEqual(['same-address']);
    expect(check(['u:GPIO25 a:XSHUT', 'u:GPIO25 b:XSHUT', 'u:GPIO25 c:XSHUT'], 3).map((x) => x.rule)).toEqual(['same-address']);
    expect(check(['u:GPIO25 a:XSHUT'], 3).map((x) => x.rule)).toEqual(['same-address']);
    expect(check(['u:GND1 a:XSHUT', 'u:3V3 b:XSHUT']).map((x) => x.rule)).toEqual(['same-address']);
  });
});

it('counts a module with the bus on both edges once', () => {
  const bme = catalogue.get('bme')!;
  const twice = { ...bme, id: 'twice', pins: [...bme.pins, { ...bme.pins.find((p) => p.id === 'SDA')!, id: 'SDA2', at: [20, 0] as [number, number] }], joined: [['SDA', 'SDA2']] };
  const project = build({ e: 'esp', a: 'bme' }, 'e.3V3-a.VCC e.GND-a.GND e.SDA-a.SDA e.SCL-a.SCL');
  project.items = project.items.map((i) => (i.uid === 'a' ? { ...i, item: 'twice' } : i));
  expect(checkProject(project, new Map([...catalogue, ['twice', twice]])).map((f) => f.rule)).not.toContain('same-address');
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
  it('names the pins the reader has to connect', () => {
    const f = fitPart({ ...get('sonar'), pins: [...get('sonar').pins, { id: 'EN', kind: 'control', at: [9, 9] }, { id: 'INT', kind: 'output', at: [11, 9], optional: true }] }, get('uno'));
    expect(f.rest).toEqual(['EN']);
  });
  it('asks for a battery also when it is not the first supply pin', () => {
    const f = fitPart({ ...get('sonar'), pins: [...get('sonar').pins, { id: 'VM', kind: 'supply', at: [9, 9], ownSupply: true }] }, get('uno'));
    expect(f.level).toBe('extra');
    expect(f.rest).toEqual(['VM']);
  });
  it('gives every ground its wire, unless they are joined inside', () => {
    const two = { ...get('sonar'), pins: [...get('sonar').pins, { id: 'GND2', kind: 'ground' as const, at: [9, 9] as [number, number] }] };
    const grounds = (f: ReturnType<typeof fitPart>) => f.wiring.filter(([p]) => p.startsWith('GND')).map(([p]) => p);
    expect(grounds(fitPart(two, get('uno')))).toEqual(['GND', 'GND2']);
    expect(grounds(fitPart({ ...two, joined: [['GND', 'GND2']] }, get('uno')))).toEqual(['GND']);
  });
  it('does not put a bare coil on a power pin', () => {
    const f = fitPart({ ...get('sonar'), limits: { coilOhms: { value: 42, source: 's' }, supplyVoltsMax: { value: 5, source: 's' } } }, get('uno'));
    expect(f).toMatchObject({ level: 'extra', wiring: [] });
    expect(f.reasons.at(-1)!.text.en).toContain('119 mA');
  });
  it('looks at the limits of each pin, not only at those of the board', () => {
    const strict = { ...get('esp'), pins: get('esp').pins.map((p) => (p.id === 'IO5' ? { ...p, limits: { ioVoltsMax: { value: 5.5, source: 's' } } } : p)) };
    const f = fitPart(get('sonar'), strict);
    expect(f.wiring).toContainEqual(['ECHO', 'IO5']);
    expect(f.level).toBe('ok');
  });
  it('believes a sensor that stays below its supply voltage', () => expect(fitPart(get('warm'), get('esp'))).toMatchObject({ level: 'ok', wiring: [['VCC', '5V'], ['GND', 'GND'], ['OUT', 'IO4']] }));
  it('leaves pins alone that usually stay empty', () => expect(fitPart(get('bme'), get('esp')).wiring.map(([p]) => p)).not.toContain('INT'));
});
