/** What the small chips by Microchip have inside, as their data sheets list it. Pins carry the numbers that the Arduino core gives them. */

type Pins = readonly (number | undefined)[];

export interface TimerPlan {
  n: number;
  /** `byte` and `word`: timers with 8 and with 16 bits. `small`: the second timer of an ATtiny85, which has registers of its own kind. */
  kind: 'byte' | 'word' | 'small';
  /** Pins on its outputs A, B and C. */
  outs: Pins;
  /** What the clock is divided by, for each value of the bits CS. The missing ones count pulses on a pin. */
  steps: Pins;
  /** Places of its bits in TIMSK and TIFR: overflow, A, B and C. */
  bits: readonly number[];
}

export interface Plan {
  ports: Readonly<Record<string, Pins>>;
  timers: readonly TimerPlan[];
  /** Pins of INT0, INT1 and so on. */
  outside: Readonly<Record<number, number>>;
  /** Pins that share an interrupt, from bit 0 of their mask on. */
  groups: readonly Pins[];
  /** What the converter measures on a channel. `inside`: 1.1 V that the chip makes itself. */
  channel: (n: number) => number | 'inside' | 'ground' | 'warmth' | undefined;
  /** Volts to measure against, by the bits REFS. */
  against: readonly ('pin' | 'supply' | number | undefined)[];
  /** How the interrupts of each serial line begin. */
  lines: Readonly<Record<number, string>>;
  /** Pins of the comparator. */
  compare?: readonly [plus: number, minus: number];
  /** Millions of steps in a second. */
  megahertz: number;
  /** Registers with the names of their bits, the highest one first. */
  registers: string;
  /** What the Arduino core writes into them before setup(). */
  start: Readonly<Record<string, number>>;
}

const STEPS = [0, 1, 8, 64, 256, 1024, undefined, undefined];
const SLOW = [0, 1, 8, 32, 64, 128, 256, 1024];
const BITS = [0, 1, 2, 3];
const byte = (n: number, outs: Pins, steps: Pins = STEPS): TimerPlan => ({ n, kind: 'byte', outs, steps, bits: BITS });
const word = (n: number, outs: Pins): TimerPlan => ({ n, kind: 'word', outs, steps: STEPS, bits: BITS });
/** Names that count down: PCINT7 to PCINT0. */
const down = (name: string, from: number, to: number, end = ''): string => Array.from({ length: from - to + 1 }, (_, i) => `${name}${from - i}${end}`).join(' ');

/** What the three larger ones have in common. */
const LARGE = `
SREG
MCUSR - - - - WDRF BORF EXTRF PORF
SMCR - - - - SM2 SM1 SM0 SE
WDTCSR WDIF WDIE WDP3 WDCE WDE WDP2 WDP1 WDP0
CLKPR CLKPCE - - - CLKPS3 CLKPS2 CLKPS1 CLKPS0
GPIOR0
GPIOR1
GPIOR2
ACSR ACD ACBG ACO ACI ACIE ACIC ACIS1 ACIS0
SPCR SPIE SPE DORD MSTR CPOL CPHA SPR1 SPR0
SPSR SPIF WCOL - - - - - SPI2X
SPDR
TWBR
TWSR TWS7 TWS6 TWS5 TWS4 TWS3 - TWPS1 TWPS0
TWAR TWA6 TWA5 TWA4 TWA3 TWA2 TWA1 TWA0 TWGCE
TWDR
TWCR TWINT TWEA TWSTA TWSTO TWWC TWEN - TWIE
ADCSRA ADEN ADSC ADATE ADIF ADIE ADPS2 ADPS1 ADPS0
GTCCR TSM - - - - - PSRASY PSRSYNC
PCMSK0 ${down('PCINT', 7, 0)}
DIDR1 - - - - - - AIN1D AIN0D`;

const START = { TCCR0A: 3, TCCR0B: 3, TIMSK0: 1, TCCR1A: 1, TCCR1B: 3, ADCSRA: 0x87 };

