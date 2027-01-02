import { describe, expect, it } from 'vitest';
import { pinOf } from '../src/chips.ts';
import { chip, type Table } from './bench.ts';

/** Programs in assembly for each part around the core. The times are worked out from the data sheets. */

const us = (cycles: number, hertz = 16e6): number => (cycles * 1e6) / hertz;
/** Where the time of a pin goes up and down, rounded to a thousandth of a microsecond. */
const times = (t: Table, pin: string): [string, number][] => t.of(pin).map((e) => [typeof e.hand === 'object' ? `${(e.hand.duty * 100).toFixed(2)}% ${e.hand.hertz.toFixed(2)}` : String(e.hand), Math.round(e.time * 1000) / 1000]);

describe('ports', () => {
  it('switches a pin two cycles after sbi began', () => {
    const { chip: c, table } = chip('sbi DDRB, 5\nsbi PORTB, 5\ncbi PORTB, 5\nsbi PINB, 5\n1: rjmp 1b');
    c.run(10);
    expect(times(table, 'PB5')).toEqual([['low', us(2)], ['high', us(4)], ['low', us(6)], ['high', us(8)]]);
  });
  it('reads a button with the resistor inside, one cycle late', () => {
    const { chip: c, table } = chip('sbi PORTD, 2\nldi r18, 0\nloop: in r16, PIND\nrjmp loop');
    c.run(5);
    expect(table.hand('PD2')).toBe('up');
    expect(c.cpu.data[16]! & 4).toBe(4);
    table.put('PD2', 0);
    c.run(6);
    expect(c.cpu.data[16]! & 4).toBe(0);
    // What was written just now is not read yet.
    const own = chip('sbi DDRB, 0\nsbi PORTB, 0\nin r16, PINB\nin r17, PINB\n1: rjmp 1b').chip;
    own.run(5);
    expect([own.cpu.data[16]! & 1, own.cpu.data[17]! & 1]).toEqual([0, 1]);
  });
  it('shows the level of every pin to somebody who looks, though the program never reads them', () => {
    const { chip: c, table } = chip('sbi DDRB, 5\nsbi PINB, 5\nsbi PORTB, 0\n1: rjmp 1b');
    table.put('PB1', 1);
    c.run(5);
    const pinb = c.at('PINB');
    expect(c.glance(pinb) & 0x3f).toBe(0b100011);
    table.put('PB1', 0);
    expect(c.glance(pinb) & 0x3f).toBe(0b100001);
  });
  it('switches all pull ups off with PUD, and the input with DIDR', () => {
    const { chip: c, table } = chip('sbi PORTD, 2\nldi r16, 1 << PUD\nout MCUCR, r16\nldi r16, 1 << ADC1D\nsts DIDR0, r16\nnop\nin r17, PINC\n1: rjmp 1b');
    table.put('PC1', 1);
    table.put('PC2', 1);
    c.run(5);
    expect(table.hand('PD2')).toBeUndefined();
    expect(c.cpu.data[17]).toBe(4);
  });
});

