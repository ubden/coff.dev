/**
 * The words of the program memory as the instruction set manual lists them. Each word is read once into a number for
 * the instruction and two numbers for what it works on, and from then on only these are looked at.
 */

/** The numbers of the instructions. The core has a case for each, written as a bare number: only then the engine makes a jump table of it. */
export const OP = {
  trap: 0, nop: 1, movw: 2, muls: 3, mulsu: 4, fmul: 5, fmuls: 6, fmulsu: 7, cpc: 8, sbc: 9, add: 10, cpse: 11, cp: 12, sub: 13, adc: 14, and: 15, eor: 16, or: 17, mov: 18,
  cpi: 19, sbci: 20, subi: 21, ori: 22, andi: 23, lddz: 24, lddy: 25, stdz: 26, stdy: 27, lds: 28, sts: 29, ldzi: 30, lddzd: 31, ldyi: 32, ldyd: 33, ldx: 34, ldxi: 35, ldxd: 36,
  stzi: 37, stzd: 38, styi: 39, styd: 40, stx: 41, stxi: 42, stxd: 43, lpm: 44, lpmi: 45, elpm: 46, elpmi: 47, pop: 48, push: 49, com: 50, neg: 51, swap: 52, inc: 53, asr: 54, lsr: 55, ror: 56, dec: 57,
  bset: 58, bclr: 59, ijmp: 60, eijmp: 61, ret: 62, reti: 63, icall: 64, eicall: 65, sleep: 66, break: 67, wdr: 68, spm: 69, jmp: 70, call: 71, rjmp: 72, rcall: 73, adiw: 74, sbiw: 75,
  cbi: 76, sbic: 77, sbi: 78, sbis: 79, mul: 80, in: 81, out: 82, ldi: 83, brbs: 84, brbc: 85, bld: 86, bst: 87, sbrc: 88, sbrs: 89, stay: 90, insreg: 91, outsreg: 92, none: 93, sei: 94, wrap: 95,
  again: 96,
} as const;

/** What the chips differ in. */
export interface Kind {
  /** Words of program memory. */
  words: number;
  /** It multiplies, and has jmp and call. */
  large: boolean;
  /** Its program memory is larger than a pointer: elpm, eijmp and eicall. */
  wide: boolean;
}

/** One instruction: its number, what it works on, and how many words it takes. */
export interface Step {
  op: number;
  a: number;
  b: number;
  size: 1 | 2;
}

const step = (op: number, a = 0, b = 0, size: 1 | 2 = 1): Step => ({ op, a, b, size });
const NONE = step(OP.none);

/** The instruction at this word. `next` is the word behind it, `at` the place of it in words. */
export function decode(word: number, next: number, at: number, kind: Kind): Step {
  const { words, large } = kind;
  const d = (word >> 4) & 31;
  const r = (word & 15) | ((word >> 5) & 16);
  const high = 16 + ((word >> 4) & 15);
  const byte = (word & 15) | ((word >> 4) & 0xf0);
  const bit = word & 7;
  const q = bit | ((word >> 7) & 0x18) | ((word >> 8) & 0x20);
  switch (word >> 12) {
    case 0:
      if (word === 0) return step(OP.nop);
      switch ((word >> 10) & 3) {
        case 1: return step(OP.cpc, d, r);
        case 2: return step(OP.sbc, d, r);
        case 3: return step(OP.add, d, r);
      }
      if ((word & 0x300) === 0x100) return step(OP.movw, 2 * ((word >> 4) & 15), 2 * (word & 15));
      if (!large || !(word & 0x200)) return NONE;
      if ((word & 0x300) === 0x200) return step(OP.muls, high, 16 + (word & 15));
      return step([OP.mulsu, OP.fmul, OP.fmuls, OP.fmulsu][((word >> 6) & 2) | ((word >> 3) & 1)]!, 16 + ((word >> 4) & 7), 16 + bit);
    case 1: return step([OP.cpse, OP.cp, OP.sub, OP.adc][(word >> 10) & 3]!, d, r);
    case 2: return step([OP.and, OP.eor, OP.or, OP.mov][(word >> 10) & 3]!, d, r);
    case 3: return step(OP.cpi, high, byte);
    case 4: return step(OP.sbci, high, byte);
    case 5: return step(OP.subi, high, byte);
    case 6: return step(OP.ori, high, byte);
    case 7: return step(OP.andi, high, byte);
    case 8:
    case 10: return step(word & 0x200 ? (word & 8 ? OP.stdy : OP.stdz) : word & 8 ? OP.lddy : OP.lddz, d, q);
    case 9: return nine(word, next, kind, d, r);
    case 11: {
      const a = 0x20 + ((word & 15) | ((word >> 5) & 0x30));
      return word & 0x800 ? step(a === 0x5f ? OP.outsreg : OP.out, a, d) : step(a === 0x5f ? OP.insreg : OP.in, d, a);
    }
    case 12:
    case 13: {
      const to = (at + 1 + (((word & 0xfff) << 20) >> 20) + words) % words;
      return step(word >> 12 === 13 ? OP.rcall : to === at ? OP.stay : OP.rjmp, 0, to);
    }
    case 14: return step(OP.ldi, high, byte);
  }
  if (!(word & 0x800)) {
    const to = (at + 1 + (((word >> 3) & 127) << 25 >> 25) + words) % words;
    // brne a few words back may belong to a loop that only counts. The core looks at it more closely.
    return step(!(word & 0x400) ? OP.brbs : bit === 1 && to < at && at - to <= 4 ? OP.again : OP.brbc, 1 << bit, to);
  }
  if (word & 8) return NONE;
  return step([OP.bld, OP.bst, OP.sbrc, OP.sbrs][(word >> 9) & 3]!, d, 1 << bit);
}

