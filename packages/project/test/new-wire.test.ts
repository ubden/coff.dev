import { expect, it } from 'vitest';
import { buildNets, withWire, wireColor } from '../src/index.ts';
import { build } from './desk.ts';

const { project, items } = build({ u: 'arduino/uno-r3', r: 'generic/resistor', b: 'generic/breadboard-400' }, []);

it('makes a wire in the colour that people expect', () => {
  const nets = buildNets(project, items);
  expect(wireColor(project, items, nets, ['u', '5V'], ['r', '1'])).toBe('red');
  expect(wireColor(project, items, nets, ['r', '1'], ['u', 'GND1'])).toBe('black');
  const first = withWire(project, items, ['u', 'D2'], ['r', '1']);
  const second = withWire(first, items, ['u', 'D3'], ['r', '2']);
  expect(second.wires.map((w) => [...w.from, ...w.to])).toEqual([['u', 'D2', 'r', '1'], ['u', 'D3', 'r', '2']]);
  expect(new Set(second.wires.map((w) => w.color)).size).toBe(2);
  expect(new Set(second.wires.map((w) => w.id)).size).toBe(2);
});

it('changes nothing when the two are joined already, or when it is one pin', () => {
  const one = withWire(project, items, ['u', 'D2'], ['r', '1']);
  expect(withWire(one, items, ['r', '1'], ['u', 'D2'])).toBe(one);
  expect(withWire(one, items, ['u', 'D2'], ['u', 'D2'])).toBe(one);
});

it('takes a free hole of the row when the chosen one is in use', () => {
  const one = withWire(project, items, ['u', 'D2'], ['b', 'a5']);
  const two = withWire(one, items, ['u', 'D3'], ['b', 'a5']);
  const [pin, hole] = two.wires[1]!.to;
  expect(pin).toBe('b');
  expect(hole).toMatch(/^[b-e]5$/);
});