const UNO: Plan = {
  ports: { B: [8, 9, 10, 11, 12, 13], C: [14, 15, 16, 17, 18, 19], D: [0, 1, 2, 3, 4, 5, 6, 7] },
  timers: [byte(0, [6, 5]), word(1, [9, 10]), byte(2, [11, 3], SLOW)],
  outside: { 0: 2, 1: 3 },
  groups: [[8, 9, 10, 11, 12, 13], [14, 15, 16, 17, 18, 19], [0, 1, 2, 3, 4, 5, 6, 7]],
  channel: (n) => (n < 8 ? 14 + n : n === 8 ? 'warmth' : n === 14 ? 'inside' : n === 15 ? 'ground' : undefined),
  against: ['pin', 'supply', undefined, 1.1],
  lines: { 0: 'USART' },
  compare: [6, 7],
  megahertz: 16,
  registers: `${LARGE}
MCUCR - BODS BODSE PUD - - IVSEL IVCE
EICRA - - - - ISC11 ISC10 ISC01 ISC00
EIMSK - - - - - - INT1 INT0
EIFR - - - - - - INTF1 INTF0
PCICR - - - - - PCIE2 PCIE1 PCIE0
PCIFR - - - - - PCIF2 PCIF1 PCIF0
DIDR0 - - ${down('ADC', 5, 0, 'D')}
PCMSK1 - ${down('PCINT', 14, 8)}
PCMSK2 ${down('PCINT', 23, 16)}
ADMUX REFS1 REFS0 ADLAR - MUX3 MUX2 MUX1 MUX0
ADCSRB - ACME - - - ADTS2 ADTS1 ADTS0
ASSR - EXCLK AS2 TCN2UB OCR2AUB OCR2BUB TCR2AUB TCR2BUB
PRR PRTWI PRTIM2 PRTIM0 - PRTIM1 PRSPI PRUSART0 PRADC`,
  start: { ...START, TCCR2A: 1, TCCR2B: 4 },
};

const MEGA: Plan = {
  ports: {
    A: [22, 23, 24, 25, 26, 27, 28, 29],
    B: [53, 52, 51, 50, 10, 11, 12, 13],
    C: [37, 36, 35, 34, 33, 32, 31, 30],
    D: [21, 20, 19, 18, undefined, undefined, undefined, 38],
    E: [0, 1, undefined, 5, 2, 3],
    F: [54, 55, 56, 57, 58, 59, 60, 61],
    G: [41, 40, 39, undefined, undefined, 4],
    H: [17, 16, undefined, 6, 7, 8, 9],
    J: [15, 14],
    K: [62, 63, 64, 65, 66, 67, 68, 69],
    L: [49, 48, 47, 46, 45, 44, 43, 42],
  },
  timers: [byte(0, [13, 4]), word(1, [11, 12, 13]), byte(2, [10, 9], SLOW), word(3, [5, 2, 3]), word(4, [6, 7, 8]), word(5, [46, 45, 44])],
  outside: { 0: 21, 1: 20, 2: 19, 3: 18, 4: 2, 5: 3 },
  groups: [[53, 52, 51, 50, 10, 11, 12, 13], [0, 15, 14], [62, 63, 64, 65, 66, 67, 68, 69]],
  channel: (n) => (n < 8 ? 54 + n : n === 30 ? 'inside' : n === 31 ? 'ground' : n >= 32 && n < 40 ? 30 + n : undefined),
  against: ['pin', 'supply', 1.1, 2.56],
  lines: { 0: 'USART0', 1: 'USART1', 2: 'USART2', 3: 'USART3' },
  megahertz: 16,
  registers: `${LARGE}
MCUCR JTD - - PUD - - IVSEL IVCE
EICRA ISC31 ISC30 ISC21 ISC20 ISC11 ISC10 ISC01 ISC00
EICRB ISC71 ISC70 ISC61 ISC60 ISC51 ISC50 ISC41 ISC40
EIMSK ${down('INT', 7, 0)}
EIFR ${down('INTF', 7, 0)}
PCICR - - - - - PCIE2 PCIE1 PCIE0
PCIFR - - - - - PCIF2 PCIF1 PCIF0
DIDR0 ${down('ADC', 7, 0, 'D')}
PCMSK1 ${down('PCINT', 15, 8)}
PCMSK2 ${down('PCINT', 23, 16)}
ADMUX REFS1 REFS0 ADLAR MUX4 MUX3 MUX2 MUX1 MUX0
ADCSRB - ACME - - MUX5 ADTS2 ADTS1 ADTS0
DIDR2 ${down('ADC', 15, 8, 'D')}
ASSR - EXCLK AS2 TCN2UB OCR2AUB OCR2BUB TCR2AUB TCR2BUB
PRR0 PRTWI PRTIM2 PRTIM0 - PRTIM1 PRSPI PRUSART0 PRADC
PRR1 - - PRTIM5 PRTIM4 PRTIM3 PRUSART3 PRUSART2 PRUSART1`,
  start: { ...START, TCCR2A: 1, TCCR2B: 4, TCCR3A: 1, TCCR3B: 3, TCCR4A: 1, TCCR4B: 3, TCCR5A: 1, TCCR5B: 3 },
};

