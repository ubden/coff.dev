import type { Shape } from './cpu.ts';

/** What the data sheets by Microchip say about each chip: memories, registers with the names of their bits, interrupts and pins. */

/** A register. `at` is its place in the data memory; for the first 64 the instructions in and out use 0x20 less. */
export interface Register {
  name: string;
  at: number;
  /** Names of the bits, from bit 7 down to bit 0. Empty: a plain number. */
  bits: readonly string[];
}

export interface ChipPlan extends Shape {
  id: 'atmega328p' | 'atmega2560' | 'atmega32u4' | 'attiny85';
  title: string;
  /** What `avrdude` and the chip itself call it. */
  signature: readonly [number, number, number];
  eeprom: number;
  /** Bytes that are written into the program memory at once. */
  page: number;
  /** Bytes at the end of the program memory where a boot loader lives on Arduino boards, and the largest such section. */
  boot: number;
  bootMost: number;
  /** The fuses as they are on Arduino boards: low, high, extended, and the lock bits. */
  fuses: readonly [low: number, high: number, extended: number, lock: number];
  registers: readonly Register[];
  /** Names of the interrupts in their order. The first is the reset. */
  names: readonly string[];
  /** The pin for each job, such as OC1A: PB1. */
  pins: Readonly<Record<string, string>>;
  /** Ports with all bits that lead to a pin. */
  ports: Readonly<Record<string, number>>;
  /** Pins that share an interrupt, from bit 0 of their mask on. */
  groups: readonly (readonly (string | undefined)[])[];
  /** What the converter measures on each channel. */
  channels: readonly (Channel | undefined)[];
  /** What it measures against, by the bits REFS. */
  references: readonly (number | 'pin' | 'supply' | undefined)[];
}
/** One pin or something inside, or the difference between two pins, a number of times larger. */
export type Channel = string | readonly [plus: string, minus: string, gain: number];

const count = (name: string, from: number, to: number, end = ''): string => Array.from({ length: from - to + 1 }, (_, i) => `${name}${from - i}${end}`).join(' ');

/** One register in a line: its address, its name and its bits. A name with `*` has 16 bits: a low and a high half. */
const read = (text: string): Register[] =>
  text
    .trim()
    .split('\n')
    .flatMap((line): Register[] => {
      const [at, name, ...bits] = line.trim().split(/\s+/) as [string, string, ...string[]];
      const place = parseInt(at, 16);
      return name.endsWith('*') ? [{ name: `${name.slice(0, -1)}L`, at: place, bits }, { name: `${name.slice(0, -1)}H`, at: place + 1, bits: [] }] : [{ name, at: place, bits }];
    });
const port = (letter: string, at: number): string => {
  const hex = (n: number) => n.toString(16);
  return `${hex(at)} PIN${letter} ${count(`PIN${letter}`, 7, 0)}\n${hex(at + 1)} DDR${letter} ${count(`DD${letter}`, 7, 0)}\n${hex(at + 2)} PORT${letter} ${count(`PORT${letter}`, 7, 0)}`;
};
/** A timer with 16 bits. */
const wide = (n: number, at: number, third: boolean): string => {
  const hex = (x: number) => (at + x).toString(16);
  return `${hex(0)} TCCR${n}A COM${n}A1 COM${n}A0 COM${n}B1 COM${n}B0 ${third ? `COM${n}C1 COM${n}C0` : '- -'} WGM${n}1 WGM${n}0
${hex(1)} TCCR${n}B ICNC${n} ICES${n} - WGM${n}3 WGM${n}2 CS${n}2 CS${n}1 CS${n}0
${hex(2)} TCCR${n}C FOC${n}A FOC${n}B ${third ? `FOC${n}C` : '-'} - - - - -
${hex(4)} TCNT${n}*
${hex(6)} ICR${n}*
${hex(8)} OCR${n}A*
${hex(10)} OCR${n}B*${third ? `\n${hex(12)} OCR${n}C*` : ''}`;
};
const usart = (n: number, at: number): string => {
  const hex = (x: number) => (at + x).toString(16);
  return `${hex(0)} UCSR${n}A RXC${n} TXC${n} UDRE${n} FE${n} DOR${n} UPE${n} U2X${n} MPCM${n}
${hex(1)} UCSR${n}B RXCIE${n} TXCIE${n} UDRIE${n} RXEN${n} TXEN${n} UCSZ${n}2 RXB8${n} TXB8${n}
${hex(2)} UCSR${n}C UMSEL${n}1 UMSEL${n}0 UPM${n}1 UPM${n}0 USBS${n} UCSZ${n}1 UCSZ${n}0 UCPOL${n}
${hex(4)} UBRR${n}*
${hex(6)} UDR${n}`;
};
/** The flags or the masks of one timer: the same order everywhere. */
const marks = (at: string, name: string, n: number, [input, c]: readonly [boolean, boolean]): string => {
  const [i, o, t] = name === 'TIMSK' ? ['ICIE', 'OCIE', 'TOIE'] : ['ICF', 'OCF', 'TOV'];
  return `${at} ${name}${n} - - ${input ? i! + n : '-'} - ${c ? `${o}${n}C` : '-'} ${o}${n}B ${o}${n}A ${t}${n}`;
};

