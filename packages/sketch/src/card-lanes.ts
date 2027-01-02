/** The pins where a chip of ST takes a memory card without SPI: clock, command and four lines for data. */
export interface CardLanes {
  /** The pins that the library takes when the program names none. */
  first: readonly number[];
  /** Every pin for each line, one list for each part of the chip that can do it. All lines have to come from the same one. */
  units: readonly (readonly (readonly number[])[])[];
  /** What is printed at a pin. */
  name: (pin: number) => string;
}

const USUAL = 'PC12 PD2 PC8 PC9 PC10 PC11';
/**
 * From the pin tables of ST's package for Arduino (PinMap_SD_CK and its neighbours in PeripheralPins.c), where the first pin of a table is the one that counts.
 * Only for boards whose variant switches this part of the chip on: the F411 is not among them.
 */
const CHIPS: readonly (readonly [chip: RegExp, first: string, units: readonly string[]])[] = [
  [/^STM32(F401R|F407V|F429Z|L476R)/, USUAL, [USUAL]],
  [/^STM32F446R/, 'PB2 PD2 PC8 PB0 PB1 PC11', ['PB2/PC12 PD2 PC8 PB0/PC9 PB1/PC10 PC11']],
  // The first pins of its tables belong to two different parts of the chip, so a program has to name some.
  [/^STM32F767Z/, 'PC12 PD2 PB14 PB15 PB3 PB4', [USUAL, 'PD6 PD7 PB14/PG9 PB15/PG10 PB3/PG11 PB4/PG12']],
];

/** `pin`: the number of a pin of the chip on this board. */
export function cardLanes(chip: string, pin: (name: string) => number | undefined, printed: (pin: number) => string | undefined): CardLanes | undefined {
  const row = CHIPS.find(([model]) => model.test(chip));
  if (!row) return undefined;
  const names = new Map<number, string>();
  const numbers = (words: string): number[] =>
    words.split('/').flatMap((name) => {
      const n = pin(name);
      if (n === undefined) return [];
      const own = printed(n);
      names.set(n, own && own !== name ? `${own} (${name})` : name);
      return [n];
    });
  const [, first, units] = row;
  const all = units.map((unit) => unit.split(' ').map(numbers));
  const usual = first.split(' ').flatMap(numbers);
  return usual.length === 6 ? { first: usual, units: all, name: (n) => names.get(n) ?? printed(n) ?? String(n) } : undefined;
}
