import type { Text } from '@coff/catalog';
import type { Picture } from '@coff/project';
import { readProgram } from '../own/chip.ts';
import { Runner, type I2cSeat, type LogLine } from '../own/run.ts';
import type { Problem } from '../problem.ts';
import { Device, type Contact, type Port, type Site } from './device.ts';

/** Names under which the lines of a chip are known that works its bits itself. */
const NAMES = {
  clock: /^(S?CLK|SCK|CK|SRCLK|SHCP|SH_CP|CLOCK|DCLK|SCLK)$/i,
  hears: /^(MOSI|SDI|DI|DIN|SI|SER|DS|DATA|D|IN|COPI)$/i,
  speaks: /^(MISO|SDO|DO|DOUT|SO|OUT|Q|CIPO|Q7S|QH)$/i,
  select: /^(N?CS[NX]?|N?SS|CE|SEL|EN|LATCH|RCLK|STCP|ST_CP|STB|STROBE|LOAD|LE|LD|SYNC)$/i,
};

/** Seconds that a bit of a WS2812B takes, and those of its high part: https://cdn-shop.adafruit.com/datasheets/WS2812B.pdf, "Data transfer time". */
const PULSE = { bit: 1.25e-6, one: 8e-7, zero: 4e-7, rest: 1e-7 } as const;

/** A chip that a person wrote. Its program runs in `Runner`, its pins lie in the circuit (OwnPins), and messages come in here. */
export class OwnChip extends Device {
  readonly runner: Runner;
  /** Mistakes that keep the program from running at all. */
  private readonly unread: Problem | undefined;
  readonly warnings: readonly Problem[];
  /** Bytes that it sent while the circuit was at work. */
  private readonly outbox: [pin: string, bytes: string, baud: number, at: number][] = [];

  constructor(site: Site) {
    super(site);
    const built = readProgram(site.item.own!.code);
    this.unread = built.problem;
    this.warnings = built.warnings;
    const pins = () => this.site.own?.();
    this.runner = new Runner(built.code, {
      item: site.item,
      get pins() {
        return pins();
      },
      now: () => pins()?.time ?? this.site.now(),
      value: (name) => (site.item.own!.controls.some((c) => c.id === name) ? this.site.sense(name as never) : typeof this.site.props?.[name] === 'boolean' ? Number(this.site.props[name]) : (this.site.props?.[name] as string | number | undefined)),
      say: (...words) => void this.outbox.push(words),
    });
  }

  get problem(): Problem | undefined {
    return this.unread ?? this.runner.problem;
  }
  /** What its program wrote with printf. */
  get log(): readonly LogLine[] {
    return this.runner.words;
  }
  get notes(): ReadonlyMap<string, Text> {
    return this.runner.notes;
  }

  /** What a person has to know about its program, a sentence for each. */
  get troubles(): Text[] {
    const { problem } = this;
    const stopped = problem && { tr: `programı durdu. Satır ${problem.line}: ${problem.text.tr}`, en: `its program stopped. Line ${problem.line}: ${problem.text.en}` };
    return [...(stopped ? [stopped] : []), ...this.notes.values()];
  }

  override relaid(): void {
    const pins = this.site.own?.();
    const { runner } = this;
    if (!pins) return void (runner.on && runner.stop());
    pins.brain = runner;
    if (runner.on && pins.on) return;
    if (runner.on) runner.stop();
    if (pins.on && !runner.problem) runner.from(() => runner.start());
  }

  /** Sends what has waited. */
  override act(): void {
    this.closed();
    for (const words of this.outbox.splice(0)) this.site.say(...words);
  }

  /** The circuit is as far as the program that talks, and the chip has heard everything until then. */
  private ready(): boolean {
    this.site.catchUp?.();
    this.site.own?.()?.settle();
    return this.runner.on;
  }

  // I2C

  override get ownAddress(): number {
    return this.runner.i2c.find((s) => s.address)?.address ?? -1;
  }
  override beside(address: number): Device | undefined {
    const seat = this.runner.i2c.find((s) => s.address === address) ?? this.runner.i2c.find((s) => !s.address);
    return seat && new Seat(this, seat, address);
  }
  override admits = (asks: boolean): boolean => this.connect(this.runner.i2c.find((s) => s.address), this.ownAddress, asks);
  override receive = (bytes: readonly number[]): boolean => this.take(bytes);
  override request = (count: number): number[] => this.give(count);

  /** Somebody on the I2C wires whose message is not over yet. */
  private open: I2cSeat | undefined;
  connect(seat: I2cSeat | undefined, address: number, asks: boolean): boolean {
    if (!seat || !this.ready()) return false;
    this.closed();
    let yes: unknown = true;
    if (seat.connect) this.runner.from(() => (yes = this.runner.call(seat.connect, seat.user, address, Number(asks))));
    this.advice = yes || !this.runner.on ? undefined : { tr: `"${this.site.item.own!.name}" çipi 0x${address.toString(16).toUpperCase()} adresini duydu ama cevap vermedi: programındaki connect işlevi false verdi.`, en: `The chip "${this.site.item.own!.name}" heard the address 0x${address.toString(16).toUpperCase()} but did not answer: connect in its program gave false.` };
    if (yes && this.runner.on) this.open = seat;
    return !!yes && this.runner.on;
  }
  take(bytes: readonly number[]): boolean {
    const { open, runner } = this;
    let takes = true;
    if (open) runner.from(() => bytes.every((b) => !open.write || (takes = !!runner.call(open.write, open.user, b))));
    this.closed();
    return takes;
  }
  give(count: number): number[] {
    const { open, runner } = this;
    const bytes = new Array<number>(count).fill(255);
    if (open?.read) runner.from(() => bytes.forEach((_, i) => (bytes[i] = Number(runner.call(open.read, open.user) ?? 255) & 255)));
    this.closed();
    return bytes;
  }
  private closed(): void {
    const { open, runner } = this;
    this.open = undefined;
    if (open?.disconnect) runner.from(() => runner.call(open.disconnect, open.user));
  }

