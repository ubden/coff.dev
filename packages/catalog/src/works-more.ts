import type { SenseName } from './senses.ts';
import type { Works, WorksName } from './works.ts';

/** What a sensor does in the first time after the power came on. */
export interface Warms {
  /** Seconds until it only shows what is really there. */
  seconds: number;
  /** So much it feels at first. That sinks to the real value, quickly at the beginning and slower later. */
  feels?: number;
  /** Or: seconds at which it reports something although nothing is there. Each time it goes on for as long as its output `holds`. */
  stirs?: number[];
}

/** The ends of a distance sensor that works with sound. */
export interface Hears {
  /** Microseconds that the pulse at `trigger` has to last. A shorter one starts nothing. */
  pulse: number;
  /** Milliseconds that `echo` stays 1 when nothing comes back. */
  lost?: number;
  /** Something nearer than the smallest value of its sense gives this many centimetres. Without it nobody can put anything there. */
  near?: number;
  /** Centimetres from which on nothing comes back, where the slider goes farther than the part. Without it that is the end of the slider. */
  far?: number;
}

/** When a contact without a supply is closed. */
export interface Closes {
  of: SenseName;
  /** It is closed while the value is between these two, both of them included. */
  from: number;
  to: number;
  /** It touches so many times in a second, each time for `lasts` seconds, and is open in between. */
  swings?: number;
  lasts?: number;
  /** The other way round: it is closed at rest, and opens when the value is between the two. */
  rests?: true;
}

/** The small resistor of a gas sensor, which a heater keeps hot. */
export interface Cell {
  of: SenseName;
  /** Kiloohms at some values, small values first and from there falling. In between on a straight line where both scales count in powers of ten. */
  kiloohms: [value: number, kiloohms: number][];
  /** Volts at the heater for which that holds. */
  volts: number;
  /** For one that measures while its heater is cooler: volts at which it is cleaned, and the kiloohms that it has then, whatever is in the air. */
  cleans?: [volts: number, kiloohms: number];
  /** Seconds after which two thirds of a change of its warmth are over. */
  seconds: number;
}

/** Each of these fields belongs to these behaviours and to no others. */
const OWN: Partial<Record<keyof Works, readonly WorksName[]>> = {
  taps: ['mcp4131'],
  warms: ['sensor'],
  hears: ['ranger'],
  perKelvin: ['heat-diode'],
  cell: ['gas-cell'],
  closes: ['felt-contact'],
  hertz: ['ir-receiver', 'crystal'],
  steady: ['ir-receiver'],
  sees: ['phototransistor', 'photodiode'],
  wipes: ['shift-out'],
};
/** Behaviours that make no sense without one of them. */
const NEEDS: Partial<Record<WorksName, keyof Works>> = { crystal: 'hertz', 'heat-diode': 'perKelvin', 'gas-cell': 'cell', 'felt-contact': 'closes' };

const rising = (list: readonly number[] | undefined): boolean => !!list?.length && list.every((n, i) => n >= 0 && (!i || n > list[i - 1]!));

