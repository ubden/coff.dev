import { jobOf } from '@coff/catalog';
import type { Port, Site } from './device.ts';
import { WidePanel } from './panels-color.ts';

/**
 * A color display that gets eight bits at once, over eight wires. There is no clock: the chip takes what lies on the
 * wires when the pin for writing goes up. Everything after that is the same as over SPI.
 * Left out: its answers while the pin for reading is low.
 */
export class EightPanel extends WidePanel {
  /** The chip, as the libraries call it. The name in the catalogue also tells how it is connected. */
  override readonly kind = 'st7789';
  private readonly wr = jobOf(this.site.item.works!, 'write')[0]!;
  private readonly lanes = jobOf(this.site.item.works!, 'data');
  private readonly port: Port = { clock: this.wr };

  constructor(site: Site) {
    super(Object.create(site, { item: { value: { ...site.item, works: { ...site.item.works!, as: 'st7789' } } } }) as Site);
    Object.assign(this, { site });
  }

  override get ports(): Port[] {
    return [];
  }

  override edge(pin: string, high: boolean): void {
    super.edge(pin, high);
    if (pin !== this.wr || !high || this.high('select', false)) return;
    this.swap(this.lanes.reduce((sum, lane, i) => sum + ((this.site.level(lane) ?? 0) > 0.5 ? 1 << i : 0), 0), this.port);
  }
}
