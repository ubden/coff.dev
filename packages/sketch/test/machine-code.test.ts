import type { PinHand } from '@coff/project';
import { describe, expect, it } from 'vitest';
import { load } from '../../project/test/desk.ts';
import { build, ChipEngine, lineAt, savedFrom, writeHex, writeSaved, type Language } from '../src/index.ts';
import { assemble, planOf } from '@coff/avr';
import { Trial as Circuit } from './show.ts';

const UNO = 'arduino/uno-r3';
const SPARK = 'digistump/digispark';
const HEAD = '#define __SFR_OFFSET 0\n#include <avr/io.h>\n';
type Parts = ConstructorParameters<typeof Circuit>[0];
/** A circuit whose board "u" runs a program in assembly. The names of the chip are there already. */
const run = (parts: Parts, wires: string[], code: string, seconds = 0) => new Circuit(parts, wires, HEAD + code, 'assembly').run(seconds);
const hand = (t: Circuit, id: string): { duty: number; hertz: number } | PinHand | undefined => t.board.hands.get(id);
const chip = (t: Circuit) => (t.board.machine as ChipEngine).chip!;
const LED = { u: UNO, r: ['generic/resistor', { ohms: 220 }], d: 'generic/led-5mm' } satisfies Parts;
const lamp = (pin: string) => [`u:${pin} r:1`, 'r:2 d:A', 'd:K u:GND1'];
const amps = (t: Circuit, uid = 'r') => Math.abs(t.rig.bench.look().amps(uid, '1'));

/** Bytes over I2C with the part of the chip for it. */
const TWI = `
twi_begin: ldi r16, 72        ; 100 000 bits in a second
  sts TWBR, r16
  ldi r16, 1 << TWEN
  sts TWCR, r16
  ret
twi_start: ldi r17, (1 << TWINT) | (1 << TWSTA) | (1 << TWEN)
  rjmp twi_go
twi_write: sts TWDR, r16
  ldi r17, (1 << TWINT) | (1 << TWEN)
twi_go: sts TWCR, r17
1: lds r17, TWCR
  sbrs r17, TWINT
  rjmp 1b
  ret
twi_stop: ldi r17, (1 << TWINT) | (1 << TWSTO) | (1 << TWEN)
  sts TWCR, r17
1: lds r17, TWCR
  sbrc r17, TWSTO
  rjmp 1b
  ret
`;
/** The same pin by pin: low pulls the line to ground, high lets it go. */
const SOFT = (data: number, clock: number) => `
.macro low pin
  sbi DDRB, \\pin
.endm
.macro high pin
  cbi DDRB, \\pin
.endm
half: ldi r17, 25
1: dec r17
  brne 1b
  ret
twi_begin: ret
twi_start: high ${data}
  high ${clock}
  rcall half
  low ${data}
  rcall half
  low ${clock}
  ret
twi_write: ldi r18, 8
2: lsl r16
  brcs 3f
  low ${data}
  rjmp 4f
3: high ${data}
4: rcall half
  high ${clock}
  rcall half
  low ${clock}
  dec r18
  brne 2b
  high ${data}
  rcall half
  high ${clock}
  rcall half
  clt
  sbic PINB, ${data}
  set
  low ${clock}
  ret
twi_read: ldi r18, 8
5: rcall half
  high ${clock}
  rcall half
  lsl r16
  sbic PINB, ${data}
  ori r16, 1
  low ${clock}
  dec r18
  brne 5b
  rcall half
  high ${clock}
  rcall half
  low ${clock}
  ret
twi_stop: low ${data}
  rcall half
  high ${clock}
  rcall half
  high ${data}
  ret
`;
/** Writes a text on a display with letters, four bits at a time, over the chip PCF8574 behind it. */
const DISPLAY = `
main: rcall twi_begin
  rcall wait
  rcall twi_start
  ldi r16, 0x27 << 1
  rcall twi_write
  ldi r20, 0x3c             ; three times the same, then four bits at a time
  rcall nibble
  rcall nibble
  rcall nibble
  ldi r20, 0x2c
  rcall nibble
  ldi r21, 0x28
  rcall order
  ldi r21, 0x0c
  rcall order
  ldi r21, 0x01
  rcall order
  ldi r30, lo8(words)
  ldi r31, hi8(words)
1: lpm r21, Z+
  tst r21
  breq 2f
  ldi r22, 0x09
  rcall byte
  rjmp 1b
2: rcall twi_stop
3: rjmp 3b
order: ldi r22, 0x08
  rcall byte
wait: ldi r24, 0
  ldi r25, 80
4: sbiw r24, 1
  brne 4b
  ret
byte: mov r20, r21
  andi r20, 0xf0
  or r20, r22
  ori r20, 4
  rcall nibble
  mov r20, r21
  swap r20
  andi r20, 0xf0
  or r20, r22
  ori r20, 4
nibble: mov r16, r20        ; with the line E at 1, and then at 0
  rcall twi_write
  mov r16, r20
  andi r16, 0xfb
  rcall twi_write
  rjmp wait_short
wait_short: ldi r19, 0
5: dec r19
  brne 5b
  ret
words: .asciz "Selam"
`;

