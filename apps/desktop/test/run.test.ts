import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Item } from '@coff/catalog';
import type { AllHands, End, Items, Project } from '@coff/project';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { endsOf, NO_LEADS, onDesk, touch } from '../src/leads.ts';
import { pinInProgram, pulseHertz } from '../src/power.ts';
import { Run } from '../src/run.ts';

const load = (path: string) => JSON.parse(readFileSync(resolve(import.meta.dirname, '../../..', path), 'utf8')) as Item;
const items: Items = new Map(['boards/arduino/uno-r3/board.json', 'parts/generic/led-5mm/part.json', 'parts/generic/resistor/part.json'].map(load).map((i) => [i.id, i]));
const place = (uid: string, item: string, props = {}) => ({ uid, item, at: [0, 0] as [number, number], rot: 0 as const, props });
const wire = (id: string, from: End, to: End) => ({ id, from, to, color: 'green' as const });
const project: Project = {
  format: 1,
  name: '',
  items: [place('u', 'arduino/uno-r3'), place('d', 'generic/led-5mm'), place('r', 'generic/resistor', { ohms: 220 })],
  wires: [wire('a', ['u', 'D9'], ['r', '1']), wire('b', ['r', '2'], ['d', 'A']), wire('c', ['d', 'K'], ['u', 'GND1'])],
};
const pwm: AllHands = new Map([['u', { pins: { D9: { duty: 0.25, hertz: 490 } } }]]);

describe('a running circuit', () => {
  let next: ((at: number) => void) | undefined;
  let clock = 0;
  beforeEach(() => {
    clock = performance.now();
    vi.stubGlobal('requestAnimationFrame', (f: (at: number) => void) => ((next = f), 1));
    vi.stubGlobal('cancelAnimationFrame', () => (next = undefined));
  });
  afterEach(() => vi.unstubAllGlobals());
  /** Lets pictures of 16 ms go by. */
  const frames = (n: number) => {
    for (let i = 0; i < n && next; i++) {
      const f = next;
      next = undefined;
      f((clock += 16));
    }
  };

  it('rests while nothing moves, and goes on when a pin starts to switch', () => {
    const run = new Run(project, items, new Map(), () => undefined);
    frames(20);
    expect(next).toBeUndefined();
    run.follow(project, items, pwm);
    expect(next).toBeDefined();
    const before = run.time;
    frames(60);
    expect(run.time - before).toBeGreaterThan(0.5);
    expect(run.solved.volts('u', 'D9')).toBeCloseTo(1.25, 1);
    expect(run.source.read('u', 'D9')).toMatchObject({ on: true });
    run.stop();
    expect(next).toBeUndefined();
  });

  it('runs slower and stops when asked', () => {
    const run = new Run(project, items, pwm, () => undefined);
    run.setPace(0.01);
    const before = run.time;
    frames(60);
    expect(run.time - before).toBeLessThan(0.011);
    expect(run.time - before).toBeGreaterThan(0.005);
    run.setPaused(true);
    const then = run.time;
    frames(10);
    expect(run.time).toBe(then);
    run.stop();
  });

  it('reads a lead against ground or against the black lead, once it is recorded', () => {
    const run = new Run(project, items, pwm, () => undefined);
    expect(run.reader(['u', 'D9'], null)).toBeUndefined();
    run.measure([['u', 'D9'], ['r', '2']]);
    frames(20);
    const last = run.trace!.length - 1;
    const [pin, led, both] = [run.reader(['u', 'D9'], null)!, run.reader(['r', '2'], null)!, run.reader(['u', 'D9'], ['r', '2'])!];
    expect(both(last)).toBeCloseTo(pin(last) - led(last), 9);
    expect(run.reader(['d', 'K'], null)).toBeUndefined();
    run.measure([]);
    expect(run.trace).toBeUndefined();
    run.stop();
  });
});

describe('leads of the meter', () => {
  const [a, b, c, d]: End[] = [['u', 'D9'], ['r', '1'], ['r', '2'], ['d', 'A']] as const satisfies readonly End[] as unknown as End[];

  it('go on and off pins, and keep their colour', () => {
    let leads = [a!, b!, c!].reduce((l, e) => touch(l, e, false), NO_LEADS);
    expect(leads.red).toEqual([a, b, c]);
    leads = touch(leads, a!, false);
    expect(leads.red).toEqual([null, b, c]);
    leads = touch(leads, d!, false);
    expect(leads.red).toEqual([d, b, c]);
    // All are used: the last one moves.
    expect(touch(leads, a!, false).red).toEqual([d, b, a]);
  });

  it('measure against ground until the black one sits on a pin', () => {
    const leads = touch(touch(NO_LEADS, a!, false), b!, true);
    expect(leads).toEqual({ red: [a, null, null], black: b });
    expect(endsOf(leads)).toEqual([a, b]);
    expect(touch(leads, b!, false)).toEqual({ red: [a, null, null], black: null });
  });

  it('fall off with the part they sit on', () => {
    const leads = touch(touch(NO_LEADS, a!, false), b!, true);
    expect(onDesk(leads, project)).toBe(leads);
    expect(onDesk(leads, { ...project, items: project.items.filter((i) => i.uid !== 'r') })).toEqual({ red: [a, null, null], black: null });
  });
});

describe('a pin that switches', () => {
  it('has the speed of the board, and the name programs use', () => {
    const uno = items.get('arduino/uno-r3')!;
    expect([pulseHertz(uno, 'D9'), pulseHertz(uno, 'D5')]).toEqual([490, 980]);
    expect(pinInProgram(uno, 'D9')).toBe('9');
    const esp = load('boards/espressif/esp32-devkitc-v4/board.json');
    expect(pinInProgram(esp, esp.pins.find((p) => p.functions?.includes('PWM'))!.id)).toMatch(/^\d+$/);
  });
});
