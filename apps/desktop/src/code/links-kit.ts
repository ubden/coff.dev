import type { Item, OnBoard, Text } from '@coff/catalog';
import type { Placed } from '@coff/project';
import { LIBRARIES, type Ask, type Board } from '@coff/sketch';
import type { Does, Hang, OnBus, Spot } from './links-desk.ts';
import { constantFor, type Read } from './links-read.ts';
import type { Pieces } from './types.ts';

/** What every kit is made of: the part with its pins, the names that a program has or gets, and the lines that wake the I2C bus. */

/** A part on the desk, or a light or button of the board, with the pins that it hangs on. */
export interface Part {
  uid: string;
  item: Item;
  placed: Placed;
  name: Text;
  on: { spot: Spot; hang: Hang }[];
  bus?: OnBus;
  /** It is a piece of the board itself. */
  own?: 'light' | 'color' | 'button' | 'aboard' | 'chip';
  /** `aboard`: which one it is, and what it is for. */
  key?: string;
  about?: Text;
  /** `chip`: the one on the board that it is. */
  chip?: OnBoard;
}

export interface Act {
  say: Text;
  /** Whole commands. `$0`: the cursor stands there afterwards. */
  code?: string;
  /** Something that has a value and can stand in the middle of a command. */
  value?: string;
  /** Kind and name of the variable that takes this value when it stands alone. */
  into?: [type: string, name: string];
  /** Modules that only this action needs. */
  include?: string[];
}

export interface Kit extends Pieces {
  acts: Act[];
  /** The object that does the work, and whether the program has it already. */
  object?: { name: string; of: string; there: boolean };
}

/** Short names of legs that are words of a language themselves. */
const KEPT = new Set(['in', 'not', 'or', 'and', 'is', 'if', 'as', 'del']);

/** All words of a program. */
const WORDS = new WeakMap<Read, ReadonlySet<string>>();

/** Names for what a kit needs: those that the program has, or new ones that nobody took. */
export class Names {
  readonly read: Read;
  readonly lang: 'tr' | 'en';
  readonly top: string[] = [];
  readonly #new = new Set<string>();

  constructor(read: Read, lang: 'tr' | 'en') {
    this.read = read;
    this.lang = lang;
  }

