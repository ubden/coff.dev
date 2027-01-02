import type { PinHand } from '@coff/project';
import { describe, expect, it } from 'vitest';
import { load } from '../../project/test/desk.ts';
import { build } from '../src/index.ts';
import { Trial } from './show.ts';

const UNO = 'arduino/uno-r3';
const MEGA = 'arduino/mega-2560-rev3';
const run = (source: string, seconds = 0.1, wires: string[] = [], board = UNO) => new Trial({ u: board }, wires, source).run(seconds);
/** What the board does with a pin, as numbers for a switching one. */
const hand = (t: Trial, id: string): { duty: number; hertz: number } | PinHand | undefined => t.board.hands.get(id);

describe('ports of the small chips', () => {
  it('move eight pins at once and agree with digitalWrite and pinMode', () => {
    const t = run(`
void setup() {
  Serial.begin(9600);
  DDRB |= (1 << PB5) | _BV(DDB0);
  PORTB = B00100001;
  Serial.print(digitalRead(13)); Serial.print(digitalRead(8)); Serial.println(PINB & 0x21, HEX);
  digitalWrite(13, LOW);
  Serial.println(PORTB, BIN);
  PINB = _BV(5);
  Serial.println(PORTB, BIN);
  pinMode(8, INPUT_PULLUP);
  Serial.print(DDRB, BIN); Serial.print(" "); Serial.println(bitRead(PORTB, 0));
  PORTD |= 1 << 7;
  Serial.println(digitalRead(7));
  bitClear(PORTB, 5); PORTB ^= 0x20; Serial.println(bit_is_set(PINB, 5) ? "on" : "off");
}
void loop() {}`);
    expect(t.text.split('\n')).toEqual(['1121', '1', '100001', '100000 1', '1', 'on']);
  });

  it('are found by the number of a pin, as fast libraries do it', () => {
    const t = run(`
volatile uint8_t *out; uint8_t mask;
#ifndef cbi
#define cbi(sfr, bit) (_SFR_BYTE(sfr) &= ~_BV(bit))
#endif
#ifndef sbi
#define sbi(sfr, bit) (_SFR_BYTE(sfr) |= _BV(bit))
#endif
void flip(volatile uint8_t &port, uint8_t bits) { port ^= bits; }
void setup() {
  Serial.begin(9600);
  pinMode(6, OUTPUT);
  uint8_t port = digitalPinToPort(6);
  mask = digitalPinToBitMask(6);
  out = portOutputRegister(port);
  *out |= mask; Serial.print(digitalRead(6));
  *out &= ~mask; Serial.print(digitalRead(6));
  sbi(PORTD, 6); Serial.print(digitalRead(6)); cbi(PORTD, PD6); Serial.print(digitalRead(6));
  flip(PORTD, mask); Serial.println(*portInputRegister(port) & mask);
#if defined(__AVR_ATmega328P__) && defined(TCCR2A) && F_CPU == 16000000L
  Serial.println(F_CPU / 1000000);
#endif
}
void loop() {}`);
    expect(t.text.split('\n')).toEqual(['101064', '16']);
  });

  it('are faster than digitalWrite', () => {
    const t = run(`
void setup() {
  Serial.begin(9600); DDRB = 0x20;
  unsigned long a = micros(); for (int i = 0; i < 1000; i++) { digitalWrite(13, HIGH); digitalWrite(13, LOW); }
  unsigned long b = micros(); for (int i = 0; i < 1000; i++) { PORTB |= 32; PORTB &= ~32; }
  unsigned long c = micros(); Serial.println((b - a) / (c - b));
}
void loop() {}`);
    expect(Number(t.text)).toBeGreaterThan(5);
  });

  it('of the Mega have their own pins', () => {
    const t = run(`void setup() { Serial.begin(9600); DDRA = 0xFF; PORTA = 0x81; DDRL = 1; PORTL = 1; Serial.print(digitalRead(22)); Serial.print(digitalRead(29)); Serial.print(digitalRead(23)); Serial.print(digitalRead(49)); Serial.print(digitalPinToPort(13)); }\nvoid loop() {}`, 0.05, [], MEGA);
    expect(t.text).toBe('11012');
  });
});