describe('whole circuits on machine code', () => {
  it('blink a light with a loop that counts', () => {
    const t = run(LED, lamp('D13'), `
main: sbi DDRB, 5
loop: sbi PINB, 5
  ldi r18, 82
  ldi r19, 43
  ldi r20, 0
1: dec r20
  brne 1b
  dec r19
  brne 1b
  dec r18
  brne 1b
  rjmp loop`);
    // 16 million steps, 3 for most of the rounds.
    const edges: number[] = [];
    let before = hand(t, 'D13');
    for (let i = 0; i < 2200; i++) {
      t.run(0.001);
      if (hand(t, 'D13') !== before) edges.push(t.rig.bench.time);
      before = hand(t, 'D13');
    }
    expect(edges.length).toBe(3);
    expect(edges[2]! - edges[1]!).toBeCloseTo(1, 2);
    expect(Math.max(amps(t), amps(t.run(1)))).toBeGreaterThan(0.01);
  });

  it('read a button with the pull-up of its pin', () => {
    const t = run({ ...LED, b: 'generic/push-button-6mm' }, [...lamp('D13'), 'u:D2 b:1', 'b:3 u:GND2'], `
main: sbi PORTD, 2
  sbi DDRB, 5
1: sbic PIND, 2
  cbi PORTB, 5
  sbis PIND, 2
  sbi PORTB, 5
  rjmp 1b`, 0.01);
    expect(hand(t, 'D2')).toBe('up');
    expect(amps(t)).toBeLessThan(1e-4);
    t.hold('b', { closed: [0] }).run(0.01);
    expect(amps(t)).toBeGreaterThan(0.01);
    t.hold('b', { closed: [] }).run(0.01);
    expect(amps(t)).toBeLessThan(1e-4);
  });

  it('dim a light with the PWM of a timer', () => {
    const t = run(LED, lamp('D9'), `
main: sbi DDRB, 1
  ldi r16, 64
  sts OCR1AL, r16
  ldi r16, (1 << COM1A1) | (1 << WGM10)
  sts TCCR1A, r16
  ldi r16, (1 << WGM12) | (1 << CS11) | (1 << CS10)
  sts TCCR1B, r16
1: rjmp 1b`, 0.05);
    const wave = hand(t, 'D9') as { duty: number; hertz: number };
    expect(wave.hertz).toBeCloseTo(16e6 / 64 / 256, 3);
    expect(wave.duty).toBeCloseTo(65 / 256, 4);
  });

  it('measure a knob, and say the number over the serial line', () => {
    const t = run({ u: UNO, p: 'generic/potentiometer' }, ['u:5V p:3', 'u:GND1 p:1', 'u:A0 p:2'], `
main: ldi r16, 103            ; 9600 baud
  sts UBRR0L, r16
  ldi r16, 1 << TXEN0
  sts UCSR0B, r16
  ldi r16, (1 << REFS0) | (1 << ADLAR)
  sts ADMUX, r16
loop: ldi r16, (1 << ADEN) | (1 << ADSC) | 7
  sts ADCSRA, r16
1: lds r16, ADCSRA
  sbrc r16, ADSC
  rjmp 1b
  lds r17, ADCH
  ldi r18, '0' - 1
2: inc r18
  subi r17, 100
  brcc 2b
  subi r17, -100
  mov r16, r18
  rcall send
  ldi r18, '0' - 1
3: inc r18
  subi r17, 10
  brcc 3b
  subi r17, -10 - '0'
  mov r16, r18
  rcall send
  mov r16, r17
  rcall send
  ldi r16, 10
  rcall send
  rjmp loop
send: lds r19, UCSR0A
  sbrs r19, UDRE0
  rjmp send
  sts UDR0, r16
  ret`);
    t.hold('p', { turned: 0.5 }).run(0.05);
    expect(t.text.split('\n').at(-2)).toMatch(/^12[78]$/);
    t.hold('p', { turned: 1 }).run(0.05);
    expect(t.text.split('\n').at(-2)).toBe('255');
  });

  it('answer what comes from the computer, with an interrupt for each byte', () => {
    const t = run({ u: UNO }, [], `
.global main
.global USART_RX_vect
main: ldi r16, 8             ; 115200 baud, as near as it gets
  sts UBRR0L, r16
  ldi r16, (1 << RXEN0) | (1 << TXEN0) | (1 << RXCIE0)
  sts UCSR0B, r16
  sei
1: sleep
  rjmp 1b
USART_RX_vect: lds r24, UDR0
  subi r24, 32
  sts UDR0, r24
  reti`, 0.001);
    t.board.send('coff', '');
    t.run(0.01);
    expect(t.text).toBe('COFF');
  });

  it('hear a letter at 9600 baud too, where it takes longer than the board runs at one go', () => {
    const t = run({ u: UNO }, [], `
.global main
main: ldi r16, 103
  sts UBRR0L, r16
  ldi r16, (1 << RXEN0) | (1 << TXEN0)
  sts UCSR0B, r16
1: lds r24, UCSR0A
  sbrs r24, RXC0
  rjmp 1b
  lds r24, UDR0
  inc r24
  sts UDR0, r24
  rjmp 1b`, 0.001);
    t.board.send('HAL', '');
    // The third letter is there after 3 x 1.04 ms, and its answer begins at once.
    t.run(0.0025);
    expect(t.text).toBe('IB');
    t.run(0.0008);
    expect(t.text).toBe('IBM');
  });

  it('write on a display over I2C', () => {
    const t = run({ u: UNO, d: 'generic/lcd1602-i2c' }, ['u:5V d:VCC', 'u:GND1 d:GND', 'u:A4 d:SDA', 'u:A5 d:SCL'], DISPLAY + TWI, 0.3);
    expect(t.rig.wiring.device('d')!.written()).toEqual(['Selam', '']);
  });
  it('write on it from a Digispark as well, where the program makes the bits itself', () => {
    const t = run({ u: SPARK, d: 'generic/lcd1602-i2c' }, ['u:5V d:VCC', 'u:GND d:GND', 'u:P0 d:SDA', 'u:P2 d:SCL'], DISPLAY + SOFT(0, 2), 0.4);
    expect(t.rig.wiring.device('d')!.written()).toEqual(['Selam', '']);
  });
  it('read a sensor pin by pin, and see who does not answer', () => {
    const t = run({ u: SPARK, m: 'generic/gy-521' }, ['u:5V m:VCC', 'u:GND m:GND', 'u:P0 m:SDA', 'u:P2 m:SCL'], `
main: rcall twi_start
  ldi r16, 0x50 << 1
  rcall twi_write
  clr r10
  bld r10, 0
  rcall twi_stop
  rcall twi_start
  ldi r16, 0x68 << 1
  rcall twi_write
  clr r11
  bld r11, 0
  ldi r16, 0x75              ; the register that says who it is
  rcall twi_write
  rcall twi_start
  ldi r16, (0x68 << 1) | 1
  rcall twi_write
  rcall twi_read
  mov r12, r16
  rcall twi_stop
1: rjmp 1b
${SOFT(0, 2)}`, 0.02);
    expect([...chip(t).cpu.data.subarray(10, 13)]).toEqual([1, 0, 0x68]);
  });

  it('color lights one by one, with counted cycles', () => {
    const t = run({ u: UNO, d: 'adafruit/neopixel-stick-8' }, ['u:5V d:5V', 'u:GND1 d:GND', 'u:D6 d:DIN'], `
main: sbi DDRD, 6
  ldi r20, 8
  ldi r21, 0
1: mov r24, r21              ; green, red, blue
  rcall byte
  ldi r24, 255
  rcall byte
  ldi r24, 16
  rcall byte
  subi r21, -20
  dec r20
  brne 1b
2: rjmp 2b
byte: ldi r18, 8
3: sbi PORTD, 6              ; 20 cycles for each bit, 1.25 millionths of a second
  lsl r24
  brcs 4f
  cbi PORTD, 6
4: nop
  nop
  nop
  nop
  nop
  nop
  cbi PORTD, 6
  nop
  dec r18
  brne 3b
  ret`, 0.01);
    const colors = Array.from({ length: 8 }, (_, i) => t.rig.wiring.device('d')!.light(String(i))!).map(({ level, color = 0 }) => [16, 8, 0].map((shift) => Math.round(((color >> shift) & 255) * level ** 2)));
    expect(colors).toEqual(Array.from({ length: 8 }, (_, i) => [255, i * 20, 16]));
  });

  it('turn a servo', () => {
    const t = run({ u: UNO, s: 'towerpro/sg90' }, ['u:5V s:VCC', 'u:GND1 s:GND', 'u:D9 s:Signal'], `
main: sbi DDRB, 1
  ldi r16, hi8(39999)       ; 20 ms, in steps of half a microsecond
  sts ICR1H, r16
  ldi r16, lo8(39999)
  sts ICR1L, r16
  ldi r16, hi8(3000)        ; 1.5 ms: the middle
  sts OCR1AH, r16
  ldi r16, lo8(3000)
  sts OCR1AL, r16
  ldi r16, (1 << COM1A1) | (1 << WGM11)
  sts TCCR1A, r16
  ldi r16, (1 << WGM13) | (1 << WGM12) | (1 << CS11)
  sts TCCR1B, r16
1: rjmp 1b`, 1);
    expect(t.rig.bench.turn('s')!.shows).toBeGreaterThan(80);
    expect(t.rig.bench.turn('s')!.shows).toBeLessThan(100);
  });

  it('play a note', () => {
    const t = run({ u: UNO, s: 'generic/buzzer-passive', r: ['generic/resistor', { ohms: 100 }] }, ['u:D11 r:1', 'r:2 s:+', 's:- u:GND1'], `
main: sbi DDRB, 3
  ldi r16, 141              ; 16 MHz / 2 / 128 / 142 = 440 Hz
  sts OCR2A, r16
  ldi r16, (1 << COM2A0) | (1 << WGM21)
  sts TCCR2A, r16
  ldi r16, (1 << CS22) | (1 << CS20)
  sts TCCR2B, r16
1: rjmp 1b`, 0.1);
    expect(t.rig.bench.sound('s')!.hertz).toBeCloseTo(440, -1);
  });

  it('measure a distance by the length of an echo', () => {
    const t = run({ u: UNO, s: 'generic/hc-sr04' }, ['u:5V s:VCC', 'u:GND1 s:GND', 'u:D9 s:Trig', 'u:D8 s:Echo'], `
main: sbi DDRB, 1
  ldi r16, (1 << ICES1) | (1 << CS11)  ; counts half microseconds and notes the edges on D8
  sts TCCR1B, r16
  sbi PORTB, 1
  ldi r16, 60
1: dec r16
  brne 1b
  cbi PORTB, 1
2: sbis TIFR1, ICF1
  rjmp 2b
  lds r20, ICR1L
  lds r21, ICR1H
  ldi r16, 1 << CS11
  sts TCCR1B, r16
  sbi TIFR1, ICF1
3: sbis TIFR1, ICF1
  rjmp 3b
  lds r22, ICR1L
  lds r23, ICR1H
  sub r22, r20
  sbc r23, r21
4: rjmp 4b`);
    t.sense('s', { centimetres: 20 }).run(0.05);
    const { data } = chip(t).cpu;
    // There and back at 343 metres in a second.
    expect((data[22]! + 256 * data[23]!) / 2).toBeGreaterThan(1100);
    expect((data[22]! + 256 * data[23]!) / 2).toBeLessThan(1230);
  });
});

