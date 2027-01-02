import type { DeviceName, Item, Pin, PropValues, SenseName, Text } from '@coff/catalog';
import { jobOf } from '@coff/catalog';
import type { Eye, Frame, OwnPins, Picture, PinHand, Sound, Swing } from '@coff/project';
import type { Talk } from '../talk.ts';

/** A pin of a part that understands messages. */
export interface Contact {
  device: Device;
  pin: string;
}

/** What a part sees and does on the desk. */
export interface Site {
  readonly uid: string;
  readonly item: Item;
  readonly props: PropValues | undefined;
  /** Seconds since the power was switched on, as the program that talks to it counts them. */
  now(): number;
  /** Seconds since 1970 in the world around the desk. */
  world(): number;
  /** What the person set around it. */
  sense(id: SenseName): number;
  /** All the buttons or pads of a sense that are held at once, by their numbers. */
  fingers(id: SenseName): readonly number[];
  /** Quarter turns to the right by which the part lies turned on the desk. */
  turns(): number;
  /** Where a finger presses on its display: 0 to 1 from the left and from the top. */
  finger(): readonly [x: number, y: number] | undefined;
  /** Current it takes from its supply from now on, in amperes. Without this it is the usual one of the catalogue. */
  load(amps: number): void;
  /** Volts between a pin and its ground. Undefined when nothing holds the pin. */
  volts(pin: string): number | undefined;
  /** Share of the time that a pin is 1, for example 0.5 with PWM. Undefined when nothing holds the pin. */
  level(pin: string): number | undefined;
  /** Sets one of its outputs. `volts`: how high a 1 is. */
  drive(pin: string, hand: PinHand | undefined, volts?: number): void;
  /** For a chip on a board: volts that it gives to a pin and that change all the time. */
  gives?(pin: string, volts: () => number): void;
  /** Moves the sliding contact of its resistor: 0 at the end `low`, 1 at the end `high`. `which`: of the second one, from 1. */
  slide(share: number, which?: number): void;
  /** One of its outputs makes waves from now on, with this many ohms behind it. Undefined: it stops. */
  swing(pin: string, wave: (Swing & { ohms: number }) | undefined): void;
  /** One of its outputs goes through these steps by itself, each so many seconds from now. Undefined: it stops. */
  play(pin: string, steps: readonly (readonly [after: number, hand: PinHand | undefined])[] | undefined): void;
  /** What the lights show that hang on its legs. Gives the milliamperes it sends through one of them, undefined as long as nobody knows. */
  scan?(frame: Frame): number | undefined;
  /** Pins of other parts on the same wire. */
  others(pin: string): readonly Contact[];
  /** Sends bytes over a serial line. They leave one after the other, starting now or at the second `at`. */
  say(pin: string, bytes: string, baud: number, at?: number): void;
  /** The pins of a chip that a person wrote, in the circuit. */
  own?(): OwnPins | undefined;
  /** The circuit comes up to the moment of the program that talks. */
  catchUp?(): void;
  /** What a receiver for remote controls has seen of the infrared lights on the desk. */
  eye?(): Pick<Eye, 'marks' | 'weak' | 'endless' | 'plain'> | undefined;
  /** Hertz of the crystal between two of its pins. Undefined: there is none. */
  crystal?(a: string, b: string): number | undefined;
  /** Every part of this kind on the desk that has power, wherever it lies. For parts that talk by radio. */
  near<T extends Device>(kind: abstract new (...values: never[]) => T): T[];
}

/** The pins of a part that belong to one SPI connection. */
export interface Port {
  clock: string;
  /** Listens. */
  hears?: string | undefined;
  /** Answers. */
  speaks?: string | undefined;
  /** Low while the part is meant. Without it the part always listens. */
  select?: string | undefined;
  /** How it expects the clock to run, 0 to 3, where its program says so. */
  mode?: number;
}

/** A piece of sound on its way to a speaker, from -1 to 1. */
export interface Tape {
  /** Second at which it begins. */
  at: number;
  rate: number;
  samples: Float32Array;
}

/** The pins of a part for digital sound: I2S, or PDM, which has no line that tells left from right. */
export interface Voice {
  clock: string;
  word?: string;
  /** Takes samples. */
  hears?: string;
  /** Gives samples. */
  speaks?: string;
}

/** A pair of I2C wires that goes on behind a part. */
export interface Door {
  data: string;
  clock: string;
  open: boolean;
}

/** A light that a chip switches. */
export interface Glow {
  /** Brightness, 0 to 1. */
  level: number;
  /** 0xrrggbb, for lights that can have any color. */
  color?: number;
}

/**
 * A part that understands messages. Each kind has a class of its own, which knows what the bytes mean.
 * Everything in it is as after switching on when `start` is over.
 */
export abstract class Device {
  readonly site: Site;
  /** Goes up whenever something changes that people can see. */
  version = 0;

  constructor(site: Site) {
    this.site = site;
  }

  /** Address that a program has given it, -1 while it is switched off. Undefined: the one of the catalogue. */
  get ownAddress(): number | undefined {
    return undefined;
  }

  /** Its outputs are more pins for a program: what it does with them reaches other parts at once. */
  readonly leads: boolean = false;

  /** Another chip on the same part that answers at this address, such as the memory next to a clock. */
  beside(_address: number): Device | undefined {
    return undefined;
  }
  /** I2C goes on to other parts through these pins. */
  get further(): readonly Door[] {
    return [];
  }
  /** Why it did not do what a program asked for, in words for the person. */
  advice: Text | undefined;