  #taken(name: string): boolean {
    let words = WORDS.get(this.read);
    if (!words) WORDS.set(this.read, (words = new Set(this.read.source.match(/[\p{L}_][\p{L}\p{N}_]*/gu))));
    return words.has(name) || this.#new.has(name) || KEPT.has(name) || name in this.read.desk.board.macros;
  }

  fresh(base: string): string {
    const [, stem, tail] = /^(.*?)(_PIN)?$/.exec(base)!;
    for (let i = 1; ; i++) {
      const name = `${stem}${i > 1 ? i : ''}${tail ?? ''}`;
      if (this.#taken(name)) continue;
      this.#new.add(name);
      return name;
    }
  }

  /** A name for a variable of one action. Only one action is written at a time, so two of them may want the same. */
  local(base: string): string {
    for (let i = 1; ; i++) if (!this.#taken(`${base}${i > 1 ? i : ''}`)) return `${base}${i > 1 ? i : ''}`;
  }

  /** A pin as this program writes it. In a sketch it gets a name at the top, unless the program works with the bare number. */
  pin(spot: Spot, base: string): string {
    const { pins, python, uses, desk } = this.read;
    const name = constantFor(this.read, spot.n);
    if (name) return name;
    if (spot.light && !spot.hangs.length && !python && desk.board.names['LED_BUILTIN'] === spot.n) return 'LED_BUILTIN';
    if (python || uses.some((u) => u.spot === spot && !pins.names.some((x) => x.at === u.written.at))) return spot.word;
    const made = this.fresh(base);
    this.top.push(`const int ${made} = ${spot.word};`);
    return made;
  }

  /** The object of this class for these pins or this address, or a new one. */
  object(of: string, base: string, spots: readonly Spot[] = [], address?: number): { name: string; of: string; there: boolean } {
    const { asks, objects, called } = this.read.pins;
    // Names that are only known inside of a function do not count.
    const { source, pins } = this.read;
    const outside = (name: string) => [...source.matchAll(new RegExp(`\\b${of}\\b[^;{}]*?\\b${name}\\b`, 'g'))].some((m) => /^[^\n(]*$/.test(source.slice(source.lastIndexOf('\n', m.index) + 1, m.index)) && ![...pins.bodies.values()].some(([a, b]) => m.index > a && m.index < b));
    const all = objects.filter((o) => o.of === of && !o.list && outside(o.name));
    const bare = (s: string | undefined) => s?.replace(/\[.*/, '');
    const wired = asks.find((a) => a.object && a.by.split('.')[0] === of && a.pins.some((p) => spots.some((s) => s.n === p.pin)));
    if (wired) return { name: nameOf(wired, spots), of, there: true };
    if (spots.length === 0) {
      const mine = all.find((o) => address === undefined || called.some((c) => c.object === o.name && c.address === address)) ?? (all.length === 1 && !called.some((c) => c.object === all[0]!.name && c.spot) ? all[0] : undefined);
      if (mine) return { name: mine.name, of, there: true };
    }
    // It stands at the top, but nothing gave it a pin so far.
    const idle = all.find((o) => !asks.some((a) => bare(a.object) === o.name && a.pins.length));
    return idle && spots.length ? { name: idle.name, of, there: true } : { name: this.fresh(base), of, there: false };
  }

  /** An object of a Python program: what stands before the `=` of a call with this pin. */
  made(by: RegExp, base: string, spots: readonly Spot[]): { name: string; of: string; there: boolean } {
    const { source } = this.read;
    // `matrix = Matrix8x8(SPI(0), Pin(17))`: what is made stands further out than the pin.
    const maker = (at: number): string => /=\s*(?:\w+\.)*(\w+)\(/.exec(source.slice(source.lastIndexOf('\n', at) + 1, at))?.[1] ?? '';
    const ask = this.read.pins.asks.find((a) => (by.test(a.by) || (a.by === 'Pin' && by.test(maker(a.at)))) && a.object && a.pins.some((p) => spots.some((s) => s.n === p.pin)));
    if (!ask) return { name: this.fresh(base), of: '', there: false };
    // `{"red": Pin(15)}`: its word calls it. `[Pin(15), Pin(14)]`: its place does.
    const word = /(?:(["'])[^"'\n]*\1|(?<![\w.])\d+)(?=\s*:\s*(?:\w+\.)?$)/.exec(this.read.source.slice(0, ask.at))?.[0];
    const same = this.read.pins.asks.filter((a) => a.object === ask.object && a.by === ask.by);
    return { name: word ? `${ask.object!.replace(/\[.*/, '')}[${word}]` : same.length > 1 ? nameOf(ask, spots, same.indexOf(ask)) : nameOf(ask, spots), of: ask.by, there: true };
  }

  /** A function of the program that listens to this pin, written as a call. */
  measures(trig: Spot, echo: Spot): string | undefined {
    const { asks, bodies } = this.read.pins;
    for (const a of asks) {
      if (a.by !== 'pulseIn' || !a.pins.some((p) => p.pin === echo.n)) continue;
      const [name, [from]] = [...bodies].find(([, [x, y]]) => a.at > x && a.at < y) ?? ['loop', [0, 0]];
      // A function of a class needs its object, and nobody knows which one.
      if (name.includes('::')) continue;
      const [, type, wants] = new RegExp(`(\\w+)\\s+${name}\\s*\\(([^()]*)\\)\\s*\\{?$`).exec(this.read.source.slice(0, from + 1).trimEnd()) ?? [];
      if (!type || type === 'void') continue;
      if (!wants!.trim() && a.pins.length === 1) return `${name}()`;
      if (/^\s*(?:const )?\w+ \w*trig\w*\s*,\s*(?:const )?\w+ \w*echo\w*\s*$/i.test(wants!)) return `${name}(${this.pin(trig, 'TRIG_PIN')}, ${this.pin(echo, 'ECHO_PIN')})`;
    }
    return undefined;
  }
}

/** The object of a call. One of a list is called by its number: `arms[2]`. */
const nameOf = (ask: Ask, spots: readonly Spot[], at = ask.pins.findIndex((p) => spots.some((s) => s.n === p.pin))): string => ask.object!.replace(/\[\D*\]$/, `[${at}]`);

type ChipFamily = Board['chip']['family'];
export const header = (name: string, family: ChipFamily): string => LIBRARIES[name]?.instead?.[family] || name;
export const upper = (s: string): string => s.replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '').replace(/^(\d)/, 'P$1').toUpperCase();

export type Maker = (part: Part, names: Names) => Kit | undefined;

export const fill = (text: Text, n: number): Text => ({ tr: text.tr.replace('{}', String(n)), en: text.en.replace('{}', String(n)) });
export const doing = (part: Part, does: Does) => part.on.filter((x) => x.hang.does[0] === does);
export const jobOn = (part: Part, job: RegExp) => part.on.find((x) => job.test(x.hang.job))?.spot;

/** `Wire.begin();` with the pins, where they are not the usual ones of the board. */
export function wire({ read }: Names, bus: OnBus): string {
  const { lines, family } = read.desk.board.chip;
  if ((bus.sda.n === lines.sda && bus.scl.n === lines.scl) || family === 'avr') return 'Wire.begin();';
  return family === 'rp2040' ? `Wire.setSDA(${bus.sda.word});\nWire.setSCL(${bus.scl.word});\nWire.begin();` : `Wire.begin(${bus.sda.word}, ${bus.scl.word});`;
}
/** How a sketch switches on the resistor to ground inside a pin. An AVR, an ESP8266 and the chip of the UNO R4 have none. */
export const pullsDown = ({ family, model }: Board['chip']): string | undefined => (/^(?:esp32|rp2040|other)$/.test(family) && !model.startsWith('ra4m1') ? 'INPUT_PULLDOWN' : undefined);

export const hex = (n: number): string => `0x${n.toString(16).toUpperCase().padStart(2, '0')}`;
