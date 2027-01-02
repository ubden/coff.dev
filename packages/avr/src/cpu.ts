import { decode, OP, type Kind } from './decode.ts';

/** What the core has to know of a chip. All addresses of the data memory count the 32 registers and the I/O registers too. */
export interface Shape extends Kind {
  /** Where the RAM begins and where it ends. */
  ram: readonly [first: number, last: number];
  /** Words from one interrupt vector to the next. */
  vector: number;
  vectors: number;
}

/** Zero, negative and sign flag for a result of 8 bits. */
const SIGNS = Uint8Array.from({ length: 256 }, (_, r) => (r === 0 ? 2 : r > 127 ? 20 : 0));
/** Overflow turns the sign flag around as well. */
const V = 24;
const [I, T, C] = [128, 64, 1];

export const SPL = 0x5d;
export const SPH = 0x5e;
export const SREG = 0x5f;

/** Something that the program should know about. `where` is the address of the instruction in bytes. */
export type Note = (key: string, tr: string, en: string) => void;

/**
 * The core: registers, flags, stack, memories and the clock. It works through one instruction after the other until
 * something is due. Everything around it hangs on the I/O registers: who wants to know that a program reads or writes
 * one puts a function into `reads` or `writes`.
 */
export class Cpu {
  readonly shape: Shape;
  /** Registers, I/O registers and RAM in one row, as the chip has them. */
  readonly data: Uint8Array;
  readonly flash: Uint8Array;
  readonly reads: (((at: number) => number) | undefined)[] = [];
  readonly writes: (((v: number, at: number) => void) | undefined)[] = [];
  /** The bits that are really written: all of them, or the single one of sbi and cbi. It matters where writing a 1 does something. */
  mask = 255;

  pc = 0;
  sp: number;
  sreg = 0;
  /** Cycles since the chip got its power. */
  cycles = 0;
  /** The core leaves its loop when the cycles reach this. */
  limit = 0;
  /** When the next thing around the core is due, in cycles. */
  event = Infinity;
  /** One more instruction goes first, before an interrupt may come: so it is after sei, reti and writing to SREG. */
  shield = false;
  /** Interrupts that wait, one place for each vector, and how many there are. */
  readonly wants: Uint8Array;
  waiting = 0;
  /** What the sleep instruction does. */
  onSleep: () => void = () => {};
  onReset: () => void = () => {};
  onStore: (at: number) => void = () => {};
  onBreak: () => void = () => {};
  /** For a moment lpm reads something else than the program, such as the fuses. */
  special: ((z: number) => number | undefined) | undefined;
  note: Note = () => {};
  /** It stands in front of an instruction with a stop. */
  trapped = false;
  /** The lowest address the stack has reached. */
  deepest: number;

  private readonly words: number;
  /** What the loop works with, one place for each word of the program memory: the instruction, what it works on, and its length. */
  private readonly run8: Uint8Array;
  private readonly ops: Uint8Array;
  private readonly as: Uint8Array;
  private readonly bs: Int32Array;
  private readonly sizes: Uint8Array;
  private readonly stops = new Set<number>();
  private readonly three: boolean;

  constructor(shape: Shape) {
    this.shape = shape;
    this.words = shape.words;
    this.data = new Uint8Array(shape.ram[1] + 1);
    this.flash = new Uint8Array(shape.words * 2).fill(255);
    this.sp = this.deepest = shape.ram[1];
    this.wants = new Uint8Array(shape.vectors);
    this.three = shape.wide;
    const n = shape.words + 1;
    this.run8 = new Uint8Array(n).fill(OP.none);
    this.ops = new Uint8Array(n).fill(OP.none);
    this.as = new Uint8Array(n);
    this.bs = new Int32Array(n);
    this.sizes = new Uint8Array(n).fill(1);
    // Behind the last word the first one comes again.
    this.ops[shape.words] = this.run8[shape.words] = OP.wrap;
  }