describe('interrupts', () => {
  it('answers after four cycles, lowest number first, and does one instruction after reti', () => {
    const code = `
      rjmp start
      .org INT0 * 4 + 4
      rjmp one
      .org 8
      rjmp two
    start: ldi r16, 3
      out EIMSK, r16
      ldi r17, 0
      ldi r18, 0xff
      out EIFR, r18
      sbi DDRD, 2
      sbi DDRD, 3
      sbi PORTD, 2
      sbi PORTD, 3
      ldi r16, (1 << ISC01) | (1 << ISC11)
      sts EICRA, r16
      out EIFR, r18
      cbi PORTD, 3
      cbi PORTD, 2
      nop
      nop
      sei
      inc r17
      inc r17
    1: rjmp 1b
    one: mov r20, r17
      reti
    two: mov r21, r17
      reti`;
    const { chip: c } = chip(code);
    c.run(20);
    // One instruction after sei, then INT0, then one more instruction, then INT1.
    expect([c.cpu.data[20], c.cpu.data[21], c.cpu.data[17]]).toEqual([1, 2, 2]);
  });
  it('comes in with the exact cycles', () => {
    // Timer 0 overflows after 256 cycles. Its flag stands at cycle 257 from the moment the clock was chosen.
    const { chip: c, table } = chip(`
      rjmp start
      .org 0x40
      sbi PINB, 0
      reti
    start: sbi DDRB, 0
      ldi r16, 1
      sts TIMSK0, r16
      out TCCR0B, r16
      sei
    1: rjmp 1b`);
    c.run(50);
    const up = times(table, 'PB0').filter(([h]) => h === 'high' || h === 'low').slice(1);
    const gaps = up.slice(1).map(([, t], i) => Math.round(t - up[i]![1]));
    expect(gaps).toEqual(gaps.map(() => 16));
    expect(gaps.length).toBe(2);
  });
  it('hears pins that change, in groups', () => {
    const { chip: c, table } = chip(`
      rjmp start
      .org 0x14
      inc r20
      reti
    start: ldi r16, 1 << PCIE2
      sts PCICR, r16
      ldi r16, (1 << PCINT20) | (1 << PCINT21)
      sts PCMSK2, r16
      sei
    1: rjmp 1b`);
    c.run(10);
    table.put('PD4', 1);
    c.run(20);
    table.put('PD6', 1);
    c.run(30);
    table.put('PD4', 0);
    c.run(40);
    expect(c.cpu.data[20]).toBe(2);
  });
  it('tells when a program has no table for an interrupt that is on', () => {
    const { chip: c } = chip('ldi r16, 1\nsts TIMSK0, r16\nout TCCR0B, r16\nsei\n1: rjmp 1b');
    c.run(100);
    // It runs into the middle of the table and through empty memory: the chip starts again from 0.
    expect(c.cpu.cycles).toBeGreaterThan(1000);
  });
});

