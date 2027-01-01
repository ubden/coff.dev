import { describe, expect, it } from 'vitest';
import { Bench, meanOf, waveOf, type Hands, type Trace } from '../src/index.ts';
import { wire } from './desk.ts';
import { build, catalogue } from './fixtures.ts';

const ohms = (value: number) => ({ item: 'resistor', props: { ohms: value } });
const farads = (value: number) => ({ item: 'cap', props: { microfarads: value * 1e6 } });
const bench = (parts: Parameters<typeof build>[0], wires: string, hands: Record<string, Hands> = {}, earlier?: Bench) => new Bench(build(parts, wires), catalogue, new Map(Object.entries(hands)), earlier);

/** Moments at which a recorded voltage rises through a line. */
function rises(b: Bench, pin: [string, string], seconds: number, line: number): number[] {
  const trace = b.record([pin]);
  b.run(seconds);
  const out: number[] = [];
  for (let i = 1; i < trace.length; i++) if (trace.volts(0, i - 1) < line && trace.volts(0, i) >= line) out.push(trace.time(i));
  return out;
}

describe('Bench', () => {
  it('fills a capacitor as the formula says', () => {
    const b = bench({ u: 'uno', r: ohms(10_000), c: farads(100e-6) }, 'u.5V-r.1 r.2-c.+ c.--u.GND1');
    for (const [seconds, left] of [[0.5, Math.exp(-0.5)], [0.5, Math.exp(-1)], [2, Math.exp(-3)]] as const) {
      b.run(seconds);
      b.look();
      // Without time in between it is the voltage of this very moment.
      expect(b.look().volts('c', '+')).toBeCloseTo(5 * (1 - left), 2);
    }
    expect(b.still).toBe(false);
    b.run(20);
    expect(b.still).toBe(true);
    expect(b.look().overloads).toEqual([]);
  });

  it('keeps the charge while the switch is open and lets it out afterwards', () => {
    const parts = { u: 'uno', s: 'press', r: ohms(1000), l: ohms(10_000), c: farads(100e-6) };
    const wires = 'u.5V-s.1 s.3-r.1 r.2-c.+ c.--u.GND1 c.+-l.1 l.2-u.GND1';
    const b = bench(parts, wires, { s: { closed: [0] } });
    b.run(2);
    expect((b.look(), b.look()).volts('c', '+')).toBeCloseTo((5 * 10) / 11, 2);
    b.setHands(new Map());
    b.run(1);
    expect((b.look(), b.look()).volts('c', '+')).toBeCloseTo(((5 * 10) / 11) * Math.exp(-1), 2);
    // Moving a part builds the bench anew, the charge stays.
    const next = bench({ ...parts, x: ohms(5) }, wires, {}, b);
    next.run(1);
    expect((next.look(), next.look()).volts('c', '+')).toBeCloseTo(((5 * 10) / 11) * Math.exp(-2), 2);
    expect(next.time).toBeCloseTo(4, 6);
  });

  it('holds the output of a regulator also while nothing takes current from it', () => {
    // The input falls a little when the pin beside it needs current. The output has no reason to follow at once.
    const b = wire({ u: 'espressif/esp32-devkitc-v4', m: 'adafruit/adxl345-breakout', r: ['generic/resistor', { ohms: 47 }] }, ['u:3V3 m:VIN', 'u:GND1 m:GND', 'm:SDO m:3Vo', 'u:3V3 r:1', 'r:2 u:GPIO4']);
    for (const pins of [{}, { GPIO4: 'low' }, {}, { GPIO4: 'low' }] satisfies Hands['pins'][]) {
      b.setHands(new Map([['u', { pins }]]));
      b.run(0.001);
      expect(b.probe('m', 'SDO', 'GND')).toBeCloseTo(3.3, 2);
    }
  });

  it('averages a pin that switches', () => {
    const b = bench({ u: 'uno', r: ohms(220), d: 'led' }, 'u.D3-r.1 r.2-d.A d.K-u.GND1', { u: { pins: { D3: { duty: 0.25, hertz: 490 } } } });
    const full = bench({ u: 'uno', r: ohms(220), d: 'led' }, 'u.D3-r.1 r.2-d.A d.K-u.GND1', { u: { pins: { D3: 'high' } } }).rest().light('d', 'A')!;
    b.run(1);
    const s = b.look();
    // The pin itself has some resistance and loses 0.3 V of its 5 V.
    expect(s.volts('u', 'D3')).toBeCloseTo(4.7 * 0.25, 2);
    expect(s.light('d', 'A')! / full).toBeCloseTo(0.25, 2);
    // The most is what flows while it is on.
    expect(s.most('d', 'A') / full).toBeCloseTo(1, 1);
    expect(b.still).toBe(false);
    expect(rises(b, ['u', 'D3'], 1, 2.5).length).toBeGreaterThan(488);
  });

  it('smooths a switching pin with a resistor and a capacitor', () => {
    const b = bench({ u: 'uno', r: ohms(10_000), c: farads(10e-6) }, 'u.D3-r.1 r.2-c.+ c.--u.GND1', { u: { pins: { D3: { duty: 0.6, hertz: 490 } } } });
    b.run(1);
    b.look();
    b.run(0.1);
    expect(b.look().volts('c', '+')).toBeCloseTo(3, 1);
  });

  it('makes a 555 blink at the speed of its formula', () => {
    // t = 0.693 (R1 + 2 R2) C
    const parts = { u: 'uno', t: 'timer', a: ohms(10_000), b: ohms(100_000), c: farads(10e-6), r: ohms(1000) };
    const wires = 'u.5V-t.VCC u.GND1-t.GND t.RESET-u.5V t.VCC-a.1 a.2-t.DISCH t.DISCH-b.1 b.2-t.THRES t.THRES-t.TRIG t.THRES-c.+ c.--u.GND1 t.OUT-r.1 r.2-u.GND1';
    const b = bench(parts, wires);
    const at = rises(b, ['t', 'OUT'], 10, 2);
    expect(at.length).toBeGreaterThan(4);
    const period = (at.at(-1)! - at[1]!) / (at.length - 2);
    expect(period / (Math.LN2 * 210_000 * 10e-6)).toBeCloseTo(1, 2);
  });

  it('counts each pulse once', () => {
    const wires = 'u.5V-n.VDD u.GND1-n.VSS u.D3-n.CLK n.EN-u.GND1 n.RST-u.GND1 n.2-r.1 r.2-u.GND1';
    const b = bench({ u: 'uno', n: 'counter', r: ohms(100_000) }, wires, { u: { pins: { D3: { duty: 0.5, hertz: 10 } } } });
    // The pulse starts with 1, before the chip has power; the next ones come after 0.1 s and 0.2 s.
    b.run(0.15);
    expect((b.look(), b.look()).volts('n', '1')).toBeCloseTo(5, 1);
    b.run(0.1);
    const s = (b.look(), b.look());
    expect(s.volts('n', '1')).toBeCloseTo(0, 1);
    expect(s.volts('n', '2')).toBeCloseTo(5, 1);
    expect(s.skipped).toEqual([]);
  });

  it('gives an LED the current the maker names, not more', () => {
    const wires = 'u.5V-n.VDD u.GND1-n.VSS n.EN-u.GND1 n.RST-u.GND1 n.CLK-u.GND1 n.0-d.A d.K-u.GND1';
    const amps = bench({ u: 'uno', n: 'counter', d: 'led' }, wires).rest().light('d', 'A')!;
    expect(amps * 1000).toBeGreaterThan(3);
    expect(amps * 1000).toBeLessThan(5);
  });

  it('does not mix up two pins that pulse and are set again and again', () => {
    const b = bench({ u: 'uno', r: ohms(10_000), q: ohms(10_000) }, 'u.D2-r.1 r.2-u.GND1 u.D3-q.1 q.2-u.GND1');
    const [low, high] = [() => b.drive('u', 'D2', { duty: 0.3, hertz: 1000 }, 5), () => b.drive('u', 'D3', { duty: 0.6, hertz: 1000 }, 5)];
    low();
    b.run(0.0005);
    high();
    b.run(0.00137);
    b.look();
    for (let i = 0; i < 20; i++) {
      (i % 2 ? low : high)();
      b.run(0.0025);
    }
    const seen = b.look();
    expect(seen.volts('r', '1')).toBeCloseTo(1.5, 1);
    expect(seen.volts('q', '1')).toBeCloseTo(3, 1);
    // Always 0 and always 1 are no pulses, and a pin that is let go hangs in the air.
    b.drive('u', 'D2', { duty: 1, hertz: 1000 }, 5);
    b.drive('u', 'D3', { duty: 0, hertz: 1000 }, 5);
    expect([b.probe('u', 'D2', 'GND1')!, b.probe('u', 'D3', 'GND1')!].map(Math.round)).toEqual([5, 0]);
    b.drive('u', 'D2', undefined, 5);
    expect(b.probe('r', '1', 'GND1')).toBeCloseTo(0);
  });

  it('notices a short after a moment, but not a capacitor that fills', () => {
    const b = bench({ u: 'uno', c: farads(1e-3) }, 'u.5V-c.+ c.--u.GND1');
    b.run(0.2);
    expect(b.look().short).toBeUndefined();
    const s = bench({ u: 'uno', p: 'press' }, 'u.5V-p.1 p.3-u.GND1', { p: { closed: [0] } });
    s.run(0.05);
    expect(s.look().short).toEqual({ uid: 'u', pin: '5V' });
  });
});

