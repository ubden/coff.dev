import type { Item } from '@coff/catalog';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Bench, buttonsOf, gripAt, itemGrips, keysOf, onGrip, type Items, type Project } from '../src/index.ts';

const read = (path: string): Item => JSON.parse(readFileSync(new URL(`../../../${path}`, import.meta.url), 'utf8'));
const part = (id: string) => read(`parts/${id}/part.json`);
const board = (id: string) => read(`boards/${id}/board.json`);

describe('grips', () => {
  it('takes a plain button as one place', () => {
    const [grip, more] = itemGrips(part('generic/push-button-6mm'));
    expect(grip).toMatchObject({ does: 'press', contact: 0, size: part('generic/push-button-6mm').size });
    expect(more).toBeUndefined();
  });

  it('has a place for each key of a keypad', () => {
    const keypad = part('generic/keypad-4x4');
    const grips = itemGrips(keypad);
    expect(grips).toHaveLength(16);
    const five = grips.find((g) => g.label === '5')!;
    expect(keypad.contacts![five.contact!]).toEqual(['R2', 'C2']);
    expect(gripAt(grips, five.at)).toBe(five);
    expect(gripAt(grips, [0.5, 0.5])).toBeUndefined();
  });

  it('knows knobs, sticks and levers', () => {
    expect(itemGrips(part('generic/potentiometer'))).toMatchObject([{ does: 'turn', id: 'shaft' }]);
    expect(itemGrips(part('generic/rotary-encoder-ky-040'))).toMatchObject([{ does: 'turn', sense: 'notches' }]);
    expect(itemGrips(part('generic/joystick-ky-023'))).toMatchObject([{ does: 'stick' }]);
    expect(itemGrips(part('generic/slide-switch'))).toMatchObject([{ does: 'flip', contact: 1 }]);
    // The switch on a board joins a pin of its own with ground, and nobody has to hold it.
    const round = board('adafruit/circuit-playground-express');
    expect(itemGrips(round).filter((g) => g.does === 'flip')).toMatchObject([{ does: 'flip', pin: 'D7' }]);
    expect(buttonsOf(round).filter((b) => b.stays).map((b) => b.pin)).toEqual(['D7']);
    expect(itemGrips(part('generic/resistor'))).toEqual([]);
  });

  it('measures on a turned place', () => {
    const grip = { at: [10, 10] as [number, number], size: [4, 2] as [number, number], rot: 90 };
    expect(onGrip(grip, [10, 10])).toEqual([0.5, 0.5]);
    // Its right end points down.
    const [x, y] = onGrip(grip, [10, 12]);
    expect(x).toBeCloseTo(1);
    expect(y).toBeCloseTo(0.5);
  });

  it('presses buttons on a board', () => {
    const esp = board('espressif/esp32-devkitc-v4');
    expect(itemGrips(esp).map((g) => g.does).sort()).toEqual(['press', 'reset']);
    expect(buttonsOf(esp)).toEqual([{ pin: 'GPIO0', pulled: false, high: false }]);
    expect(buttonsOf(board('stmicroelectronics/nucleo-f411re'))).toEqual([{ pin: 'PC13', pulled: true, high: false }]);
    expect(buttonsOf(board('stmicroelectronics/nucleo-g431rb'))).toEqual([{ pin: 'PC13', pulled: true, high: true }]);
  });

  it('takes two places of one contact for one button on the keyboard', () => {
    expect(itemGrips(part('schneider-electric/xb4bs8442')).map((g) => g.hand)).toEqual(['flip:0', 'flip:0']);
    expect(keysOf(part('schneider-electric/xb4bs8442')).map((g) => g.hand)).toEqual(['flip:0']);
  });

  it('connects the pin of a pressed button to ground', () => {
    const [nucleo, resistor] = [board('stmicroelectronics/nucleo-f411re'), part('generic/resistor')];
    const items: Items = new Map([nucleo, resistor].map((i) => [i.id, i]));
    const ground = nucleo.pins.find((p) => p.kind === 'ground')!.id;
    const project: Project = { format: 1, name: '', items: [{ uid: 'n', item: nucleo.id, at: [0, 0], rot: 0 }, { uid: 'r', item: resistor.id, at: [100, 0], rot: 0, props: { ohms: 10_000 } }], wires: [{ id: 'w', from: ['n', 'PC13'], to: ['r', '1'], color: 'green' }, { id: 'x', from: ['r', '2'], to: ['n', ground], color: 'black' }] };
    const bench = new Bench(project, items);
    const volts = () => {
      bench.look();
      bench.run(1e-3);
      return bench.look().volts('n', 'PC13');
    };
    // The resistor on the board and the one outside share the 3.3 V.
    expect(volts()).toBeCloseTo(1.65, 2);
    bench.setHands(new Map([['n', { pressed: ['PC13'] }]]));
    expect(volts()).toBeCloseTo(0, 2);
  });

  it('connects the pin of a button to the supply where the board does', () => {
    const [nucleo, resistor] = [board('stmicroelectronics/nucleo-g431rb'), part('generic/resistor')];
    const items: Items = new Map([nucleo, resistor].map((i) => [i.id, i]));
    const project: Project = { format: 1, name: '', items: [{ uid: 'n', item: nucleo.id, at: [0, 0], rot: 0 }, { uid: 'r', item: resistor.id, at: [100, 0], rot: 0, props: { ohms: 10_000 } }], wires: [{ id: 'w', from: ['n', 'PC13'], to: ['r', '1'], color: 'green' }, { id: 'x', from: ['r', '2'], to: ['n', nucleo.pins.find((p) => p.kind === 'ground')!.id], color: 'black' }] };
    const bench = new Bench(project, items);
    const volts = () => {
      bench.look();
      bench.run(1e-3);
      return bench.look().volts('n', 'PC13');
    };
    expect(volts()).toBeCloseTo(0, 2);
    bench.setHands(new Map([['n', { pressed: ['PC13'] }]]));
    expect(volts()).toBeCloseTo(3.3, 2);
  });
});