describe('timers', () => {
  it('turns a pin at each match', () => {
    const { chip: c, table } = chip('sbi DDRD, 6\nldi r16, 99\nout OCR0A, r16\nldi r16, (1 << COM0A0) | (1 << WGM01)\nout TCCR0A, r16\nldi r16, 1 << CS01\nout TCCR0B, r16\n1: rjmp 1b');
    c.run(1000);
    const first = times(table, 'PD6');
    expect(first[1]![0]).toBe('high');
    // 100 steps of 8 cycles: 50 microseconds for each half. Once it repeats itself the whole wave is told.
    expect(first[2]).toEqual(['low', first[1]![1] + 50]);
    expect(first.at(-1)![0]).toBe('50.00% 10000.00');
    expect(first.length).toBe(4);
  });
  it('makes the pulse of a servo', () => {
    const { chip: c, table } = chip(`
      sbi DDRB, 1
      ldi r17, hi8(39999)
      ldi r16, lo8(39999)
      sts ICR1H, r17
      sts ICR1L, r16
      ldi r17, hi8(3000)
      ldi r16, lo8(3000)
      sts OCR1AH, r17
      sts OCR1AL, r16
      ldi r16, (1 << COM1A1) | (1 << WGM11)
      sts TCCR1A, r16
      ldi r16, (1 << WGM13) | (1 << WGM12) | (1 << CS11)
      sts TCCR1B, r16
    1: rjmp 1b`);
    c.run(70_000);
    const wave = table.hand('PB1');
    expect(wave).toMatchObject({ hertz: 50 });
    expect((wave as { duty: number }).duty).toBeCloseTo(3001 / 40000, 9);
  });
  it('counts up and down with phase correct PWM', () => {
    const { chip: c, table } = chip('sbi DDRB, 3\nldi r16, 64\nsts OCR2A, r16\nldi r16, (1 << COM2A1) | (1 << WGM20)\nsts TCCR2A, r16\nldi r16, 1 << CS20\nsts TCCR2B, r16\n1: rjmp 1b');
    c.run(200);
    // 510 steps for a round, 128 of them high.
    const wave = table.hand('PB3') as { duty: number; hertz: number };
    expect(wave.hertz).toBeCloseTo(16e6 / 510, 6);
    expect(wave.duty).toBeCloseTo(128 / 510, 9);
  });
  it('keeps the output still at the two ends', () => {
    const at = (value: number, mode: number): unknown => {
      const { chip: c, table } = chip(`sbi DDRD, 6\nldi r16, ${value}\nout OCR0A, r16\nldi r16, (1 << COM0A1) | ${mode}\nout TCCR0A, r16\nldi r16, 1\nout TCCR0B, r16\n1: rjmp 1b`);
      c.run(300);
      return table.hand('PD6');
    };
    expect(at(255, 1)).toBe('high');
    expect(at(0, 1)).toBe('low');
    expect(at(255, 3)).toBe('high');
    // Fast PWM has a narrow spike at 0.
    expect(at(0, 3)).toMatchObject({ duty: 1 / 256, hertz: 62500 });
  });
  it('takes a new value only at the turn of the counter', () => {
    const { chip: c } = chip('ldi r16, 3\nout TCCR0A, r16\nldi r16, 1\nout TCCR0B, r16\nldi r16, 200\nout OCR0A, r16\nin r17, OCR0A\n1: rjmp 1b');
    c.run(1);
    expect(c.cpu.data[17]).toBe(200);
    expect(c.timers[0]!.channels[0]!.value).toBe(0);
    c.run(30);
    expect(c.timers[0]!.channels[0]!.value).toBe(200);
  });
  it('shows the same flags to a program that asks all the time and to one that asks once', () => {
    // The numbers are chance, but the same ones at every run.
    let seed = 7;
    const dice = (n: number) => ((seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff) >> 8) % n;
    for (const [flags, writes] of [['TIFR0', ['OCR0A', 'OCR0B', 'TCNT0', 'TCCR0A']], ['TIFR1', ['OCR1AL', 'OCR1BL', 'TCNT1L', 'TCCR1A', 'ICR1L']]] as const) {
      const [clock, near] = flags === 'TIFR0' ? ['TCCR0B', ' + 0x20'] : ['TCCR1B', ''];
      const parts = Array.from({ length: 360 }, (_, i) => {
        const turns = 3 + dice(50);
        const write = i % 8 === 0 ? `ldi r16, ${1 + dice(3) + (clock === 'TCCR1B' ? 8 * dice(4) : 8 * dice(2))}\nsts ${clock}${near}, r16` : `ldi r16, ${dice(256)}\nsts ${writes[dice(writes.length)]}${near}, r16`;
        return (look: string) => `out ${flags}, r19\n${write}\n.rept ${turns}\n${look}\n.endr\nin r18, ${flags}\nst X+, r18`;
      });
      const seen = [`in r17, ${flags}`, 'nop'].map((look) => {
        const { chip: c } = chip(`ldi r19, 255\nldi XL, 0\nldi XH, 2\n${parts.map((p) => p(look)).join('\n')}\n1: rjmp 1b`);
        c.run(3000);
        return Array.from({ length: 360 }, (_, i) => c.glance(0x200 + i));
      });
      expect(seen[0]).toEqual(seen[1]);
      expect(new Set(seen[1]).size).toBeGreaterThan(3);
    }
  });
  it('sees at once that the value to compare with is nearer now', () => {
    const { chip: c } = chip('ldi r16, 200\nout OCR0A, r16\nout OCR0B, r16\nldi r16, 1\nout TCCR0B, r16\n.rept 10\nin r17, TIFR0\n.endr\nldi r16, 30\nout OCR0A, r16\n.rept 30\nin r17, TIFR0\n.endr\n1: rjmp 1b');
    c.run(100);
    expect(c.cpu.data[17]).toBe(2);
  });
  it('counts edges at its pin', () => {
    const { chip: c, table } = chip('ldi r16, 7\nout TCCR0B, r16\nloop: in r20, TCNT0\nrjmp loop');
    for (let i = 0; i < 5; i++) {
      c.run(10 * (i + 1));
      table.put('PD4', 1);
      c.run(10 * (i + 1) + 5);
      table.put('PD4', 0);
    }
    c.run(70);
    expect(c.cpu.data[20]).toBe(5);
  });
  it('takes the time of an edge', () => {
    const { chip: c, table } = chip('ldi r16, (1 << ICES1) | 1\nsts TCCR1B, r16\n1: sbis TIFR1, ICF1\nrjmp 1b\nlds r20, ICR1L\nlds r21, ICR1H\n2: rjmp 2b');
    table.later.push({ at: 100, work: () => table.levels.set(pinOf('PB0'), 1) });
    c.run(200);
    const caught = c.cpu.data[20]! | (c.cpu.data[21]! << 8);
    // The clock began at cycle 3, and the edge comes at 1600.
    expect(caught).toBeGreaterThanOrEqual(1597);
    expect(caught).toBeLessThanOrEqual(1600);
  });
  it('reads 16 bits that belong together', () => {
    const { chip: c } = chip('ldi r17, 0x12\nldi r16, 0xfe\nsts TCNT1H, r17\nsts TCNT1L, r16\nldi r16, 1\nsts TCCR1B, r16\nlds r20, TCNT1L\nlds r21, TCNT1H\n1: rjmp 1b');
    c.run(5);
    expect(c.cpu.data[20]! | (c.cpu.data[21]! << 8)).toBeGreaterThan(0x12fd);
    expect(c.cpu.data[20]! | (c.cpu.data[21]! << 8)).toBeLessThan(0x1302);
  });
});