describe('timers of the small chips', () => {
  it('call a function once in a second', () => {
    const t = run(`
#define LED_PIN 13
volatile int beats = 0;
void setup() {
  Serial.begin(9600);
  pinMode(LED_PIN, OUTPUT);
  cli();
  TCCR1A = 0;
  TCCR1B = 0;
  TCNT1 = 0;
  OCR1A = 15624; // = (16*10^6) / (1*1024) - 1
  TCCR1B |= (1 << WGM12);
  TCCR1B |= (1 << CS12) | (1 << CS10);
  TIMSK1 |= (1 << OCIE1A);
  sei();
}
ISR(TIMER1_COMPA_vect) { digitalWrite(LED_PIN, !digitalRead(LED_PIN)); beats++; Serial.println(millis()); }
void loop() {}`, 3.5);
    const at = t.text.split('\n').map(Number);
    expect(at).toHaveLength(3);
    for (const [i, ms] of at.entries()) expect(Math.abs(ms - (i + 1) * 1000)).toBeLessThan(3);
  });

  it('call at the right speed for every way of counting', () => {
    const count = (setup: string, vector: string, seconds = 0.5) => Number(run(`volatile long n = 0;\nISR(${vector}) { n++; }\nvoid setup() { Serial.begin(115200); noInterrupts(); ${setup} interrupts(); delay(${seconds * 1000}); noInterrupts(); long c = n; interrupts(); Serial.println(c); }\nvoid loop() {}`, seconds + 0.05).text);
    // 16 MHz / 256 / 65536 is a little less than one in a second.
    expect(count('TCCR1A = 0; TCCR1B = _BV(CS12); TCNT1 = 0; TIMSK1 = _BV(TOIE1);', 'TIMER1_OVF_vect', 2.2)).toBe(2);
    expect(count('TCCR2A = _BV(WGM21); TCCR2B = _BV(CS21); OCR2A = 249; TCNT2 = 0; TIMSK2 = _BV(OCIE2A);', 'TIMER2_COMPA_vect') / 4000).toBeCloseTo(1, 3);
    // Up and down with 8 bits: 16 MHz / 64 / 510.
    expect(count('TIMSK1 = _BV(TOIE1);', 'TIMER1_OVF_vect')).toBeCloseTo(245, -1);
  });

  it('leave millis() alone as long as nobody touches the first one', () => {
    const t = run(`void setup() { Serial.begin(9600); TIMSK0 |= _BV(OCIE0A); OCR0A = 0xAF; delay(100); Serial.println(millis()); TCCR0B = (TCCR0B & 0xF8) | 2; unsigned long a = millis(); delayMicroseconds(10000); Serial.println(millis() - a); }\nvolatile int n; ISR(TIMER0_COMPA_vect) { n++; }\nvoid loop() {}`, 0.3);
    const [first, fast] = t.text.split('\n').map(Number);
    expect(first).toBeGreaterThanOrEqual(100);
    expect(first).toBeLessThan(103);
    // Eight times as many steps, so eight times as many milliseconds.
    expect(Math.abs(fast! - 80)).toBeLessThan(4);
  });

  it('make PWM with a frequency of ones own choice', () => {
    const t = run(`
void setup() {
  pinMode(9, OUTPUT); pinMode(10, OUTPUT); pinMode(3, OUTPUT); pinMode(11, OUTPUT); pinMode(5, OUTPUT);
  TCCR1A = _BV(COM1A1) | _BV(COM1B1) | _BV(WGM11);
  TCCR1B = _BV(WGM13) | _BV(WGM12) | _BV(CS10);
  ICR1 = 639; OCR1A = 160; OCR1B = 639;
  TCCR2A = _BV(COM2A0) | _BV(WGM21); TCCR2B = _BV(CS20); OCR2A = 209; // 38 kHz for a remote control
  analogWrite(5, 64);
  TCCR0B = TCCR0B & 0b11111000 | 0x01;
}
void loop() {}`);
    expect(hand(t, 'D9')).toEqual({ duty: 161 / 640, hertz: 25_000 });
    expect(hand(t, 'D10')).toBe('high');
    expect((hand(t, 'D11') as { hertz: number }).hertz).toBeCloseTo(38_095, -1);
    expect(hand(t, 'D5')).toEqual({ duty: 65 / 256, hertz: 62_500 });
  });

  it('share the pins with analogWrite and digitalWrite', () => {
    const t = run(`void setup() { pinMode(9, OUTPUT); analogWrite(9, 128); pinMode(10, OUTPUT); analogWrite(10, 200); TCCR1B = TCCR1B & 0xF8 | 1; Serial.begin(9600); Serial.println(TCCR1A, BIN); digitalWrite(10, HIGH); Serial.println(TCCR1A, BIN); analogWrite(9, 255); Serial.println(TCCR1A, BIN); analogWrite(9, 51); }\nvoid loop() {}`);
    expect(t.text.split('\n')).toEqual(['10100001', '10000001', '1']);
    expect(hand(t, 'D9')).toEqual({ duty: 0.2, hertz: 16e6 / 510 });
    expect(hand(t, 'D10')).toBe('high');
  });

  it('can be asked without an interrupt', () => {
    const t = run(`void setup() { Serial.begin(9600); TCCR1A = 0; TCCR1B = 0; TCNT1 = 0; OCR1A = 24999; TIFR1 = _BV(OCF1A); TCCR1B = _BV(WGM12) | _BV(CS11); unsigned long a = micros(); for (int i = 0; i < 4; i++) { while (!(TIFR1 & _BV(OCF1A))); TIFR1 = _BV(OCF1A); } Serial.println(micros() - a); TCCR1B = _BV(CS10); TCNT1 = 0; delayMicroseconds(100); unsigned int c = TCNT1; Serial.println(c); }\nvoid loop() {}`);
    const [us, ticks] = t.text.split('\n').map(Number);
    expect(Math.abs(us! - 50_000)).toBeLessThan(12);
    expect(ticks).toBeGreaterThan(1600);
    expect(ticks).toBeLessThan(1680);
  });
});