/** What the three larger chips have at the same places. */
const LARGE = `
3e GPIOR0
3f EECR - - EEPM1 EEPM0 EERIE EEMPE EEPE EERE
40 EEDR
41 EEAR*
43 GTCCR TSM - - - - - PSRASY PSRSYNC
44 TCCR0A COM0A1 COM0A0 COM0B1 COM0B0 - - WGM01 WGM00
45 TCCR0B FOC0A FOC0B - - WGM02 CS02 CS01 CS00
46 TCNT0
47 OCR0A
48 OCR0B
4a GPIOR1
4b GPIOR2
4c SPCR SPIE SPE DORD MSTR CPOL CPHA SPR1 SPR0
4d SPSR SPIF WCOL - - - - - SPI2X
4e SPDR
50 ACSR ACD ACBG ACO ACI ACIE ACIC ACIS1 ACIS0
53 SMCR - - - - SM2 SM1 SM0 SE
5d SP*
5f SREG I T H S V N Z C
60 WDTCSR WDIF WDIE WDP3 WDCE WDE WDP2 WDP1 WDP0
61 CLKPR CLKPCE - - - CLKPS3 CLKPS2 CLKPS1 CLKPS0
66 OSCCAL
6b PCMSK0 ${count('PCINT', 7, 0)}
78 ADC*
7a ADCSRA ADEN ADSC ADATE ADIF ADIE ADPS2 ADPS1 ADPS0
7f DIDR1 - - - - - - AIN1D AIN0D
b8 TWBR
b9 TWSR TWS7 TWS6 TWS5 TWS4 TWS3 - TWPS1 TWPS0
ba TWAR TWA6 TWA5 TWA4 TWA3 TWA2 TWA1 TWA0 TWGCE
bb TWDR
bc TWCR TWINT TWEA TWSTA TWSTO TWWC TWEN - TWIE
bd TWAMR TWAM6 TWAM5 TWAM4 TWAM3 TWAM2 TWAM1 TWAM0 -`;
const SECOND = `
b0 TCCR2A COM2A1 COM2A0 COM2B1 COM2B0 - - WGM21 WGM20
b1 TCCR2B FOC2A FOC2B - - WGM22 CS22 CS21 CS20
b2 TCNT2
b3 OCR2A
b4 OCR2B
b6 ASSR - EXCLK AS2 TCN2UB OCR2AUB OCR2BUB TCR2AUB TCR2BUB`;
const RESETS = '- - - - WDRF BORF EXTRF PORF';
const SPMCSR = '57 SPMCSR SPMIE RWWSB SIGRD RWWSRE BLBSET PGWRT PGERS SPMEN';
const list = (prefix: string, n: number, to = 0): string[] => Array.from({ length: n }, (_, i) => `${prefix}${i + to}`);
const single = (letter: string, n = 8): string[] => list(`P${letter}`, n);
const interrupts = (n: number, c: boolean): string[] => [`TIMER${n}_CAPT`, `TIMER${n}_COMPA`, `TIMER${n}_COMPB`, ...(c ? [`TIMER${n}_COMPC`] : []), `TIMER${n}_OVF`];

