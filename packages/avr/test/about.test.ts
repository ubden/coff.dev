import { expect, test } from 'vitest';
import { aboutBit, aboutInterrupt, aboutRegister, bitOf } from '../src/about.ts';
import { CHIPS } from '../src/chips.ts';
import { Listing } from '../src/listing.ts';
import { INSTRUCTIONS, tellInstruction } from '../src/table.ts';

test('every register has a sentence, but for those of the USB part', () => {
  for (const plan of Object.values(CHIPS)) {
    const silent = plan.registers.map((r) => r.name).filter((n) => !aboutRegister(n));
    expect(silent.filter((n) => !/^(U[A-Z]|PLLFRQ|CLKS|RCCTRL)/.test(n)), plan.id).toEqual([]);
  }
});

test('every interrupt says when it comes', () => {
  for (const plan of Object.values(CHIPS)) expect(plan.names.filter((n) => n && !aboutInterrupt(n)), plan.id).toEqual([]);
  expect(aboutInterrupt('TIMER1_COMPA')?.en).toBe('when counter 1 gets to OCR1A');
});

test('the numbers and letters of a name come into its sentence', () => {
  expect(aboutRegister('OCR1AH')?.en).toBe('at this number of timer 1 something happens on its channel A: a pin changes or an interrupt comes');
  expect(aboutRegister('TIFR')?.en).toBe('what has happened in the timers: their flags. Writing a 1 clears a flag');
  expect(aboutBit('PB5')?.tr).toBe('B5 pini. Çıkışta 1 yüksek seviyedir, girişte içteki direnci açar');
  expect(aboutBit('NOTHING')).toBeUndefined();
});

test('a bit is found with its register', () => {
  expect(bitOf(CHIPS.atmega328p, 'PB5')).toEqual({ register: 'PORTB', bit: 5 });
  expect(bitOf(CHIPS.atmega328p, 'CS12')).toEqual({ register: 'TCCR1B', bit: 2 });
  expect(bitOf(CHIPS.attiny85, 'OCIE1A')).toEqual({ register: 'TIMSK', bit: 6 });
  expect(bitOf(CHIPS.atmega328p, '-')).toBeUndefined();
});

test('a 1 in a PIN register turns the pin around, and only a number gets a point in Turkish', () => {
  const sbi = INSTRUCTIONS.find((i) => i.name === 'sbi')!;
  expect(tellInstruction(sbi, ['PORTB', '5'])).toEqual({ tr: 'PORTB içinde 5. biti 1 yapar', en: 'makes bit 5 of PORTB 1' });
  expect(tellInstruction(sbi, ['DDRB', 'PB5']).tr).toBe('DDRB içinde PB5 biti 1 yapar');
  expect(tellInstruction(sbi, ['PINB', '5'])).toEqual({ tr: 'PORTB içinde 5. biti ters çevirir', en: 'turns bit 5 of PORTB around' });
  // 9A1D is sbi 0x03, 5.
  expect(new Listing(Uint8Array.of(0x1d, 0x9a), CHIPS.atmega328p).row(0).en).toBe('turns bit 5 of PORTB around');
});
