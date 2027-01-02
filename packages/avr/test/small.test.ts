import { describe, expect, it } from 'vitest';
import { pinOf } from '../src/chips.ts';
import { chip, type Table } from './bench.ts';

/** What only the ATtiny85 and the ATmega32U4 have: their fast timers and the universal serial interface. */

const wave = (t: Table, pin: string) => t.hand(pin) as { duty: number; hertz: number };

describe('ATtiny85', () => {
  it('has its interrupts one word apart', () => {
    const { chip: c, table } = chip('rjmp start\nrjmp pressed\n.org 0x1e\npressed: sbi PINB, 1\nreti\nstart: sbi DDRB, 1\nsbi PORTB, 2\nldi r16, 1 << ISC01\nout MCUCR, r16\nldi r16, 1 << INT0\nout GIMSK, r16\nsei\n1: rjmp 1b', 'attiny85');
    c.run(20);
    table.put('PB2', 0);
    c.run(40);
    expect(table.hand('PB1')).toBe('high');
    table.put('PB2', 1);
    c.run(60);
    table.put('PB2', 0);
    c.run(80);
    expect(table.hand('PB1')).toBe('low');
  });
  it('counts timer 1 with its own end and its own steps', () => {
    // CTC up to 124 with a divider of 64: 8000 cycles, or half a millisecond.
    const { chip: c, table } = chip('sbi DDRB, 1\nldi r16, 124\nout OCR1C, r16\nldi r16, 0\nout OCR1A, r16\nldi r16, (1 << CTC1) | (1 << COM1A0) | 7\nout TCCR1, r16\n1: rjmp 1b', 'attiny85');
    c.run(5000);
    expect(wave(table, 'PB1')).toMatchObject({ duty: 0.5, hertz: 1000 });
  });
  it('makes PWM of 250 kHz with the PLL', () => {
    const { chip: c, table } = chip('sbi DDRB, 1\nldi r16, 1 << PLLE\nout PLLCSR, r16\n1: in r16, PLLCSR\nsbrs r16, PLOCK\nrjmp 1b\nsbi PLLCSR, PCKE\nldi r16, 255\nout OCR1C, r16\nldi r16, 64\nout OCR1A, r16\nldi r16, (1 << PWM1A) | (1 << COM1A1) | 1\nout TCCR1, r16\n1: rjmp 1b'.replace('sbi PLLCSR, PCKE', 'in r16, PLLCSR\nori r16, 1 << PCKE\nout PLLCSR, r16'), 'attiny85');
    c.run(1000);
    expect(wave(table, 'PB1').hertz).toBeCloseTo(250_000, 0);
    expect(wave(table, 'PB1').duty).toBeCloseTo(0.25, 1);
  });
  it('keeps the two outputs of a pair apart', () => {
    const { chip: c, table } = chip('ldi r16, 3\nout DDRB, r16\nldi r16, 199\nout OCR1C, r16\nldi r16, 99\nout OCR1A, r16\nldi r16, 0x53\nout DT1A, r16\nldi r16, (1 << PWM1A) | (1 << COM1A0) | 1\nout TCCR1, r16\n1: rjmp 1b', 'attiny85');
    c.run(200);
    // The first one goes up five steps late, the second one three.
    const edges = (pin: string) => table.of(pin).filter((e) => typeof e.hand === 'string').map((e) => `${e.hand} ${Math.round(e.time * 16)}`);
    expect(edges('PB0')).toEqual(['low 2', 'high 113', 'low 210']);
    expect(edges('PB1')).toEqual(['low 2', 'high 215', 'low 310']);
    expect(wave(table, 'PB1')).toMatchObject({ duty: 95 / 200, hertz: 80_000 });
    expect(wave(table, 'PB0')).toMatchObject({ duty: 97 / 200, hertz: 80_000 });
  });
  it('shifts bytes through its universal interface', () => {
    const { chip: c, table } = chip(`
      ldi r16, 0b110
      out DDRB, r16
      ldi r16, 0xa5
      out USIDR, r16
      ldi r16, 1 << USIOIF
      out USISR, r16
      ldi r17, (1 << USIWM0) | (1 << USICS1) | (1 << USICLK) | (1 << USITC)
    1: out USICR, r17
      in r18, USISR
      sbrs r18, USIOIF
      rjmp 1b
      in r20, USIDR
      in r21, USIBR
    2: rjmp 2b`, 'attiny85');
    // DO leads back to DI, as if the two were connected.
    const bits: number[] = [];
    const drive = table.drive.bind(table);
    table.drive = (pin, hand, time) => {
      if (pin === pinOf('PB2') && hand === 'high') bits.push(table.level(pinOf('PB1')));
      drive(pin, hand, time);
      if (pin === pinOf('PB1')) table.levels.set(pinOf('PB0'), hand === 'high' ? 1 : 0);
    };
    c.run(200);
    expect(bits).toEqual([1, 0, 1, 0, 0, 1, 0, 1]);
    expect([c.cpu.data[20], c.cpu.data[21]]).toEqual([0xa5, 0xa5]);
  });
  it('measures with 1.1 volts inside, and its own temperature', () => {
    const { chip: c, table } = chip('ldi r16, (1 << REFS1) | 1\nout ADMUX, r16\nldi r16, 0xc7\nout ADCSRA, r16\n1: sbic ADCSRA, ADSC\nrjmp 1b\nin r20, ADCL\nin r21, ADCH\nldi r16, (1 << REFS1) | 15\nout ADMUX, r16\nldi r16, 0xc7\nout ADCSRA, r16\n1: sbic ADCSRA, ADSC\nrjmp 1b\nin r22, ADCL\nin r23, ADCH\n1: rjmp 1b', 'attiny85');
    table.holds.set(pinOf('PB2'), 0.55);
    c.run(1000);
    expect(c.cpu.data[20]! | (c.cpu.data[21]! << 8)).toBe(512);
    expect(c.cpu.data[22]! | (c.cpu.data[23]! << 8)).toBe(299);
  });
});