const UNO: ChipPlan = {
  id: 'atmega328p',
  title: 'ATmega328P',
  signature: [0x1e, 0x95, 0x0f],
  words: 16384,
  large: true,
  wide: false,
  ram: [0x100, 0x8ff],
  vector: 2,
  vectors: 26,
  eeprom: 1024,
  page: 128,
  boot: 512,
  bootMost: 4096,
  fuses: [0xff, 0xde, 0xfd, 0xcf],
  registers: read(`${port('B', 0x23)}\n${port('C', 0x26)}\n${port('D', 0x29)}
${marks('35', 'TIFR', 0, [false, false])}
${marks('36', 'TIFR', 1, [true, false])}
${marks('37', 'TIFR', 2, [false, false])}
3b PCIFR - - - - - PCIF2 PCIF1 PCIF0
3c EIFR - - - - - - INTF1 INTF0
3d EIMSK - - - - - - INT1 INT0
54 MCUSR ${RESETS}
55 MCUCR - BODS BODSE PUD - - IVSEL IVCE
${SPMCSR}
64 PRR PRTWI PRTIM2 PRTIM0 - PRTIM1 PRSPI PRUSART0 PRADC
68 PCICR - - - - - PCIE2 PCIE1 PCIE0
69 EICRA - - - - ISC11 ISC10 ISC01 ISC00
6c PCMSK1 - ${count('PCINT', 14, 8)}
6d PCMSK2 ${count('PCINT', 23, 16)}
${marks('6e', 'TIMSK', 0, [false, false])}
${marks('6f', 'TIMSK', 1, [true, false])}
${marks('70', 'TIMSK', 2, [false, false])}
7b ADCSRB - ACME - - - ADTS2 ADTS1 ADTS0
7c ADMUX REFS1 REFS0 ADLAR - MUX3 MUX2 MUX1 MUX0
7e DIDR0 - - ${count('ADC', 5, 0, 'D')}
${wide(1, 0x80, false)}${SECOND}
${usart(0, 0xc0)}${LARGE}`),
  names: ['RESET', 'INT0', 'INT1', 'PCINT0', 'PCINT1', 'PCINT2', 'WDT', 'TIMER2_COMPA', 'TIMER2_COMPB', 'TIMER2_OVF', ...interrupts(1, false), 'TIMER0_COMPA', 'TIMER0_COMPB', 'TIMER0_OVF', 'SPI_STC', 'USART_RX', 'USART_UDRE', 'USART_TX', 'ADC', 'EE_READY', 'ANALOG_COMP', 'TWI', 'SPM_READY'],
  pins: { OC0A: 'PD6', OC0B: 'PD5', OC1A: 'PB1', OC1B: 'PB2', OC2A: 'PB3', OC2B: 'PD3', ICP1: 'PB0', T0: 'PD4', T1: 'PD5', INT0: 'PD2', INT1: 'PD3', AIN0: 'PD6', AIN1: 'PD7', SS: 'PB2', MOSI: 'PB3', MISO: 'PB4', SCK: 'PB5', SDA: 'PC4', SCL: 'PC5', RXD0: 'PD0', TXD0: 'PD1', XCK0: 'PD4' },
  ports: { B: 0x3f, C: 0x3f, D: 0xff },
  groups: [single('B'), single('C', 7), single('D')],
  channels: [...single('C', 6), 'ADC6', 'ADC7', 'warmth', undefined, undefined, undefined, undefined, undefined, 'inside', 'ground'],
  references: ['pin', 'supply', undefined, 1.1],
};

/** Differences between two pins, in the order in which the larger chips number them. */
const pair = (plus: string, minus: string, gain: number): Channel => [plus, minus, gain];
const half = (a: readonly string[]): Channel[] => [
  ...[10, 200].flatMap((gain) => [pair(a[0]!, a[0]!, gain), pair(a[1]!, a[0]!, gain)]),
  ...[10, 200].flatMap((gain) => [pair(a[2]!, a[2]!, gain), pair(a[3]!, a[2]!, gain)]),
  ...a.map((pin) => pair(pin, a[1]!, 1)),
  ...a.slice(0, 6).map((pin) => pair(pin, a[2]!, 1)),
];

