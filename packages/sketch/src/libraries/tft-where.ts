import { jobOf, titleOf } from '@coff/catalog';
import { EightPanel } from '../devices/panels-eight.ts';
import type { Machine } from '../machine.ts';

// Finds displays that get eight bits at once. In a file of its own, because the libraries for SPI ask here too.

/** The displays of this kind whose pin for writing is on this pin of the board. */
export const onPin = (m: Machine, n: number): EightPanel[] => m.world.bus.at(n).flatMap(({ device, pin }) => (device instanceof EightPanel && jobOf(device.site.item.works!, 'write')[0] === pin ? [device] : []));
/** The first display of this kind on any pin of the board. */
export const eightOf = (m: Machine): EightPanel | undefined => [...m.world.chip.pins.keys()].flatMap((n) => onPin(m, n))[0];

/** For programs that speak SPI to a board whose display cannot. */
export function noSpi(m: Machine): void {
  const device = eightOf(m);
  if (!device) return;
  const { tr, en } = titleOf(device.site.item);
  m.world.note('eight only', `${tr}: bu ekran SPI ile çalışmaz, verisini sekiz kablodan birden alır. TFT_eSPI ya da Arduino_GFX_Library ile dene.`, `${en}: this display does not work with SPI, it gets its data over eight wires at once. Try it with TFT_eSPI or Arduino_GFX_Library.`);
}