describe('waveOf', () => {
  const seen = (trace: Trace, from: number, to: number) => waveOf(trace, (i) => trace.volts(0, i), from, to)!;

  it('reads the frequency and the share of a pin that switches', () => {
    const b = bench({ u: 'uno', r: ohms(220), d: 'led' }, 'u.D3-r.1 r.2-d.A d.K-u.GND1', { u: { pins: { D3: { duty: 0.25, hertz: 490 } } } });
    const trace = b.record([['u', 'D3']]);
    b.run(0.1);
    const w = seen(trace, 0, b.time);
    expect(w.hertz).toBeCloseTo(490, 0);
    expect(w.duty).toBeCloseTo(0.25, 2);
    expect(w.mean).toBeCloseTo(4.7 * 0.25, 2);
    expect([w.low, w.high].map(Math.round)).toEqual([0, 5]);
    // A new frequency counts at once, without the old one.
    b.setHands(new Map([['u', { pins: { D3: { duty: 0.5, hertz: 100 } } }]]));
    b.run(0.1);
    expect(seen(trace, 0, b.time).hertz).toBeCloseTo(100, 0);
    // One that has stopped has none.
    b.setHands(new Map([['u', { pins: { D3: 'low' } }]]));
    b.run(0.1);
    expect(seen(trace, 0, b.time).hertz).toBeUndefined();
  });

  it('sees no wave in a steady voltage or in one that only rises', () => {
    const b = bench({ u: 'uno', r: ohms(10_000), c: farads(10e-6) }, 'u.5V-r.1 r.2-c.+ c.--u.GND1');
    const trace = b.record([['c', '+'], ['u', '5V']]);
    b.run(1);
    expect(seen(trace, 0, 1).hertz).toBeUndefined();
    expect(seen(trace, 0, 1).high).toBeCloseTo(5, 1);
    expect(waveOf(trace, (i) => trace.volts(1, i), 0.001, 1)).toMatchObject({ rises: [] });
  });
});

