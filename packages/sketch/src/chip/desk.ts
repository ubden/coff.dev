import { ANALOG, pinOf, type Called, type Chip, type ChipPlan, type Follower, type Hand, type Outside, type Packing } from '@coff/avr';
import { beside } from '../beside.ts';
import type { World } from '../machine.ts';
import { PLANS } from '../avr-plans.ts';
import { selected, type SpiPeer } from '../peers.ts';
import { Ear, Format } from '../uart.ts';
import { SoftWire, softWire } from './soft-wire.ts';

/** Microseconds after which somebody looks again which parts hang on a pin. */
const AGAIN = 250_000;
/** The speed of the window when a program makes its bits itself and nobody chose another one. */
const USUAL = 9600;

/** One serial line, from the other end. */
interface Line {
  rx: number;
  baud: number;
  ear: Ear;
}

/** The circuit on the desk as the chip meets it: its pins get the numbers that the board has for them. */
export class Desk implements Outside {
  private readonly world: World;
  private readonly plan: ChipPlan;
  /** The number on the board for each pin of the chip. */
  private readonly numbers: (number | undefined)[] = [];
  private readonly hands: Hand[] = [];
  private readonly lines: (Line | undefined)[] = [];
  private readonly chip: () => Chip;
  /** Which pins carry I2C that the program makes itself, as far as somebody has looked. */
  private readonly soft = new Map<number, SoftWire | undefined>();
  private looked = 0;
  /** Whether a chip made of gates hangs on the clock of SPI, and until when that is known. */
  private gates = { until: -1, there: false };
  /** When the last byte from the computer was there. */
  private typed = 0;
  /** When the letter that comes now began. Asked again and again, it must not begin anew each time. */
  private begun: number | undefined;
  /** Listens to the line to the computer where a program sends its bits itself. */
  private own: Ear | undefined;
  private readonly usb: number | undefined;

  constructor(world: World, plan: ChipPlan, chip: () => Chip) {
    this.world = world;
    this.plan = plan;
    this.chip = chip;
    const { ports, channel } = PLANS[plan.id]!;
    for (const [letter, pins] of Object.entries(ports)) pins.forEach((n, bit) => (this.numbers[pinOf(`P${letter}${bit}`)] = n));
    plan.channels.forEach((name, n) => {
      if (typeof name !== 'string' || !name.startsWith('ADC')) return;
      const at = channel(n);
      if (typeof at === 'number') this.numbers[ANALOG + Number(name.slice(3))] = at;
    });
    this.usb = plan.pins['TXD0'] === undefined ? undefined : pinOf(plan.pins['TXD0']);
    // Everything that reads the circuit lets it come up to its own moment first, so nobody else has to.
    beside(world).busy = true;
  }
  private number(pin: string): number {
    return this.numbers[pinOf(this.plan.pins[pin]!)] ?? -1;
  }

  // Pins

  drive(pin: number, hand: Hand, time: number): void {
    const before = this.hands[pin];
    this.hands[pin] = hand;
    const n = this.numbers[pin];
    if (n === undefined) return;
    this.world.drive(n, hand, time);
    if (pin === this.usb && (hand === 'high' || hand === 'low') && (before === 'high' || before === 'low')) this.bit(hand === 'high', time);
    if (typeof hand === 'object') return;
    if (time > this.looked + AGAIN) {
      this.looked = time;
      for (const [at, wire] of this.soft) if (!wire) this.soft.delete(at);
    }
    let wire = this.soft.get(n);
    if (!this.soft.has(n)) {
      this.soft.set(n, (wire = softWire(this.world, n)));
      if (wire) this.soft.set(wire.data, wire).set(wire.clock, wire);
    }
    wire?.hear(n, hand !== 'low', time);
  }
  quiet(time: number): number {
    this.tend();
    return this.world.quiet!(time);
  }
  /** What nobody tells the circuit by itself. */
  tend(): void {
    // How deeply the chip sleeps decides what it takes from a battery.
    const { nap } = this.chip();
    this.world.nap = nap === undefined ? undefined : nap === 'idle' ? 'idle' : 'light';
    if (this.own) this.hear();
  }
  get changed(): number {
    return this.world.changed!;
  }
  level(pin: number): 0 | 1 {
    const n = this.numbers[pin];
    if (n === undefined) return this.hands[pin] === 'high' || this.hands[pin] === 'up' ? 1 : 0;
    const wire = this.soft.get(n);
    if (wire?.holds && wire.data === n) return 0;
    // The resistors of a part that pull its two lines up are not worked out as volts.
    return wire && this.world.volts(n) === undefined ? 1 : this.world.level(n);
  }
  get calm(): boolean {
    return this.world.calm === true;
  }
  volts(pin: number): number {
    const n = this.numbers[pin];
    const volts = n === undefined ? undefined : this.world.volts(n);
    // Nothing is connected: the pin picks up whatever is in the air.
    return volts ?? this.supply() * (0.3 + 0.12 * Math.sin(this.chip().now * 3.14159e-4) + 0.1 * this.world.chance());
  }
  reference(): number | undefined {
    return this.world.reference?.();
  }
  supply(): number {
    return this.world.chip.volts;
  }
  chance(): number {
    return this.world.chance();
  }
  note(key: string, tr: string, en: string): void {
    this.world.note(key, tr, en);
  }

  // Serial lines. The first one of the chips that have no USB inside also leads to the computer.