const LEONARDO: Plan = {
  ports: {
    B: [17, 15, 16, 14, 8, 9, 10, 11],
    C: [undefined, undefined, undefined, undefined, undefined, undefined, 5, 13],
    D: [3, 2, 0, 1, 4, 30, 12, 6],
    E: [undefined, undefined, undefined, undefined, undefined, undefined, 7],
    F: [23, 22, undefined, undefined, 21, 20, 19, 18],
  },
  timers: [byte(0, [11, 3]), word(1, [9, 10, 11]), word(3, [5, undefined, undefined])],
  outside: { 0: 3, 1: 2, 2: 0, 3: 1, 6: 7 },
  groups: [[17, 15, 16, 14, 8, 9, 10, 11]],
  channel: (n) => (n < 8 ? [23, 22, undefined, undefined, 21, 20, 19, 18][n] : n === 30 ? 'inside' : n === 31 ? 'ground' : n === 39 ? 'warmth' : [4, 12, 6, 8, 9, 10][n - 32]),
  against: ['pin', 'supply', undefined, 2.56],
  lines: { 1: 'USART1' },
  megahertz: 16,
  registers: `${LARGE}
MCUCR JTD - - PUD - - IVSEL IVCE
EICRA ISC31 ISC30 ISC21 ISC20 ISC11 ISC10 ISC01 ISC00
EICRB - - ISC61 ISC60 - - - -
EIMSK - INT6 - - INT3 INT2 INT1 INT0
EIFR - INTF6 - - INTF3 INTF2 INTF1 INTF0
PCICR - - - - - - - PCIE0
PCIFR - - - - - - - PCIF0
DIDR0 ADC7D ADC6D ADC5D ADC4D - - ADC1D ADC0D
ADMUX REFS1 REFS0 ADLAR MUX4 MUX3 MUX2 MUX1 MUX0
ADCSRB ADHSM ACME MUX5 - ADTS3 ADTS2 ADTS1 ADTS0
DIDR2 - - ${down('ADC', 13, 8, 'D')}
PRR0 PRTWI - PRTIM0 - PRTIM1 PRSPI - PRADC
PRR1 PRUSB - - PRTIM4 PRTIM3 - - PRUSART1`,
  start: { ...START, TCCR3A: 1, TCCR3B: 3 },
};

const TINY: Plan = {
  ports: { B: [0, 1, 2, 3, 4, 5] },
  timers: [
    { n: 0, kind: 'byte', outs: [0, 1], steps: STEPS, bits: [1, 4, 3] },
    { n: 1, kind: 'small', outs: [1, 4], steps: [0, ...Array.from({ length: 15 }, (_, i) => 2 ** i)], bits: [2, 6, 5] },
  ],
  outside: { 0: 2 },
  groups: [[0, 1, 2, 3, 4, 5]],
  channel: (n) => (n < 4 ? [5, 2, 4, 3][n] : n === 12 ? 'inside' : n === 13 ? 'ground' : n === 15 ? 'warmth' : undefined),
  against: ['supply', 'pin', 1.1, undefined, 'supply', 'pin', 2.56, 2.56],
  lines: {},
  megahertz: 16.5,
  registers: `
SREG
MCUCR BODS PUD SE SM1 SM0 BODSE ISC01 ISC00
MCUSR - - - - WDRF BORF EXTRF PORF
WDTCR WDIF WDIE WDP3 WDCE WDE WDP2 WDP1 WDP0
CLKPR CLKPCE - - - CLKPS3 CLKPS2 CLKPS1 CLKPS0
GPIOR0
GPIOR1
GPIOR2
OSCCAL
ACSR ACD ACBG ACO ACI ACIE - ACIS1 ACIS0
GIMSK - INT0 PCIE - - - - -
GIFR - INTF0 PCIF - - - - -
PCMSK - - ${down('PCINT', 5, 0)}
TIMSK - OCIE1A OCIE1B OCIE0A OCIE0B TOIE1 TOIE0 -
TIFR - OCF1A OCF1B OCF0A OCF0B TOV1 TOV0 -
TCCR1 CTC1 PWM1A COM1A1 COM1A0 CS13 CS12 CS11 CS10
GTCCR TSM PWM1B COM1B1 COM1B0 FOC1B FOC1A PSR1 PSR0
TCNT1
OCR1A
OCR1B
OCR1C
ADMUX REFS1 REFS0 ADLAR REFS2 MUX3 MUX2 MUX1 MUX0
ADCSRA ADEN ADSC ADATE ADIF ADIE ADPS2 ADPS1 ADPS0
ADCSRB BIN ACME IPR - - ADTS2 ADTS1 ADTS0
DIDR0 - - ADC0D ADC2D ADC3D ADC1D AIN1D AIN0D
PRR - - - - PRTIM1 PRTIM0 PRUSI PRADC`,
  start: { TCCR0A: 3, TCCR0B: 3, TIMSK: 2, OCR1C: 255, ADCSRA: 0x87 },
};