  /** Puts bytes into the program memory. */
  load(bytes: Uint8Array, at = 0): void {
    this.flash.set(bytes.subarray(0, this.flash.length - at), at);
    this.read(at >> 1, Math.min(this.words, (at + bytes.length + 1) >> 1));
  }
  /** Reads these words again after they have changed. */
  read(from: number, to: number): void {
    const { flash, words, shape } = this;
    for (let i = Math.max(0, from - 1); i < to; i++) {
      const word = flash[2 * i]! | (flash[2 * i + 1]! << 8);
      const next = i + 1 < words ? flash[2 * i + 2]! | (flash[2 * i + 3]! << 8) : 0xffff;
      const { op, a, b, size } = decode(word, next, i, shape);
      this.ops[i] = op;
      this.run8[i] = this.stops.has(i) ? OP.trap : op;
      this.as[i] = a;
      this.bs[i] = b;
      this.sizes[i] = size;
    }
  }
  /** Stops in front of these places, counted in words. */
  stopAt(places: Iterable<number>): void {
    for (const i of this.stops) this.run8[i] = this.ops[i]!;
    this.stops.clear();
    for (const i of places)
      if (i >= 0 && i < this.words) {
        this.stops.add(i);
        this.run8[i] = OP.trap;
      }
  }
  sizeAt(at: number): number {
    return this.sizes[at] ?? 1;
  }
  /** It is about to call something. */
  calls(at: number): boolean {
    const op = this.ops[at];
    return op === OP.call || op === OP.rcall || op === OP.icall || op === OP.eicall;
  }

  /** An interrupt is wanted, or no longer. */
  ask(vector: number, on: boolean): void {
    if (!!this.wants[vector] === on) return;
    this.wants[vector] = on ? 1 : 0;
    this.waiting += on ? 1 : -1;
    // The loop ends after this instruction, so that the interrupt can come.
    if (on) this.limit = 0;
  }

  /** What a program reads at this address. */
  peek(at: number): number {
    if (at === SREG) return this.sreg;
    if (at === SPL) return this.sp & 255;
    if (at === SPH) return this.sp >> 8;
    const read = this.reads[at];
    if (read) return read(at) & 255;
    return at <= this.shape.ram[1] ? this.data[at]! : this.beyond(at);
  }
  poke(at: number, v: number): void {
    if (at === SREG) this.status(v);
    else if (at === SPL) this.sp = (this.sp & 0xff00) | v;
    else if (at === SPH) this.sp = (this.sp & 0xff) | (v << 8);
    else if (at > this.shape.ram[1]) this.beyond(at);
    else {
      const write = this.writes[at];
      if (write) write(v, at);
      else this.data[at] = v;
    }
  }
  private status(v: number): void {
    if (v & ~this.sreg & I) this.shield = true;
    if (this.shield) this.limit = 0;
    this.sreg = v;
  }
  private beyond(at: number): number {
    const text = `0x${at.toString(16).padStart(4, '0')}`;
    this.note('no memory', `Program ${text} adresini kullandı. Bu çipin belleği orada bitmiş durumda: yazılan kaybolur, okunan sayı rastgeledir.`, `The program used the address ${text}. The memory of this chip ends before that: what is written there is lost, and what is read is random.`);
    return 0;
  }

  /** What the flow of the program does to the stack when it is not plain RAM. */
  private low(at: number): boolean {
    return at < this.shape.ram[0] || at > this.shape.ram[1];
  }
  private pushByte(v: number): void {
    const { sp, data } = this;
    if (this.low(sp)) {
      this.note('stack', 'Yığın (stack) belleğin dışına çıktı. Ya fonksiyonlar sonsuza kadar birbirini çağırıyor ya da SP hiç ayarlanmadı.', 'The stack has left the memory. Either functions call each other without end, or SP was never set.');
      this.poke(sp, v);
    } else data[sp] = v;
    this.sp = (sp - 1) & 0xffff;
    if (sp < this.deepest) this.deepest = sp;
  }
  private popByte(): number {
    this.sp = (this.sp + 1) & 0xffff;
    return this.low(this.sp) ? this.peek(this.sp) : this.data[this.sp]!;
  }
  private pushPlace(pc: number): void {
    this.pushByte(pc & 255);
    this.pushByte((pc >> 8) & 255);
    if (this.three) this.pushByte(pc >> 16);
  }
  private popPlace(): number {
    let pc = this.three ? this.popByte() & 1 : 0;
    pc = (pc << 8) | this.popByte();
    pc = (pc << 8) | this.popByte();
    return pc % this.words;
  }

