import { describe, expect, it } from 'vitest';
import { assemble, type Assembled } from '../src/assembler.ts';
import { planOf } from '../src/chips.ts';

const uno = planOf('atmega328p')!;
const make = (code: string, name = 'program.S', chip = 'atmega328p', more: { name: string; code: string }[] = []): Assembled => assemble([{ name, code }, ...more], planOf(chip)!);
/** The words of a program, and that nothing was wrong with it. */
const words = (code: string, name = 'program.S', chip = 'atmega328p'): number[] => {
  const made = make(code, name, chip);
  expect(made.mistakes.filter((m) => !m.soft).map((m) => `${m.line}: ${m.en}`)).toEqual([]);
  return Array.from({ length: made.flash.length >> 1 }, (_, i) => made.flash[2 * i]! | (made.flash[2 * i + 1]! << 8));
};
const wrong = (code: string, name = 'program.S', chip = 'atmega328p') => make(code, name, chip).mistakes.map((m) => ({ line: m.line, column: m.column, en: m.en, tr: m.tr, soft: m.soft }));

describe('the notation of avr-as', () => {
  it('reads instructions, labels and local numbers', () => {
    expect(words('start:\n  ldi r16, 5 ; five\n1: dec r16 // down\n  brne 1b\n  rjmp 1f\n  nop\n1: rjmp start')).toEqual([0xe005, 0x950a, 0xf7f1, 0xc001, 0x0000, 0xcffa]);
  });
  it('takes several instructions in a line, and comments over lines', () => {
    expect(words('nop $ nop /* one\n two */ $ ret')).toEqual([0, 0, 0x9508]);
  });
  it('counts bytes from behind a jump with "."', () => {
    // So "rjmp ." is a pause of two cycles, and "rjmp .-2" stays where it is.
    expect(words('rjmp .\nrjmp .+2\nrjmp .-2')).toEqual([0xc000, 0xc001, 0xcfff]);
  });
  it('knows the registers and bits after #include <avr/io.h>, with the notation of Arduino', () => {
    expect(words('#include <avr/io.h>\nsbi _SFR_IO_ADDR(DDRB), PB5\nout _SFR_IO_ADDR(PORTB), r16\nsts UDR0, r16\nldi r16, _BV(CS10) | (1 << WGM12)')).toEqual([0x9a25, 0xb905, 0x9300, 0x00c6, 0xe009]);
    expect(words('#define __SFR_OFFSET 0\n#include <avr/io.h>\nsbi DDRB, 5\nout SPL, r16')).toEqual([0x9a25, 0xbf0d]);
  });
  it('has -1 for a comparison that is true, and 1 after #if and for &&', () => {
    expect(words('.byte (2 > 1) & 255, (1 > 2), 2 && 1, 0\n#if (2 > 1) + 1 == 2\nnop\n#endif')).toEqual([0x00ff, 0x0001, 0]);
    expect(words('.db 2 > 1, 1 == 2', 'program.asm')).toEqual([1]);
  });
  it('opens what stands in the brackets of #define first', () => {
    expect(words('#define twice(x) ((x) * 2)\nldi r16, twice(twice(3))')).toEqual([0xe00c]);
  });
  it('puts data, texts and places into the memory', () => {
    const made = make('.equ N, 3\n.text\n ldi r30, lo8(words)\n ldi r31, hi8(words)\nwords: .word 0x1234, N*2\n.byte 1, N, -1\n.balign 2\n.ascii "ab"\n.asciz "c"\n.section .bss\ncount: .skip 2\nmore: .byte 0\n.section .eeprom\ne: .byte 9');
    expect(made.mistakes).toEqual([]);
    expect([...made.flash]).toEqual([0xe4, 0xe0, 0xf0, 0xe0, 0x34, 0x12, 6, 0, 1, 3, 255, 0, 97, 98, 99, 0]);
    expect(made.labels.map((l) => [l.name, l.where, l.at])).toEqual([['e', 'eeprom', 0], ['words', 'flash', 4], ['count', 'ram', 0x100], ['more', 'ram', 0x102]]);
    expect([...made.eeprom]).toEqual([9]);
    expect(made.ram).toBe(3);
  });
  it('starts a program with a main as avr-gcc does', () => {
    const made = make('#include <avr/io.h>\n.global main\n.data\nv: .byte 7\n.text\nmain: lds r24, v\n1: rjmp 1b\n.global TIMER1_COMPA_vect\nTIMER1_COMPA_vect: reti');
    expect(made.mistakes).toEqual([]);
    expect(made.started).toBe(true);
    const word = (i: number) => made.flash[2 * i]! | (made.flash[2 * i + 1]! << 8);
    // The jump at 0 and the one of the interrupt 11.
    expect(word(0)).toBe(0x940c);
    const at = made.labels.find((l) => l.name === 'TIMER1_COMPA_vect')!.at;
    expect([word(22), word(23)]).toEqual([0x940c, at >> 1]);
  });
  it('repeats, chooses and uses macros', () => {
    expect(words('.macro wait n, reg=r16\n ldi \\reg, \\n\n.endm\nwait 3\nwait 4, r17\n.rept 2\nnop\n.endr\n.if 1 == 2\nret\n.else\nreti\n.endif')).toEqual([0xe003, 0xe014, 0, 0, 0x9518]);
    expect(words('#define FAST 1\n#if FAST\nnop\n#else\nret\n#endif\n#ifdef SLOW\nret\n#endif')).toEqual([0]);
  });
  it('tells which file and line an instruction comes from', () => {
    const made = make('#include "delay.S"\nstart: rcall delay\nrjmp start', 'program.S', 'atmega328p', [{ name: 'delay.S', code: 'delay:\n  ret' }]);
    expect(made.mistakes).toEqual([]);
    expect([...made.lines.values()].map((l) => `${l.file}:${l.line}`)).toEqual(['delay.S:2', 'program.S:2', 'program.S:3']);
  });
});