  /** A program moves the line to the computer up and down itself. */
  private bit(high: boolean, time: number): void {
    this.own ??= new Ear((this.world as { window?: number }).window ?? USUAL, Infinity, () => this.chip().now / 1e6);
    this.own.edge(high, time / 1e6);
    this.hear();
  }
  private hear(): void {
    const bytes = this.own!.bytes().splice(0);
    if (bytes.length) this.world.print(String.fromCharCode(...bytes), Math.round(this.own!.baud));
  }
  readonly serial = {
    listen: (unit: number, pin: number, packing: Packing | undefined): void => {
      const rx = this.numbers[pin] ?? -1;
      const { bus } = this.world;
      if (this.lines[unit]) bus.leave(rx);
      this.lines[unit] = packing && { rx, baud: packing.baud, ear: bus.listen(rx, packing.baud, Infinity, formOf(packing)) };
      if (packing) bus.crossed?.(rx, this.number(`TXD${unit}`));
    },
    say: (unit: number, pin: number, byte: number, packing: Packing, time: number): void => {
      const { world } = this;
      const letter = String.fromCharCode(byte);
      if (packing.data === 9) world.note('usart nine', 'Program 9 bitlik baytlar gönderiyor. Burada her baytın yalnız ilk 8 biti taşınır, dokuzuncusu kaybolur.', 'The program sends bytes of 9 bits. Here only the first 8 bits of each byte get across, the ninth is lost.');
      world.bus.say(this.numbers[pin] ?? -1, letter, packing.baud, (time - this.chip().now) / 1e6, formOf(packing));
      if (unit === 0) world.print(letter, Math.round(packing.baud));
    },
    next: (unit: number, now: number): number => {
      const line = this.lines[unit];
      if (!line) return Infinity;
      const { ear } = line;
      const wire = ear.bytes().length ? now : now + ear.soon * 1e6;
      if (ear.odd !== undefined || ear.strange) this.wrong(unit, line);
      if (unit !== 0 || !this.world.inbox.length) return wire;
      this.begun ??= Math.max(now, this.typed);
      return Math.min(wire, this.begun + 1e7 / line.baud);
    },
    take: (unit: number): number => {
      const byte = this.lines[unit]?.ear.bytes().shift();
      if (byte !== undefined) return byte;
      this.typed = this.chip().now;
      this.begun = undefined;
      return this.world.inbox.shift() ?? 255;
    },
  };
  private wrong(unit: number, { ear, baud }: Line): void {
    const mine = Math.round(baud);
    if (ear.odd !== undefined) this.note(`speed ${unit}`, `Karşı taraf ${ear.odd} hızında konuşuyor, program ise UBRR${unit} ile ${mine} hızını seçti: harfler bozuk gelir. İki hız aynı olmalı.`, `The other side talks at ${ear.odd} baud, but with UBRR${unit} the program chose ${mine}: the letters come out wrong. Both need the same speed.`);
    else this.note(`format ${unit}`, `Karşı taraf baytları ${ear.strange!.name} biçiminde yolluyor, program ise ${ear.format.name} bekliyor. UCSR${unit}C yazmacını ona göre ayarla.`, `The other side sends its bytes as ${ear.strange!.name}, but the program expects ${ear.format.name}. Set the register UCSR${unit}C to match.`);
  }

  // I2C and SPI go by the message

  readonly wires = ((desk: Desk) => {
    const at = () => [desk.number('SDA'), desk.number('SCL')] as const;
    return {
      there: (address: number): boolean => !!desk.world.bus.there?.(...at(), address),
      send: (address: number, bytes: readonly number[], hertz: number): void => void desk.world.bus.send(...at(), address, bytes, hertz),
      ask: (address: number, count: number, hertz: number, open: 'first' | 'more'): number[] | undefined => desk.world.bus.ask(...at(), address, count, hertz, open),
      took: (count: number): void => desk.world.bus.took?.(count),
      get late(): (() => number[] | undefined) | undefined {
        return desk.world.bus.late;
      },
      answer: (peer: Called | undefined): void => desk.world.bus.answer?.(...at(), peer),
    };
  })(this);
  readonly spi = {
    swap: (byte: number, hertz: number, mode: number): number => this.world.bus.swap({ clock: this.number('SCK'), out: this.number('MOSI'), in: this.number('MISO'), mode }, [byte], hertz)[0] ?? 255,
    bits: (): boolean => {
      const { now } = this.chip();
      if (now > this.gates.until) this.gates = { until: now + AGAIN, there: this.world.bus.gates?.(this.number('SCK')) === true };
      return this.gates.there;
    },
    move: (work: () => void): void => this.world.bus.alone!(work),
    held: (): boolean => this.world.volts(this.number('MISO')) !== undefined,
    follow: (peer: Follower | undefined): void => {
      const select = this.number('SS');
      const { world } = this;
      const seat: SpiPeer | undefined = peer && {
        get mode() {
          return peer.mode;
        },
        chosen: () => selected({ world }, select),
        begin: () => peer.begin(),
        end: (byte) => peer.end(byte),
        edge: (high) => peer.edge?.(high),
      };
      world.bus.follow?.({ clock: this.number('SCK'), hears: this.number('MOSI'), speaks: this.number('MISO'), select }, seat);
    },
  };
}

const forms = new Map<string, Format>();
/** One object for each way to pack bytes, as it is asked for with every byte. */
function formOf({ data, check, stop }: Packing): Format {
  const key = `${data}${check}${stop}`;
  let form = forms.get(key);
  if (!form) forms.set(key, (form = new Format(data, check, stop)));
  return form;
}
