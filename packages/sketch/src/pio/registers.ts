/** The registers of a state machine, with the bits where the data sheets have them: RP2040 3.7, RP2350 11.7. */
export interface Registers {
  clkdiv: number;
  execctrl: number;
  shiftctrl: number;
  pinctrl: number;
}

/** A piece of a register: its lowest bit and how many there are. */
export type Bits = readonly [low: number, count: number];

export const CLKDIV = { FRAC: [8, 8], INT: [16, 16] } as const;
export const EXECCTRL = { WRAP_BOTTOM: [7, 5], WRAP_TOP: [12, 5], OUT_STICKY: [17, 1], INLINE_OUT_EN: [18, 1], OUT_EN_SEL: [19, 5], JMP_PIN: [24, 5], SIDE_PINDIR: [29, 1], SIDE_EN: [30, 1] } as const;
/** Where `mov status` looks. Version 1 has more to choose from, so the bits lie elsewhere. */
export const STATUS = [{ N: [0, 4], SEL: [4, 1] }, { N: [0, 5], SEL: [5, 2] }] as const;
export const SHIFTCTRL = { IN_COUNT: [0, 5], RX_GET: [14, 1], RX_PUT: [15, 1], AUTOPUSH: [16, 1], AUTOPULL: [17, 1], IN_SHIFTDIR: [18, 1], OUT_SHIFTDIR: [19, 1], PUSH_THRESH: [20, 5], PULL_THRESH: [25, 5], FJOIN_TX: [30, 1], FJOIN_RX: [31, 1] } as const;
export const PINCTRL = { OUT_BASE: [0, 5], SET_BASE: [5, 5], SIDESET_BASE: [10, 5], IN_BASE: [15, 5], OUT_COUNT: [20, 6], SET_COUNT: [26, 3], SIDESET_COUNT: [29, 3] } as const;

const ones = (count: number): number => 2 ** count - 1;
export const read = (register: number, [low, count]: Bits): number => (register >>> low) & ones(count);
export const write = (register: number, [low, count]: Bits, value: number): number => ((register & ~(ones(count) << low)) | ((value & ones(count)) << low)) >>> 0;

/** After the power came on. */
export const RESET: Readonly<Registers> = { clkdiv: 0x00010000, execctrl: 0x0001f000, shiftctrl: 0x000c0000, pinctrl: 0x14000000 };

/** What the bits of an instruction say. `side`: undefined when it leaves these pins alone. */
export interface Instruction {
  /** 0 jmp, 1 wait, 2 in, 3 out, 4 push and pull, 5 mov, 6 irq, 7 set. */
  op: number;
  /** Bits 5 to 7: a condition, a source or a destination. */
  how: number;
  /** Bits 0 to 4: an address, a number of bits, a value. */
  arg: number;
  side: number | undefined;
  delay: number;
}

/** Reads an instruction. `side`: how many of the five bits for delay and side-set belong to side-set, and whether the first of them says if there is one. */
export function decode(word: number, side: { count: number; optional: boolean }): Instruction {
  const five = (word >> 8) & 31;
  const free = 5 - side.count;
  const off = side.count === 0 || (side.optional && !(five & 16));
  return { op: (word >> 13) & 7, how: (word >> 5) & 7, arg: word & 31, side: off ? undefined : (five >> free) & ones(side.count - Number(side.optional)), delay: five & ones(free) };
}