describe('meanOf', () => {
  it('joins the numbers of several looks', () => {
    const b = bench({ u: 'uno', r: ohms(220), d: 'led' }, 'u.D3-r.1 r.2-d.A d.K-u.GND1', { u: { pins: { D3: { duty: 0.5, hertz: 10 } } } });
    // Each look sees either the light or the dark half.
    const looks = [0, 1, 2, 3].map(() => (b.run(0.05), b.look()));
    expect(looks.map((s) => Math.round(s.volts('u', 'D3')!))).toEqual([5, 0, 5, 0]);
    expect(meanOf(looks).volts('u', 'D3')).toBeCloseTo(4.7 / 2, 2);
    expect(meanOf(looks).light('d', 'A')).toBeCloseTo(looks[0]!.light('d', 'A')! / 2, 4);
  });

  it('keeps an overload that only one of them saw', () => {
    const b = bench({ u: 'uno', d: 'led' }, 'u.D3-d.A d.K-u.GND1', { u: { pins: { D3: { duty: 0.5, hertz: 10 } } } });
    const looks = [0, 1].map(() => (b.run(0.05), b.look()));
    expect(meanOf(looks).overloads.map((o) => o.kind)).toContain('light');
  });

  it('warms a part with the mean of short pulses, not with one of them', () => {
    // 9 V at 150 ohms are about 0.5 W while the transistor is on. The resistor bears 0.25 W.
    const heat = (duty: number, each: number) => {
      const b = wire({ u: 'arduino/uno-r3', p: 'generic/battery-9v', q: 'diodes-incorporated/zvn4306a', r: ['generic/resistor', { ohms: 150 }] }, ['p:+ r:1', 'r:2 q:D', 'q:S p:-', 'u:GND1 p:-', 'u:D3 q:G']);
      b.setHands(new Map([['u', { pins: { D3: { duty, hertz: 100 } } }]]));
      b.run(0.1);
      b.look();
      const looks = Array.from({ length: 20 }, () => (b.run(each), b.look()));
      return [looks.flatMap((s) => s.overloads).some((o) => o.kind === 'heat'), meanOf(looks).overloads.some((o) => o.kind === 'heat')];
    };
    expect(heat(0.3, 0.001)).toEqual([false, false]);
    expect(heat(1, 0.001)).toEqual([true, true]);
  });

  it('forgives a supply the moment in which capacitors fill, but nothing that lasts', () => {
    const rails = (ohm: number) => {
      const b = wire({ p: 'mean-well/gst25a12-p1j', c: ['generic/capacitor-electrolytic', { microfarads: 100 }], r: ['generic/resistor', { ohms: ohm }] }, ['p:+ c:+', 'p:- c:-', 'p:+ r:1', 'p:- r:2']);
      const looks = [0, 1, 2, 3, 4, 5].map(() => (b.run(0.03), b.look()));
      const kinds = (list: typeof looks) => list.flatMap((s) => s.overloads).filter((o) => o.kind === 'rail').length;
      return [kinds(looks.slice(0, 1)), meanOf(looks).overloads.filter((o) => o.kind === 'rail').length];
    };
    expect(rails(1000)).toEqual([1, 0]);
    expect(rails(4)).toEqual([1, 1]);
  });
});