const read = (code: string, language: Language, board = UNO, files: { name: string; text: string }[] = []) => build(code, load(board), language, { files });
const COUNT = `
.equ PLACE = 0x100
main: sbi DDRB, 5
  lds r16, PLACE
  inc r16
  sts PLACE, r16
loop: sbi PINB, 5
  rjmp loop
`;

describe('chips made of gates on the SPI part', () => {
  const COMMON = (chip: string) => [`${chip}:GND u:GND1`, `${chip}:VCC u:5V`];
  const SETUP = (control: string) => `main: ldi r16, (1 << 2) | (1 << 3) | (1 << 5)
  out DDRB, r16
  ldi r16, (1 << SPE) | (1 << MSTR) | ${control}
  out SPCR, r16`;
  const SWAP = `  out SPDR, r16
1: in r17, SPSR
  sbrs r17, SPIF
  rjmp 1b
  in r18, SPDR`;
  // Mode 0 and 3 take the bit in with the rising edge, which is what the 74HC595 wants. With DORD the lowest bit goes first.
  it.each([['mode 0', '0', 0x82], ['mode 3', '(1 << CPOL) | (1 << CPHA)', 0x82], ['lowest bit first', '(1 << DORD)', 0x41]])('a 74HC595 gets each bit, %s', (_, control, byte) => {
    const outs = ['QB', 'QH', 'QA'];
    const t = run({ u: UNO, s: 'texas-instruments/sn74hc595n', ...Object.fromEntries(outs.map((_, i) => [`r${i}`, ['generic/resistor', { ohms: 1000 }]])) } as Parts, [...COMMON('s'), 'u:D13 s:SRCLK', 'u:D11 s:SER', 'u:D10 s:RCLK', 's:OE u:GND2', 's:SRCLR u:5V', ...outs.flatMap((q, i) => [`s:${q} r${i}:1`, `r${i}:2 u:GND3`])], `${SETUP(control)}
  ldi r16, ${byte}
${SWAP}
  sbi PORTB, 2
2: rjmp 2b`, 0.02);
    expect(outs.map((_, i) => amps(t, `r${i}`) > 0.003)).toEqual([true, true, false]);
  });
  it('a 74HC165 gives its inputs as a byte', () => {
    const t = run({ u: UNO, s: 'texas-instruments/sn74hc165n' }, [...COMMON('s'), 'u:D13 s:CLK', 'u:D12 s:QH', 'u:D10 s:SH/LD', 's:CLK INH u:GND2', 's:SER u:GND2', ...['A', 'C', 'D', 'H'].map((p) => `s:${p} s:VCC`), ...['B', 'E', 'F', 'G'].map((p) => `s:${p} s:GND`)], `${SETUP('0')}
  cbi PORTB, 2
  sbi PORTB, 2
${SWAP}
2: rjmp 2b`, 0.001);
    expect(chip(t).cpu.data[18]).toBe(0b1000_1101);
  });
});