describe('interrupts of the small chips', () => {
  const HIT = 'void setup() { Serial.begin(9600); pinMode(4, OUTPUT); SETUP for (int i = 0; i < 3; i++) { digitalWrite(4, HIGH); delay(1); digitalWrite(4, LOW); delay(1); } Serial.println(count); }\nvoid loop() {}';
  it('come from pins', () => {
    expect(run(`volatile int count = 0;\nISR(INT0_vect) { count++; }\n${HIT.replace('SETUP', 'EICRA |= _BV(ISC01) | _BV(ISC00); EIMSK |= _BV(INT0);')}`, 0.1, ['u:D4 u:D2']).text).toBe('3');
    expect(run(`volatile int count = 0;\nISR(PCINT0_vect) { if (PINB & _BV(PB1)) count += 10; else count++; }\n${HIT.replace('SETUP', 'PCICR |= (1 << PCIE0); PCMSK0 |= (1 << PCINT1);')}`, 0.1, ['u:D4 u:D9']).text).toBe('33');
    const any = `volatile int count = 0;\nvoid pciSetup(byte pin) { *digitalPinToPCMSK(pin) |= bit(digitalPinToPCMSKbit(pin)); PCIFR |= bit(digitalPinToPCICRbit(pin)); PCICR |= bit(digitalPinToPCICRbit(pin)); }\nISR(PCINT1_vect) { count++; }\n${HIT.replace('SETUP', 'pciSetup(A2);')}`;
    expect(run(any, 0.1, ['u:D4 u:A2']).text).toBe('6');
  });

  it('wait while they are off, and come back as they were', () => {
    const t = run(`
#include <util/atomic.h>
volatile int n = 0;
ISR(TIMER2_COMPA_vect) { n++; }
void setup() {
  Serial.begin(9600);
  TCCR2A = 2; TCCR2B = 4; OCR2A = 249; TIMSK2 = 2;
  delay(10);
  uint8_t old = SREG; cli(); int a = n; delayMicroseconds(5000); int b = n; SREG = old;
  int c = n;
  ATOMIC_BLOCK(ATOMIC_RESTORESTATE) { a -= b; }
  Serial.print(a); Serial.print(" "); Serial.print(c - b); Serial.print(" "); Serial.println(SREG >> 7);
}
void loop() {}`);
    // However many came meanwhile, only one is remembered.
    expect(t.text).toBe('0 1 1');
  });

  it('say what is wrong', () => {
    expect(() => run('void setup() { TIMSK1 = 2; }\nvoid loop() {}')).toThrow(/TIMER1_COMPA.*ISR/);
    expect(() => run('ISR(TIMER0_OVF_vect) { }\nvoid setup() { }\nvoid loop() {}')).toThrow(/millis/);
    expect(run('ISR(TIMER1_COMP_vect) { }\nvoid setup() { }\nvoid loop() {}').notes.join()).toContain('TIMER1_COMP_vect');
    const esp = build('void setup() { PORTB = 1; }\nvoid loop() {}', load('espressif/esp32-devkitc-v4'));
    expect(esp.problem!.text.en).toContain('another chip');
    const mask = build('void setup() { TWAMR = 12; }\nvoid loop() {}', load(UNO));
    expect(mask.problem!.text.en).toContain('TWAR');
  });
});