describe('the notation of AVRASM2', () => {
  it('counts words, and has its own directives', () => {
    expect(words('.include "m328Pdef.inc"\n.def temp = r16\n.equ VALUE = 0x25\n.cseg\n.org 0x0000\n  rjmp Reset\n.org INT0addr\n  reti\nReset: ldi temp, LOW(RAMEND)\n  out SPL, temp\n  ldi TEMP, high(VALUE)\n  rjmp PC', 'program.asm')).toEqual([0xc002, 0xffff, 0x9518, 0xef0f, 0xbf0d, 0xe000, 0xcfff]);
  });
  it('puts tables behind a label whose address counts words', () => {
    const made = make('.include "m328pdef.inc"\n ldi ZL, low(2*table)\n ldi ZH, high(2*table)\n lpm r16, Z+\ntable: .db "Hi", 0, 1\n .dw 0x1234\n.dseg\nbuffer: .byte 10\nlast: .byte 1\n.eseg\n.db 5', 'program.asm');
    expect(made.mistakes).toEqual([]);
    expect([...made.flash]).toEqual([0xe6, 0xe0, 0xf0, 0xe0, 0x05, 0x91, 72, 105, 0, 1, 0x34, 0x12]);
    expect(made.labels.map((l) => [l.name, l.at])).toEqual([['table', 6], ['buffer', 0x100], ['last', 0x10a]]);
    expect(made.ram).toBe(11);
  });
  it('fills a row with an odd number of bytes up, and says so', () => {
    const made = make('.db 1, 2, 3\nnop', 'program.asm');
    expect([...made.flash]).toEqual([1, 2, 3, 0, 0, 0]);
    expect(made.mistakes.map((m) => [m.line, m.soft])).toEqual([[1, true]]);
  });
  it('has macros with @0 and its own conditions', () => {
    expect(words('.macro outi\n ldi r16, @1\n out @0, r16\n.endmacro\n.include "tn85def.inc"\n outi PORTB, 1<<PB1\n.ifdef PORTC\n nop\n.else\n ret\n.endif', 'program.asm', 'attiny85')).toEqual([0xe002, 0xbb08, 0x9508]);
  });
});