describe('a program for the chip', () => {
  it('stops at a line, goes on by one instruction, and by a stop that was taken away', () => {
    const t = run({ u: UNO }, [], 'main: ldi r16, 1\n  ldi r17, 2\n  ldi r18, 3\n1: inc r16\n  rjmp 1b');
    const { board } = t;
    // Two lines of names come first.
    board.stopAt(new Set([5]));
    t.run(0.001);
    expect([board.machine.halted, board.machine.line]).toEqual([true, 5]);
    expect([...chip(t).cpu.data.subarray(16, 19)].slice(0, 2)).toEqual([1, 2]);
    board.machine.goOn(true);
    t.run(0.001);
    expect([board.machine.halted, board.machine.line, chip(t).cpu.data[18]]).toEqual([true, 6, 3]);
    // At a stop in a round it comes by again and again.
    board.stopAt(new Set([6]));
    for (let i = 0; i < 3; i++) {
      board.machine.goOn();
      t.run(0.001);
    }
    expect(chip(t).cpu.data[16]).toBe(4);
    board.stopAt(new Set());
    board.machine.goOn();
    t.run(0.001);
    expect(board.machine.halted).toBe(false);
  });

  it('finds its RAM as it was after the button, and something else after the power was gone', () => {
    const t = run({ u: UNO }, [], COUNT, 0.001);
    const first = chip(t).cpu.data[0x100]!;
    expect(chip(t).cause).toBe('power');
    for (let i = 1; i < 4; i++) {
      t.hold('u', { reset: true } as never);
      t.board.hold(true);
      t.board.hold(false);
      t.rig.run(0.08);
      expect([chip(t).cause, chip(t).cpu.data[0x100]]).toEqual(['button', (first + i) & 255]);
    }
    t.board.reset();
    t.rig.run(0.001);
    expect([chip(t).cause, chip(t).cpu.data[0x100]]).toEqual(['power', first]);
  });

  it('keeps its EEPROM without power, and brings its own bytes only once', () => {
    const t = run({ u: UNO }, [], `
.section .eeprom
  .byte 7, 8
.text
main: clr r17
  out EEARH, r17
  out EEARL, r17
  sbi EECR, EERE
  in r16, EEDR
  inc r16
  out EEDR, r16
  cli
  sbi EECR, EEMPE
  sbi EECR, EEPE
1: rjmp 1b`, 0.01);
    expect(t.board.machine).toBeInstanceOf(ChipEngine);
    expect(chip(t).eeprom.bytes.slice(0, 3)).toEqual(Uint8Array.of(8, 8, 255));
    t.board.reset();
    t.rig.run(0.01);
    expect(chip(t).eeprom.bytes[0]).toBe(9);
  });

  it('is started again by its watchdog, and says so', () => {
    const t = run({ u: UNO }, [], 'main: ldi r16, 1 << WDCE | 1 << WDE\n  sts WDTCSR, r16\n  ldi r16, 1 << WDE\n  sts WDTCSR, r16\n1: rjmp 1b', 0.05);
    expect(chip(t).starts).toBe(2);
    expect(t.notes.join()).toMatch(/watchdog/i);
  });

  it('takes less current asleep', () => {
    const t = run({ u: UNO }, [], 'main: ldi r16, 1 << SM1 | 1 << SE\n  out SMCR, r16\n  sei\n  sleep\n1: rjmp 1b', 0.01);
    expect(t.rig.doing('u')).toBe('light');
  });

  it('sends its own bits to the computer', () => {
    const t = run({ u: UNO }, [], `
main: sbi PORTD, 1
  sbi DDRD, 1
  ldi r24, 'H'
  rcall send
  ldi r24, 'i'
  rcall send
1: rjmp 1b
send: ldi r18, 10            ; the start bit, eight bits and the stop bit
  com r24
  sec
2: brcs 3f
  sbi PORTD, 1
  rjmp 4f
3: cbi PORTD, 1
  nop
4: ldi r25, 2                ; 1667 cycles for a bit
  ldi r26, 41
5: dec r26
  brne 5b
  dec r25
  brne 5b
  nop
  nop
  lsr r24
  dec r18
  brne 2b
  ret`.replace('ldi r25, 2 ', 'ldi r25, 3 ').replace('ldi r26, 41', 'ldi r26, 38'), 0.01);
    expect(t.text).toBe('Hi');
  });

  it('answers another board over I2C', () => {
    const t = new Circuit({ u: UNO, v: UNO }, ['u:A4 v:A4', 'u:A5 v:A5', 'u:GND1 v:GND1'], '#include <Wire.h>\nvoid setup() { Serial.begin(9600); Wire.begin(); delay(5); Wire.beginTransmission(0x31); Wire.write(20); Serial.println(Wire.endTransmission()); Wire.requestFrom(0x31, 2); while (Wire.available()) Serial.println(Wire.read()); }\nvoid loop() {}');
    const made = read(`${HEAD}
main: ldi r16, 0x31 << 1
  sts TWAR, r16
  ldi r16, (1 << TWEN) | (1 << TWEA) | (1 << TWINT)
  sts TWCR, r16
1: lds r17, TWCR
  sbrs r17, TWINT
  rjmp 1b
  lds r17, TWSR
  cpi r17, 0x80               ; a byte came: remember it
  brne 2f
  lds r20, TWDR
2: cpi r17, 0xa8              ; somebody asks: twice as much, then a fixed number
  brne 3f
  add r20, r20
  sts TWDR, r20
3: cpi r17, 0xb8
  brne 4f
  ldi r20, 99
  sts TWDR, r20
4: sts TWCR, r16
  rjmp 1b`, 'assembly');
    t.rig.load('v', made.program);
    t.rig.run(0.05);
    expect(t.text.split('\n')).toEqual(['0', '40', '99']);
  });

  it('on an ATmega32U4 says that its USB part is not here', () => {
    const t = run({ u: 'arduino/leonardo' }, [], 'main: ldi r16, 1 << USBE\n  sts USBCON, r16\n1: rjmp 1b', 0.001);
    expect(t.notes.join()).toContain('USBCON');
  });

  it('shows what is in its variables', () => {
    const { program } = read(`${HEAD}.section .bss\ncount: .skip 2\nlist: .skip 6\n.text\nmain: ldi r16, 0x34\n  sts count, r16\n  ldi r16, 0x12\n  sts count + 1, r16\n1: rjmp 1b`, 'assembly');
    expect(program!.values()).toEqual([{ name: 'count', value: '–' }, { name: 'list', value: '–' }]);
    const t = new Circuit({ u: UNO }, [], 'void setup() {}\nvoid loop() {}');
    t.rig.load('u', program);
    t.rig.run(0.001);
    expect(program!.values(t.board.machine)[0]).toEqual({ name: 'count', value: String(0x1234) });
  });
});