describe('the converter of the small chips', () => {
  const ohms = (value: number): [string, { ohms: number }] => ['generic/resistor', { ohms: value }];
  const divider = (source: string, seconds = 0.1) => new Trial({ u: UNO, a: ohms(1000), b: ohms(1000) }, ['u:5V a:1', 'a:2 b:1', 'b:2 u:GND1', 'u:A1 a:2'], source).run(seconds);

  it('measures by hand', () => {
    const t = divider(`
int readADC(byte ch) { ADMUX = (ADMUX & 0xF0) | (ch & 0x0F); ADCSRA |= (1 << ADSC); while (ADCSRA & (1 << ADSC)); return ADC; }
long readVcc() {
  ADMUX = _BV(REFS0) | _BV(MUX3) | _BV(MUX2) | _BV(MUX1);
  delay(2);
  ADCSRA |= _BV(ADSC);
  while (bit_is_set(ADCSRA, ADSC));
  uint8_t low = ADCL; uint8_t high = ADCH;
  long result = (high << 8) | low;
  return 1125300L / result;
}
void setup() {
  Serial.begin(9600);
  ADMUX = (1 << REFS0);
  ADCSRA = (1 << ADEN) | (1 << ADPS2) | (1 << ADPS1) | (1 << ADPS0);
  Serial.println(readADC(1));
  ADMUX |= _BV(ADLAR); readADC(1); Serial.println(ADCH);
  Serial.println(readVcc());
  unsigned long a = micros(); for (int i = 0; i < 100; i++) analogRead(A1); unsigned long b = micros();
  ADCSRA = (ADCSRA & ~7) | 4; for (int i = 0; i < 100; i++) analogRead(A1);
  Serial.println((b - a) / (micros() - b));
}
void loop() {}`);
    const [half, high, vcc, faster] = t.text.split('\n').map(Number);
    expect(Math.abs(half! - 512)).toBeLessThan(3);
    expect(Math.abs(high! - 128)).toBeLessThan(2);
    expect(Math.abs(vcc! - 5000)).toBeLessThan(30);
    expect(faster).toBeGreaterThanOrEqual(4);
  });

  it('measures all the time and calls a function', () => {
    const t = divider(`
volatile int last; volatile long n = 0;
ISR(ADC_vect) { last = ADC; n++; }
void setup() { Serial.begin(9600); ADMUX = _BV(REFS0) | 1; ADCSRB = 0; ADCSRA = _BV(ADEN) | _BV(ADSC) | _BV(ADATE) | _BV(ADIE) | 7; delay(100); cli(); long c = n; int v = last; sei(); Serial.println(c); Serial.println(v); }
void loop() {}`, 0.2);
    const [n, v] = t.text.split('\n').map(Number);
    // 16 MHz / 128 / 13
    expect(Math.abs(n! - 961)).toBeLessThan(4);
    expect(Math.abs(v! - 512)).toBeLessThan(3);
  });

  it('measures against another voltage', () => {
    const t = new Trial({ u: UNO, a: ohms(9000), b: ohms(1000) }, ['u:5V a:1', 'a:2 b:1', 'b:2 u:GND1', 'u:A0 a:2'], 'void setup() { Serial.begin(9600); Serial.println(analogRead(A0)); analogReference(INTERNAL); Serial.println(analogRead(A0)); analogReference(EXTERNAL); analogRead(A0); }\nvoid loop() {}').run(0.1);
    const [supply, inside] = t.text.split('\n').map(Number);
    expect(Math.abs(supply! - 102)).toBeLessThan(2);
    expect(Math.abs(inside! - 465)).toBeLessThan(3);
    expect(t.notes.join()).toContain('AREF');
    const pin = new Trial({ u: UNO }, ['u:3V3 u:AREF', 'u:3V3 u:A0'], 'void setup() { Serial.begin(9600); analogReference(EXTERNAL); Serial.println(analogRead(A0)); }\nvoid loop() {}').run(0.1);
    expect(Number(pin.text)).toBeGreaterThan(1015);
  });
});

