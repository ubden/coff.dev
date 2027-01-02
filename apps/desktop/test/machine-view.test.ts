import { readFileSync } from 'node:fs';
import type { Item } from '@coff/catalog';
import { boardOf, isChipProgram, Listing, readAssembly } from '@coff/sketch';
import type { DragEvent } from 'react';
import { expect, test, vi } from 'vitest';
import { dropCompiled, isCompiled, notAProject, readProgramFile } from '../src/code/compiled.ts';
import { forChip, keepIn, keptIn, languagesOf } from '../src/code/written.ts';
import { addressOf, indexAt, linesFor, nearName, onStack, seek, written } from '../src/machine.ts';

const board = (id: string): Item => JSON.parse(readFileSync(new URL(`../../../boards/${id}/board.json`, import.meta.url), 'utf8')) as Item;
const uno = board('arduino/uno-r3');
const CODE = `#define __SFR_OFFSET 0
#include <avr/io.h>
.global main
main:
    sbi DDRB, 5
loop:
    sbi PINB, 5
    rcall wait
    rjmp loop
wait:
    ldi r18, 200
1:  dec r18
    brne 1b
    ret
`;
const program = readAssembly(CODE, uno, boardOf(uno)!);
if (!isChipProgram(program)) throw new Error('no program');
const listing = new Listing(program.load.flash, program.load.plan, program.names, program.code);
const lines = linesFor(listing.rows, (at) => listing.label(at));
const say = (i: number | undefined) => (i === undefined ? undefined : (lines[i]!.label ?? written(lines[i]!.row)));

test('the listing has a line for every name and every instruction', () => {
  const words = lines.map((l) => l.label ?? written(l.row));
  expect(words.slice(words.indexOf('loop'))).toEqual(['loop', 'sbi PINB, 5', 'rcall wait', 'rjmp loop', 'wait', 'ldi r18, 0xC8', 'dec r18', expect.stringMatching(/^brne/), 'ret']);
});

test('an address finds its instruction, and not the name in front of it', () => {
  const at = program.names.find((n) => n.name === 'wait')!.at;
  expect(say(indexAt(lines, at))).toBe('ldi r18, 0xC8');
  // The second half of an instruction belongs to the first.
  expect(say(indexAt(lines, at + 1))).toBe('ldi r18, 0xC8');
  expect(indexAt(lines, 99_999)).toBe(lines.length - 1);
});

test('search goes on behind the chosen line and around the end', () => {
  const first = seek(lines, 'SBI', 0)!;
  const second = seek(lines, 'sbi', first)!;
  expect([say(first), say(second)]).toEqual(['sbi DDRB, 5', 'sbi PINB, 5']);
  expect(seek(lines, 'sbi', second)).toBe(first);
  expect(say(seek(lines, 'wait', 0))).toBe('rcall wait');
  expect(seek(lines, 'adiw', 0)).toBeUndefined();
  expect(seek(lines, '  ', 0)).toBeUndefined();
  expect(seek([], 'x', 0)).toBeUndefined();
  expect(seek(lines, '0x0', 0)).toBe(0);
});

test('a place has the name before it and how far behind that it is', () => {
  const at = program.names.find((n) => n.name === 'wait')!.at;
  expect([nearName(program.names, at), nearName(program.names, at + 4), nearName([], 20)]).toEqual(['wait', 'wait+0x04', '0x0014']);
});

test('the stack shows where a call comes back to', () => {
  const data = new Uint8Array(0x900);
  // A pushed register, then the return address 0x0123 in words.
  data.set([0x55, 0x01, 0x23], 0x8fd);
  const list = onStack(data, 0x8fc, 0x8ff, false, (word) => word === 0x122);
  expect(list).toEqual([{ at: 0x8fd, value: 0x55 }, { at: 0x8fe, value: 1, back: 0x246 }, { at: 0x8ff, value: 0x23 }]);
  // A large chip pushes three bytes.
  data.set([1, 0, 4], 0x8fd);
  expect(onStack(data, 0x8fc, 0x8ff, true, (word) => word === 0x10002)[0]).toEqual({ at: 0x8fd, value: 1, back: 0x20008 });
  expect(onStack(data, 0x8ff, 0x8ff, false, () => true)).toEqual([]);
  // A stack that has gone mad does not fill the page.
  expect(onStack(data, 0, 0x8ff, false, () => false)).toHaveLength(64);
});

test('addresses as people write them', () => {
  expect(['0x1F', '$1f', '1Fh', '31', ' 0x100 ', 'x', '', '-4'].map(addressOf)).toEqual([31, 31, 31, 31, 256, undefined, undefined, undefined]);
});