describe('sleep, watchdog and clock', () => {
  it('wakes at a pin from the deepest sleep', () => {
    const { chip: c, table } = chip(`
      rjmp start
      .org 4
      ldi r16, 0
      out EIMSK, r16
      reti
    start: sbi PORTD, 2
      sbi DDRB, 0
      ldi r16, 1
      out EIMSK, r16
      ldi r16, (1 << SM1) | (1 << SE)
      out SMCR, r16
      sei
      sleep
      sbi PORTB, 0
    1: rjmp 1b`);
    table.put('PD2', 1);
    c.run(5000);
    expect(c.nap).toBe('deep');
    const { cycles } = c.cpu;
    expect(cycles).toBeLessThan(40);
    table.put('PD2', 0);
    c.run(5000 + 1100);
    // 16384 cycles until the crystal swings again.
    const up = times(table, 'PB0').find(([h]) => h === 'high')![1];
    expect(up).toBeGreaterThan(5000 + 1024);
    expect(up).toBeLessThan(5000 + 1028);
  });
  it('starts again when the watchdog bites, and says why', () => {
    const { chip: c, table } = chip(`
      in r20, MCUSR
      ldi r16, 0
      out MCUSR, r16
      sbrc r20, WDRF
      sbi DDRB, 1
      ldi r16, (1 << WDCE) | (1 << WDE)
      sts WDTCSR, r16
      ldi r16, 1 << WDE
      sts WDTCSR, r16
      inc r21
    1: rjmp 1b`);
    c.run(15_000);
    expect(c.cpu.data[20]).toBe(1);
    c.run(100_000);
    expect(table.hand('PB1')).toBe('low');
    expect(c.cause).toBe('watchdog');
    expect(c.cpu.data[20]).toBe(8);
  });
  it('lets the watchdog interrupt instead', () => {
    const { chip: c } = chip(`
      rjmp start
      .org 0x18
      inc r20
      reti
    start: ldi r16, (1 << WDCE) | (1 << WDE)
      sts WDTCSR, r16
      ldi r16, (1 << WDIE) | (1 << WDP1)
      sts WDTCSR, r16
      sei
    1: rjmp 1b`);
    // 8192 of its steps are 64 ms.
    c.run(200_000);
    expect(c.cpu.data[20]).toBe(3);
  });
  it('goes slower with CLKPR, but only in the right order', () => {
    const { chip: c, table } = chip('sbi DDRB, 0\nldi r16, 3\nsts CLKPR, r16\nldi r17, 0x80\nsts CLKPR, r17\nsts CLKPR, r16\nsbi PORTB, 0\ncbi PORTB, 0\n1: rjmp 1b');
    c.run(50);
    expect(c.hertz).toBe(2e6);
    const [, up, down] = times(table, 'PB0') as [[string, number], [string, number], [string, number]];
    expect(down[1] - up[1]).toBeCloseTo(1, 6);
  });
});