/** The second half of `checkWorks`: what was added later, each field with its own limits. */
export function checkMore(works: Works, senses: ReadonlySet<string>, bad: (what: string) => void): void {
  for (const [key, all] of Object.entries(OWN) as [keyof Works, readonly WorksName[]][]) if (works[key] !== undefined && !all.includes(works.as)) bad(`"${key}" belongs to the behaviour ${all.map((a) => `"${a}"`).join(' and ')}`);
  const needs = NEEDS[works.as];
  if (needs && works[needs] === undefined) bad(`"${works.as}" needs "${needs}"`);
  if (works.taps !== undefined && works.taps !== 128 && works.taps !== 256) bad('"taps" is 128 or 256');
  if (works.hertz !== undefined && !(works.hertz >= 30_000 && works.hertz <= (works.as === 'crystal' ? 60e6 : 60_000))) bad('"hertz" is the carrier of a receiver, between 30,000 and 60,000, or the beat of a crystal up to 60 million');
  if (works.perKelvin !== undefined && !(works.perKelvin > 0 && works.perKelvin < 0.1)) bad('"perKelvin" is in volts, above 0 and below 0.1');
  if (works.sees !== undefined && !(works.sees > 0)) bad('"sees" is above 0');
  checkStores(works, bad);
  const { warms, hears, closes, cell } = works;
  if (warms) {
    if (!(warms.seconds > 0) || (warms.feels === undefined) === (warms.stirs === undefined)) bad('"warms" needs "seconds" and either "feels" or "stirs"');
    if (warms.feels !== undefined && !(warms.feels > 0)) bad('"feels" in "warms" is above 0');
    if (warms.stirs && (!rising(warms.stirs) || warms.stirs.at(-1)! > warms.seconds || warms.stirs.length > 20)) bad('"stirs" in "warms" has up to 20 rising seconds, none of them above "seconds"');
  }
  if (hears && (!(hears.pulse > 0) || (hears.lost !== undefined && !(hears.lost > 0)) || (hears.near !== undefined && !(hears.near > 0)) || (hears.far !== undefined && !(hears.far > (hears.near ?? 0))))) bad('"hears" needs "pulse" in microseconds, and everything in it is above 0');
  if (closes) {
    if (!senses.has(closes.of)) bad(`"closes" follows "${closes.of}", which is not in "senses"`);
    if (!(closes.from <= closes.to)) bad('"closes" needs "from" and a "to" that is not smaller');
    if (!closes.swings !== !closes.lasts || (closes.swings && !(closes.swings > 0 && closes.lasts! * closes.swings < 1))) bad('"swings" and "lasts" in "closes" go together, and "lasts" is shorter than one of them');
  }
  if (cell) {
    if (!senses.has(cell.of)) bad(`"cell" follows "${cell.of}", which is not in "senses"`);
    if (!(cell.kiloohms?.length >= 2) || cell.kiloohms.some(([x, k], i) => !(x > 0) || !(k > 0) || (i && (x <= cell.kiloohms[i - 1]![0] || k >= cell.kiloohms[i - 1]![1])))) bad('"kiloohms" in "cell" needs two pairs or more with rising values and falling kiloohms');
    if (!(cell.volts > 0) || !(cell.seconds > 0) || (cell.cleans && !(cell.cleans[0] > cell.volts && cell.cleans[1] > 0))) bad('"cell" needs "volts" and "seconds", and more volts in "cleans"');
    if (!(works.ohms! > 0)) bad('"ohms" of a "gas-cell" are those of its heater');
  }
}

/** Sizes of memories with two wires, in bytes. */
const SIZES = [128, 256, 512, 1024, 2048, 4096, 8192, 16384, 32768, 65536];

function checkStores({ as, stores }: Works, bad: (what: string) => void): void {
  const wants = as === 'eeprom' || as === 'fram-spi';
  if (wants !== !!stores && !(stores && as === 'fram')) bad('"stores" belongs to the behaviours "eeprom", "fram" and "fram-spi"');
  if (!stores) return;
  const { bytes, page, milliseconds, addresses } = stores;
  if (as !== 'eeprom') {
    if (!SIZES.includes(bytes) || bytes < 8192 || page !== undefined || milliseconds !== undefined || addresses !== undefined) bad('"stores" of a memory without pauses only needs "bytes", from 8192 to 65536');
    return;
  }
  if (!SIZES.includes(bytes) || !(page! > 0) || bytes % page! || !(milliseconds! > 0)) bad(`"stores" needs "bytes" (${SIZES.join(', ')}), a "page" that fits into them, and "milliseconds"`);
  const small = bytes <= 2048;
  if (small ? bytes > 256 && !(addresses! * 256 >= bytes) : addresses !== undefined) bad('a memory of 512 to 2048 bytes needs as many "addresses" as it has pieces of 256 bytes, a larger one has none');
  if (addresses !== undefined && ![1, 2, 4, 8].includes(addresses)) bad('"addresses" is 1, 2, 4 or 8');
}
