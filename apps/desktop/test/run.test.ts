import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Item } from '@coff/catalog';
import { bandOf, type AllHands, type End, type Items, type Project } from '@coff/project';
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

  it('burns an LED without a resistor, until somebody puts in a new one', () => {
    const bare: Project = { ...project, wires: [wire('a', ['u', '5V'], ['d', 'A']), wire('c', ['d', 'K'], ['u', 'GND1'])] };
    const run = new Run(bare, items, new Map(), () => undefined);
    expect(run.solved.overloads.map((o) => o.kind)).toContain('light');
    frames(10);
    expect(run.burnt.has('d')).toBe(false);
    frames(120);
    expect(run.burnt.get('d')?.overload.kind).toBe('light');
    expect(run.source.burnt!('d')).toBe(true);
    expect(run.solved.wire('a')).toBe(0);
    expect(run.solved.overloads).toEqual([]);
    // Nothing moves any more, so the time stands still again.
    expect(next).toBeUndefined();
    run.replace('d');
    expect(run.burnt.size).toBe(0);
    expect(Math.abs(run.solved.wire('a'))).toBeGreaterThan(0.05);
    // A part that is taken away takes its fate with it.
    frames(130);
    expect(run.burnt.size).toBe(1);
    run.follow({ ...bare, items: bare.items.slice(0, 1), wires: [] }, items, new Map());
    expect(run.burnt.size).toBe(0);
  });

  it('measures a pin on which nothing is but the lead of the meter', () => {
    const run = new Run(project, items, new Map([['u', { pins: { D7: 'high' } }]]), () => undefined);
    expect(run.solved.volts('u', 'D7')).toBeUndefined();
    run.measure([['u', 'D7']]);
    frames(20);
    expect(run.solved.volts('u', 'D7')).toBeCloseTo(5, 1);
    expect(run.reader(['u', 'D7'], null)!(run.trace!.length - 1)).toBeCloseTo(5, 1);
  });

  it('rests while nothing moves, and goes on when a pin starts to switch', () => {
    const run = new Run(project, items, new Map(), () => undefined);
    frames(20);
    expect(next).toBeUndefined();
    run.follow(project, items, pwm);
    expect(next).toBeDefined();
    const before = run.time;
    frames(60);
    expect(run.time - before).toBeGreaterThan(0.5);
    expect(run.solved.volts('u', 'D9')).toBeCloseTo(4.7 * 0.25, 1);
    expect(run.source.read('u', 'D9')).toMatchObject({ on: true });
    run.stop();
    expect(next).toBeUndefined();
  });

  it('answers for every frequency and says when the answer is old', () => {
    const parts: Items = new Map([...items, ...['parts/generic/capacitor-ceramic/part.json'].map(load).map((i) => [i.id, i] as const)]);
    const filter = (nanofarads: number): Project => ({
      ...project,
      items: [place('u', 'arduino/uno-r3'), place('r', 'generic/resistor', { ohms: 1600 }), place('c', 'generic/capacitor-ceramic', { nanofarads })],
      wires: [wire('a', ['u', 'D9'], ['r', '1']), wire('b', ['r', '2'], ['c', '1']), wire('c', ['c', '2'], ['u', 'GND1'])],
    });
    const run = new Run(filter(100), parts, new Map(), () => undefined);
    const corner = () => {
      const sweep = run.sweep(['r', '1'], [['r', '2']], null);
      if (typeof sweep === 'string') throw new Error(sweep);
      return bandOf(sweep.hertz, sweep.curves[0]!.times)!.to!;
    };
    expect(corner() / 994.7).toBeCloseTo(1, 1);
    const { mark, time } = run;
    frames(20);
    expect(run.mark).toBe(mark);
    run.follow(filter(1000), parts, new Map());
    expect(run.mark).not.toBe(mark);
    expect(corner() / 99.47).toBeCloseTo(1, 1);
    expect(run.sweep(['u', 'GND1'], [['r', '2']], null)).toBe('same');
    expect(run.time - time).toBeLessThan(1);
    run.stop();
  });

  it('lets a robot drive, carries it and brings it back', () => {
    const cars: Items = new Map([...items, ...['parts/dfrobot/fit0016-gearmotor/part.json', 'parts/generic/hc-sr04/part.json'].map(load).map((i) => [i.id, i] as const)]);
    const car: Project = {
      ...project,
      items: [place('u', 'arduino/uno-r3'), { ...place('l', 'dfrobot/fit0016-gearmotor'), at: [-100, 0] }, { ...place('m', 'dfrobot/fit0016-gearmotor'), at: [100, 0] }, place('s', 'generic/hc-sr04')],
      wires: (['l', 'm'] as const).flatMap((uid, i) => [wire(`a${i}`, [uid, 'M1'], ['u', '5V']), wire(`b${i}`, [uid, 'M2'], ['u', 'GND1'])]),
      drive: { place: 'room' },
    };
    const both: AllHands = new Map();
    const run = new Run(car, cars, both, () => undefined);
    const { x } = run.life!.robot.pose;
    const far = run.noticed('s')!.sense!.centimetres!;
    frames(120);
    expect(run.life!.robot.pose.x).toBeGreaterThan(x + 20);
    expect(run.noticed('s')!.sense!.centimetres).toBeLessThan(far);
    run.carry({ x: 1500 });
    expect(run.life!.robot.pose.x).toBe(1500);
    expect(run.noticed('s')!.sense!.centimetres).toBeLessThan(50);
    run.goHome();
    expect(run.life!.robot.pose.x).toBe(x);
    // Without a floor it is only a circuit, and the person says what the sensor sees.
    const { drive: _, ...plain } = car;
    run.follow(plain, cars, both);
    expect([run.life, run.noticed('s')]).toEqual([undefined, undefined]);
    run.stop();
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
  const [a, b, c, d, e]: End[] = [['u', 'D9'], ['r', '1'], ['r', '2'], ['d', 'A'], ['d', 'K']] as const satisfies readonly End[] as unknown as End[];

  it('go on and off pins, and keep their colour', () => {
    let leads = [a!, b!, c!, d!].reduce((l, pin) => touch(l, pin, false), NO_LEADS);
    expect(leads.red).toEqual([a, b, c, d]);
    leads = touch(leads, a!, false);
    expect(leads.red).toEqual([null, b, c, d]);
    leads = touch(leads, e!, false);
    expect(leads.red).toEqual([e, b, c, d]);
    // All are used: the last one moves.
    expect(touch(leads, a!, false).red).toEqual([e, b, c, a]);
  });

  it('measure against ground until the black one sits on a pin', () => {
    const leads = touch(touch(NO_LEADS, a!, false), b!, true);
    expect(leads).toEqual({ red: [a, null, null, null], black: b });
    expect(endsOf(leads)).toEqual([a, b]);
    expect(touch(leads, b!, false)).toEqual({ red: [a, null, null, null], black: null });
  });

  it('fall off with the part they sit on', () => {
    const leads = touch(touch(NO_LEADS, a!, false), b!, true);
    expect(onDesk(leads, project)).toBe(leads);
    expect(onDesk(leads, { ...project, items: project.items.filter((i) => i.uid !== 'r') })).toEqual({ red: [a, null, null, null], black: null });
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

describe('a board with a program', () => {
  let next: ((at: number) => void) | undefined;
  let clock = 0;
  beforeEach(() => {
    clock = performance.now();
    vi.stubGlobal('requestAnimationFrame', (f: (at: number) => void) => ((next = f), 1));
    vi.stubGlobal('cancelAnimationFrame', () => (next = undefined));
  });
  afterEach(() => vi.unstubAllGlobals());
  const frames = (n: number) => {
    for (let i = 0; i < n && next; i++) {
      const f = next;
      next = undefined;
      f((clock += 16));
    }
  };
  const blink = 'int n = 0;\nvoid setup() {\n  pinMode(9, OUTPUT);\n}\nvoid loop() {\n  digitalWrite(9, HIGH);\n  delay(100);\n  digitalWrite(9, LOW);\n  delay(100);\n  n++;\n}\n';
  const withCode = (code: string): Project => ({ ...project, items: project.items.map((i) => (i.uid === 'u' ? { ...i, code } : i)) });

  it('runs it with the power, and the hands of the person let go of its pins', () => {
    const run = new Run(withCode(blink), items, pwm, () => undefined);
    const seen = new Set<string>();
    for (let i = 0; i < 40; i++) {
      frames(1);
      seen.add(String(run.controller('u')!.hands.get('D9')));
    }
    expect([...seen].sort()).toEqual(['high', 'low']);
    expect(run.source.read('u', 'D9')?.volts).toBeGreaterThan(0);
    run.unload('u');
    frames(20);
    expect(run.solved.volts('u', 'D9')).toBeCloseTo(4.7 * 0.25, 1);
  });

  it('keeps the time of the wall when a library waits for long within one call', () => {
    const code = 'import dht, machine\nd = dht.DHT11(machine.Pin(4))\nwhile True:\n    try:\n        d.measure()\n    except OSError:\n        pass\n';
    const run = new Run({ format: 1, name: '', items: [{ ...place('u', 'raspberry-pi/pico'), code, language: 'python' }], wires: [] }, new Map([['raspberry-pi/pico', load('boards/raspberry-pi/pico/board.json')]]), new Map(), () => undefined);
    // Each reading takes a quarter of a second, and a picture 16 ms.
    frames(125);
    const seconds = run.controller('u')!.machine.time / 1e6;
    expect(seconds).toBeGreaterThan(1.8);
    expect(seconds).toBeLessThan(2.4);
  });

  it('keeps running while the text changes, until the new one is started', () => {
    const first = withCode(blink);
    const run = new Run(first, items, new Map(), () => undefined);
    frames(30);
    const at = run.controller('u')!.time;
    const second = withCode(blink.replace('n++', 'n--'));
    run.follow(second, items, new Map());
    frames(5);
    expect(run.controller('u')!.time).toBeGreaterThan(at);
    expect(run.programs.get('u')!.source).toBe(blink);
    run.start('u', second.items[0]!.code!);
    expect(run.controller('u')!.time).toBeLessThan(0.01);
    run.start('u', 'void setup() {');
    expect(run.programs.get('u')!.problem?.line).toBe(1);
    expect(run.controller('u')).toBeUndefined();
  });

  it('starts the program of another board in the place of one, and stops what ran on the old one', () => {
    const start = withCode(blink);
    const all: Items = new Map([...items, ...['boards/raspberry-pi/pico/board.json', 'boards/raspberry-pi/5/board.json'].map(load).map((i) => [i.id, i] as const)]);
    const run = new Run(start, all, new Map(), () => undefined);
    frames(30);
    const first = run.controller('u');
    const on = (item: string, code?: string): Project => ({ ...start, items: start.items.map(({ code: _, ...i }) => (i.uid === 'u' ? { ...i, item, ...(code !== undefined && { code }) } : i)), wires: [] });
    run.follow(on('raspberry-pi/pico', blink), all, new Map());
    frames(5);
    expect(run.controller('u')).not.toBe(first);
    expect(run.controller('u')!.item.id).toBe('raspberry-pi/pico');
    // No program came along to this one.
    run.follow(on('raspberry-pi/5'), all, new Map());
    frames(5);
    expect([run.controller('u'), run.programs.size]).toEqual([undefined, 0]);
    run.follow(start, all, new Map());
    expect(run.controller('u')!.item.id).toBe('arduino/uno-r3');
  });

  it('goes on after a wire was moved', () => {
    const start = withCode(blink);
    const run = new Run(start, items, new Map(), () => undefined);
    frames(30);
    const c = run.controller('u')!;
    const at = c.time;
    run.follow({ ...start, wires: start.wires.slice(1) }, items, new Map());
    frames(5);
    expect(run.controller('u')).toBe(c);
    expect(c.time).toBeGreaterThan(at);
  });

  it('goes line by line and stops where it is told to', () => {
    const run = new Run(withCode(blink), items, new Map(), () => undefined);
    const c = run.controller('u')!;
    const step = () => {
      run.step('u');
      frames(5);
      return c.machine.line;
    };
    run.setPaused(true);
    run.reset('u');
    expect(c.machine.line).toBe(3);
    expect([step(), step(), step(), step(), step(), step()]).toEqual([6, 7, 8, 9, 10, 6]);
    expect(run.paused).toBe(true);
    c.stopAt(new Set([9]));
    run.setPaused(false);
    frames(60);
    expect([run.paused, c.machine.line]).toEqual([true, 9]);
  });

  it('stops in front of the first line too, when the stops arrive after the start', () => {
    const asm = '.global main\nmain:\n  sbi 0x04, 5\n  sbi 0x05, 5\n1: rjmp 1b\n';
    const start: Project = { ...project, items: project.items.map((p) => (p.uid === 'u' ? { ...p, code: asm, language: 'assembly' } : p)) };
    const run = new Run(start, items, new Map(), () => undefined);
    run.stopAt('u', new Set([3]));
    frames(3);
    expect([run.paused, run.controller('u')!.machine.line]).toEqual([true, 3]);
    // Later on a new stop does not send the program back to its start.
    run.setPaused(false);
    frames(3);
    const c = run.controller('u')!;
    run.stopAt('u', new Set([4]));
    frames(3);
    expect([run.paused, run.controller('u') === c, c.machine.line]).toEqual([false, true, 5]);
  });
});