describe('ATmega32U4', () => {
  it('makes PWM with the 10 bits of timer 4', () => {
    const { chip: c, table } = chip(`
      sbi DDRC, 7
      ldi r16, 3
      sts TC4H, r16
      ldi r16, 0xff
      sts OCR4C, r16
      ldi r16, 1
      sts TC4H, r16
      ldi r16, 0
      sts OCR4A, r16
      ldi r16, (1 << COM4A1) | (1 << PWM4A)
      sts TCCR4A, r16
      ldi r16, 1
      sts TCCR4B, r16
    1: rjmp 1b`, 'atmega32u4');
    c.run(1000);
    expect(wave(table, 'PC7').hertz).toBeCloseTo(15625, 3);
    expect(wave(table, 'PC7').duty).toBeCloseTo(0.25, 2);
  });
  it('talks over Serial1', () => {
    const { chip: c, table } = chip('ldi r16, 8\nsts UBRR1L, r16\nldi r16, 1 << TXEN1\nsts UCSR1B, r16\nldi r16, 65\nsts UDR1, r16\n1: rjmp 1b', 'atmega32u4');
    c.run(200);
    expect(table.said.map((s) => [s.byte, Math.round(s.packing.baud)])).toEqual([[65, 111111]]);
  });
  it('says once that its USB part is not here, and goes on as with a cable that only brings power', () => {
    const { chip: c, table } = chip(`
      ldi r16, 1 << UVREGE
      sts UHWCON, r16
      ldi r16, (1 << USBE) | (1 << FRZCLK)
      sts USBCON, r16
      ldi r16, (1 << PINDIV) | (1 << PLLE)
      out PLLCSR, r16
    1: in r17, PLLCSR
      sbrs r17, PLOCK
      rjmp 1b
      ldi r16, (1 << USBE) | (1 << OTGPADE)
      sts USBCON, r16
      ldi r16, 0
      sts UDCON, r16
      ldi r20, 1
    1: rjmp 1b`, 'atmega32u4');
    c.run(10_000);
    expect(c.cpu.data[20]).toBe(1);
    expect([...table.notes.keys()]).toEqual(['missing USBCON']);
    expect(table.notes.get('missing USBCON')).toMatch(/Serial1/);
  });
});
describe('ATmega2560', () => {
  it('has four serial lines, and timers up to 5', () => {
    const { chip: c, table } = chip('ldi r16, 1 << TXEN3\nsts UCSR3B, r16\nldi r16, 66\nsts UDR3, r16\nsbi DDRL, 3\nldi r16, 0x0f\nsts OCR5AL, r16\nldi r16, 1 << COM5A0\nsts TCCR5A, r16\nldi r16, (1 << WGM52) | 1\nsts TCCR5B, r16\n1: rjmp 1b'.replace('sbi DDRL, 3', 'ldi r16, 8\nsts DDRL, r16'), 'atmega2560');
    c.run(200);
    expect(table.said.map((s) => s.byte)).toEqual([66]);
    expect(wave(table, 'PL3')).toMatchObject({ duty: 0.5, hertz: 500_000 });
  });
});