  /** Goes into the interrupt with the lowest number. Returns its vector. */
  enter(base: number): number {
    const vector = this.wants.indexOf(1);
    this.pushPlace(this.pc);
    this.sreg &= ~I;
    this.cycles += this.three ? 5 : 4;
    this.pc = base + vector * this.shape.vector;
    return vector;
  }

  /** Does the instruction at which it stands, also when there is a stop. */
  one(): void {
    const { pc } = this;
    this.run8[pc] = this.ops[pc]!;
    this.limit = this.cycles + 1;
    this.loop();
    if (this.stops.has(pc)) this.run8[pc] = OP.trap;
  }

  /**
   * A loop that only counts down, as programs wait: dec, sbiw, or subi with sbci behind it, and then brne. All rounds
   * but the last ones are done at once, and the last one in the room that is left sets the flags. Returns their cycles.
   */
  private leap(head: number, end: number, room: number): number {
    const { run8: ops, as, bs, data } = this;
    const op = ops[head]!;
    const first = as[head]!;
    let count = data[first]!;
    let [by, round, bytes] = [1, 3, 1];
    if (op === OP.subi) {
      by = bs[head]!;
      for (let i = head + 1; i < end; i++, bytes++, round++) {
        // Each of them only takes the borrow from the next register. A stop in between is not stepped over.
        if (ops[i] !== OP.sbci || bs[i] !== 0 || as[i] !== first + bytes) return 0;
        count += data[first + bytes]! * 256 ** bytes;
      }
    } else if (head + 1 !== end) return 0;
    else if (op === OP.sbiw) {
      [by, round, bytes] = [bs[head]!, 4, 2];
      count += data[first + 1]! * 256;
    } else if (op !== OP.dec) return 0;
    const rounds = Math.min(Math.floor((count - 1) / by), Math.floor((room - 1) / round));
    if (!(rounds > 0) || by === 0) return 0;
    count -= rounds * by;
    for (let i = 0; i < bytes; i++) data[first + i] = count >>> (8 * i);
    return rounds * round;
  }