const LOADS: readonly (number | undefined)[] = [OP.lds, OP.ldzi, OP.lddzd, undefined, OP.lpm, OP.lpmi, OP.elpm, OP.elpmi, undefined, OP.ldyi, OP.ldyd, undefined, OP.ldx, OP.ldxi, OP.ldxd, OP.pop];
const STORES: readonly (number | undefined)[] = [OP.sts, OP.stzi, OP.stzd, undefined, undefined, undefined, undefined, undefined, undefined, OP.styi, OP.styd, undefined, OP.stx, OP.stxi, OP.stxd, OP.push];
const SINGLE: readonly (number | undefined)[] = [OP.com, OP.neg, OP.swap, OP.inc, undefined, OP.asr, OP.lsr, OP.ror];

/** The words that begin with 9, where most of the special ones are. */
function nine(word: number, next: number, { words, large, wide }: Kind, d: number, r: number): Step {
  const low = word & 15;
  const part = (word >> 9) & 7;
  if (part === 0 || part === 1) {
    const op = (part ? STORES : LOADS)[low];
    if (op === undefined || ((op === OP.elpm || op === OP.elpmi) && !wide)) return NONE;
    return low === 0 ? step(op, d, next, 2) : step(op, d);
  }
  if (part >= 6) return large ? step(OP.mul, d, r) : NONE;
  if (part === 4 || part === 5) return step([OP.cbi, OP.sbic, OP.sbi, OP.sbis][(word >> 8) & 3]!, 0x20 + ((word >> 3) & 31), 1 << (word & 7));
  if (part === 3) return step(word & 0x100 ? OP.sbiw : OP.adiw, 24 + 2 * ((word >> 4) & 3), low | ((word >> 2) & 0x30));
  if (low < 8) return SINGLE[low] === undefined ? NONE : step(SINGLE[low], d);
  if (low === 10) return step(OP.dec, d);
  if (low >= 12) {
    if (!large) return NONE;
    const to = (((word >> 3) & 0x3e) | (word & 1)) * 65536 + next;
    return step(low >= 14 ? OP.call : OP.jmp, 0, to % words, 2);
  }
  if (low === 8 && !(word & 0x100)) return word & 0x80 ? step(OP.bclr, 1 << ((word >> 4) & 7)) : word === 0x9478 ? step(OP.sei) : step(OP.bset, 1 << ((word >> 4) & 7));
  switch (word) {
    case 0x9409: return step(OP.ijmp);
    case 0x9419: return wide ? step(OP.eijmp) : NONE;
    case 0x9509: return step(OP.icall);
    case 0x9519: return wide ? step(OP.eicall) : NONE;
    case 0x9508: return step(OP.ret);
    case 0x9518: return step(OP.reti);
    case 0x9588: return step(OP.sleep);
    case 0x9598: return step(OP.break);
    case 0x95a8: return step(OP.wdr);
    case 0x95c8: return step(OP.lpm);
    case 0x95d8: return wide ? step(OP.elpm) : NONE;
    case 0x95e8: return step(OP.spm);
  }
  return NONE;
}