const MEGA: ChipPlan = {
  id: 'atmega2560',
  title: 'ATmega2560',
  signature: [0x1e, 0x98, 0x01],
  words: 131072,
  large: true,
  wide: true,
  ram: [0x200, 0x21ff],
  vector: 2,
  vectors: 57,
  eeprom: 4096,
  page: 256,
  boot: 8192,
  bootMost: 8192,
  fuses: [0xff, 0xd8, 0xfd, 0xcf],
  registers: read(`${['A', 'B', 'C', 'D', 'E', 'F', 'G'].map((l, i) => port(l, 0x20 + 3 * i)).join('\n')}
${marks('35', 'TIFR', 0, [false, false])}
${marks('36', 'TIFR', 1, [true, true])}
${marks('37', 'TIFR', 2, [false, false])}
${marks('38', 'TIFR', 3, [true, true])}
${marks('39', 'TIFR', 4, [true, true])}
${marks('3a', 'TIFR', 5, [true, true])}
3b PCIFR - - - - - PCIF2 PCIF1 PCIF0
3c EIFR ${count('INTF', 7, 0)}
3d EIMSK ${count('INT', 7, 0)}
51 OCDR
54 MCUSR - - - JTRF WDRF BORF EXTRF PORF
55 MCUCR JTD - - PUD - - IVSEL IVCE
${SPMCSR}
5b RAMPZ - - - - - - RAMPZ1 RAMPZ0
5c EIND - - - - - - - EIND0
64 PRR0 PRTWI PRTIM2 PRTIM0 - PRTIM1 PRSPI PRUSART0 PRADC
65 PRR1 - - PRTIM5 PRTIM4 PRTIM3 PRUSART3 PRUSART2 PRUSART1
68 PCICR - - - - - PCIE2 PCIE1 PCIE0
69 EICRA ISC31 ISC30 ISC21 ISC20 ISC11 ISC10 ISC01 ISC00
6a EICRB ISC71 ISC70 ISC61 ISC60 ISC51 ISC50 ISC41 ISC40
6c PCMSK1 ${count('PCINT', 15, 8)}
6d PCMSK2 ${count('PCINT', 23, 16)}
${marks('6e', 'TIMSK', 0, [false, false])}
${marks('6f', 'TIMSK', 1, [true, true])}
${marks('70', 'TIMSK', 2, [false, false])}
${marks('71', 'TIMSK', 3, [true, true])}
${marks('72', 'TIMSK', 4, [true, true])}
${marks('73', 'TIMSK', 5, [true, true])}
74 XMCRA SRE SRL2 SRL1 SRL0 SRW11 SRW10 SRW01 SRW00
75 XMCRB XMBK - - - - XMM2 XMM1 XMM0
7b ADCSRB - ACME - - MUX5 ADTS2 ADTS1 ADTS0
7c ADMUX REFS1 REFS0 ADLAR MUX4 MUX3 MUX2 MUX1 MUX0
7d DIDR2 ${count('ADC', 15, 8, 'D')}
7e DIDR0 ${count('ADC', 7, 0, 'D')}
${wide(1, 0x80, true)}\n${wide(3, 0x90, true)}\n${wide(4, 0xa0, true)}\n${wide(5, 0x120, true)}${SECOND}
${usart(0, 0xc0)}\n${usart(1, 0xc8)}\n${usart(2, 0xd0)}\n${usart(3, 0x130)}
${['H', 'J', 'K', 'L'].map((l, i) => port(l, 0x100 + 3 * i)).join('\n')}${LARGE}`),
  names: ['RESET', ...list('INT', 8), 'PCINT0', 'PCINT1', 'PCINT2', 'WDT', 'TIMER2_COMPA', 'TIMER2_COMPB', 'TIMER2_OVF', ...interrupts(1, true), 'TIMER0_COMPA', 'TIMER0_COMPB', 'TIMER0_OVF', 'SPI_STC', 'USART0_RX', 'USART0_UDRE', 'USART0_TX', 'ANALOG_COMP', 'ADC', 'EE_READY', ...interrupts(3, true), 'USART1_RX', 'USART1_UDRE', 'USART1_TX', 'TWI', 'SPM_READY', ...interrupts(4, true), ...interrupts(5, true), 'USART2_RX', 'USART2_UDRE', 'USART2_TX', 'USART3_RX', 'USART3_UDRE', 'USART3_TX'],
  pins: {
    OC0A: 'PB7', OC0B: 'PG5', OC1A: 'PB5', OC1B: 'PB6', OC1C: 'PB7', OC2A: 'PB4', OC2B: 'PH6', OC3A: 'PE3', OC3B: 'PE4', OC3C: 'PE5', OC4A: 'PH3', OC4B: 'PH4', OC4C: 'PH5', OC5A: 'PL3', OC5B: 'PL4', OC5C: 'PL5',
    ICP1: 'PD4', ICP3: 'PE7', ICP4: 'PL0', ICP5: 'PL1', T0: 'PD7', T1: 'PD6', T3: 'PE6', T4: 'PH7', T5: 'PL2',
    INT0: 'PD0', INT1: 'PD1', INT2: 'PD2', INT3: 'PD3', INT4: 'PE4', INT5: 'PE5', INT6: 'PE6', INT7: 'PE7', AIN0: 'PE2', AIN1: 'PE3',
    SS: 'PB0', SCK: 'PB1', MOSI: 'PB2', MISO: 'PB3', SCL: 'PD0', SDA: 'PD1', RXD0: 'PE0', TXD0: 'PE1', RXD1: 'PD2', TXD1: 'PD3', RXD2: 'PH0', TXD2: 'PH1', RXD3: 'PJ0', TXD3: 'PJ1', XCK0: 'PE2', XCK1: 'PD5', XCK2: 'PH2', XCK3: 'PJ2',
  },
  ports: { A: 0xff, B: 0xff, C: 0xff, D: 0xff, E: 0xff, F: 0xff, G: 0x3f, H: 0xff, J: 0xff, K: 0xff, L: 0xff },
  groups: [single('B'), ['PE0', ...single('J', 7)], single('K')],
  channels: [...single('F'), ...half(single('F')), 'inside', 'ground', ...single('K'), ...half(single('K'))],
  references: ['pin', 'supply', 1.1, 2.56],
};

