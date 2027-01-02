import { describe, expect, it } from 'vitest';
import { build, Desk, wire } from './desk.ts';

type Parts = Parameters<typeof build>[0];
const ohms = (value: number): Parts[string] => ['generic/resistor', { ohms: value }];

describe('converters take less current than they give, or more', () => {
  /** What goes in and what comes out, in watts, and the share of it that gets through. */
  const watts = (id: string, supply: string, pins: [string, string, string, string], load: number, props?: Record<string, number>) => {
    const [vin, gin, out, gout] = pins;
    const d = new Desk(wire({ b: supply, c: props ? [id, props] : id, r: ohms(load) }, [`b:+ c:${vin}`, `b:- c:${gin}`, `c:${out} r:1`, `r:2 c:${gout}`]));
    d.bench.run(0.2);
    const now = d.bench.look();
    const volts = (pin: string) => now.volts('c', pin)!;
    const [amps, gives] = [Math.abs(now.amps('b', '+')), Math.abs(now.amps('r', '1'))];
    return { in: amps, out: gives, share: (gives * (volts(out) - volts(gout))) / (amps * (volts(vin) - volts(gin))) };
  };

  it('by the efficiency that its maker names', () => {
    const down = watts('pololu/d24v22f5', 'mean-well/gst25a12-p1j', ['VIN', 'GND', 'VOUT', 'GND2'], 10);
    expect(down.out).toBeCloseTo(0.5, 2);
    expect(down.in).toBeLessThan(0.26);
    expect(down.share).toBeCloseTo(0.9, 1);
    const cheap = watts('generic/lm2596-module', 'mean-well/gst25a12-p1j', ['IN+', 'IN-', 'OUT+', 'OUT-'], 10);
    expect(cheap.share).toBeCloseTo(0.8, 1);
    expect(cheap.share).toBeLessThan(down.share);
    const up = watts('pololu/u1v11f5', 'generic/battery-aa-2', ['VIN', 'GND', 'VOUT', 'GND'], 50);
    expect(up.out).toBeCloseTo(0.1, 2);
    expect(up.in).toBeGreaterThan(0.18);
    expect(up.share).toBeCloseTo(0.8, 1);
  });
});

describe('two pins of one line of power', () => {
  it('are one supply: the sum of both is what counts', () => {
    // 5V of this board stands on two headers.
    const rail = (one: number, two?: number) => {
      const parts: Parts = { a: 'generic/battery-9v', m: 'generic/mb102-supply', r: ohms(one), ...(two && { q: ohms(two) }) };
      const d = new Desk(wire(parts, ['a:+ m:VIN', 'a:- m:GND', 'm:L+1 r:1', 'r:2 m:L-1', ...(two ? ['m:L+2 q:1', 'q:2 m:L-2'] : [])]));
      return d.set({}).overloads.filter((o) => o.uid === 'm');
    };
    expect(rail(14)).toEqual([]);
    const both = rail(14, 14);
    expect(both.map((o) => o.kind)).toEqual(['rail']);
    expect(both[0]!.value).toBeGreaterThan(600);
  });
});

describe('a chip with too little voltage', () => {
  it('is named with what it gets and what it needs, and does not work', () => {
    /** The timer as a switch: with both inputs low its output is 1. */
    const timer = (supply: string) => {
      const d = new Desk(wire({ b: supply, c: 'texas-instruments/ne555p', r: ohms(10_000) }, ['b:+ c:VCC', 'b:- c:GND', 'c:TRIG b:-', 'c:THRES b:-', 'c:RESET b:+', 'c:OUT r:1', 'r:2 b:-']));
      d.bench.run(0.01);
      const now = d.set({});
      return { on: Math.abs(now.amps('r', '1')) > 1e-5, weak: now.overloads.filter((o) => o.kind === 'weak').map((o) => [o.uid, o.pin, Math.round(o.value), o.max]) };
    };
    expect(timer('generic/battery-9v')).toEqual({ on: true, weak: [] });
    expect(timer('generic/battery-aa-2')).toEqual({ on: false, weak: [['c', 'VCC', 3, 4.5]] });
  });
});
