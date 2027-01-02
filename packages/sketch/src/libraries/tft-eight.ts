import { jobOf, titleOf } from '@coff/catalog';
import { takes, write } from '../core.ts';
import { EightPanel } from '../devices/panels-eight.ts';
import type { Machine } from '../machine.ts';
import { outputs } from './spi.ts';
import { Cable, type Pins } from './tft-cable.ts';
import { eightOf, onPin } from './tft-where.ts';

/** Pins of a display with eight wires for the data. `data`: the lowest bit first. */
export interface EightPins extends Pins {
  wr: number;
  rd: number;
  data: readonly number[];
}

/** The wires to a display that gets eight bits at once. */
export class EightCable extends Cable {
  private readonly eight: EightPins;
  private seen: EightPanel[] = [];
  private asked = -Infinity;

  /** `hertz`: bytes in a second. */
  constructor(pins: EightPins, hertz: number) {
    super({ clock: pins.wr, out: -1 }, pins, hertz);
    this.eight = pins;
  }

  override begin(m: Machine): void {
    const { cs, dc, wr, rd, data } = this.eight;
    outputs(m, cs, dc, wr, rd, ...data);
    for (const n of [dc, wr, rd]) if (n >= 0) write(m, n, 1);
    this.begun = true;
    this.asked = -Infinity;
  }

  /** Commands really go over the wires, one pin after the other. */
  override send(m: Machine, bytes: ArrayLike<number>): number[] {
    const { cs, wr, data } = this.eight;
    const start = m.time;
    if (cs >= 0) write(m, cs, 0);
    for (const byte of Array.from(bytes)) {
      data.forEach((n, i) => write(m, n, (byte >> i) & 1));
      write(m, wr, 0);
      write(m, wr, 1);
    }
    if (cs >= 0) write(m, cs, 1);
    m.time = start;
    this.spend(m, bytes.length);
    return [];
  }

  override screens(m: Machine): EightPanel[] {
    if (m.time - this.asked < 500) return this.seen;
    this.asked = m.time;
    return (this.seen = onPin(m, this.eight.wr).filter((device) => !this.wrong(m, device).length));
  }

  protected override pass(): void {}

  protected override spend(m: Machine, bytes: number): void {
    m.time += (bytes * 1e6) / this.hertz;
    takes(m, bytes * 0.2, bytes * 0.005);
  }

  /** Legs of the display that are not where the program expects them. */
  private wrong(m: Machine, device: EightPanel): [leg: string, pin: number][] {
    const { cs, dc, wr, data } = this.eight;
    const legs = (job: string) => jobOf(device.site.item.works!, job);
    const pairs: [string | undefined, number][] = [[legs('write')[0], wr], [legs('command')[0], dc], ...(legs('select').length ? [[legs('select')[0], cs] as [string, number]] : []), ...legs('data').map((id, i): [string, number] => [id, data[i] ?? -1])];
    return pairs.filter((p): p is [string, number] => p[0] !== undefined && !m.world.bus.at(p[1]).some((c) => c.device === device && c.pin === p[0]));
  }

  override check(m: Machine): void {
    const device = eightOf(m);
    if (!device) return m.world.note('eight none', 'Program, verisini sekiz kablodan alan bir ekran arıyor, ama bu kartta öyle bir ekran yok ya da elektriği kapalı.', 'The program looks for a display that gets its data over eight wires, but this board has none, or its power is off.');
    const { chip, bus } = m.world;
    const wrong = this.wrong(m, device).map(([leg]) => {
      const n = [...chip.pins.keys()].find((k) => bus.at(k).some((c) => c.device === device && c.pin === leg));
      return n === undefined ? leg : `${leg}: ${chip.pins.get(n)!.id}`;
    });
    const { tr, en } = titleOf(device.site.item);
    if (wrong.length) m.world.note('eight pins', `${tr}: programdaki pinler ekranın pinleri değil. Doğrusu: ${wrong.join(', ')}.`, `${en}: the pins in the program are not those of the display. They are: ${wrong.join(', ')}.`);
  }
}