describe('serial line', () => {
  it('sends bytes one after the other, each with its time', () => {
    const { chip: c, table } = chip(`
      ldi r16, 103
      sts UBRR0L, r16
      ldi r16, 1 << TXEN0
      sts UCSR0B, r16
      ldi r18, 'H'
      rcall send
      ldi r18, 'i'
      rcall send
    1: rjmp 1b
    send: lds r19, UCSR0A
      sbrs r19, UDRE0
      rjmp send
      sts UDR0, r18
      ret`);
    c.run(5000);
    expect(table.said.map((s) => s.byte)).toEqual([72, 105]);
    expect(table.said[0]!.packing).toEqual({ baud: 16e6 / 16 / 104, data: 8, check: 'N', stop: 1 });
    // 10 bits of 1664 cycles.
    expect(table.said[1]!.time - table.said[0]!.time).toBeCloseTo(us(16640), 6);
    expect(table.hand('PD1')).toBe('high');
  });
  it('keeps noted that everything has left, until the program clears it', () => {
    // By the data sheet only the interrupt or a 1 written to TXC0 clears the flag. A new byte does not.
    const program = (clear: string) => `
      ldi r16, 1 << TXEN0
      sts UCSR0B, r16
      sts UDR0, r16
    1: lds r19, UCSR0A
      sbrs r19, TXC0
      rjmp 1b
      ${clear}
      sts UDR0, r16
      lds r20, UCSR0A
      andi r20, 1 << TXC0
    2: rjmp 2b`;
    const [still, cleared] = [program(''), program('sts UCSR0A, r19')].map((p) => {
      const { chip: c } = chip(p);
      c.run(100);
      return c.cpu.data[20];
    });
    expect([still, cleared]).toEqual([64, 0]);
  });
  it('takes bytes with an interrupt, and loses those that nobody reads', () => {
    const { chip: c, table } = chip(`
      rjmp start
      .org 0x48
      lds r20, UDR0
      add r21, r20
      reti
    start: ldi r16, 103
      sts UBRR0L, r16
      ldi r16, (1 << RXEN0) | (1 << RXCIE0)
      sts UCSR0B, r16
      sei
    1: rjmp 1b`);
    for (const [i, byte] of [1, 2, 4].entries()) table.coming.push({ byte, at: 2000 + i * 1040 });
    c.run(10_000);
    expect(c.cpu.data[21]).toBe(7);
    const deaf = chip('ldi r16, 1 << RXEN0\nsts UCSR0B, r16\n1: rjmp 1b');
    for (let i = 0; i < 5; i++) deaf.table.coming.push({ byte: i, at: 100 + i * 100 });
    deaf.chip.run(1000);
    expect([...deaf.table.notes.keys()]).toEqual(['usart lost 0']);
  });
});

