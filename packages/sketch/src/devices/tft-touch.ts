import type { Device, Port } from './device.ts';

/**
 * What the chip measures at the edges of the glass. It is less than 0 to 4095, because the touch layer is
 * a little larger than the picture. These are the numbers of the usual guides for this module.
 */
const LONG = [200, 3700] as const;
const SHORT = [240, 3800] as const;
/** The two numbers from which programs work out how hard somebody presses: with a finger, without one. */
const PRESS = { near: [900, 0], far: [3500, 4095] } as const;

/**
 * The touch chip XPT2046. It measures one voltage after each command and sends the result in the 16 bits
 * that follow: a 0, twelve bits, three more zeros. The next command may already come with the last eight.
 */
export class Touch {
  readonly port: Port;
  private readonly host: Device;
  private readonly irq: string | undefined;
  /** Bits that still have to go out, the next one at the top. */
  private out = 0;
  /** The last command left the chip awake or switched its signal off. */
  private quiet = false;
  private driven: boolean | undefined;

  constructor(host: Device) {
    this.host = host;
    const { item } = host.site;
    const pins = item.works!.pins as Record<string, string>;
    const select = pins['touchSelect']!;
    this.irq = pins['touchIrq'];
    // The module has several SPI connections. Those of the touch chip begin like its select pin: T_CS, T_CLK.
    const start = select.slice(0, select.lastIndexOf('_') + 1);
    const mine = (what: string) => item.pins.find((p) => p.id.startsWith(start) && p.functions?.includes(what))?.id;
    this.port = { clock: mine('SPI SCK')!, hears: mine('SPI MOSI'), speaks: mine('SPI MISO'), select };
  }

  start(): void {
    this.out = 0;
    this.quiet = false;
    this.driven = undefined;
  }

  /** The finger may have come or gone. */
  feel(): void {
    const low = this.calls;
    if (this.irq === undefined || low === this.driven) return;
    this.driven = low;
    // The chip only pulls down. A resistor on the module makes the 1.
    this.host.site.drive(this.irq, low ? 'low' : 'up', 3.3);
  }

  get pressed(): boolean {
    return this.host.site.finger() !== undefined;
  }

  /** Whether the signal pin is low. */
  get calls(): boolean {
    return this.pressed && !this.quiet;
  }

  swap(byte: number): number {
    const back = this.out >> 8;
    this.out = (this.out << 8) & 0xffff;
    if (byte & 0x80) {
      const v = this.measure((byte >> 4) & 7);
      this.out = byte & 0x08 ? (v >> 4) << 7 : v << 3;
      this.quiet = (byte & 1) === 1;
      this.feel();
    }
    return back;
  }

  /** Twelve bits. `channel`: bits 6 to 4 of the command. */
  private measure(channel: number): number {
    const at = this.host.site.finger();
    const on = at ? 0 : 1;
    const part = ([low, high]: readonly [number, number], share: number) => Math.round(low + (high - low) * Math.max(0, Math.min(1, share)));
    if (channel === 3) return PRESS.near[on];
    if (channel === 4) return PRESS.far[on];
    // Without a finger the two layers do not touch, and the input lies at one end.
    if (channel === 1) return at ? part(LONG, at[1]) : 0;
    if (channel === 5) return at ? part(SHORT, 1 - at[0]) : 4095;
    return 0;
  }
}