export const PLANS: Readonly<Record<string, Plan>> = { atmega328p: UNO, atmega2560: MEGA, atmega32u4: LEONARDO, attiny85: TINY };

/** Every register with its type, and the places of all bits that have a name. */
export function namesOf(plan: Plan): { types: Record<string, string>; bits: Record<string, number> } {
  const types: Record<string, string> = {};
  const bits: Record<string, number> = {};
  const add = (name: string, ...of: string[]) => {
    types[name] = 'uint8_t';
    of.forEach((bit, i) => bit === '-' || (bits[bit] = of.length - 1 - i));
  };
  const wide = (name: string) => {
    types[name] = 'uint16_t';
    add(`${name}H`);
    add(`${name}L`);
  };
  for (const letter of Object.keys(plan.ports))
    for (const [register, bit] of [['PIN', 'PIN'], ['DDR', 'DD'], ['PORT', 'PORT']] as const) {
      add(register + letter);
      for (let i = 0; i < 8; i++) bits[`${bit}${letter}${i}`] = bits[`P${letter}${i}`] = i;
    }
  for (const { n, kind } of plan.timers) {
    if (kind === 'small') continue;
    const [more, name] = [kind === 'word', kind === 'word' ? wide : add];
    add(`TCCR${n}A`, `COM${n}A1`, `COM${n}A0`, `COM${n}B1`, `COM${n}B0`, more ? `COM${n}C1` : '-', more ? `COM${n}C0` : '-', `WGM${n}1`, `WGM${n}0`);
    add(`TCCR${n}B`, more ? `ICNC${n}` : `FOC${n}A`, more ? `ICES${n}` : `FOC${n}B`, '-', more ? `WGM${n}3` : '-', `WGM${n}2`, `CS${n}2`, `CS${n}1`, `CS${n}0`);
    if (more) add(`TCCR${n}C`, `FOC${n}A`, `FOC${n}B`, `FOC${n}C`, '-', '-', '-', '-', '-');
    for (const register of [`TCNT${n}`, `OCR${n}A`, `OCR${n}B`, ...(more ? [`OCR${n}C`, `ICR${n}`] : [])]) name(register);
    if ('TIMSK0' in plan.start) {
      add(`TIMSK${n}`, '-', '-', `ICIE${n}`, '-', `OCIE${n}C`, `OCIE${n}B`, `OCIE${n}A`, `TOIE${n}`);
      add(`TIFR${n}`, '-', '-', `ICF${n}`, '-', `OCF${n}C`, `OCF${n}B`, `OCF${n}A`, `TOV${n}`);
    }
  }
  for (const n of Object.keys(plan.lines)) {
    add(`UDR${n}`);
    wide(`UBRR${n}`);
    add(`UCSR${n}A`, `RXC${n}`, `TXC${n}`, `UDRE${n}`, `FE${n}`, `DOR${n}`, `UPE${n}`, `U2X${n}`, `MPCM${n}`);
    add(`UCSR${n}B`, `RXCIE${n}`, `TXCIE${n}`, `UDRIE${n}`, `RXEN${n}`, `TXEN${n}`, `UCSZ${n}2`, `RXB8${n}`, `TXB8${n}`);
    add(`UCSR${n}C`, `UMSEL${n}1`, `UMSEL${n}0`, `UPM${n}1`, `UPM${n}0`, `USBS${n}`, `UCSZ${n}1`, `UCSZ${n}0`, `UCPOL${n}`);
  }
  for (const line of plan.registers.trim().split('\n')) add(...(line.trim().split(' ') as [string, ...string[]]));
  wide('ADC');
  wide('EEAR');
  add('EEDR');
  add('EECR', '-', '-', 'EEPM1', 'EEPM0', 'EERIE', 'EEMPE', 'EEPE', 'EERE');
  types['ADCW'] = 'uint16_t';
  return { types, bits };
}