test('the languages of a board', () => {
  expect(languagesOf(uno, 'arduino', false)).toEqual(['arduino', 'assembly']);
  expect(languagesOf(uno, 'arduino', true)).toEqual(['arduino', 'assembly', 'compiled']);
  expect(languagesOf(uno, 'compiled', false)).toContain('compiled');
  expect(languagesOf(board('espressif/esp32-devkitc-v4'), 'python', false)).toEqual(['arduino', 'python']);
  expect(languagesOf(board('raspberry-pi/4-model-b'), 'python', false)).toEqual(['python']);
  expect(['arduino', 'python', 'assembly', 'compiled'].map((l) => forChip(l as 'arduino'))).toEqual([false, false, true, true]);
  keepIn('a.b', 'arduino', 'void setup() {}');
  expect([keptIn('a.b', 'arduino'), keptIn('a.b', 'assembly'), keptIn('a.c', 'arduino')]).toEqual(['void setup() {}', undefined, undefined]);
});

test('what was written in another language is there again after the page was loaded again', async () => {
  const kept = new Map<string, string>();
  let room = 1000;
  vi.stubGlobal('sessionStorage', {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, words: string) => {
      if (words.length > room) throw new Error('full');
      kept.set(key, words);
    },
  });
  const load = async () => (vi.resetModules(), import('../src/code/written.ts'));
  let page = await load();
  page.keepIn('a.b', 'arduino', 'void setup() {}');
  page = await load();
  expect(page.keptIn('a.b', 'arduino')).toBe('void setup() {}');
  // Too much for the browser: this page still has it, and the next one does not get something old.
  room = 20;
  page.keepIn('a.b', 'arduino', 'int x;'.repeat(50));
  expect(page.keptIn('a.b', 'arduino')).toHaveLength(300);
  expect((await load()).keptIn('a.b', 'arduino')).toBeUndefined();
  kept.set('coff.written', '{"a": [1');
  expect((await load()).keptIn('a.b', 'arduino')).toBeUndefined();
  vi.unstubAllGlobals();
});

const HEX = ':04000000259AFFCF6F\n:00000001FF\n';
const file = (name: string, words: BlobPart) => new File([words], name);

test('a compiled program is read for its board, and everything else says what is wrong', async () => {
  const read = async (name: string, words: BlobPart) => {
    const out = await readProgramFile(file(name, words), uno);
    return 'saved' in out ? out.saved : out.wrong.en;
  };
  expect(await read('blink.hex', HEX)).toMatch(/^; file blink\.hex\n/);
  // A sum that is not right, no program at all, and far too much.
  expect(await read('blink.hex', HEX.replace('6F', '70'))).toMatch(/^blink\.hex: /);
  expect(await read('blink.elf', 'hello')).toMatch(/not a compiled program/);
  expect(await read('big.bin', new Uint8Array((8 << 20) + 1))).toMatch(/big\.bin is too large/);
  // More than the chip holds.
  expect(await read('mega.bin', new Uint8Array(40_000))).toMatch(/ATmega328P/);
  expect(['a.HEX', 'a.elf', 'a.bin', 'a.S', 'hex'].map(isCompiled)).toEqual([true, true, true, false, false]);
});

test('a compiled program that is dropped on the code opens, and other files are left to the editor', async () => {
  const opened: string[] = [];
  const drop = (...files: File[]) => {
    const did: string[] = [];
    const e = { dataTransfer: { files, types: ['Files'] }, preventDefault: () => did.push('not the browser'), stopPropagation: () => did.push('not the editor') } as unknown as DragEvent<Element>;
    const on = dropCompiled((f) => opened.push(f.name));
    on.onDropCapture(e);
    if (!did.includes('not the editor')) on.onDrop(e);
    return did;
  };
  expect(drop(file('notes.txt', 'hello'))).toEqual(['not the browser']);
  expect(drop(file('notes.txt', 'hello'), file('blink.hex', HEX))).toEqual(['not the browser', 'not the editor']);
  expect(opened).toEqual(['blink.hex']);
  expect(notAProject('blink.hex')?.en).toMatch(/^blink\.hex is not a project but the program of a board/);
  expect(notAProject('lamp.coff')).toBeUndefined();
  const pico = await readProgramFile(file('blink.hex', HEX), board('raspberry-pi/pico'));
  expect('wrong' in pico && pico.wrong.en).toMatch(/^blink\.hex does not run on this board/);
});
