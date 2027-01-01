import { limitOf, type Item } from '@coff/catalog';

/** What a chip does: its program runs, it waits for an interrupt, it sleeps and goes on where it stopped, it sleeps and starts again, or its radio is on. */
export type ChipState = 'run' | 'idle' | 'light' | 'deep' | 'wifi' | 'bluetooth';

/** Milliamperes. A state that the maker gives no number for is left out. */
type Draw = { run: number } & Partial<Record<ChipState, number>>;

const draw = (run: number, idle?: number, light?: number, deep?: number, wifi?: number, bluetooth?: number): Draw => ({
  run,
  ...(idle === undefined ? {} : { idle }),
  ...(light === undefined ? {} : { light }),
  ...(deep === undefined ? {} : { deep }),
  ...(wifi === undefined ? {} : { wifi }),
  ...(bluetooth === undefined ? {} : { bluetooth }),
});

/** The middle between both cores waiting and both working: one core at work. The S3, for which the maker gives all three, comes out 3 % apart. */
const one = (waiting: number, both: number): number => (waiting + both) / 2;

/**
 * What the chips take themselves, from the typical values at 25 °C of their data sheets. Everywhere: one core at work
 * at the speed of the board, the clocks of the peripherals off as the cores of Arduino leave most of them, the radio
 * listening without a pause. A chip behind a linear regulator takes the same current from the source of the board.
 */
const CHIPS: readonly (readonly [RegExp, Draw])[] = [
  // ESP-WROOM-02 data sheet 3.7, table 4-3. Light sleep without a connection: low power solutions 1.5, table 1-1.
  [/ESP8266/, draw(15, undefined, 0.4, 0.02, 56)],
  // Data sheet 1.9, tables 5-7 to 5-9.
  [/ESP32-S2/, draw(23, 20, 0.75, 0.025, 63)],
  // Data sheet 2.2, tables 5-7 to 5-10.
  [/ESP32-S3/, draw(51.2, 32.9, 0.24, 0.007, 88, 93)],
  // Data sheet 2.5, tables 5-7 to 5-9. Bluetooth: ESP32-C3-MINI-1 data sheet 2.3.
  [/ESP32-C3/, draw(23, 16, 0.13, 0.005, 84, 86)],
  // Data sheet 1.5, tables 5-7 to 5-12, the plain loop.
  [/ESP32-C5/, draw(26, 18, 0.25, 0.012, 87, 79)],
  // Data sheet 1.6, tables 5-7 to 5-11.
  [/ESP32-C6/, draw(27, 17, 0.18, 0.007, 78, 71)],
  // Data sheet 1.3, tables 5-6 to 5-9.
  [/ESP32-H2/, draw(10, 6, 0.085, 0.007, undefined, 24)],
  // Data sheet of chip revision 1.3, tables 5-7 and 5-8. It has no radio of its own.
  [/ESP32-P4/, draw(70, 35, 3.5, 0.025)],
  // Data sheet 5.3, tables 4-2 and 5-4: 30 to 68 mA at 240 MHz, 95 to 100 mA while it listens.
  [/ESP32|ESP-WROOM-32/, draw(one(30, 68), 30, 0.8, 0.01, 97.5, 97.5)],
  // RP2040 data sheet 14, figure 173 and table 658, and the list in pico_low_power of the SDK. With the radio chip of a Pico W: CYW43439, table 38.
  [/RP2040/, draw(one(10.4, 28.5), 10.4, 1.2, undefined, one(10.4, 28.5) + 43, one(10.4, 28.5) + 23.3)],
  // RP2350 data sheet 9, table 1693, and the same list.
  [/RP2350/, draw(11.78, 7.59, 3.7, 0.166, 11.78 + 43, 11.78 + 23.3)],
  // DS40001882, table 37-8.
  [/SAMD21/, draw(6.32, 2.04, 0.0027)],
  // Product specifications, electrical specification, with the linear regulator inside the chip.
  [/nRF52840/, draw(6.3, 0.418, 0.00235, 0.0004, undefined, 10.1)],
  [/nRF52833/, draw(5.6, 0.342, 0.0018, 0.0006, undefined, 10.5)],
  // R01DS0355EJ0110, tables 2.11 and 2.12.
  [/RA4M1/, draw(8.3, 3.3, 0.0008)],
  // AN12245, tables 7 and 8, and the data sheet, table 13.
  [/RT1062/, draw(73.61, 11.732, 1.467, 0.02)],
  // ST data sheets: DS5319, DS9826, DS9773, DS9866, DS9118, DocID026415, DS9716, DS10086, DS10314, DS8626, DS9405, DS10693, DS11532.
  [/STM32F103/, draw(27, 5.5, 0.014, 0.002)],
  [/STM32F072/, draw(13.66, 3.66, 0.0062, 0.0035)],
  [/STM32F030/, draw(11.66, undefined, 0.0079, 0.0053)],
  [/STM32F303.[68]/, draw(25.44, 6.54, 0.00915, 0.00299)],
  [/STM32F303.[BC]/, draw(28.24, 7.24, 0.01052, 0.00325)],
  [/STM32F303.[DE]/, draw(27.54, 7.64, 0.00951, 0.00307)],
  [/STM32F401.[BC]/, draw(21.2, 5.2, 0.042, 0.0021)],
  [/STM32F401/, draw(21.6, 5.3, 0.042, 0.0021)],
  [/STM32F411/, draw(22.5, 3, 0.0431, 0.0021)],
  [/STM32F407/, draw(40, 12, 0.31, 0.0022)],
  [/STM32F429/, draw(44, 21, 0.29, 0.0022)],
  [/STM32F446/, draw(46, undefined, 0.15, 0.00203)],
  [/STM32F767/, draw(92, 18, 0.42, 0.0024)],
  // DS12232, DS13560, DS12589, DS12288, DS10668, DS10685, DS10002, DS11451, DS10198, DS13867.
  [/STM32G071/, draw(6.3, 1.8, 0.0034, 0.0002)],
  [/STM32G0B1/, draw(8.6, 1.9, 0.0033, 0.0002)],
  [/STM32G431/, draw(25.5, 7.4, 0.059, 0.00012)],
  [/STM32G474/, draw(29.5, 6.6, 0.0805, 0.00013)],
  [/STM32L031/, draw(5.1, 1.5, 0.00038, 0.000255)],
  [/STM32L073/, draw(7.15, 1.75, 0.00043, 0.00029)],
  [/STM32L152/, draw(8.7, 1.75, 0.00056, 0.00029)],
  [/STM32L432/, draw(8.53, 2.23, 0.00106, 0.00009)],
  [/STM32L476/, draw(10.2, 2.96, 0.00118, 0.00015)],
  [/STM32C031/, draw(3.4, 1.2, 0.08, 0.00745)],
  // DS40002173C, table 32-5, 16 MHz and 5 V. The clock that wakes it runs.
  [/ATmega4809/, draw(8.6, 2.3, 0.00204)],
  // DS40002211A, figures 32-2, 32-7 and 32-12. For this and the next chips the watchdog that wakes them runs.
  [/ATmega2560/, draw(20.3, 5.45, 0.007)],
  // 2586Q, figures 22-2, 22-7 and 22-12, 16.5 MHz and 5 V.
  [/ATtiny85/, draw(9.6, 2.5, 0.0064)],
  // 7766J, figures 30-4, 30-8 and 30-11.
  [/ATmega32U4/, draw(12.6, 5.5, 0.0115)],
  // 7810D, section 28.3, and 42735B, figure 34-12.
  [/ATmega328P/, draw(9.2, 1.9, 0.0066)],
];