describe('files and mistakes', () => {
  it('stand at their line, also in a file that is taken in', () => {
    expect(read('main: ldi r5, 3', 'assembly').problem).toMatchObject({ line: 1, col: 11 });
    const more = [{ name: 'sound.S', text: 'beep: ret\n  jump beep' }];
    expect(read('main: rcall beep\n1: rjmp 1b\n.include "sound.S"', 'assembly', UNO, more).problem).toMatchObject({ line: 2, file: 'sound.S' });
    const fine = read('main: rcall beep\n1: rjmp 1b\n.include "sound.S"', 'assembly', UNO, [{ name: 'sound.S', text: 'beep: ret' }]).program!;
    expect(fine.files).toEqual(['', 'sound.S']);
    expect([...fine.lines].sort((a, b) => a - b)).toEqual([1, 2, 2 ** 20 + 1]);
  });
  it('say what to do about a file that is not used, and about one next to a sketch', () => {
    expect(read('main: rjmp main', 'assembly', UNO, [{ name: 'sound.S', text: 'beep: ret' }]).program!.warnings[0]!.text.en).toContain('.include "sound.S"');
    expect(read('void setup() {}\nvoid loop() {}', 'arduino', UNO, [{ name: 'fast.S', text: 'nop' }]).program!.warnings[0]!.text.en).toContain('"fast.S"');
  });
  it('name the boards that work when the chip is another one', () => {
    for (const board of ['arduino/nano-every', 'espressif/esp32-devkitc-v4']) expect(read('main: rjmp main', 'assembly', board).problem!.text.en).toContain('ATtiny85');
    expect(read('', 'assembly').problem!.text.en).toMatch(/no instruction/);
  });
});