describe('the small chips asleep and watched', () => {
  it('start again when nobody looks after the watchdog', () => {
    const t = run('#include <avr/wdt.h>\nvoid setup() { Serial.begin(9600); Serial.println("start"); wdt_enable(WDTO_250MS); for (int i = 0; i < 5; i++) { delay(100); wdt_reset(); } }\nvoid loop() { }', 1.6);
    expect(t.text.split('\n')).toEqual(['start', 'start', 'start']);
    expect(t.notes.join()).toContain('watchdog');
  });

  it('sleep until the watchdog wakes them, and millis() stands still', () => {
    const t = run(`
#include <avr/sleep.h>
#include <avr/wdt.h>
#include <avr/power.h>
volatile int f_wdt = 1;
ISR(WDT_vect) { if (f_wdt == 0) f_wdt = 1; }
void enterSleep() { set_sleep_mode(SLEEP_MODE_PWR_DOWN); sleep_enable(); sleep_mode(); sleep_disable(); power_all_enable(); }
void setup() {
  Serial.begin(9600);
  MCUSR &= ~(1 << WDRF);
  WDTCSR |= (1 << WDCE) | (1 << WDE);
  WDTCSR = 1 << WDP2 | 1 << WDP1; // 1 second
  WDTCSR |= _BV(WDIE);
}
void loop() { if (f_wdt == 1) { Serial.println(millis()); delay(10); f_wdt = 0; enterSleep(); } }`, 3.5);
    const at = t.text.split('\n').map(Number);
    expect(at).toHaveLength(4);
    expect(at[3]).toBeLessThan(60);
  });

  it('sleep until a pin wakes them', () => {
    const t = new Trial({ u: UNO, b: 'generic/push-button-6mm' }, ['u:D2 b:1', 'b:3 u:GND1'], `
#include <LowPower.h>
void wakeUp() { }
void setup() { Serial.begin(9600); pinMode(2, INPUT_PULLUP); }
void loop() { attachInterrupt(0, wakeUp, LOW); LowPower.powerDown(SLEEP_FOREVER, ADC_OFF, BOD_OFF); detachInterrupt(0); Serial.println("awake"); delay(1000); LowPower.powerDown(SLEEP_1S, ADC_OFF, BOD_OFF); Serial.println(millis() < 1500); delay(500); }`).run(1);
    expect(t.text).toBe('');
    t.hold('b', { closed: [0] }).run(0.1).hold('b', { closed: [] }).run(2.4);
    expect(t.text.split('\n')).toEqual(['awake', '1']);
  });
});

describe('the EEPROM by its registers', () => {
  const HELP = `
void put(unsigned int place, unsigned char value) {
  while (EECR & (1 << EEPE));
  EEAR = place; EEDR = value;
  EECR |= (1 << EEMPE);
  EECR |= (1 << EEPE);
}
unsigned char get(unsigned int place) {
  while (EECR & (1 << EEPE));
  EEAR = place;
  EECR |= (1 << EERE);
  return EEDR;
}`;
  it('keeps the bytes that the library reads, and takes its time', () => {
    const t = run(`#include <EEPROM.h>${HELP}
void setup() {
  Serial.begin(9600);
  Serial.println(get(5));
  unsigned long from = micros();
  put(5, 42); put(1023, 7);
  Serial.println((micros() - from) / 1000);
  Serial.println(get(5)); Serial.println(EEPROM.read(1023)); Serial.println(EEARH);
  // Only 1 to 0 can be written without clearing first.
  EEAR = 5; EEDR = 8; EECR = (1 << EEPM1) | (1 << EEMPE); EECR |= (1 << EEPE);
  Serial.println(get(5));
}
void loop() { }`, 1);
    expect(t.text.split('\n')).toEqual(['255', '3', '42', '7', '0', '8']);
    expect(t.notes).toEqual([]);
  });

  it('writes a text with the interrupt, one byte each time', () => {
    const t = run(`#include <EEPROM.h>
const char words[] = "hello"; volatile byte at = 0;
ISR(EE_READY_vect) {
  if (at == sizeof(words)) { EECR &= ~(1 << EERIE); return; }
  EEAR = at; EEDR = words[at++]; EECR |= (1 << EEMPE); EECR |= (1 << EEPE);
}
void setup() { Serial.begin(9600); EECR |= (1 << EERIE); Serial.println(at); delay(40); char back[6]; EEPROM.get(0, back); Serial.println(back); Serial.println(at); }
void loop() { }`, 1);
    expect(t.text.split('\n')).toEqual(['1', 'hello', '6']);
  });

  it('says why nothing was written', () => {
    expect(run(`void setup() { EEAR = 1; EEDR = 2; EECR |= (1 << EEPE); }\nvoid loop() { }`, 0.1).notes.join()).toContain('EEMPE');
    expect(run(`${HELP}\nvoid setup() { put(1, 2); EEAR = 3; }\nvoid loop() { }`, 0.1).notes.join()).toContain('has not finished the byte before');
  });
});