/** The same chips at 3.3 V and 8 MHz. */
const SLOW: readonly (readonly [RegExp, Draw])[] = [
  [/ATmega32U4/, draw(4.2, 1.6, 0.0055)],
  [/ATmega328P/, draw(2.8, 0.49, 0.0042)],
];

/** What to take when a state has no number: the next one that needs more. */
const ELSE: Record<ChipState, readonly ChipState[]> = { run: [], idle: [], light: ['idle'], deep: ['light', 'idle'], wifi: [], bluetooth: ['wifi'] };

/** Amperes that the chip of a board takes for itself. Undefined when no source is known. */
export function chipAmps(item: Item, does: ChipState): number | undefined {
  if (!item.chip) return undefined;
  const [brain = '', radio] = item.chip.split(' + ');
  const find = (name: string, list = CHIPS) => list.find(([model]) => model.test(name))?.[1];
  const own = (limitOf(item, 'logicVolts')?.value ?? 5) < 4 ? find(brain, SLOW) ?? find(brain) : find(brain);
  if (!own) return undefined;
  // A second chip with the radio takes what it takes while it listens.
  const beside = radio && (does === 'wifi' || does === 'bluetooth') ? find(/NINA-W102/.test(radio) ? 'ESP32' : radio)?.[does] : undefined;
  if (beside !== undefined) return (own.run + beside) / 1000;
  return (own[does] ?? ELSE[does].map((s) => own[s]).find((n) => n !== undefined) ?? own.run) / 1000;
}