describe('converter and comparator', () => {
  it('measures, the first time in 25 steps and then in 13', () => {
    const { chip: c, table } = chip(`
      ldi r16, (1 << REFS0) | 1
      sts ADMUX, r16
      ldi r16, (1 << ADEN) | (1 << ADSC) | 7
      sts ADCSRA, r16
      sbi DDRB, 0
    1: lds r17, ADCSRA
      sbrc r17, ADSC
      rjmp 1b
      sbi PORTB, 0
      lds r20, ADCL
      lds r21, ADCH
      sts ADCSRA, r16
    2: lds r17, ADCSRA
      sbrc r17, ADSC
      rjmp 2b
      cbi PORTB, 0
    3: rjmp 3b`);
    table.holds.set(pinOf('PC1'), 2.5);
    c.run(1000);
    expect(c.cpu.data[20]! | (c.cpu.data[21]! << 8)).toBe(512);
    const [, up, down] = times(table, 'PB0') as [string, number][];
    expect(up![1]).toBeGreaterThan(25 * 8);
    expect(up![1]).toBeLessThan(25 * 8 + 2);
    expect(down![1] - up![1]).toBeGreaterThan(13 * 8 - 1);
    // A measurement begins with a step of its clock, so it can take one step more.
    expect(down![1] - up![1]).toBeLessThan(14 * 8 + 2);
  });
  it('runs free, and puts eight bits into ADCH', () => {
    const { chip: c, table } = chip(`
      rjmp start
      .org 0x54
      lds r20, ADCH
      inc r21
      reti
    start: ldi r16, (1 << REFS0) | (1 << ADLAR) | 3
      sts ADMUX, r16
      ldi r16, (1 << ADEN) | (1 << ADSC) | (1 << ADATE) | (1 << ADIE) | 5
      sts ADCSRA, r16
      sei
    1: rjmp 1b`);
    table.holds.set(pinOf('PC3'), 1.25);
    c.run(25 * 2 + 13 * 2 * 9 + 5);
    expect([c.cpu.data[20], c.cpu.data[21]]).toEqual([64, 10]);
  });
  it('says so when nothing holds the reference', () => {
    const { chip: c, table } = chip('ldi r16, 0\nsts ADMUX, r16\nldi r16, 0xc7\nsts ADCSRA, r16\n1: rjmp 1b');
    c.run(500);
    expect(table.notes.get('aref')).toContain('AREF');
  });
  it('compares two voltages', () => {
    const { chip: c, table } = chip('rjmp start\n.org 0x5c\ninc r20\nreti\nstart: ldi r16, (1 << ACIE) | (1 << ACIS1) | (1 << ACIS0)\nout ACSR, r16\nsei\nloop: in r21, ACSR\nrjmp loop');
    table.holds.set(pinOf('PD7'), 2);
    table.holds.set(pinOf('PD6'), 1);
    c.run(100);
    expect([c.cpu.data[20], c.cpu.data[21]! & 32]).toEqual([0, 0]);
    table.holds.set(pinOf('PD6'), 3);
    table.changed++;
    c.run(200);
    expect([c.cpu.data[20], c.cpu.data[21]! & 32]).toEqual([1, 32]);
  });
});