describe('avr/eeprom.h', () => {
  it('keeps numbers, lists and marked variables', () => {
    const t = run(`
#include <avr/eeprom.h>
uint8_t EEMEM first; uint16_t EEMEM second; char EEMEM name[8];
struct Config { byte mode; int level; };
void setup() {
  Serial.begin(9600);
  eeprom_write_byte((uint8_t *)100, 42); eeprom_update_word((uint16_t *)102, 1234);
  Serial.println(eeprom_read_byte((const uint8_t *)100)); Serial.println(eeprom_read_word((uint16_t *)102));
  eeprom_write_byte(&first, 7); eeprom_write_word(&second, 65000); eeprom_write_block("coff", name, 5);
  Serial.println(eeprom_read_byte(&first)); Serial.println(eeprom_read_word(&second));
  char back[8]; eeprom_read_block(back, name, 5); Serial.println(back);
  Config c = {3, -5}, d; eeprom_write_block(&c, (void *)200, sizeof(c)); eeprom_read_block(&d, (void *)200, sizeof(d)); Serial.println(d.mode * d.level);
}
void loop() {}`, 0.3);
    expect(t.text.split('\n')).toEqual(['42', '1234', '7', '65000', 'coff', '-15']);
  });
});

describe('serial line and SPI by hand', () => {
  it('send and receive bytes', () => {
    const t = run(`
#define BAUD 9600
#define MYUBRR F_CPU/16/BAUD-1
void USART_Init(unsigned int ubrr) { UBRR0H = (unsigned char)(ubrr >> 8); UBRR0L = (unsigned char)ubrr; UCSR0B = (1 << RXEN0) | (1 << TXEN0); UCSR0C = (1 << USBS0) | (3 << UCSZ00); }
void USART_Transmit(unsigned char data) { while (!(UCSR0A & (1 << UDRE0))); UDR0 = data; }
unsigned char USART_Receive(void) { while (!(UCSR0A & (1 << RXC0))); return UDR0; }
void setup() { USART_Init(MYUBRR); const char *s = "hi there"; while (*s) USART_Transmit(*s++); }
void loop() { USART_Transmit(USART_Receive() + 1); }`, 0.05);
    expect(t.text).toBe('hi there');
    t.board.send('AB');
    t.run(0.05);
    expect(t.text).toBe('hi thereBC');
  });

  it('call a function for every byte that comes', () => {
    const t = run('volatile char got = 0;\nISR(USART_RX_vect) { got = UDR0; UDR0 = got; }\nvoid setup() { UBRR0 = 103; UCSR0B = _BV(RXEN0) | _BV(TXEN0) | _BV(RXCIE0); sei(); }\nvoid loop() { }', 0.01);
    t.board.send('xyz');
    t.run(0.05);
    expect(t.text).toBe('xyz');
  });

  it('SPI drives a chip', () => {
    const t = new Trial({ u: UNO, m: 'generic/max7219-8x8' }, ['u:5V m:VCC', 'u:GND1 m:GND', 'u:D11 m:DIN', 'u:D10 m:CS', 'u:D13 m:CLK'], `
void SPI_MasterInit(void) { DDRB |= (1 << PB3) | (1 << PB5) | (1 << PB2); SPCR = (1 << SPE) | (1 << MSTR) | (1 << SPR0); }
void SPI_MasterTransmit(uint8_t cData) { SPDR = cData; while (!(SPSR & (1 << SPIF))); }
void put(uint8_t a, uint8_t b) { PORTB &= ~_BV(PB2); SPI_MasterTransmit(a); SPI_MasterTransmit(b); PORTB |= _BV(PB2); }
void setup() { PORTB |= _BV(PB2); SPI_MasterInit(); put(12, 1); put(15, 0); put(11, 7); put(9, 0); put(10, 8); for (int i = 1; i < 9; i++) put(i, i == 1 ? 0xFF : 0); }
void loop() {}`).run(0.05);
    expect(t.notes).toEqual([]);
  });
});