  /** What people still see on it when the power is gone. */
  remains(): Picture | undefined {
    return undefined;
  }

  /** The power was off for a while, on a desk that is not there any more. Takes over what stays in it all the same. */
  resume(_before: Device): void {}
  /** It lies in a new circuit now, or in the first one. */
  relaid?(): void;
  /** Its address comes over I2C, and whether somebody wants to read. False: it does not answer. */
  admits?(asks: boolean): boolean;
  /** The power came on. What it knew is gone. */
  start(): void {}
  /** The person changed something around it or in the circuit. Also called after `start`. For parts that act on their own. */
  feel(): void {}
  /** Called again and again while it has power, for parts that do something at a moment of their own. */
  act?(): void;
  /** Bytes that came over I2C to its address. False: it refuses them. */
  receive(_bytes: readonly number[]): boolean {
    return true;
  }
  /** Bytes for everybody on the wires (address 0). True: it has understood them. */
  general(_bytes: readonly number[]): boolean {
    return false;
  }
  /** Bytes that a program asks for over I2C. */
  request(count: number): number[] {
    return new Array<number>(count).fill(255);
  }
  /** For parts that do something at each single byte over I2C: the next byte for it, which it may refuse, and the next one that it gives. */
  byteIn?(byte: number): boolean;
  byteOut?(): number;
  /** The message over I2C has ended. */
  ended?(): void;
  /** Bytes over a serial line at one of its pins. The first one starts at the second `at`. */
  hear(_pin: string, _bytes: string, _baud: number, _at: number): void {}
  /** What a phone can say to it, for parts that talk to one. */
  readonly phone?: Talk;
  /** A byte over SPI while the part is selected. Gives the one that goes back; undefined: it has nothing to say. */
  swap(_byte: number, _port: Port): number | undefined {
    return undefined;
  }
  /** Many bytes over SPI at once, as in a picture. False: they have to come one by one. */
  gulp(_bytes: ArrayLike<number>, _port: Port): boolean {
    return false;
  }
  /** Its SPI connections. A display with touch has two. */
  get ports(): Port[] {
    const { item } = this.site;
    const clock = pinWith(item, 'SPI SCK')?.id;
    return clock === undefined ? [] : [{ clock, hears: pinWith(item, 'SPI MOSI')?.id, speaks: pinWith(item, 'SPI MISO')?.id, select: this.job('select') ?? pinWith(item, 'SPI CS')?.id }];
  }
  /** Its connection for digital sound. */
  get voice(): Voice | undefined {
    return undefined;
  }
  /** Samples from -1 to 1 for the left and the right side. The first one is heard at the second `at`. */
  sing?(left: Float32Array, right: Float32Array, rate: number, at: number): void;
  /** A microphone: what it heard from the second `at` on, and on which side it gives that. */
  capture?(count: number, rate: number, at: number): Float32Array;
  soundSide?(): 'left' | 'right';
  /** An amplifier: its legs for a speaker, and what it played since the last time. */
  tapes?(): { legs: readonly string[]; pieces: Tape[] };
  /** A program changed the level of one of its pins. SPI libraries do so with the select pin around each exchange. */
  edge(_pin: string, _high: boolean): void {}
  /** For what hangs directly on pins of a board: what the program does with one of them. */
  handed?(pin: string, hand: PinHand | undefined): void;
  /** The program of the board it is soldered on starts again and holds no pin yet. */
  alone?(): void;
  /** What it sounds like now, for speakers on a board. Parts on the desk are heard by their voltage. */
  hum?(): Sound | undefined;
  /** What its display shows. Undefined: it is dark. */
  picture(): Picture | undefined {
    return undefined;
  }
  /** The letters on it, a line for each row, for displays that know letters. */
  written(): string[] | undefined {
    return undefined;
  }
  /** A light on it, by the name in the drawing. */
  light(_name: string): Glow | undefined {
    return undefined;
  }

  /** The pin for a job, see `works.pins` in the catalogue. */
  protected job(name: string): string | undefined {
    return this.jobs(name)[0];
  }
  protected jobs(name: string): string[] {
    return jobOf(this.site.item.works!, name);
  }
  /** 1 or 0 at the pin for a job, or `missing` when there is none or nothing holds it. */
  protected high(name: string, missing: boolean): boolean {
    const pin = this.job(name);
    const level = pin === undefined ? undefined : this.site.level(pin);
    return level === undefined ? missing : level > 0.5;
  }
}

/** The class for each behaviour in `DEVICES` of the catalogue. */
export type Kinds = Partial<Record<DeviceName, new (site: Site) => Device>>;

/** Pin of an item with this function, for example "I2C SDA". */
export const pinWith = (item: Item, what: string): Pin | undefined => item.pins.find((p) => p.functions?.includes(what));

/** A picture whose dots are colored one by one. */
export class Canvas implements Picture {
  readonly width: number;
  readonly height: number;
  readonly pixels: Uint8ClampedArray;
  version = 0;
  constructor(width: number, height: number) {
    this.width = width;
    this.height = height;
    this.pixels = new Uint8ClampedArray(width * height * 4);
  }
  /** `alpha`: how much it covers what is drawn below, 0 to 255. */
  set(x: number, y: number, color: number, alpha: number): void {
    const at = (y * this.width + x) * 4;
    this.pixels[at] = color >> 16;
    this.pixels[at + 1] = (color >> 8) & 255;
    this.pixels[at + 2] = color & 255;
    this.pixels[at + 3] = alpha;
  }
}
