import { describe, expect, it } from 'vitest';
import { Bench } from '../src/index.ts';
import { build } from './desk.ts';

describe('what hangs on the wire of a pin', () => {
  const reach = (parts: Parameters<typeof build>[0], wires: string[], hands?: ConstructorParameters<typeof Bench>[2]) => {
    const { project, items } = build(parts, wires);
    return new Bench(project, items, hands).reach('u', 'D2').map((e) => e.join(':')).sort();
  };
  const resistor = (ohms: number): [string, { ohms: number }] => ['generic/resistor', { ohms }];

  it('through wires and small resistors', () => {
    expect(reach({ u: 'arduino/uno-r3', r: resistor(330), l: 'generic/led-5mm' }, ['u:D2 r:1', 'r:2 l:A'])).toEqual(['l:A', 'r:1', 'r:2']);
    expect(reach({ u: 'arduino/uno-r3', r: resistor(100_000), l: 'generic/led-5mm' }, ['u:D2 r:1', 'r:2 l:A'])).toEqual(['r:1']);
  });
  it('through a button only while it is pressed', () => {
    const parts = { u: 'arduino/uno-r3', b: 'generic/push-button-6mm', l: 'generic/led-5mm' };
    const wires = ['u:D2 b:1', 'b:3 l:A'];
    expect(reach(parts, wires)).not.toContain('l:A');
    expect(reach(parts, wires, new Map([['b', { closed: [0] }]]))).toContain('l:A');
  });
  it('not through ground or the supply', () => {
    expect(reach({ u: 'arduino/uno-r3', r: resistor(330), l: 'generic/led-5mm' }, ['u:D2 r:1', 'r:2 u:GND1', 'l:A u:GND2'])).not.toContain('l:A');
    expect(reach({ u: 'arduino/uno-r3', r: resistor(330), l: 'generic/led-5mm' }, ['u:D2 r:1', 'r:2 u:5V', 'l:A u:5V'])).not.toContain('l:A');
  });
});
