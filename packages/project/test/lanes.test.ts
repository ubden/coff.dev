import { describe, expect, it } from 'vitest';
import { addStep, goBack, goOn, laid, quietly, startLanes, tellStep, tidied, type Lanes, type Placed, type Project } from '../src/index.ts';
import { build } from './desk.ts';

const { project: START, items } = build({ u: 'arduino/uno-r3', l: 'generic/led-5mm', m: 'generic/led-5mm', r: 'generic/resistor' }, ['u:D9 r:1', 'r:2 l:A', 'l:K u:GND1']);
const change = (p: Project, uid: string, by: Partial<Placed>): Project => ({ ...p, items: p.items.map((i) => (i.uid === uid ? { ...i, ...by } : i)) });
const codeOf = (l: Lanes): string | undefined => l.now.items[0]!.code;
const atOf = (l: Lanes, uid: string) => l.now.items.find((i) => i.uid === uid)?.at;
const move = (l: Lanes, uid: string, x: number): Lanes => addStep(l, change(l.now, uid, { at: [x, 0] }));
const type = (l: Lanes, code: string): Lanes => addStep(l, change(l.now, 'u', { code }), 'code.u', true);
const words = (l: Lanes, lane: 'circuit' | 'program' = 'circuit'): string => tellStep(l[lane].past.at(-1)!, items).en;

describe('two lanes of steps', () => {
  it('takes back the circuit and leaves what was written', () => {
    let l = type(move(startLanes(START), 'l', 500), 'void setup() {}');
    l = move(type(l, 'void setup() { int a; }'), 'm', 700);
    expect(l.circuit.past).toHaveLength(2);
    l = goBack(l, 'circuit');
    expect([atOf(l, 'l'), atOf(l, 'm'), codeOf(l)]).toEqual([[500, 0], [400, 0], 'void setup() { int a; }']);
    l = goBack(type(l, 'again'), 'circuit');
    expect([atOf(l, 'l'), codeOf(l)]).toEqual([[200, 0], 'again']);
    l = goOn(l, 'circuit', 5);
    expect([atOf(l, 'l'), atOf(l, 'm'), codeOf(l)]).toEqual([[500, 0], [700, 0], 'again']);
  });

  it('takes back a file and leaves the circuit', () => {
    const file = { name: 'Motor.h', text: '#pragma once' };
    let l = addStep(type(startLanes(START), 'a'), change(change(START, 'u', { code: 'a' }), 'u', { files: [file] }));
    expect(l.program.past).toHaveLength(1);
    l = goBack(move(type(l, 'b'), 'l', 300), 'program');
    expect([l.now.items[0]!.files, atOf(l, 'l'), codeOf(l)]).toEqual([undefined, [300, 0], 'b']);
    // What was written into the file meanwhile comes back with it.
    l = goOn(l, 'program');
    l = addStep(l, change(l.now, 'u', { files: [{ ...file, text: 'int speed;' }] }), 'code.u.Motor.h', true);
    l = goOn(goBack(l, 'program'), 'program');
    expect(l.now.items[0]!.files).toEqual([{ ...file, text: 'int speed;' }]);
  });

  it('brings a board back with the program that it had last', () => {
    let l = type(startLanes(START), 'mine');
    const without = { ...l.now, items: l.now.items.slice(1), wires: l.now.wires.filter((w) => w.from[0] !== 'u' && w.to[0] !== 'u') };
    l = goBack(addStep(l, without), 'circuit');
    expect([codeOf(l), l.now.wires.length]).toEqual(['mine', 3]);
    // The same on the way forward: it was put there, got a program, went away and came again.
    let n = addStep(startLanes(without), START);
    n = goOn(goBack(type(n, 'later'), 'circuit'), 'circuit');
    expect(codeOf(n)).toBe('later');
  });

  it('joins a pull at a slider into one step, and nothing that came between', () => {
    const turn = (l: Lanes, value: number) => addStep(l, change(l.now, 'r', { props: { ohms: value } }), 'props.r');
    let l = turn(turn(turn(startLanes(START), 1), 2), 3);
    expect(l.circuit.past).toHaveLength(1);
    l = turn(move(l, 'l', 9), 4);
    expect(l.circuit.past).toHaveLength(3);
    expect(goBack(l, 'circuit', 9).now).toEqual(START);
  });

  it('counts what a board saved as no step, and no step takes it away', () => {
    const kept = [{ name: 'values.json', text: '{}' }];
    let l = move(startLanes(change(START, 'u', { keeps: true })), 'u', 50);
    l = quietly(l, change(l.now, 'u', { kept }));
    l = goBack(l, 'circuit');
    expect([l.now.items[0]!.at, l.now.items[0]!.kept]).toEqual([[0, 0], kept]);
  });

  it('forgets the way forward in one lane only', () => {
    let l = goBack(move(startLanes(START), 'l', 5), 'circuit');
    l = addStep(l, change(l.now, 'u', { files: [{ name: 'a.h', text: '' }] }));
    expect([l.circuit.future.length, l.program.past.length]).toEqual([1, 1]);
    expect(move(l, 'm', 5).circuit.future).toHaveLength(0);
  });

  it('keeps 200 steps', () => {
    let l = startLanes(START);
    for (let i = 1; i <= 250; i++) l = move(l, 'l', i);
    expect(l.circuit.past).toHaveLength(200);
    expect(atOf(goBack(l, 'circuit', 999), 'l')).toEqual([50, 0]);
  });
});

