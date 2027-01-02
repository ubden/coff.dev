import { describe, expect, it } from 'vitest';
import { CHIPS, type ChipPlan } from '../src/chips.ts';
import { Cpu } from '../src/cpu.ts';
import { decode, OP } from '../src/decode.ts';
import { fill, fixed, INSTRUCTIONS, letterOf } from '../src/table.ts';
import { build } from './bench.ts';

/** The flags as the manual gives them for each instruction: sums of single bits (AVR Instruction Set Manual, chapter 6). */
const bit = (v: number, n: number): number => (v >> n) & 1;
const not = (v: number): number => 1 - v;
interface Flags { H?: number; S?: number; V?: number; N?: number; Z?: number; C?: number; T?: number; I?: number }
const pack = (f: Flags, before: number): number => {
  let sreg = before;
  for (const [i, k] of (['C', 'Z', 'N', 'V', 'S', 'H', 'T', 'I'] as const).entries()) if (f[k] !== undefined) sreg = f[k] ? sreg | (1 << i) : sreg & ~(1 << i);
  return sreg;
};
const sign = (f: Flags): Flags => ({ ...f, S: f.N! ^ f.V! });
const plus = (d: number, r: number, carry: number): [number, Flags] => {
  const R = (d + r + carry) & 255;
  const over = (n: number) => (bit(d, n) & bit(r, n)) | (bit(r, n) & not(bit(R, n))) | (not(bit(R, n)) & bit(d, n));
  return [R, sign({ H: over(3), C: over(7), V: (bit(d, 7) & bit(r, 7) & not(bit(R, 7))) | (not(bit(d, 7)) & not(bit(r, 7)) & bit(R, 7)), N: bit(R, 7), Z: Number(R === 0) })];
};
const minus = (d: number, r: number, carry: number, zero?: number): [number, Flags] => {
  const R = (d - r - carry) & 255;
  const under = (n: number) => (not(bit(d, n)) & bit(r, n)) | (bit(r, n) & bit(R, n)) | (bit(R, n) & not(bit(d, n)));
  return [R, sign({ H: under(3), C: under(7), V: (bit(d, 7) & not(bit(r, 7)) & not(bit(R, 7))) | (not(bit(d, 7)) & bit(r, 7) & bit(R, 7)), N: bit(R, 7), Z: Number(R === 0) & (zero ?? 1) })];
};
const logic = (R: number): [number, Flags] => [R, sign({ V: 0, N: bit(R, 7), Z: Number(R === 0) })];
const shift = (R: number, out: number): [number, Flags] => [R, sign({ C: out, N: bit(R, 7), Z: Number(R === 0), V: bit(R, 7) ^ out })];

/** What each instruction makes of two bytes. Nothing for the result: it only compares. */
const MODEL: Record<string, (d: number, r: number, sreg: number) => [number | undefined, Flags]> = {
  add: (d, r) => plus(d, r, 0), adc: (d, r, s) => plus(d, r, s & 1), sub: (d, r) => minus(d, r, 0), sbc: (d, r, s) => minus(d, r, s & 1, bit(s, 1)),
  subi: (d, r) => minus(d, r, 0), sbci: (d, r, s) => minus(d, r, s & 1, bit(s, 1)), cp: (d, r) => [undefined, minus(d, r, 0)[1]], cpi: (d, r) => [undefined, minus(d, r, 0)[1]], cpc: (d, r, s) => [undefined, minus(d, r, s & 1, bit(s, 1))[1]],
  and: (d, r) => logic(d & r), andi: (d, r) => logic(d & r), or: (d, r) => logic(d | r), ori: (d, r) => logic(d | r), sbr: (d, r) => logic(d | r), cbr: (d, r) => logic(d & (255 - r)), eor: (d, r) => logic(d ^ r),
  mov: (_d, r) => [r, {}], ldi: (_d, r) => [r, {}],
};
const SINGLE: Record<string, (d: number, sreg: number) => [number | undefined, Flags]> = {
  com: (d) => [255 - d, { ...logic(255 - d)[1], C: 1 }],
  neg: (d) => {
    const R = -d & 255;
    return [R, sign({ H: bit(R, 3) | bit(d, 3), V: Number(R === 128), N: bit(R, 7), Z: Number(R === 0), C: Number(R !== 0) })];
  },
  inc: (d) => [(d + 1) & 255, sign({ V: Number(d === 127), N: bit(d + 1, 7), Z: Number(d === 255) })],
  dec: (d) => [(d - 1) & 255, sign({ V: Number(d === 128), N: bit(d - 1, 7), Z: Number(d === 1) })],
  lsr: (d) => shift(d >> 1, d & 1), asr: (d) => shift((d >> 1) | (d & 128), d & 1), ror: (d, s) => shift((d >> 1) | ((s & 1) << 7), d & 1),
  lsl: (d) => plus(d, d, 0), rol: (d, s) => plus(d, d, s & 1), tst: (d) => logic(d), clr: () => logic(0), ser: () => [255, {}], swap: (d) => [((d << 4) | (d >> 4)) & 255, {}],
};
const cpu = (code: string, plan: ChipPlan = CHIPS.atmega328p): Cpu => {
  const c = new Cpu(plan);
  c.load(build(code, plan.id).flash);
  return c;
};
const BYTES = [0, 1, 2, 7, 8, 9, 15, 16, 17, 85, 127, 128, 129, 170, 240, 247, 248, 254, 255];