  /** Works until the cycles reach the limit. */
  loop(): void {
    const { data, flash, run8: ops, as, bs, sizes, three, words } = this;
    const [low, top] = this.shape.ram;
    let { pc, sp, sreg, cycles, limit } = this;
    // When the program touches something that is more than memory, everything is put where others can see it, and taken back after.
    while (cycles < limit) {
      const a = as[pc]!;
      const b = bs[pc]!;
      switch (ops[pc]) {
        case 0: // a stop
          this.trapped = true;
          limit = 0;
          break;
        case 1: // nop
          pc++;
          cycles++;
          break;
        case 2: // movw
          data[a] = data[b]!;
          data[a + 1] = data[b + 1]!;
          pc++;
          cycles++;
          break;
        case 3: // muls
        case 4: // mulsu
        case 5: // fmul
        case 6: // fmuls
        case 7: // fmulsu
        case 80: { // mul
          const op = ops[pc]!;
          const x = op === 3 || op === 4 || op === 6 || op === 7 ? (data[a]! << 24) >> 24 : data[a]!;
          const y = op === 3 || op === 6 ? (data[b]! << 24) >> 24 : data[b]!;
          let r = (x * y) & 0xffff;
          sreg = (sreg & 0xfc) | (r >> 15);
          if (op >= 5 && op <= 7) r = (r << 1) & 0xffff;
          if (r === 0) sreg |= 2;
          data[0] = r;
          data[1] = r >> 8;
          pc++;
          cycles += 2;
          break;
        }
        case 8: { // cpc
          const d = data[a]!;
          const s = data[b]!;
          const r = d - s - (sreg & C);
          sreg = (sreg & 0xc0) | ((r & 255 ? SIGNS[r & 255]! : sreg & 2) ^ ((((d ^ s) & (d ^ r)) >> 7) & 1) * V) | ((r >> 8) & 1) | (((d ^ s ^ r) & 16) << 1);
          pc++;
          cycles++;
          break;
        }
        case 9: { // sbc
          const d = data[a]!;
          const s = data[b]!;
          const r = d - s - (sreg & C);
          sreg = (sreg & 0xc0) | ((r & 255 ? SIGNS[r & 255]! : sreg & 2) ^ ((((d ^ s) & (d ^ r)) >> 7) & 1) * V) | ((r >> 8) & 1) | (((d ^ s ^ r) & 16) << 1);
          data[a] = r;
          pc++;
          cycles++;
          break;
        }
        case 10: { // add, lsl
          const d = data[a]!;
          const s = data[b]!;
          const r = d + s;
          sreg = (sreg & 0xc0) | (SIGNS[r & 255]! ^ (((d ^ r) & (s ^ r) & 128) >> 7) * V) | (r >> 8) | (((d ^ s ^ r) & 16) << 1);
          data[a] = r;
          pc++;
          cycles++;
          break;
        }
        case 11: // cpse
          if (data[a] === data[b]) {
            const n = sizes[pc + 1]!;
            pc += 1 + n;
            cycles += 1 + n;
          } else {
            pc++;
            cycles++;
          }
          break;
        case 12: { // cp
          const d = data[a]!;
          const s = data[b]!;
          const r = d - s;
          sreg = (sreg & 0xc0) | (SIGNS[r & 255]! ^ ((((d ^ s) & (d ^ r)) >> 7) & 1) * V) | ((r >> 8) & 1) | (((d ^ s ^ r) & 16) << 1);
          pc++;
          cycles++;
          break;
        }
        case 13: { // sub
          const d = data[a]!;
          const s = data[b]!;
          const r = d - s;
          sreg = (sreg & 0xc0) | (SIGNS[r & 255]! ^ ((((d ^ s) & (d ^ r)) >> 7) & 1) * V) | ((r >> 8) & 1) | (((d ^ s ^ r) & 16) << 1);
          data[a] = r;
          pc++;
          cycles++;
          break;
        }
        case 14: { // adc, rol
          const d = data[a]!;
          const s = data[b]!;
          const r = d + s + (sreg & C);
          sreg = (sreg & 0xc0) | (SIGNS[r & 255]! ^ (((d ^ r) & (s ^ r) & 128) >> 7) * V) | (r >> 8) | (((d ^ s ^ r) & 16) << 1);
          data[a] = r;
          pc++;
          cycles++;
          break;
        }
        case 15: { // and, tst
          const r = data[a]! & data[b]!;
          data[a] = r;
          sreg = (sreg & 0xe1) | SIGNS[r]!;
          pc++;
          cycles++;
          break;
        }
        case 16: { // eor, clr
          const r = data[a]! ^ data[b]!;
          data[a] = r;
          sreg = (sreg & 0xe1) | SIGNS[r]!;
          pc++;
          cycles++;
          break;
        }
        case 17: { // or
          const r = data[a]! | data[b]!;
          data[a] = r;
          sreg = (sreg & 0xe1) | SIGNS[r]!;
          pc++;
          cycles++;
          break;
        }
        case 18: // mov
          data[a] = data[b]!;
          pc++;
          cycles++;
          break;
        case 19: { // cpi
          const d = data[a]!;
          const r = d - b;
          sreg = (sreg & 0xc0) | (SIGNS[r & 255]! ^ ((((d ^ b) & (d ^ r)) >> 7) & 1) * V) | ((r >> 8) & 1) | (((d ^ b ^ r) & 16) << 1);
          pc++;
          cycles++;
          break;
        }
        case 20: { // sbci
          const d = data[a]!;
          const r = d - b - (sreg & C);
          sreg = (sreg & 0xc0) | ((r & 255 ? SIGNS[r & 255]! : sreg & 2) ^ ((((d ^ b) & (d ^ r)) >> 7) & 1) * V) | ((r >> 8) & 1) | (((d ^ b ^ r) & 16) << 1);
          data[a] = r;
          pc++;
          cycles++;
          break;
        }
        case 21: { // subi
          const d = data[a]!;
          const r = d - b;
          sreg = (sreg & 0xc0) | (SIGNS[r & 255]! ^ ((((d ^ b) & (d ^ r)) >> 7) & 1) * V) | ((r >> 8) & 1) | (((d ^ b ^ r) & 16) << 1);
          data[a] = r;
          pc++;
          cycles++;
          break;
        }
        case 22: { // ori, sbr
          const r = data[a]! | b;
          data[a] = r;
          sreg = (sreg & 0xe1) | SIGNS[r]!;
          pc++;
          cycles++;
          break;
        }
        case 23: { // andi, cbr
          const r = data[a]! & b;
          data[a] = r;
          sreg = (sreg & 0xe1) | SIGNS[r]!;
          pc++;
          cycles++;
          break;
        }
        case 24: // ldd Z+q
        case 25: // ldd Y+q
        case 28: // lds
        case 30: // ld Z+
        case 31: // ld -Z
        case 32: // ld Y+
        case 33: // ld -Y
        case 34: // ld X
        case 35: // ld X+
        case 36: { // ld -X
          let at = b;
          let next = pc + 1;
          switch (ops[pc]) {
            case 24:
              at = ((data[30]! | (data[31]! << 8)) + b) & 0xffff;
              break;
            case 25:
              at = ((data[28]! | (data[29]! << 8)) + b) & 0xffff;
              break;
            case 28:
              next++;
              break;
            case 30: {
              at = data[30]! | (data[31]! << 8);
              const n = at + 1;
              data[30] = n;
              data[31] = n >> 8;
              break;
            }
            case 31: {
              at = ((data[30]! | (data[31]! << 8)) - 1) & 0xffff;
              data[30] = at;
              data[31] = at >> 8;
              break;
            }
            case 32: {
              at = data[28]! | (data[29]! << 8);
              const n = at + 1;
              data[28] = n;
              data[29] = n >> 8;
              break;
            }
            case 33: {
              at = ((data[28]! | (data[29]! << 8)) - 1) & 0xffff;
              data[28] = at;
              data[29] = at >> 8;
              break;
            }
            case 34:
              at = data[26]! | (data[27]! << 8);
              break;
            case 35: {
              at = data[26]! | (data[27]! << 8);
              const n = at + 1;
              data[26] = n;
              data[27] = n >> 8;
              break;
            }
            case 36: {
              at = ((data[26]! | (data[27]! << 8)) - 1) & 0xffff;
              data[26] = at;
              data[27] = at >> 8;
              break;
            }
          }
          if ((at >= low && at <= top) || at < 32) {
            data[a] = data[at]!;
            cycles += 2;
          } else {
            this.pc = pc;
            this.sp = sp;
            this.sreg = sreg;
            // The register is read in the second of the two cycles.
            this.cycles = cycles + 1;
            data[a] = this.peek(at);
            cycles = this.cycles + 1;
            limit = this.limit;
          }
          pc = next;
          break;
        }
        case 26: // std Z+q
        case 27: // std Y+q
        case 29: // sts
        case 37: // st Z+
        case 38: // st -Z
        case 39: // st Y+
        case 40: // st -Y
        case 41: // st X
        case 42: // st X+
        case 43: { // st -X
          let at = b;
          let next = pc + 1;
          const v = data[a]!;
          switch (ops[pc]) {
            case 26:
              at = ((data[30]! | (data[31]! << 8)) + b) & 0xffff;
              break;
            case 27:
              at = ((data[28]! | (data[29]! << 8)) + b) & 0xffff;
              break;
            case 29:
              next++;
              break;
            case 37: {
              at = data[30]! | (data[31]! << 8);
              const n = at + 1;
              data[30] = n;
              data[31] = n >> 8;
              break;
            }
            case 38: {
              at = ((data[30]! | (data[31]! << 8)) - 1) & 0xffff;
              data[30] = at;
              data[31] = at >> 8;
              break;
            }
            case 39: {
              at = data[28]! | (data[29]! << 8);
              const n = at + 1;
              data[28] = n;
              data[29] = n >> 8;
              break;
            }
            case 40: {
              at = ((data[28]! | (data[29]! << 8)) - 1) & 0xffff;
              data[28] = at;
              data[29] = at >> 8;
              break;
            }
            case 41:
              at = data[26]! | (data[27]! << 8);
              break;
            case 42: {
              at = data[26]! | (data[27]! << 8);
              const n = at + 1;
              data[26] = n;
              data[27] = n >> 8;
              break;
            }
            case 43: {
              at = ((data[26]! | (data[27]! << 8)) - 1) & 0xffff;
              data[26] = at;
              data[27] = at >> 8;
              break;
            }
          }
          if ((at >= low && at <= top) || at < 32) {
            data[at] = v;
            cycles += 2;
            pc = next;
          } else {
            this.pc = next;
            this.sp = sp;
            this.sreg = sreg;
            this.cycles = cycles + 2;
            this.store(at, v);
            ({ pc, sp, sreg, cycles, limit } = this);
          }
          break;
        }
        case 44: // lpm
        case 45: { // lpm Z+
          const z = data[30]! | (data[31]! << 8);
          data[a] = (this.special && this.fuses(z, cycles)) ?? flash[z & (flash.length - 1)]!;
          if (ops[pc] === 45) {
            data[30] = z + 1;
            data[31] = (z + 1) >> 8;
          }
          pc++;
          cycles += 3;
          break;
        }
        case 46: // elpm
        case 47: { // elpm Z+
          const z = data[30]! | (data[31]! << 8) | (data[0x5b]! << 16);
          data[a] = flash[z & (flash.length - 1)]!;
          if (ops[pc] === 47) {
            data[30] = z + 1;
            data[31] = (z + 1) >> 8;
            data[0x5b] = ((z + 1) >> 16) & 3;
          }
          pc++;
          cycles += 3;
          break;
        }
        case 48: // pop
          sp = (sp + 1) & 0xffff;
          if (sp >= low && sp <= top) data[a] = data[sp]!;
          else {
            this.pc = pc;
            this.sp = sp;
            this.sreg = sreg;
            this.cycles = cycles;
            data[a] = this.peek(sp);
            limit = this.limit;
          }
          pc++;
          cycles += 2;
          break;
        case 49: // push
          if (sp >= low && sp <= top) {
            data[sp] = data[a]!;
            sp--;
            if (sp < this.deepest) this.deepest = sp;
            pc++;
            cycles += 2;
          } else {
            this.pc = pc + 1;
            this.sp = sp;
            this.sreg = sreg;
            this.cycles = cycles + 2;
            this.pushByte(data[a]!);
            ({ pc, sp, sreg, cycles, limit } = this);
          }
          break;
        case 50: { // com
          const r = 255 - data[a]!;
          data[a] = r;
          sreg = (sreg & 0xe0) | SIGNS[r]! | 1;
          pc++;
          cycles++;
          break;
        }
        case 51: { // neg
          const d = data[a]!;
          const r = -d & 255;
          data[a] = r;
          sreg = (sreg & 0xc0) | (r === 128 ? 12 : SIGNS[r]!) | (r ? 1 : 0) | (((r | d) & 8) << 2);
          pc++;
          cycles++;
          break;
        }
        case 52: { // swap
          const d = data[a]!;
          data[a] = (d << 4) | (d >> 4);
          pc++;
          cycles++;
          break;
        }
        case 53: { // inc
          const r = (data[a]! + 1) & 255;
          data[a] = r;
          sreg = (sreg & 0xe1) | (r === 128 ? 12 : SIGNS[r]!);
          pc++;
          cycles++;
          break;
        }
        case 54: { // asr
          const d = data[a]!;
          const r = (d >> 1) | (d & 128);
          data[a] = r;
          sreg = (sreg & 0xe0) | (SIGNS[r]! ^ ((r >> 7) ^ (d & 1)) * V) | (d & 1);
          pc++;
          cycles++;
          break;
        }
        case 55: { // lsr
          const d = data[a]!;
          const r = d >> 1;
          data[a] = r;
          sreg = (sreg & 0xe0) | (SIGNS[r]! ^ (d & 1) * V) | (d & 1);
          pc++;
          cycles++;
          break;
        }
        case 56: { // ror
          const d = data[a]!;
          const r = (d >> 1) | ((sreg & 1) << 7);
          data[a] = r;
          sreg = (sreg & 0xe0) | (SIGNS[r]! ^ ((r >> 7) ^ (d & 1)) * V) | (d & 1);
          pc++;
          cycles++;
          break;
        }
        case 57: { // dec
          const r = (data[a]! - 1) & 255;
          data[a] = r;
          sreg = (sreg & 0xe1) | (r === 127 ? 24 : SIGNS[r]!);
          pc++;
          cycles++;
          break;
        }
        case 58: // bset
          sreg |= a;
          pc++;
          cycles++;
          break;
        case 59: // bclr
          sreg &= ~a;
          pc++;
          cycles++;
          break;
        case 60: // ijmp
          pc = (data[30]! | (data[31]! << 8)) % words;
          cycles += 2;
          break;
        case 61: // eijmp
          pc = (data[30]! | (data[31]! << 8) | (data[0x5c]! << 16)) % words;
          cycles += 2;
          break;
        case 62: // ret
        case 63: // reti
          if (ops[pc] === 63) {
            if (!(sreg & I)) {
              this.shield = true;
              limit = 0;
            }
            sreg |= I;
          }
          if (sp >= low - 1 && sp + 3 <= top) {
            if (three) {
              pc = (((data[sp + 1]! & 1) << 16) | (data[sp + 2]! << 8) | data[sp + 3]!) % words;
              sp += 3;
              cycles += 5;
            } else {
              pc = ((data[sp + 1]! << 8) | data[sp + 2]!) % words;
              sp += 2;
              cycles += 4;
            }
          } else {
            this.sp = sp;
            this.sreg = sreg;
            this.cycles = cycles;
            pc = this.popPlace();
            sp = this.sp;
            if (this.limit === 0) limit = 0;
            cycles += three ? 5 : 4;
          }
          break;
        case 64: // icall
        case 65: // eicall
        case 71: // call
        case 73: { // rcall
          const op = ops[pc];
          const back = op === 71 ? pc + 2 : pc + 1;
          const to = op === 71 || op === 73 ? b : (data[30]! | (data[31]! << 8) | (op === 65 ? data[0x5c]! << 16 : 0)) % words;
          cycles += (op === 71 ? 4 : 3) + (three ? 1 : 0);
          if (sp - 2 >= low && sp <= top) {
            data[sp] = back;
            data[sp - 1] = back >> 8;
            if (three) {
              data[sp - 2] = back >> 16;
              sp -= 3;
            } else sp -= 2;
            if (sp < this.deepest) this.deepest = sp;
            pc = to;
          } else {
            this.pc = to;
            this.sp = sp;
            this.sreg = sreg;
            this.cycles = cycles;
            this.pushPlace(back);
            ({ pc, sp, sreg, cycles, limit } = this);
          }
          break;
        }
        case 66: // sleep
          this.pc = ++pc;
          this.cycles = ++cycles;
          this.onSleep();
          limit = this.limit;
          break;
        case 67: // break
          this.pc = ++pc;
          this.cycles = ++cycles;
          this.onBreak();
          limit = this.limit;
          break;
        case 68: // wdr
          this.cycles = ++cycles;
          pc++;
          this.onReset();
          limit = this.limit;
          break;
        case 69: // spm
          this.pc = pc + 1;
          this.cycles = cycles + 1;
          this.onStore(pc);
          ({ pc, cycles, limit } = this);
          break;
        case 70: // jmp
          pc = b;
          cycles += 3;
          break;
        case 72: // rjmp
          pc = b;
          cycles += 2;
          break;
        case 74: { // adiw
          const d = data[a]! | (data[a + 1]! << 8);
          const r = (d + b) & 0xffff;
          data[a] = r;
          data[a + 1] = r >> 8;
          sreg = (sreg & 0xe0) | (r === 0 ? (d ? 3 : 2) : r > 32767 ? (d > 32767 ? 20 : 12) : d > 32767 ? 1 : 0);
          pc++;
          cycles += 2;
          break;
        }
        case 75: { // sbiw
          const d = data[a]! | (data[a + 1]! << 8);
          const r = (d - b) & 0xffff;
          data[a] = r;
          data[a + 1] = r >> 8;
          sreg = (sreg & 0xe0) | (r === 0 ? 2 : r > 32767 ? (d > 32767 ? 20 : 21) : d > 32767 ? 24 : 0);
          pc++;
          cycles += 2;
          break;
        }
        case 76: // cbi
        case 78: { // sbi
          const on = ops[pc] === 78;
          this.pc = pc + 1;
          this.sp = sp;
          this.sreg = sreg;
          this.cycles = cycles + 2;
          this.mask = b;
          this.store(a, on ? this.plain(a) | b : this.plain(a) & ~b);
          this.mask = 255;
          ({ pc, sp, sreg, cycles, limit } = this);
          break;
        }
        case 77: // sbic
        case 79: { // sbis
          const read = this.reads[a];
          let v: number;
          if (read) {
            this.pc = pc;
            this.sp = sp;
            this.sreg = sreg;
            this.cycles = cycles;
            v = read(a);
            limit = this.limit;
          } else v = data[a]!;
          if (((v & b) !== 0) === (ops[pc] === 79)) {
            const n = sizes[pc + 1]!;
            pc += 1 + n;
            cycles += 1 + n;
          } else {
            pc++;
            cycles++;
          }
          break;
        }
        case 81: { // in
          const read = this.reads[b];
          if (read || b === 0x5d || b === 0x5e) {
            this.pc = pc;
            this.sp = sp;
            this.sreg = sreg;
            this.cycles = cycles;
            data[a] = this.peek(b);
            limit = this.limit;
          } else data[a] = data[b]!;
          pc++;
          cycles++;
          break;
        }
        case 82: // out
          this.pc = pc + 1;
          this.sp = sp;
          this.sreg = sreg;
          this.cycles = cycles + 1;
          this.store(a, data[b]!);
          ({ pc, sp, sreg, cycles, limit } = this);
          break;
        case 83: // ldi
          data[a] = b;
          pc++;
          cycles++;
          break;
        case 84: // brbs
          if (sreg & a) {
            pc = b;
            cycles += 2;
          } else {
            pc++;
            cycles++;
          }
          break;
        case 85: // brbc
          if (sreg & a) {
            pc++;
            cycles++;
          } else {
            pc = b;
            cycles += 2;
          }
          break;
        case 86: // bld
          data[a] = sreg & T ? data[a]! | b : data[a]! & ~b;
          pc++;
          cycles++;
          break;
        case 87: // bst
          sreg = data[a]! & b ? sreg | T : sreg & ~T;
          pc++;
          cycles++;
          break;
        case 88: // sbrc
        case 89: // sbrs
          if (((data[a]! & b) !== 0) === (ops[pc] === 89)) {
            const n = sizes[pc + 1]!;
            pc += 1 + n;
            cycles += 1 + n;
          } else {
            pc++;
            cycles++;
          }
          break;
        case 90: // a jump to itself: nothing will change before the limit
          cycles += 2 * Math.ceil((limit - cycles) / 2);
          break;
        case 91: // in from SREG
          data[a] = sreg;
          pc++;
          cycles++;
          break;
        case 92: { // out to SREG
          const v = data[b]!;
          if (v & ~sreg & I) {
            this.shield = true;
            limit = 0;
          }
          sreg = v;
          pc++;
          cycles++;
          break;
        }
        case 94: // sei
          if (!(sreg & I)) {
            this.shield = true;
            limit = 0;
          }
          sreg |= I;
          pc++;
          cycles++;
          break;
        case 95: // the end of the memory
          pc = 0;
          break;
        case 96: // brne a few words back
          if (sreg & a) {
            pc++;
            cycles++;
          } else {
            cycles += 2;
            cycles += this.leap(b, pc, limit - cycles);
            pc = b;
          }
          break;
        default: // no instruction
          this.pc = pc;
          this.strange();
          pc++;
          cycles++;
      }
    }
    this.pc = pc;
    this.sp = sp;
    this.sreg = sreg;
    this.cycles = cycles;
  }

