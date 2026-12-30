/** Small sums everybody needs at the bench. Volts, ohms, milliamperes and milliwatts. */

const E12 = [10, 12, 15, 18, 22, 27, 33, 39, 47, 56, 68, 82];

/** Resistor values every shop has, from 1 Ω to 10 MΩ. */
export const SHOP_OHMS: readonly number[] = [...[-1, 0, 1, 2, 3, 4, 5].flatMap((e) => E12.map((v) => Number((v * 10 ** e).toPrecision(2)))), 1e7];

/** The next value that can be bought and lets through no more current than was asked for. */
export const shopOhms = (ohms: number): number | undefined => SHOP_OHMS.find((v) => v >= ohms * (1 - 1e-9));

export interface LedSum {
  exact: number;
  ohms: number;
  /** Current and heat with the resistor that can be bought. */
  milliamps: number;
  milliwatts: number;
}

/** Resistor for LEDs in a row; undefined when the supply is too weak to light them. */
export function ledResistor(supply: number, forward: number, milliamps: number, count = 1): LedSum | undefined {
  const rest = supply - forward * count;
  if (!(rest > 0) || !(milliamps > 0)) return undefined;
  const exact = (rest / milliamps) * 1000;
  const ohms = shopOhms(exact);
  if (ohms === undefined) return undefined;
  const real = (rest / ohms) * 1000;
  return { exact, ohms, milliamps: real, milliwatts: rest * real };
}

export interface DividerSum {
  volts: number;
  milliamps: number;
}

/** Voltage between two resistors in a row. */
export function divider(supply: number, upper: number, lower: number): DividerSum | undefined {
  if (!(upper >= 0) || !(lower >= 0) || !(upper + lower > 0)) return undefined;
  return { volts: (supply * lower) / (upper + lower), milliamps: (supply / (upper + lower)) * 1000 };
}

/**
 * Two shop values that come close to a voltage without going over it. Together 3 to 30 kΩ: less wastes
 * current, more makes the signal slow.
 */
export function dividerFor(supply: number, wanted: number): [upper: number, lower: number] | undefined {
  if (!(wanted > 0) || !(wanted < supply)) return undefined;
  const values = SHOP_OHMS.filter((v) => v >= 100 && v <= 27_000);
  let best: [number, number] | undefined;
  let gap = Infinity;
  for (const upper of values)
    for (const lower of values) {
      if (upper + lower < 3000 || upper + lower > 30_000) continue;
      const off = wanted - (supply * lower) / (upper + lower);
      // Of pairs that are as good, the first and smaller one stays.
      if (off >= -1e-9 && off < gap - 1e-6) {
        gap = off;
        best = [upper, lower];
      }
    }
  return best;
}

/** Hours a battery lasts. A real one gives about four fifths of what is printed on it. */
export const batteryHours = (capacity: number, milliamps: number): number | undefined => (capacity > 0 && milliamps > 0 ? (capacity * 0.8) / milliamps : undefined);

/** "104" on a small capacitor means 10 and four zeros, in picofarads. */
export function capacitorCode(code: string): number | undefined {
  const m = /^\s*(\d{2})(\d)\s*[A-Za-z]?\s*$/.exec(code);
  if (!m) return /^\s*\d{1,2}\s*$/.test(code) && Number(code) > 0 ? Number(code) : undefined;
  const zeros = Number(m[2]);
  // 8 and 9 stand for hundredths and tenths.
  const value = Number(m[1]) * 10 ** (zeros === 8 ? -2 : zeros === 9 ? -1 : zeros);
  return zeros === 7 || value <= 0 ? undefined : Number(value.toPrecision(2));
}

export const BAND_NAMES = ['black', 'brown', 'red', 'orange', 'yellow', 'green', 'blue', 'purple', 'gray', 'white', 'gold', 'silver'] as const;
export type Band = (typeof BAND_NAMES)[number];

const TIMES: Partial<Record<Band, number>> = { gold: 0.1, silver: 0.01 };
/** Largest difference from the printed value, in percent. */
export const TOLERANCE: Partial<Record<Band, number>> = { brown: 1, red: 2, green: 0.5, blue: 0.25, purple: 0.1, gold: 5, silver: 10 };

/** Colours that make sense at a place of a resistor with four or five bands. */
export function bandChoices(place: number, bands: 4 | 5): readonly Band[] {
  const digits = bands - 2;
  if (place === 0) return BAND_NAMES.slice(1, 10);
  if (place < digits) return BAND_NAMES.slice(0, 10);
  if (place === digits) return BAND_NAMES;
  return BAND_NAMES.filter((b) => TOLERANCE[b] !== undefined);
}

export function bandsToOhms(bands: readonly Band[]): number {
  const digits = bands.slice(0, -2).reduce((v, b) => v * 10 + BAND_NAMES.indexOf(b), 0);
  const times = bands.at(-2)!;
  return Number((digits * (TIMES[times] ?? 10 ** BAND_NAMES.indexOf(times))).toPrecision(bands.length - 2));
}

/** Colour bands of a value; undefined when it has more digits than there are bands or is out of reach. */
export function ohmsToBands(ohms: number, bands: 4 | 5): Band[] | undefined {
  if (!(ohms > 0)) return undefined;
  const digits = bands - 2;
  const power = Math.floor(Math.log10(ohms * (1 + 1e-9))) - (digits - 1);
  const whole = Math.round(ohms / 10 ** power);
  if (Math.abs(whole * 10 ** power - ohms) > ohms * 1e-6 || power < -2 || power > 9) return undefined;
  const times: Band = power === -1 ? 'gold' : power === -2 ? 'silver' : BAND_NAMES[power]!;
  return [...String(whole).split('').map((d) => BAND_NAMES[Number(d)]!), times, bands === 4 ? 'gold' : 'brown'];
}