describe('mistakes', () => {
  it('stand at their line and their word', () => {
    expect(wrong('nop\nldi r5, 3')).toMatchObject([{ line: 2, column: 4, soft: false }]);
    expect(wrong('ldi r5, 3')[0]!.en).toMatch(/r16 to r31, not r5\. /);
    expect(wrong('#define low r5\nldi low, 3')[0]!.en).toMatch(/not r5\. |not low = r5\. /);
    expect(wrong('  blink r1')).toMatchObject([{ line: 1, column: 2 }]);
    expect(wrong('rjmp nowhere')).toMatchObject([{ line: 1, column: 5 }]);
    expect(wrong('ldi r16, 300')).toMatchObject([{ line: 1, soft: false }]);
    expect(wrong('a: nop\na: nop')).toMatchObject([{ line: 2 }]);
  });
  it('say what to do', () => {
    // A register whose address is too high for out, and one as avr-libc has it, 0x20 too high.
    expect(wrong('#include <avr/io.h>\nout UDR0, r16')[0]!.en).toMatch(/sts/);
    expect(wrong('#include <avr/io.h>\nsbi DDRB, 5')[0]!.en).toMatch(/_SFR_IO_ADDR/);
    expect(wrong('ldi r16, PORTB')[0]!.en).toMatch(/avr\/io\.h/);
    expect(wrong('breq far\n.org 400\nfar: nop')[0]!.en).toMatch(/64|63/);
    expect(wrong('#include <Servo.h>')).toHaveLength(1);
    expect(wrong('.section .bss\nroom: .byte 8')[0]!.en).toMatch(/\.skip 8/);
    expect(wrong('mul r1, r2', 'program.S', 'attiny85')).toHaveLength(1);
  });
  it('do not get lost behind many warnings, or behind the end of the memory', () => {
    const many = wrong(`${Array.from({ length: 80 }, () => 'ldi r16, 300').join('\n')}\nldx r1`, 'program.asm');
    expect(many[0]).toMatchObject({ line: 81, soft: false });
    expect(wrong('.org 0x5000\nnop', 'program.asm')).toMatchObject([{ line: 2, soft: false }]);
    expect(wrong('.eseg\n.org 0x500\n.db 1', 'program.asm')).toMatchObject([{ line: 3, soft: false }]);
    expect(wrong('.org 0x5000\n.org 0\nnop', 'program.asm')).toEqual([]);
  });
  it('say that names have no letters such as ö', () => {
    expect(wrong('döngü: rjmp döngü')).toMatchObject([{ line: 1, column: 1, en: expect.stringContaining('English alphabet') }]);
    expect(wrong('; döngü\n.ascii "döngü"\n.byte 0')).toEqual([]);
  });
  it('do not take minutes for a strange program', () => {
    const from = performance.now();
    expect(wrong(`${'\n'.repeat(50_000)}nop`)).toEqual([]);
    expect(wrong('nop $ '.repeat(20_000))).toMatchObject([{ line: 1, soft: false }]);
    expect(wrong('.macro m\nm\nm\n.endm\nm')).toHaveLength(1);
    wrong('.rept 65536\n.rept 65536\n.endr\n.endr');
    wrong(Array.from({ length: 3000 }, (_, i) => `.equ n${i}, ${i}\nldi r16, z${i}`).join('\n'));
    wrong('1: rjmp 1b\n'.repeat(15_000));
    expect(performance.now() - from).toBeLessThan(15_000);
  });
  it('do not hang on a program that never ends', () => {
    expect(wrong('.macro a\na\n.endm\na').some((m) => !m.soft)).toBe(true);
    expect(wrong('.rept 100000000\nnop\n.endr').some((m) => !m.soft)).toBe(true);
    expect(wrong('.org 0x7fffffff\nnop').some((m) => !m.soft)).toBe(true);
    expect(wrong('.include "program.S"').some((m) => !m.soft)).toBe(true);
    expect(wrong('ldi r16, 99999999999999999999').some((m) => !m.soft)).toBe(true);
    expect(wrong(`ldi r16, ${'('.repeat(5000)}1`).some((m) => !m.soft)).toBe(true);
  });
  it('are in Turkish as well', () => {
    for (const code of ['ldi r5, 3', 'blink r1', 'rjmp nowhere', 'ldi r16, 300', '.foo', 'nop r1', 'lds r16', 'ld r16, Q', '.byte'])
      for (const m of wrong(code)) expect(m.tr && m.tr !== m.en, code).toBeTruthy();
  });
  it('tells a program that is too long for the chip', () => {
    expect(wrong('.rept 4097\nnop\n.endr', 'program.S', 'attiny85')[0]!.en).toMatch(/8192/);
    expect(uno.words).toBe(16384);
  });
});
