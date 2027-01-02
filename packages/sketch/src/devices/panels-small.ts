import type { Site } from './device.ts';
import { WidePanel, type Glass } from './panels-color.ts';

/**
 * The GC9107 behind a small square glass. Two pins of the chip choose how it counts its memory, and the datasheet
 * (version 1.2, page 9) lists a window from 2, 1 to 129, 128 for 128 x 128 dots. Arduino_GFX and CircuitPython use
 * that one, and both send the command for inverting. The library of the maker goes another way: it writes registers
 * that the datasheet does not explain, and after them the picture begins at line 32 of 160 and wants no inverting.
 * Both ways are right here. Which register it is nobody says, so the last one that only this library writes counts.
 */
const AS_IT_COMES: Readonly<Glass> = { wide: 132, tall: 130, right: false, bottom: false, bgr: true, ips: true, left: 2, top: 1 };
const AS_THE_MAKER: Readonly<Glass> = { wide: 128, tall: 160, right: false, bottom: false, bgr: true, ips: false, left: 0, top: 32 };

export class SmallPanel extends WidePanel {
  private changed = false;

  constructor(site: Site) {
    super(site, AS_IT_COMES);
  }

  protected override restart(): void {
    if (this.changed) this.fit(AS_IT_COMES);
    this.changed = false;
    super.restart();
  }

  protected override data(byte: number): number | undefined {
    if (this.last === 0xab && byte === 0x0e && !this.changed) {
      this.changed = true;
      this.fit(AS_THE_MAKER);
    }
    return super.data(byte);
  }
}
