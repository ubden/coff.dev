import type { Machine } from '../machine.ts';
import { Link, pairOf } from './measure-link.ts';
import { outputs, shift, type Spi } from './spi.ts';
import type { TwoWire } from './wire.ts';

/** Four wires instead of two: the pins that a program names. */
export interface Four {
  spi?: Spi;
  select: number;
  pins?: { clock: number; out: number; in: number };
}

/** What the first byte of a message has to have so that the chip goes on to the next place by itself. */
interface Goes {
  wire?: number;
  spi?: number;
}

/** The way of a library to a chip that understands I2C and SPI. */
export class Way extends Link {
  four: Four | undefined;
  private readonly goes: Goes;
  private readonly begins: string;
  constructor(address: number, { first = 'begin', nobody = 0, four, wire, goes = {} }: { first?: string; nobody?: number; four?: Four | undefined; wire?: TwoWire | undefined; goes?: Goes } = {}) {
    super(address, first, nobody, wire);
    this.begins = first;
    this.four = four;
    this.goes = goes;
  }

  override begin(m: Machine, address: number, wire?: TwoWire): boolean {
    const { four } = this;
    if (!four) return super.begin(m, address, wire);
    this.begun = true;
    if (four.spi && !four.spi.of(m).begun) four.spi.begin(m);
    outputs(m, four.select, four.pins?.clock, four.pins?.out);
    return true;
  }

  private swap(m: Machine, { spi, select, pins }: Four, bytes: number[]): number[] {
    if (!this.begun) {
      m.world.note(`${this.begins} spi`, `Sensör okunamıyor, çünkü setup içinde ….${this.begins}() yok.`, `The sensor cannot be read because ….${this.begins}() is missing in setup.`);
      return bytes.map(() => 0);
    }
    return pins ? shift(m, { clock: pins.clock, out: pins.out, in: pins.in, select }, bytes, 250_000) : spi!.swap(m, bytes, select);
  }

  override write(m: Machine, at: number, ...bytes: number[]): number {
    const more = bytes.length > 1;
    if (!this.four) return super.write(m, at | (more ? (this.goes.wire ?? 0) : 0), ...bytes);
    this.swap(m, this.four, [at | (more ? (this.goes.spi ?? 0) : 0), ...bytes]);
    return 0;
  }

  override read(m: Machine, at: number, count: number): number[] {
    const more = count > 1;
    if (!this.four) return super.read(m, at | (more ? (this.goes.wire ?? 0) : 0), count);
    return this.swap(m, this.four, [at | 0x80 | (more ? (this.goes.spi ?? 0) : 0), ...new Array<number>(count).fill(0)]).slice(1);
  }

  /** What the chip says about itself is not what the library expects. Tells the person which one it is, if that is known. */
  stranger(m: Machine, title: string): void {
    const name = whoIs((at) => this.byte(m, at));
    if (!name) return;
    const [tr, en] = HINTS[`${title} ${name}`] ?? ['Kütüphaneyi bu çipe göre seç.', 'Choose the library for this chip.'];
    m.world.note(`motion kind ${title}`, `Modülün üstündeki çip ${name}, kütüphane ise ${title} arıyor. ${tr}`, `The chip on the module is ${name}, but the library looks for ${title}. ${en}`);
  }
}

const HINTS: Record<string, readonly [tr: string, en: string]> = {
  'LSM6DS3TR-C LSM6DSOX': ['Adafruit_LSM6DSOX.h kütüphanesini kullan.', 'Use the library Adafruit_LSM6DSOX.h.'],
  'LSM6DS3TR-C LSM6DS3': ['Adafruit_LSM6DS3.h kütüphanesini kullan. TR-C yazmayan LSM6DS3 daha eski bir çiptir.', 'Use the library Adafruit_LSM6DS3.h. The LSM6DS3 without TR-C is an older chip.'],
  'LSM6DSOX LSM6DS3TR-C': ['Adafruit_LSM6DS3TRC.h kütüphanesini kullan.', 'Use the library Adafruit_LSM6DS3TRC.h.'],
  'LSM6DS3 LSM6DSOX': ['Bu çip için LSM6DSO kütüphanesi gerekir, örneğin Adafruit_LSM6DSOX.h.', 'This chip needs a library for the LSM6DSO, for example Adafruit_LSM6DSOX.h.'],
  'MPU-9250 MPU-6500': ['MPU-6500 ivmeyi ve dönmeyi ölçer, içinde pusula yoktur.', 'The MPU-6500 measures acceleration and turning, it has no compass inside.'],
};

/** Places where chips of this kind keep their name, and the names. */
const NAMES: readonly [at: number, names: Record<number, string>][] = [
  [0x75, { 0x68: 'MPU-6050', 0x70: 'MPU-6500', 0x71: 'MPU-9250', 0x73: 'MPU-9255' }],
  [0x0f, { 0x33: 'LIS3DH', 0x69: 'LSM6DS3', 0x6a: 'LSM6DS3TR-C', 0x6c: 'LSM6DSOX' }],
  [0x00, { 0xe5: 'ADXL345', 0xd1: 'BMI160', 0xa0: 'BNO055' }],
];
const whoIs = (read: (at: number) => number): string | undefined => {
  for (const [at, names] of NAMES) {
    const name = names[read(at)];
    if (name) return name;
  }
  return undefined;
};

/** The way to a chip whose places have two bytes. */
export class Wide extends Link {
  answer = 0;

  override write(m: Machine, at: number, ...bytes: number[]): number {
    return (this.answer = super.write(m, at >> 8, at & 255, ...bytes));
  }
  override read(m: Machine, at: number, count: number): number[] {
    const bytes = this.write(m, at) ? [] : this.wires(m).ask(m, this.address, count);
    this.lost = bytes.length < count;
    return Array.from({ length: count }, (_, i) => bytes[i] ?? 0);
  }
  two(m: Machine, at: number): number {
    return pairOf(this.read(m, at, 2));
  }
  /** Asks a sister chip whose places have one byte. */
  sister(m: Machine, at: number): number | undefined {
    return super.write(m, at) === 0 ? this.wires(m).ask(m, this.address, 1)[0] : undefined;
  }
}