describe('a compiled program', () => {
  const made = assemble([{ name: 'a.S', code: `${HEAD}main: sbi DDRB, 5\n1: sbi PINB, 5\n  rjmp 1b` }], planOf('atmega328p')!);
  it('runs from Intel HEX, and stops at an address', () => {
    const t = new Circuit({ u: UNO }, [], writeHex(made.flash), 'compiled');
    const at = made.labels.find((l) => l.name === 'main')!.at / 2;
    t.board.stopAt(new Set([lineAt(at + 1)]));
    t.run(0.01);
    expect([t.board.machine.halted, t.board.machine.line]).toEqual([true, lineAt(at + 1)]);
    expect(t.board.hands.get('D13')).toBe('low');
  });
  it('keeps the names that its file knew', () => {
    const text = writeSaved({ flash: made.flash, size: made.size, first: 0, chip: 'atmega328p', eeprom: Uint8Array.of(1, 2), marks: [{ name: 'speed', at: 0x100, size: 2, where: 'ram', kind: 'data' }, { name: '_Z5blinkv', at: 4, size: 2, where: 'flash', kind: 'function' }], lines: [{ at: 4, file: 'my sketch.ino', line: 12 }] }, 'my sketch.elf');
    const { program } = read(text, 'compiled');
    expect(program!.values()).toEqual([{ name: 'speed', value: '–' }]);
    expect(program).toMatchObject({ names: [{ name: 'speed' }, { name: 'blink' }], image: { chip: 'atmega328p', lines: [{ at: 4, file: 'my_sketch.ino', line: 12 }] } });
  });
  it('opens again from the folder of a saved project', () => {
    const text = writeSaved({ flash: made.flash, size: made.size, first: 0, chip: 'atmega328p', marks: [{ name: 'speed', at: 0x100, size: 2, where: 'ram', kind: 'data' }], lines: [] }, 'motor ışık.elf');
    expect(savedFrom('program.hex', new TextEncoder().encode(text))).toBe(text);
    expect(() => savedFrom('program.hex', new TextEncoder().encode('; a list\n; of things\n'))).toThrow();
  });
  it('is refused with a reason when it is for another chip, too large or broken', () => {
    const other = writeSaved({ flash: made.flash, size: 1, first: 0, chip: 'atmega2560', marks: [], lines: [] }, 'x.elf');
    expect(read(other, 'compiled').problem!.text.en).toContain('compiled for the chip ATmega2560');
    expect(read(writeHex(new Uint8Array(40_000).fill(1)), 'compiled').problem!.text.en).toMatch(/too large/);
    expect(read(writeHex(made.flash).replace(/.\n/, '0\n'), 'compiled').problem!.text.en).toMatch(/checksum/);
    expect(read('', 'compiled').problem!.text.en).toMatch(/no program/);
  });
});

describe('two boards', () => {
  it('talk over their serial lines, one of them in machine code', () => {
    const t = new Circuit({ u: UNO, v: UNO }, ['u:D1 v:D0', 'u:GND1 v:GND1'], 'void setup() { Serial.begin(9600); delay(2); Serial.print("ab"); }\nvoid loop() {}');
    const { program } = read(`${HEAD}main: ldi r16, 103\n  sts UBRR0L, r16\n  ldi r16, 1 << RXEN0\n  sts UCSR0B, r16\n  ldi r30, 20\n  clr r31\n1: lds r17, UCSR0A\n  sbrs r17, RXC0\n  rjmp 1b\n  lds r17, UDR0\n  st Z+, r17\n  rjmp 1b`, 'assembly');
    t.rig.load('v', program);
    t.rig.run(0.02);
    expect([...(t.rig.controllers[1]!.machine as ChipEngine).chip!.cpu.data.subarray(20, 22)]).toEqual([97, 98]);
  });
});