describe('instructions', () => {
  it('works out bytes and flags as the manual says', () => {
    for (const [name, model] of Object.entries(MODEL)) {
      const number = INSTRUCTIONS.find((i) => i.name === name)!.args[1]![0] === 'K';
      for (const r of BYTES) {
        const c = cpu(`${name} r20, ${number ? r : 'r19'}`);
        for (const d of BYTES)
          for (const sreg of [0, 1, 2, 3, 0xff]) {
            Object.assign(c, { pc: 0, sreg, cycles: 0 });
            c.data[20] = d;
            c.data[19] = r;
            c.one();
            const [result, flags] = model(d, r, sreg);
            expect([name, d, r, sreg, c.data[20], c.sreg, c.cycles, c.pc]).toEqual([name, d, r, sreg, result ?? d, pack(flags, sreg), 1, 1]);
          }
      }
    }
  });
  it('works on single registers', () => {
    for (const [name, model] of Object.entries(SINGLE)) {
      const c = cpu(`${name} r20`);
      for (let d = 0; d < 256; d++)
        for (const sreg of [0, 1, 0xff]) {
          Object.assign(c, { pc: 0, sreg, cycles: 0 });
          c.data[20] = d;
          c.one();
          const [result, flags] = model(d, sreg);
          expect([name, d, sreg, c.data[20], c.sreg, c.cycles]).toEqual([name, d, sreg, result, pack(flags, sreg), 1]);
        }
    }
  });
  it('adds and takes away from pairs', () => {
    for (const name of ['adiw', 'sbiw'])
      for (const k of [0, 1, 32, 63]) {
        const c = cpu(`${name} r26, ${k}`);
        for (const d of [0, 1, 31, 62, 63, 64, 255, 256, 32767, 32768, 32799, 65472, 65473, 65535]) {
          Object.assign(c, { pc: 0, sreg: 0xff, cycles: 0 });
          c.data[26] = d;
          c.data[27] = d >> 8;
          c.one();
          const R = (name === 'adiw' ? d + k : d - k) & 0xffff;
          const [h, r15] = [bit(d, 15), bit(R, 15)];
          const flags = name === 'adiw' ? { V: not(h) & r15, C: not(r15) & h } : { V: h & not(r15), C: r15 & not(h) };
          expect([name, k, d, c.data[26]! | (c.data[27]! << 8), c.sreg, c.cycles]).toEqual([name, k, d, R, pack(sign({ ...flags, N: r15, Z: Number(R === 0) }), 0xff), 2]);
        }
      }
  });
  it('multiplies with and without signs', () => {
    const signed = (v: number) => (v > 127 ? v - 256 : v);
    const ways: Record<string, (d: number, r: number) => number> = { mul: (d, r) => d * r, muls: (d, r) => signed(d) * signed(r), mulsu: (d, r) => signed(d) * r, fmul: (d, r) => d * r, fmuls: (d, r) => signed(d) * signed(r), fmulsu: (d, r) => signed(d) * r };
    for (const [name, work] of Object.entries(ways)) {
      const c = cpu(`${name} r20, r19`);
      for (const d of BYTES)
        for (const r of BYTES) {
          Object.assign(c, { pc: 0, sreg: 0, cycles: 0 });
          c.data[20] = d;
          c.data[19] = r;
          c.one();
          const product = work(d, r) & 0xffff;
          const R = name[0] === 'f' ? (product << 1) & 0xffff : product;
          expect([name, d, r, c.data[0]! | (c.data[1]! << 8), c.sreg, c.cycles]).toEqual([name, d, r, R, pack({ C: product >> 15, Z: Number(R === 0) }, 0), 2]);
        }
    }
  });
  it('moves flags and single bits', () => {
    for (const [i, f] of [...'cznvshti'].entries()) {
      const set = cpu(`se${f === 't' ? 't' : f}`);
      if (f !== 't') {
        set.one();
        expect([f, set.sreg]).toEqual([f, 1 << i]);
        const clear = cpu(`cl${f}`);
        clear.sreg = 255;
        clear.one();
        expect([f, clear.sreg]).toEqual([f, 255 - (1 << i)]);
      }
    }
    const c = cpu('bst r5, 3\nbld r6, 7\nclt\nbld r6, 0\nset\nbset 0\nbclr 6');
    c.data[5] = 8;
    c.data[6] = 1;
    c.one();
    expect(c.sreg).toBe(64);
    c.one();
    expect(c.data[6]).toBe(129);
    c.one();
    c.one();
    expect(c.data[6]).toBe(128);
    c.one();
    c.one();
    expect(c.sreg).toBe(65);
    c.one();
    expect(c.sreg).toBe(1);
  });

  it('takes the cycles of the manual for jumps and branches', () => {
    // Cycles and where it goes, in words.
    const go = (code: string, before: (c: Cpu) => void = () => {}, plan = CHIPS.atmega328p): [number, number] => {
      const c = cpu(code, plan);
      before(c);
      c.one();
      return [c.cycles, c.pc];
    };
    expect(go('rjmp x\nnop\nx: nop')).toEqual([2, 2]);
    expect(go('jmp x\nnop\nx: nop')).toEqual([3, 3]);
    expect(go('breq x\nnop\nx: nop')).toEqual([1, 1]);
    expect(go('breq x\nnop\nx: nop', (c) => (c.sreg = 2))).toEqual([2, 2]);
    expect(go('brcc x\nnop\nx: nop')).toEqual([2, 2]);
    expect(go('cpse r1, r2\nnop\nnop')).toEqual([2, 2]);
    expect(go('cpse r1, r2\njmp 0\nnop')).toEqual([3, 3]);
    expect(go('cpse r1, r2\njmp 0\nnop', (c) => (c.data[1] = 1))).toEqual([1, 1]);
    expect(go('sbrs r1, 4\nlds r1, 0x100\nnop', (c) => (c.data[1] = 16))).toEqual([3, 3]);
    expect(go('sbrc r1, 4\nnop\nnop', (c) => (c.data[1] = 16))).toEqual([1, 1]);
    expect(go('sbis 0x1e, 0\nnop\nnop', (c) => (c.data[0x3e] = 1))).toEqual([2, 2]);
    expect(go('sbic 0x1e, 0\nnop\nnop', (c) => (c.data[0x3e] = 1))).toEqual([1, 1]);
    expect(go('ijmp', (c) => (c.data[31] = 1))).toEqual([2, 256]);
    // Chips with more than 128 KB put three bytes on the stack.
    for (const [plan, more] of [[CHIPS.atmega328p, 0], [CHIPS.atmega2560, 1]] as const) {
      expect(go('rcall x\nnop\nx: nop', undefined, plan)).toEqual([3 + more, 2]);
      expect(go('call x\nnop\nx: nop', undefined, plan)).toEqual([4 + more, 3]);
      expect(go('icall', (c) => (c.data[30] = 9), plan)).toEqual([3 + more, 9]);
      const c = cpu('call x\nnop\nx: ret', plan);
      c.one();
      expect(c.sp).toBe(plan.ram[1] - 2 - more);
      c.one();
      expect([c.cycles, c.pc, c.sp]).toEqual([8 + 2 * more, 2, plan.ram[1]]);
    }
    const mega = cpu('ldi r16, 1\nout 0x3c, r16\neijmp', CHIPS.atmega2560);
    for (let i = 0; i < 3; i++) mega.one();
    expect(mega.pc).toBe(65536);
  });

  it('reads and writes the memory in all its ways', () => {
    const run = (code: string, steps: number, before: (c: Cpu) => void = () => {}): Cpu => {
      const c = cpu(code);
      c.data.set([11, 12, 13, 14, 15, 16], 0x200);
      for (const at of [26, 28, 30]) {
        c.data[at] = 2;
        c.data[at + 1] = 2;
      }
      before(c);
      for (let i = 0; i < steps; i++) c.one();
      return c;
    };
    const ld = run('ld r0, X\nld r1, X+\nld r2, X\nld r3, -X\nld r4, Y+\nld r5, -Y\nld r6, Z+\nld r7, -Z\nldd r8, Y+3\nldd r9, Z+2\nlds r10, 0x205', 11);
    expect([...ld.data.subarray(0, 11)]).toEqual([13, 13, 14, 13, 13, 13, 13, 13, 16, 15, 16]);
    expect(ld.cycles).toBe(22);
    const st = run('st X, r0\nst X+, r1\nst -X, r2\nst Y+, r3\nst -Y, r4\nst Z+, r5\nst -Z, r6\nstd Y+1, r7\nstd Z+2, r8\nsts 0x206, r9', 10, (c) => c.data.set([20, 21, 22, 23, 24, 25, 26, 27, 28, 29]));
    expect([...st.data.subarray(0x200, 0x207)]).toEqual([11, 12, 26, 27, 28, 16, 29]);
    expect(st.cycles).toBe(20);
    const stack = run('push r0\npush r1\npop r2\npop r3', 4, (c) => c.data.set([7, 8]));
    expect([stack.data[2], stack.data[3], stack.sp, stack.cycles]).toEqual([8, 7, 0x8ff, 8]);
    const flash = run('ldi r30, lo8(t)\nldi r31, hi8(t)\nlpm\nlpm r1, Z\nlpm r2, Z+\nlpm r3, Z+\nmovw r4, r30\nnop\nt: .byte 65, 66', 7);
    expect([...flash.data.subarray(0, 6)]).toEqual([65, 65, 65, 66, 18, 0]);
    expect(flash.cycles).toBe(15);
    const far = cpu('ldi r16, 1\nout 0x3b, r16\nldi r30, 0xff\nldi r31, 0xff\nelpm r0, Z+\nelpm r1, Z', CHIPS.atmega2560);
    far.flash[0x1ffff] = 77;
    far.flash[0x20000] = 78;
    for (let i = 0; i < 6; i++) far.one();
    expect([far.data[0], far.data[1], far.data[0x5b]]).toEqual([77, 78, 2]);
  });

  it('knows each word of the table, and only those', () => {
    const plain = INSTRUCTIONS.filter((i) => !i.alias);
    const names = Object.fromEntries(Object.entries(OP).map(([k, v]) => [v, k]));
    const same: Record<string, string> = { ldd: 'ldd', std: 'std', sei: 'bset', insreg: 'in', outsreg: 'out', stay: 'rjmp', again: 'brbc' };
    let seen = 0;
    for (let word = 0; word < 65536; word++) {
      const found = plain.find((i) => [...i.bits].every((c, n) => (c !== '0' && c !== '1') || Number(c) === bit(word, 15 - n)));
      const { op, size } = decode(word, 0, 100, CHIPS.atmega2560);
      const name = names[op]!;
      if (found) {
        seen++;
        // ldxi is ld with X+, and so on.
        const way = /^(ld|st)d?([xyz])([id]?)$/.exec(name);
        const pointer = way && !/^(ldd|std)[zy]$/.test(name) ? `${way[3] === 'd' ? '-' : ''}${way[2]!.toUpperCase()}${way[3] === 'i' ? '+' : ''}` : undefined;
        const base = pointer ? way![1]! : (same[name] ?? name.replace(/^(ldd|std)[zy]$/, '$1').replace(/^(e?lpm)i$/, '$1'));
        expect([word.toString(16), base, size]).toEqual([word.toString(16), found.name, found.long ? 2 : 1]);
        if (pointer) expect([name, found.args]).toEqual([name, expect.arrayContaining([pointer])]);
      } else expect([word.toString(16), name]).toEqual([word.toString(16), 'none']);
    }
    expect(seen).toBeGreaterThan(60_000);
  });
  it('puts numbers into words and takes them out again', () => {
    for (const i of INSTRUCTIONS) {
      expect([i.name, i.bits.length]).toEqual([i.name, 16]);
      for (const a of i.args) if (letterOf(a)) expect(i.bits).toContain(letterOf(a));
    }
    expect(fixed('10q0qq0ddddd1qqq') | fill('10q0qq0ddddd1qqq', 'q', 63) | fill('10q0qq0ddddd1qqq', 'd', 31)).toBe(0xadff);
  });
  it('has the instructions that each chip has', () => {
    expect(() => build('mul r0, r1', 'attiny85')).toThrow('does not know mul');
    expect(() => build('jmp 0', 'attiny85')).toThrow('rjmp');
    expect(() => build('elpm r0, Z', 'atmega328p')).toThrow('does not know elpm');
    expect(build('movw r0, r30\nlpm r5, Z+\nadiw r24, 1', 'attiny85').size).toBe(6);
  });
});