const FAR = ['PD4', 'PD6', 'PD7', 'PB4', 'PB5', 'PB6'];
const LEONARDO: ChipPlan = {
  id: 'atmega32u4',
  title: 'ATmega32U4',
  signature: [0x1e, 0x95, 0x87],
  words: 16384,
  large: true,
  // It has no elpm, but the register for it: with 32 KB nothing is out of reach.
  wide: false,
  ram: [0x100, 0xaff],
  vector: 2,
  vectors: 43,
  eeprom: 1024,
  page: 128,
  boot: 4096,
  bootMost: 4096,
  fuses: [0xff, 0xd8, 0xcb, 0xef],
  registers: read(`${['B', 'C', 'D', 'E', 'F'].map((l, i) => port(l, 0x23 + 3 * i)).join('\n')}
${marks('35', 'TIFR', 0, [false, false])}
${marks('36', 'TIFR', 1, [true, true])}
${marks('38', 'TIFR', 3, [true, true])}
39 TIFR4 OCF4D OCF4A OCF4B - - TOV4 - -
3b PCIFR - - - - - - - PCIF0
3c EIFR - INTF6 - - INTF3 INTF2 INTF1 INTF0
3d EIMSK - INT6 - - INT3 INT2 INT1 INT0
49 PLLCSR - - - PINDIV - - PLLE PLOCK
51 OCDR
52 PLLFRQ PINMUX PLLUSB PLLTM1 PLLTM0 PDIV3 PDIV2 PDIV1 PDIV0
54 MCUSR - - USBRF JTRF WDRF BORF EXTRF PORF
55 MCUCR JTD - - PUD - - IVSEL IVCE
${SPMCSR}
5b RAMPZ
5c EIND
64 PRR0 PRTWI - PRTIM0 - PRTIM1 PRSPI - PRADC
65 PRR1 PRUSB - - PRTIM4 PRTIM3 - - PRUSART1
67 RCCTRL - - - - - - - RCFREQ
68 PCICR - - - - - - - PCIE0
69 EICRA ISC31 ISC30 ISC21 ISC20 ISC11 ISC10 ISC01 ISC00
6a EICRB - - ISC61 ISC60 - - - -
${marks('6e', 'TIMSK', 0, [false, false])}
${marks('6f', 'TIMSK', 1, [true, true])}
${marks('71', 'TIMSK', 3, [true, true])}
72 TIMSK4 OCIE4D OCIE4A OCIE4B - - TOIE4 - -
7b ADCSRB ADHSM ACME MUX5 - ADTS3 ADTS2 ADTS1 ADTS0
7c ADMUX REFS1 REFS0 ADLAR MUX4 MUX3 MUX2 MUX1 MUX0
7d DIDR2 - - ${count('ADC', 13, 8, 'D')}
7e DIDR0 ADC7D ADC6D ADC5D ADC4D - - ADC1D ADC0D
${wide(1, 0x80, true)}\n${wide(3, 0x90, true)}
be TCNT4
bf TC4H - - - - - TC410 TC49 TC48
c0 TCCR4A COM4A1 COM4A0 COM4B1 COM4B0 FOC4A FOC4B PWM4A PWM4B
c1 TCCR4B PWM4X PSR4 DTPS41 DTPS40 CS43 CS42 CS41 CS40
c2 TCCR4C COM4A1S COM4A0S COM4B1S COM4B0S COM4D1 COM4D0 FOC4D PWM4D
c3 TCCR4D FPIE4 FPEN4 FPNC4 FPES4 FPAC4 FPF4 WGM41 WGM40
c4 TCCR4E TLOCK4 ENHC4 OC4OE5 OC4OE4 OC4OE3 OC4OE2 OC4OE1 OC4OE0
c5 CLKSEL0 RCSUT1 RCSUT0 EXSUT1 EXSUT0 RCE EXTE - CLKS
c6 CLKSEL1 RCCKSEL3 RCCKSEL2 RCCKSEL1 RCCKSEL0 EXCKSEL3 EXCKSEL2 EXCKSEL1 EXCKSEL0
c7 CLKSTA - - - - - - RCON EXTON
${usart(1, 0xc8)}
cb UCSR1D - - - - - - CTSEN RTSEN
cf OCR4A
d0 OCR4B
d1 OCR4C
d2 OCR4D
d4 DT4 DT4H3 DT4H2 DT4H1 DT4H0 DT4L3 DT4L2 DT4L1 DT4L0
d7 UHWCON - - - - - - - UVREGE
d8 USBCON USBE - FRZCLK OTGPADE - - - VBUSTE
d9 USBSTA - - - - SPEED - ID VBUS
da USBINT - - - - - - - VBUSTI
e0 UDCON - - - - RSTCPU LSM RMWKUP DETACH
e1 UDINT - UPRSMI EORSMI WAKEUPI EORSTI SOFI MSOFI SUSPI
e2 UDIEN - UPRSME EORSME WAKEUPE EORSTE SOFE MSOFE SUSPE
e3 UDADDR ADDEN UADD6 UADD5 UADD4 UADD3 UADD2 UADD1 UADD0
e4 UDFNUM*
e6 UDMFN - - - FNCERR - - - -
e8 UEINTX FIFOCON NAKINI RWAL NAKOUTI RXSTPI RXOUTI STALLEDI TXINI
e9 UENUM
ea UERST - EPRST6 EPRST5 EPRST4 EPRST3 EPRST2 EPRST1 EPRST0
eb UECONX - - STALLRQ STALLRQC RSTDT - - EPEN
ec UECFG0X EPTYPE1 EPTYPE0 - - - - - EPDIR
ed UECFG1X - EPSIZE2 EPSIZE1 EPSIZE0 EPBK1 EPBK0 ALLOC -
ee UESTA0X CFGOK OVERFI UNDERFI - DTSEQ1 DTSEQ0 NBUSYBK1 NBUSYBK0
ef UESTA1X - - - - - CTRLDIR CURRBK1 CURRBK0
f0 UEIENX FLERRE NAKINE - NAKOUTE RXSTPE RXOUTE STALLEDE TXINE
f1 UEDATX
f2 UEBCLX
f3 UEBCHX
f4 UEINT - EPINT6 EPINT5 EPINT4 EPINT3 EPINT2 EPINT1 EPINT0${LARGE}`),
  names: ['RESET', 'INT0', 'INT1', 'INT2', 'INT3', '', '', 'INT6', '', 'PCINT0', 'USB_GEN', 'USB_COM', 'WDT', '', '', '', ...interrupts(1, true), 'TIMER0_COMPA', 'TIMER0_COMPB', 'TIMER0_OVF', 'SPI_STC', 'USART1_RX', 'USART1_UDRE', 'USART1_TX', 'ANALOG_COMP', 'ADC', 'EE_READY', ...interrupts(3, true), 'TWI', 'SPM_READY', 'TIMER4_COMPA', 'TIMER4_COMPB', 'TIMER4_COMPD', 'TIMER4_OVF', 'TIMER4_FPF'],
  pins: {
    OC0A: 'PB7', OC0B: 'PD0', OC1A: 'PB5', OC1B: 'PB6', OC1C: 'PB7', OC3A: 'PC6', OC4A: 'PC7', NOC4A: 'PC6', OC4B: 'PB6', NOC4B: 'PB5', OC4D: 'PD7', NOC4D: 'PD6', ICP1: 'PD4', ICP3: 'PC7', T0: 'PD7', T1: 'PD6',
    INT0: 'PD0', INT1: 'PD1', INT2: 'PD2', INT3: 'PD3', INT6: 'PE6', AIN0: 'PE6', SS: 'PB0', SCK: 'PB1', MOSI: 'PB2', MISO: 'PB3', SCL: 'PD0', SDA: 'PD1', RXD1: 'PD2', TXD1: 'PD3', XCK1: 'PD5',
  },
  ports: { B: 0xff, C: 0xc0, D: 0xff, E: 0x44, F: 0xf3 },
  groups: [single('B')],
  channels: (() => {
    const [no, f] = [undefined, (n: number) => `PF${n}`];
    const four = (minus: number, gain: number) => [4, 5, 6, 7].map((n) => pair(f(n), f(minus), gain));
    return [f(0), f(1), no, no, f(4), f(5), f(6), f(7), no, pair(f(1), f(0), 10), no, pair(f(1), f(0), 200), no, no, no, no, pair(f(0), f(1), 1), no, no, no, ...four(1, 1), no, no, no, no, no, no, 'inside', 'ground', ...FAR, pair(f(1), f(0), 40), 'warmth', ...four(0, 10), ...four(1, 10), ...four(0, 40), ...four(1, 40), ...four(0, 200), ...four(1, 200)];
  })(),
  references: ['pin', 'supply', undefined, 2.56],
};

