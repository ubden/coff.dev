import { readFileSync } from 'node:fs';
import type { Item } from '@coff/catalog';
import { boardOf, INSTRUCTIONS, planOf, readAssembly } from '@coff/sketch';
import { expect, test } from 'vitest';
import { asmEnter, asmHelp, asmLine, asmNames, asmOffers, portAt, whereInAssembly } from '../src/code/asm-words.ts';
import { blinkAssembly, STARTER_ASSEMBLY } from '../src/code/start-asm.ts';
import { DIRECTIVES } from '../src/texts-machine.ts';

const board = (id: string): Item => JSON.parse(readFileSync(new URL(`../../../boards/${id}/board.json`, import.meta.url), 'utf8')) as Item;
const plan = planOf('atmega328p')!;
const program = `.include "m328Pdef.inc"
.equ WAIT = 200        ; a number
.def count = r17
start:  ldi r16, LOW(RAMEND)
    out SPL, r16
loop: sbi PORTB, PORTB5 ; "on"
    ld r18, X+
    brne loop
    rjmp start
`;
/** The help for the word at the mark. */
const at = (text: string, lang: 'tr' | 'en' = 'en') => {
  const i = text.indexOf('|');
  return asmHelp(text.replace('|', ''), i, plan, lang);
};

test('a line falls apart into labels, the word and what stands behind it', () => {
  const line = asmLine('a: b: ldi r16, lo8(x, 1) ; note, with a comma', 3);
  expect([line.labels.map((l) => l.text), line.word?.text, line.args.map((a) => a.text)]).toEqual([['a', 'b'], 'ldi', ['r16', 'lo8(x, 1)']]);
  const text = asmLine('\n  .db "a;b", \';\', 0 // end', 4);
  expect(text.args.map((a) => a.text)).toEqual(['"a;b"', "';'", '0']);
  expect(asmLine('nop', 2).args).toEqual([]);
});

test('names of a program: labels, numbers and registers', () => {
  expect(asmNames(program).map((n) => `${n.name} ${n.kind}`)).toEqual(['WAIT value', 'count value', 'start label', 'loop label']);
  expect(asmNames('#define LED 5\nx = 3\n.macro wait\n.set y, 2').map((n) => n.name)).toEqual(['LED', 'x', 'wait', 'y']);
});

test('the help says what an instruction does with the words of the line', () => {
  expect(at('  s|bi PORTB, 5')).toEqual({ name: 'sbi', way: 'sbi PORTB, 5', says: expect.objectContaining({ en: expect.stringMatching(/PORTB.*It takes 2 clock cycles\.$/) as unknown }) as unknown });
  // Of the nine ways to load a byte the right one is told.
  const plain = at('ld r18|, X')!.says!.en;
  const further = at('ld r18|, X+')!.says!.en;
  expect(plain).not.toBe(further);
  // Nothing is written behind it yet.
  expect(at('ldi|')?.way).toBe('ldi Rd, K');
  expect(at('ldi|', 'tr')?.says?.tr).toContain('Rd');
});

test('the help knows registers, bits, pairs, interrupts and directives of the chip', () => {
  expect(at('out PORT|B, r16')).toMatchObject({ way: 'PORTB (0x25)' });
  expect(at('ldi r16, 1<<CS1|2')).toMatchObject({ way: 'CS12 = 2, TCCR1B' });
  expect(at('ld r18, X|+')?.says?.en).toContain('r27:r26');
  expect(at('TIMER1_COMPA_ve|ct:')?.says?.en).toBe('Interrupt: when counter 1 gets to OCR1A, the chip jumps here. With reti the program goes back to where it was.');
  expect(at('.eq|u A = 1')?.says?.en).toContain('Gives a number a name');
  expect(at('ldi r16, hi|8(1000)')?.says?.en).toContain('upper 8 bits');
  expect(at('nop ; PORT|B')).toBeNull();
  expect(at('|')).toBeNull();
});

test('every instruction has words in both languages with all its places filled', () => {
  for (const i of INSTRUCTIONS) {
    const help = asmHelp(i.name, 1, plan, 'tr');
    expect(help?.says?.tr, i.name).toMatch(/\.$/);
    expect(help!.says!.tr + help!.says!.en, i.name).not.toMatch(/\{|undefined/);
  }
});

test('offers: instructions at the start of a line, registers and own names behind it', () => {
  const labels = (text: string, files: { name: string; text: string }[] = []) => asmOffers(text, text.length, plan, 'en', files)?.offers.map((o) => o.label);
  expect(labels('  sb')?.slice(0, 2)).toEqual(['sbi', 'sbis']);
  expect(labels('  SB')?.[0]).toBe('SBI');
  expect(labels('.in')).toEqual(['.include']);
  expect(labels('#in')).toEqual(['#include']);
  expect(labels('  out PORTB')).toContain('PORTB');
  expect(labels('wait: nop\n rjmp wa')).toEqual(['wait']);
  expect(labels('  ldi r16, TOI')).toContain('TOIE0');
  expect(labels('.include "s', [{ name: 'settings.inc', text: '' }, { name: 'notes.txt', text: '' }])).toEqual(['settings.inc']);
  expect(labels('  ldi r16, 20')).toBeUndefined();
  expect(labels('nop ; lo')).toBeUndefined();
  // The small chip has no multiplication.
  expect(asmOffers('mu', 2, planOf('attiny85')!, 'en')?.offers).toEqual([]);
});

test('the jump goes to where a name is written, also in another file', () => {
  const files = [{ name: 'notes.inc', text: '; notes\n.equ HIGHC = 10' }];
  const go = (text: string, all = files) => whereInAssembly(text.replace('|', ''), text.indexOf('|'), undefined, text.replace('|', ''), all);
  expect(go('a: nop\n rjmp a|')).toEqual({ file: undefined, at: 0, length: 1 });
  expect(go('ldi r16, HIGH|C')).toEqual({ file: 'notes.inc', at: 13, length: 5 });
  expect(go('.include "notes.i|nc"')).toEqual({ file: 'notes.inc', at: 0, length: 0 });
  expect(go('ldi r16, LO|W(3)')).toBeUndefined();
});

test('the names of a pin in the chip', () => {
  expect(['PB5', 'PORTB5', 'DDB5', 'PINB5'].map((w) => portAt(w, 2))).toEqual(['PB5', 'PB5', 'PB5', 'PB5']);
  expect(portAt('PORTB', 2)).toBeUndefined();
});

test('Enter goes in below a label and stays with the instructions', () => {
  expect(asmEnter('loop:', 5, 5).change.insert).toBe('\n    ');
  expect(asmEnter('    nop', 7, 7)).toEqual({ change: { from: 7, to: 7, insert: '\n    ' }, cursor: 12 });
  expect(asmEnter('nop', 3, 3).change.insert).toBe('\n');
});

const [uno, digispark] = [board('arduino/uno-r3'), board('digistump/digispark')];
test('the first programs assemble on their boards in both languages', () => {
  for (const item of [uno, digispark])
    for (const code of [STARTER_ASSEMBLY, blinkAssembly(item)!]) for (const lang of ['tr', 'en'] as const) expect(readAssembly(code[lang], item, boardOf(item)!).warnings).toEqual([]);
  expect(blinkAssembly(digispark)!.en).toContain('sbi DDRB, 1');
});

test('what the editor says about directives is known to the assembler', () => {
  const said = Object.keys(DIRECTIVES);
  for (const word of ['.db', '.org', '.equ', '.byte', '.include']) expect(said).toContain(word);
});