describe('SPI and I2C', () => {
  it('swaps bytes over SPI in eight steps of its clock', () => {
    const { chip: c, table } = chip(`
      ldi r16, (1 << 2) | (1 << 3) | (1 << 5)
      out DDRB, r16
      ldi r16, (1 << SPE) | (1 << MSTR) | (1 << SPR0)
      out SPCR, r16
      ldi r17, 0x35
      out SPDR, r17
      sbi DDRC, 0
    1: in r18, SPSR
      sbrs r18, SPIF
      rjmp 1b
      in r19, SPDR
      sbi PORTC, 0
    2: rjmp 2b`);
    c.run(50);
    expect(table.swapped).toEqual([{ byte: 0x35, hertz: 1e6, mode: 0 }]);
    expect(c.cpu.data[19]).toBe(0xca);
    const [out, up] = times(table, 'PC0') as [string, number][];
    expect(up![1] - out![1]).toBeGreaterThan(7.5);
    expect(up![1] - out![1]).toBeLessThan(9);
  });
  it('follows another board over SPI', () => {
    const { chip: c, table } = chip('sbi DDRB, 4\nldi r16, 1 << SPE\nout SPCR, r16\nldi r17, 9\nout SPDR, r17\n1: in r18, SPSR\nsbrs r18, SPIF\nrjmp 1b\nin r19, SPDR\n2: rjmp 2b');
    c.run(10);
    expect(table.follower!.begin()).toBe(9);
    table.follower!.end(77);
    c.run(20);
    expect(c.cpu.data[19]).toBe(77);
  });
  const I2C = `
    wait: lds r16, TWCR
      sbrs r16, TWINT
      rjmp wait
      lds r20, TWSR
      andi r20, 0xf8
      st X+, r20
      ret
    start: ldi r16, (1 << TWINT) | (1 << TWSTA) | (1 << TWEN)
      sts TWCR, r16
      rjmp wait
    give: sts TWDR, r17
      ldi r16, (1 << TWINT) | (1 << TWEN)
      sts TWCR, r16
      rjmp wait
    stop: ldi r16, (1 << TWINT) | (1 << TWSTO) | (1 << TWEN)
      sts TWCR, r16
    1: lds r16, TWCR
      sbrc r16, TWSTO
      rjmp 1b
      ret`;
  it('talks to a device over I2C, with the states of the data sheet', () => {
    const { chip: c, table } = chip(`
      ldi r26, 0
      ldi r27, 2
      ldi r16, 72
      sts TWBR, r16
      rcall start
      ldi r17, 0x27 << 1
      rcall give
      ldi r17, 5
      rcall give
      ldi r17, 6
      rcall give
      rcall start
      ldi r17, (0x27 << 1) | 1
      rcall give
      ldi r16, (1 << TWINT) | (1 << TWEA) | (1 << TWEN)
      sts TWCR, r16
      rcall wait
      lds r21, TWDR
      ldi r16, (1 << TWINT) | (1 << TWEN)
      sts TWCR, r16
      rcall wait
      lds r22, TWDR
      rcall stop
      rcall start
      ldi r17, 0x20 << 1
      rcall give
      rcall stop
      sbi DDRB, 0
    1: rjmp 1b
      ${I2C}`);
    const device = { gives: [91, 92, 93], got: [] as number[][] };
    table.devices.set(0x27, device);
    c.run(3000);
    expect([...c.cpu.data.subarray(0x200, 0x20a)].map((x) => x.toString(16))).toEqual(['8', '18', '28', '28', '10', '40', '50', '58', '8', '20']);
    expect(device.got).toEqual([[5, 6]]);
    expect([c.cpu.data[21], c.cpu.data[22], table.took_]).toEqual([91, 92, 2]);
    // At 100 kHz: two starts, six times nine bits and a stop take about 570 microseconds.
    const end = times(table, 'PB0')[0]![1];
    expect(end).toBeGreaterThan(660);
    expect(end).toBeLessThan(720);
  });
  it('is called by another board over I2C', () => {
    const { chip: c, table } = chip(`
      rjmp begin
      .org 0x60
      lds r20, TWSR
      st X+, r20
      cpi r20, 0x80
      brne 1f
      lds r21, TWDR
    1: cpi r20, 0xa8
      brne 2f
      ldi r17, 44
      sts TWDR, r17
    2: ldi r16, (1 << TWINT) | (1 << TWEA) | (1 << TWEN) | (1 << TWIE)
      sts TWCR, r16
      reti
    begin: ldi r26, 0
      ldi r27, 2
      ldi r16, 0x10 << 1
      sts TWAR, r16
      ldi r16, (1 << TWEA) | (1 << TWEN) | (1 << TWIE)
      sts TWCR, r16
      sei
    9: rjmp 9b`);
    c.run(20);
    expect(table.peer!.address).toBe(0x10);
    table.peer!.receive([3, 7]);
    c.run(100);
    expect([...c.cpu.data.subarray(0x200, 0x204)]).toEqual([0x60, 0x80, 0x80, 0xa0]);
    expect(c.cpu.data[21]).toBe(7);
    table.peer!.request(1);
    c.run(200);
    expect(table.peer!.answer()).toEqual([44]);
  });
});

describe('memories', () => {
  it('writes a byte into the EEPROM in 3.4 ms', () => {
    const eeprom = new Uint8Array(1024).fill(255);
    const { chip: c, table } = chip(`
      sbi DDRB, 0
      ldi r16, 5
      out EEARL, r16
      ldi r16, 123
      out EEDR, r16
      sbi EECR, EEMPE
      sbi EECR, EEPE
    1: sbic EECR, EEPE
      rjmp 1b
      sbi PORTB, 0
      ldi r16, 0
      out EEDR, r16
      sbi EECR, EERE
      in r20, EEDR
    2: rjmp 2b`, 'atmega328p', { eeprom });
    c.run(5000);
    expect([eeprom[5], c.cpu.data[20]]).toEqual([123, 123]);
    expect(times(table, 'PB0').find(([h]) => h === 'high')![1]).toBeCloseTo(3400, -1);
  });
  it('changes its own program from the boot section', () => {
    const { chip: c } = chip(`
      ldi r30, 0x00
      ldi r31, 0x10
      ldi r16, 0x34
      mov r0, r16
      ldi r16, 0x12
      mov r1, r16
      jmp 0x7e00
      .org 0x7e00
      ldi r16, 1 << SPMEN
      out SPMCSR, r16
      spm
      ldi r16, (1 << PGERS) | (1 << SPMEN)
      out SPMCSR, r16
      spm
    1: in r16, SPMCSR
      sbrc r16, SPMEN
      rjmp 1b
      ldi r16, (1 << PGWRT) | (1 << SPMEN)
      out SPMCSR, r16
      spm
    2: in r16, SPMCSR
      sbrc r16, SPMEN
      rjmp 2b
      ldi r16, (1 << RWWSRE) | (1 << SPMEN)
      out SPMCSR, r16
      spm
      lpm r20, Z
    3: rjmp 3b`);
    c.run(20_000);
    expect([c.cpu.flash[0x1000], c.cpu.flash[0x1001], c.cpu.data[20]]).toEqual([0x34, 0x12, 0x34]);
  });
});