  private fuses(z: number, cycles: number): number | undefined {
    this.cycles = cycles;
    return this.special!(z);
  }
  /** A write of the program. What is due before it goes first. */
  private store(at: number, v: number): void {
    if (this.event <= this.cycles) this.happen();
    this.poke(at, v);
  }
  /** What stands in a register, for the instructions that change a single bit of it. */
  private plain(at: number): number {
    return this.reads[at] ? this.reads[at](at) : this.data[at]!;
  }
  /** Sees to what is due. */
  happen: () => void = () => {};

  private strange(): void {
    const at = `0x${(2 * this.pc).toString(16).padStart(4, '0')}`;
    const word = this.flash[2 * this.pc]! | (this.flash[2 * this.pc + 1]! << 8);
    if (word === 0xffff) this.note('empty', `Program ${at} adresinde boş belleğe girdi: orada komut yok. Sondan başa dönene kadar böyle gider. Programın sonuna "rjmp" ile bir döngü koy.`, `The program ran into empty memory at ${at}: there are no instructions. It goes on like this until it starts over at the beginning. Put a loop with "rjmp" at the end of the program.`);
    else this.note('no instruction', `${at} adresindeki 0x${word.toString(16).padStart(4, '0')} sayısı bu çipin bildiği bir komut değil. Dosya başka bir çip için olabilir.`, `The number 0x${word.toString(16).padStart(4, '0')} at ${at} is not an instruction that this chip knows. The file may be for another chip.`);
  }
}