describe('words of a step', () => {
  const from = (next: Project) => addStep(startLanes(START), next);
  it('says what was done with the parts', () => {
    expect(words(move(startLanes(START), 'l', 5))).toBe('Moved: LED 5 mm, red (1)');
    expect(tellStep(move(startLanes(START), 'l', 5).circuit.past[0]!, items).tr).toBe('Taşındı: LED 5 mm, kırmızı (1)');
    expect(words(from({ ...START, items: [...START.items, { ...START.items[1]!, uid: 'n' }] }))).toBe('Added: LED 5 mm, red (3)');
    expect(words(from({ ...START, items: START.items.filter((i) => i.uid === 'u'), wires: [] }))).toBe('Deleted: LED 5 mm, red (1) and 2 more');
    expect(words(from(change(START, 'l', { rot: 90, at: [3, 3] })))).toBe('Turned: LED 5 mm, red (1)');
    expect(words(from(change(START, 'l', { name: 'Lamp' })))).toBe('Renamed: Lamp');
    expect(words(from(change(START, 'r', { props: { ohms: 1000 } })))).toMatch(/^Changed the settings: .*1 kΩ$/);
  });
  it('says what was done with the wires', () => {
    expect(words(from({ ...START, wires: START.wires.slice(1) }))).toBe('Deleted: wire');
    expect(words(from({ ...START, wires: START.wires.map((w) => ({ ...w, color: 'red' as const })) }))).toBe('Changed the colour: 3 wires');
    expect(words(from({ ...START, wires: [{ ...START.wires[0]!, bends: [[1, 2]] as never }, ...START.wires.slice(1)] }))).toBe('Changed the way: wire');
    expect(words(from(tidied(START)))).toBe('Laid the wires in straight lines');
    expect(words(from(laid(START, 'square', new Set(['w0']))))).toBe('Changed the way: wire');
  });
  it('says what was done with the files', () => {
    const one = change(START, 'u', { files: [{ name: 'a.h', text: 'x' }] });
    expect(words(from(one), 'program')).toBe('New file: a.h');
    const l = startLanes(one);
    expect(words(addStep(l, change(one, 'u', { files: [{ name: 'b.h', text: 'x' }] })), 'program')).toBe('Renamed the file a.h to b.h');
    expect(words(addStep(l, change(one, 'u', { files: [{ name: 'src/a.h', text: 'x' }] })), 'program')).toBe('Moved the file a.h to src/a.h');
    expect(words(addStep(l, change(one, 'u', { files: [] })), 'program')).toBe('Deleted the file: a.h');
    expect(words(from({ ...START, libraries: [{ name: 'Knob', files: [] }] }), 'program')).toBe('Added the library: Knob');
  });
});