describe('loops that only count down', () => {
  // An interrupt writes down what it finds at chance moments: the flags and all registers of the loop.
  const spy = (loop: string) => `
  TIMER0_COMPA_vect:
    push r16
    in r16, SREG
    push r16
    st X+, r16
    st X+, r20
    st X+, r21
    st X+, r22
    in r16, TCNT0
    st X+, r16
    andi XH, 3
    ori XH, 4
    pop r16
    out SREG, r16
    pop r16
    reti
  main:
    ldi XH, 4
    ldi r16, 1 << WGM01
    out TCCR0A, r16
    ldi r16, 1
    out TCCR0B, r16
    ldi r16, 210
    out OCR0A, r16
    ldi r16, 1 << OCIE0A
    sts TIMSK0, r16
    sei
  again:
    sbi PINB, 5
    subi r23, 29
    mov r20, r23
    ldi r21, 7
    ldi r22, 0
    ${loop}
    rjmp again`;
  const loops = {
    dec: '1: dec r20\nbrne 1b',
    'dec in dec': '1: dec r20\nbrne 1b\ndec r21\nbrne 1b',
    sbiw: 'mov r24, r20\nldi r25, 1\n1: sbiw r24, 1\nbrne 1b\nmov r20, r24',
    'sbiw by more': 'mov r24, r20\nandi r24, 0xf0\nldi r25, 1\n1: sbiw r24, 16\nbrne 1b',
    'subi and sbci': '1: subi r20, 1\nsbci r21, 0\nbrne 1b',
    'three bytes': 'ldi r21, 2\n1: subi r20, 1\nsbci r21, 0\nsbci r22, 0\nbrne 1b',
    'by five, over zero': 'ldi r21, 0\n1: subi r20, 5\nsbci r21, 0\nbrne 1b',
    'not this one': '1: subi r20, 1\nsbci r21, 1\nbrne 1b',
    'nor this one': '1: subi r20, 1\nsbci r22, 0\nbrne 1b',
  };
  it.each(Object.entries(loops))('%s: the same at every moment as step by step', (_, loop) => {
    const [fast, slow] = [chip(spy(loop)).chip, chip(spy(loop)).chip];
    for (const at of [3, 40.3, 77, 500.1, 1234, 4000]) {
      fast.run(at);
      while (slow.cpu.cycles < fast.cpu.cycles) slow.step();
      expect([at, slow.cpu.cycles, slow.cpu.pc, slow.cpu.sreg]).toEqual([at, fast.cpu.cycles, fast.cpu.pc, fast.cpu.sreg]);
      expect(slow.cpu.data).toEqual(fast.cpu.data);
    }
  });
  it('stop where somebody wants it', () => {
    const { chip: c, made } = chip('ldi r20, 200\n1: subi r20, 1\nsbci r21, 0\nbrne 1b\n2: rjmp 2b');
    const inside = [...made.code].find((w) => made.lines.get(w)?.line === 5)!;
    c.cpu.stopAt([inside]);
    c.run(1000);
    expect([c.cpu.trapped, c.cpu.pc, c.cpu.data[20]]).toEqual([true, inside, 199]);
    c.step();
    c.run(1000);
    expect([c.cpu.trapped, c.cpu.pc, c.cpu.data[20]]).toEqual([true, inside, 198]);
  });
});