  // SPI

  private name = (n: number): string | undefined => this.runner.pins[n]?.id;
  /** The pin with one of these names that the program watches, or any. */
  private pin(names: RegExp, watched: boolean): string | undefined {
    return this.runner.pins.find((p) => p.kind === 'signal' && (!watched || p.watch) && names.test(p.id))?.id;
  }

  override get ports(): Port[] {
    const { runner } = this;
    if (!runner.on) return [];
    const select = this.pin(NAMES.select, true);
    if (runner.spi.length)
      return runner.spi.flatMap((s) => {
        const clock = this.name(s.sck);
        // While it waits for bytes it takes them, whatever its select pin means.
        return clock === undefined ? [] : [{ clock, hears: this.name(s.mosi), speaks: this.name(s.miso), select: s.busy ? undefined : select }];
      });
    const clock = this.pin(NAMES.clock, true);
    return clock === undefined ? [] : [{ clock, hears: this.pin(NAMES.hears, false), speaks: this.pin(NAMES.speaks, false) }];
  }

  override swap(byte: number, { clock, hears, speaks }: Port): number | undefined {
    if (!this.ready()) return undefined;
    const { runner } = this;
    let back: number | undefined;
    const seat = runner.spi.find((s) => this.name(s.sck) === clock);
    runner.from(() => (back = seat ? runner.swap(seat, byte) : this.bits(byte, clock, hears, speaks)));
    return back;
  }

  /** The program works the clock itself, so it gets each bit. */
  private bits(byte: number, clock: string, hears: string | undefined, speaks: string | undefined): number | undefined {
    const { runner } = this;
    const out = runner.pins.find((p) => p.id === speaks);
    let back = 0;
    for (let k = 7; k >= 0; k--) {
      if (hears !== undefined) runner.force(hears, ((byte >> k) & 1) === 1);
      runner.force(clock, true);
      if (out) back |= Number(runner.read(out)) << k;
      runner.force(clock, false);
    }
    runner.force(clock, undefined);
    if (hears !== undefined) runner.force(hears, undefined);
    return out && back;
  }

  /** A library selects it without moving a wire that the circuit knows. */
  override edge(pin: string, high: boolean): void {
    const { runner } = this;
    if (!runner.on) return;
    const level = this.site.level(pin);
    const real = level !== undefined && level > 0.5 === high;
    if (real && runner.pins.every((p) => p.id !== pin || p.forced === undefined)) return;
    if (this.ready()) runner.from(() => runner.force(pin, real ? undefined : high));
  }

  // Serial lines, lights and the display

  override hear(pin: string, bytes: string, baud: number, at: number): void {
    if (this.runner.uarts.length && this.ready()) this.runner.from(() => this.runner.hear(pin, bytes, baud, at));
  }

  /** Colours for lights of the kind WS2812 at one of its pins, as the short and long pulses that they are. */
  pulses(pin: string, bytes: readonly number[]): boolean {
    if (!this.runner.pins.some((p) => p.id === pin && p.watch) || !this.ready()) return false;
    const steps: [number, boolean | undefined][] = [];
    let at = this.runner.now() + PULSE.rest;
    for (const byte of bytes)
      for (let k = 7; k >= 0; k--) {
        steps.push([at, true], [at + ((byte >> k) & 1 ? PULSE.one : PULSE.zero), false]);
        at += PULSE.bit;
      }
    steps.push([at, undefined]);
    this.runner.play(pin, steps);
    return true;
  }

  override picture(): Picture | undefined {
    return this.runner.on ? this.runner.screen : undefined;
  }
}

/** Sends colours to the chips of one's own among these pins. False: there is none that watches. */
export const pulsesTo = (contacts: readonly Contact[], bytes: readonly number[]): boolean => contacts.reduce((any, { device, pin }) => (device instanceof OwnChip && device.pulses(pin, bytes)) || any, false);

/** Another address of the same chip. */
class Seat extends Device {
  private readonly chip: OwnChip;
  private readonly seat: I2cSeat;
  private readonly address: number;
  constructor(chip: OwnChip, seat: I2cSeat, address: number) {
    super(chip.site);
    this.chip = chip;
    this.seat = seat;
    this.address = address;
  }
  override get ownAddress(): number {
    return this.address;
  }
  override admits = (asks: boolean): boolean => this.chip.connect(this.seat, this.address, asks);
  override receive = (bytes: readonly number[]): boolean => this.chip.take(bytes);
  override request = (count: number): number[] => this.chip.give(count);
}