const TINY: ChipPlan = {
  id: 'attiny85',
  title: 'ATtiny85',
  signature: [0x1e, 0x93, 0x0b],
  words: 4096,
  large: false,
  wide: false,
  ram: [0x60, 0x25f],
  vector: 1,
  vectors: 15,
  eeprom: 512,
  page: 64,
  boot: 0,
  bootMost: 0,
  fuses: [0xe1, 0xdd, 0xfe, 0xff],
  registers: read(`
23 ADCSRB BIN ACME IPR - - ADTS2 ADTS1 ADTS0
24 ADC*
26 ADCSRA ADEN ADSC ADATE ADIF ADIE ADPS2 ADPS1 ADPS0
27 ADMUX REFS1 REFS0 ADLAR REFS2 MUX3 MUX2 MUX1 MUX0
28 ACSR ACD ACBG ACO ACI ACIE - ACIS1 ACIS0
2d USICR USISIE USIOIE USIWM1 USIWM0 USICS1 USICS0 USICLK USITC
2e USISR USISIF USIOIF USIPF USIDC USICNT3 USICNT2 USICNT1 USICNT0
2f USIDR
30 USIBR
31 GPIOR0
32 GPIOR1
33 GPIOR2
34 DIDR0 - - ADC0D ADC2D ADC3D ADC1D AIN1D AIN0D
35 PCMSK - - ${count('PCINT', 5, 0)}
${port('B', 0x36)}
3c EECR - - EEPM1 EEPM0 EERIE EEMPE EEPE EERE
3d EEDR
3e EEAR*
40 PRR - - - - PRTIM1 PRTIM0 PRUSI PRADC
41 WDTCR WDIF WDIE WDP3 WDCE WDE WDP2 WDP1 WDP0
42 DWDR
43 DTPS1 - - - - - - DTPS11 DTPS10
44 DT1B DT1BH3 DT1BH2 DT1BH1 DT1BH0 DT1BL3 DT1BL2 DT1BL1 DT1BL0
45 DT1A DT1AH3 DT1AH2 DT1AH1 DT1AH0 DT1AL3 DT1AL2 DT1AL1 DT1AL0
46 CLKPR CLKPCE - - - CLKPS3 CLKPS2 CLKPS1 CLKPS0
47 PLLCSR LSM - - - - PCKE PLLE PLOCK
48 OCR0B
49 OCR0A
4a TCCR0A COM0A1 COM0A0 COM0B1 COM0B0 - - WGM01 WGM00
4b OCR1B
4c GTCCR TSM PWM1B COM1B1 COM1B0 FOC1B FOC1A PSR1 PSR0
4d OCR1C
4e OCR1A
4f TCNT1
50 TCCR1 CTC1 PWM1A COM1A1 COM1A0 CS13 CS12 CS11 CS10
51 OSCCAL
52 TCNT0
53 TCCR0B FOC0A FOC0B - - WGM02 CS02 CS01 CS00
54 MCUSR ${RESETS}
55 MCUCR BODS PUD SE SM1 SM0 BODSE ISC01 ISC00
57 SPMCSR - - RSIG CTPB RFLB PGWRT PGERS SPMEN
58 TIFR - OCF1A OCF1B OCF0A OCF0B TOV1 TOV0 -
59 TIMSK - OCIE1A OCIE1B OCIE0A OCIE0B TOIE1 TOIE0 -
5a GIFR - INTF0 PCIF - - - - -
5b GIMSK - INT0 PCIE - - - - -
5d SP*
5f SREG I T H S V N Z C`),
  names: ['RESET', 'INT0', 'PCINT0', 'TIMER1_COMPA', 'TIMER1_OVF', 'TIMER0_OVF', 'EE_RDY', 'ANA_COMP', 'ADC', 'TIMER1_COMPB', 'TIMER0_COMPA', 'TIMER0_COMPB', 'WDT', 'USI_START', 'USI_OVF'],
  pins: { OC0A: 'PB0', OC0B: 'PB1', OC1A: 'PB1', NOC1A: 'PB0', OC1B: 'PB4', NOC1B: 'PB3', T0: 'PB2', INT0: 'PB2', AIN0: 'PB0', AIN1: 'PB1', SDA: 'PB0', SCL: 'PB2', MOSI: 'PB0', MISO: 'PB1', SCK: 'PB2' },
  ports: { B: 0x3f },
  groups: [single('B', 6)],
  channels: (() => {
    const [a0, a1, a2, a3] = ['PB5', 'PB2', 'PB4', 'PB3'];
    const two = (plus: string, minus: string) => [pair(plus, minus, 1), pair(plus, minus, 20)];
    return [a0, a1, a2, a3, ...two(a2, a2), ...two(a2, a3), ...two(a0, a0), ...two(a0, a1), 'inside', 'ground', undefined, 'warmth'];
  })(),
  references: ['supply', 'pin', 1.1, undefined, 'supply', 'pin', 2.56, 2.56],
};

export const CHIPS: Readonly<Record<ChipPlan['id'], ChipPlan>> = { atmega328p: UNO, atmega2560: MEGA, atmega32u4: LEONARDO, attiny85: TINY };
/** The plan of a chip by its name, if this package knows it. */
export const planOf = (name: string): ChipPlan | undefined => (Object.hasOwn(CHIPS, name) ? CHIPS[name as ChipPlan['id']] : undefined);

/** A pin as a number: 8 for each letter from A on, and the bit. Pins that only the converter has lie above them. */
export const ANALOG = 200;
export const pinOf = (name: string): number => (name.startsWith('ADC') ? ANALOG + Number(name.slice(3)) : (name.charCodeAt(1) - 65) * 8 + Number(name[2]));
export const pinName = (n: number): string => (n >= ANALOG ? `ADC${n - ANALOG}` : `P${String.fromCharCode(65 + (n >> 3))}${n & 7}`);

/** Addresses of the registers by their names. */
export const addresses = (plan: ChipPlan): Map<string, number> => new Map(plan.registers.map((r) => [r.name, r.at]));
