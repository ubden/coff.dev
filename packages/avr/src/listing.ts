import type { ChipPlan } from './chips.ts';
import type { Mark } from './image.ts';
import { INSTRUCTIONS, letterOf, pick, tellInstruction, type Arg, type Instruction } from './table.ts';

/** A program memory as text: each instruction with its name, and what it does in simple words. */

export interface Row {
  /** Its place in bytes. */
  at: number;
  words: number[];
  /** `text`: letters somebody can read. `data`: numbers that no way of the program leads to. */
  kind: 'code' | 'data' | 'text';
  name: string;
  args: string[];
  /** Where a jump or a call goes, in bytes. */
  to?: number;
  tr: string;
  en: string;
  cycles: string;
  /** A way through the program leads here. If not, it can be data that only looks like instructions. */
  sure: boolean;
}
/** Names for places, as they come from an assembler or an ELF file. */
export type Name = Pick<Mark, 'name' | 'at' | 'where'> & { size?: number; kind?: Mark['kind'] };

const hex = (n: number, digits = 2): string => `0x${n.toString(16).toUpperCase().padStart(digits, '0')}`;
/** Other names of the same word that say less than the plain one. */
const LESS = new Set(['ser', 'sbr', 'cbr', 'brsh', 'brlo']);
const BY_FIRST: Instruction[][] = Array.from({ length: 16 }, (_, n) =>
  INSTRUCTIONS.filter((i) => !LESS.has(i.name) && [...i.bits.slice(0, 4)].every((c, k) => (c !== '0' && c !== '1') || Number(c) === ((n >> (3 - k)) & 1))).sort((a, b) => Number(b.alias) - Number(a.alias)),
);
const MASKS = new Map<Instruction, readonly [mask: number, value: number]>(
  INSTRUCTIONS.map((i) => [i, [[...i.bits].reduce((m, c, n) => (c === '0' || c === '1' ? m | (1 << (15 - n)) : m), 0), [...i.bits].reduce((m, c, n) => (c === '1' ? m | (1 << (15 - n)) : m), 0)]]),
);

/** The line of the table for a word, the one that says most. */
export function findInstruction(word: number, plan: Pick<ChipPlan, 'large' | 'wide'>): Instruction | undefined {
  return BY_FIRST[word >> 12]!.find((i) => {
    const [mask, value] = MASKS.get(i)!;
    if ((word & mask) !== value) return false;
    // tst, clr, lsl and rol are others with the same register twice.
    if (i.alias && i.args.length === 1 && i.bits.includes('r') && pick(i.bits, 'd', word) !== pick(i.bits, 'r', word)) return false;
    if (!plan.large && /^(f?muls?u?|jmp|call)$/.test(i.name)) return false;
    return plan.wide || !/^(elpm|eijmp|eicall)$/.test(i.name);
  });
}

/** Works out the rows of a program. */
export class Listing {
  private readonly flash: Uint8Array;
  private readonly plan: ChipPlan;
  private readonly flashNames = new Map<number, string>();
  private readonly ramNames: Name[];
  private readonly registers: Map<number, string>;
  /** Words that a way of the program leads to, and words that are the second half of an instruction. */
  private readonly reached: Uint8Array;
  private readonly data: Uint8Array;
  private all: Row[] | undefined;

  constructor(flash: Uint8Array, plan: ChipPlan, names: readonly Name[] = [], code?: ReadonlySet<number>) {
    this.flash = flash;
    this.plan = plan;
    for (const n of names) if (n.where === 'flash' && (!this.flashNames.has(n.at) || n.kind === 'function')) this.flashNames.set(n.at, n.name);
    this.ramNames = names.filter((n) => n.where === 'ram').sort((a, b) => a.at - b.at);
    this.registers = new Map(plan.registers.map((r) => [r.at, r.name]));
    this.reached = new Uint8Array(flash.length >> 1);
    this.data = new Uint8Array(flash.length >> 1);
    for (const n of names) if (n.where === 'flash' && n.kind === 'data' && n.size) this.data.fill(1, n.at >> 1, (n.at + n.size + 1) >> 1);
    if (code) {
      for (const at of code) this.reached[at] = 1;
      return;
    }
    this.walk([0, ...names.filter((n) => n.where === 'flash' && n.kind === 'function').map((n) => n.at >> 1), ...Array.from({ length: plan.vectors - 1 }, (_, i) => (i + 1) * plan.vector).filter((at) => /^(r?jmp|reti)$/.test(findInstruction(this.word(at), plan)?.name ?? '')), ...(this.empty(0) ? [this.first()] : [])]);
  }
  private word(at: number): number {
    return (this.flash[2 * at] ?? 255) | ((this.flash[2 * at + 1] ?? 255) << 8);
  }
  private empty(at: number): boolean {
    return this.word(at) === 0xffff;
  }
  /** The first place with anything in it, such as that of a boot loader. */
  private first(): number {
    let at = 0;
    while (at < this.reached.length && this.empty(at)) at++;
    return at;
  }
  /** Follows all ways that a program can take. */
  private walk(from: number[]): void {
    const { plan, reached } = this;
    const open = from;
    while (open.length) {
      let at = open.pop()!;
      while (at < reached.length && !reached[at] && !this.data[at]) {
        const word = this.word(at);
        const i = findInstruction(word, plan);
        if (!i || word === 0xffff) break;
        reached[at] = 1;
        const next = at + (i.long ? 2 : 1);
        const to = this.target(i, word, at);
        if (to !== undefined) open.push(to);
        if (/^(cpse|sbr[cs]|sbi[cs])$/.test(i.name)) open.push(next + (findInstruction(this.word(next), plan)?.long ? 2 : 1));
        if (/^(r?jmp|e?ijmp|reti?)$/.test(i.name)) break;
        at = next;
      }
    }
  }
  /** Where a jump goes, in words. */
  private target(i: Instruction, word: number, at: number): number | undefined {
    const { words } = this.plan;
    if (i.args.includes('ja')) return ((pick(i.bits, 'k', word) << 16) | this.word(at + 1)) % words;
    const near = i.args.includes('j7') ? 7 : i.args.includes('j12') ? 12 : 0;
    if (!near) return undefined;
    const k = pick(i.bits, 'k', word);
    return (((at + 1 + (k >> (near - 1) ? k - (1 << near) : k)) % words) + words) % words;
  }

  /** The name of a place in the program: a label, or its address. */
  place(at: number): string {
    return this.flashNames.get(at) ?? hex(at, 4);
  }
  label(at: number): string | undefined {
    return this.flashNames.get(at);
  }
  /** The name of a place in the memory: a register, a variable, or its address. */
  memory(at: number): string {
    const register = this.registers.get(at);
    if (register) return register;
    const near = this.ramNames.findLast((n) => n.at <= at);
    if (near && at < near.at + Math.max(1, near.size ?? 1)) return at === near.at ? near.name : `${near.name}+${at - near.at}`;
    return hex(at, 4);
  }
  private argument(arg: Arg, i: Instruction, word: number, at: number): string {
    const letter = letterOf(arg);
    const v = letter ? pick(i.bits, letter, word) : 0;
    if (arg[0] === 'd' || arg[0] === 'r') {
      const kind = arg.slice(1);
      return `r${kind === 'h' || kind === 'm' ? v + 16 : kind === 'w' ? v * 2 : kind === 'p' ? 24 + v * 2 : v}`;
    }
    switch (arg) {
      case 'K': case 'Kc': return hex(v);
      case 'K6': case 'b': case 's': return String(v);
      case 'A': case 'A5': return this.registers.get(v + 0x20) ?? hex(v);
      case 'm': return this.memory(this.word(at + 1));
      case 'Y+q': case 'Z+q': return `${arg[0]}+${v}`;
      case 'j7': case 'j12': case 'ja': return this.place(2 * this.target(i, word, at)!);
      default: return arg;
    }
  }
  /** One instruction. */
  row(at: number): Row {
    const word = this.word(at);
    const i = findInstruction(word, this.plan);
    const sure = !!this.reached[at];
    if (!i) return { at: 2 * at, words: [word], kind: 'data', name: '.dw', args: [hex(word, 4)], tr: '', en: '', cycles: '', sure };
    const args = i.args.map((a) => this.argument(a, i, word, at));
    const to = this.target(i, word, at);
    return { at: 2 * at, words: i.long ? [word, this.word(at + 1)] : [word], kind: 'code', name: i.name, args, ...(to === undefined ? {} : { to: 2 * to }), ...tellInstruction(i, args), cycles: i.cycles, sure };
  }

  /** All rows, without the parts that are empty. */
  get rows(): Row[] {
    if (this.all) return this.all;
    const out: Row[] = [];
    const n = this.reached.length;
    for (let at = 0; at < n; ) {
      if (this.reached[at]) {
        const row = this.row(at);
        out.push(row);
        at += row.words.length;
        continue;
      }
      // Nobody comes here: text, numbers, or a function whose address the program works out.
      let end = at;
      while (end < n && !this.reached[end]) end++;
      if (this.empty(at)) {
        while (at < end && this.empty(at)) at++;
        continue;
      }
      const text = this.text(at, end);
      if (text) {
        out.push(text);
        at += text.words.length;
      } else if (this.data[at]) {
        const word = this.word(at);
        out.push({ at: 2 * at, words: [word], kind: 'data', name: '.dw', args: [hex(word, 4)], tr: '', en: '', cycles: '', sure: false });
        at++;
      } else {
        const row = this.row(at);
        if (at + row.words.length > end) row.words.length = end - at;
        out.push(row);
        at += row.words.length;
      }
    }
    return (this.all = out);
  }
  /** Letters that somebody can read, four of them at least and with a 0 at the end. */
  private text(at: number, end: number): Row | undefined {
    let to = 2 * at;
    while (to < 2 * end && readable(this.flash[to]!)) to++;
    if (to - 2 * at < 4 || this.flash[to] !== 0) return undefined;
    const words = Array.from({ length: Math.min(end, (to >> 1) + 1) - at }, (_, i) => this.word(at + i));
    return { at: 2 * at, words, kind: 'text', name: '.asciz', args: [`"${new TextDecoder().decode(this.flash.subarray(2 * at, to)).replaceAll('\r', '\\r').replaceAll('\n', '\\n')}"`], tr: '', en: '', cycles: '', sure: false };
  }
}
const readable = (b: number): boolean => (b >= 32 && b < 127) || b === 10 || b === 13 || b === 9 || b >= 128;

/** Texts in a program that somebody can read. */
export function texts(flash: Uint8Array, least = 5): { at: number; text: string }[] {
  const out: { at: number; text: string }[] = [];
  for (let at = 0; at < flash.length && out.length < 500; ) {
    let to = at;
    while (to < flash.length && ((flash[to]! >= 32 && flash[to]! < 127) || flash[to] === 10 || flash[to] === 13 || flash[to] === 9)) to++;
    const text = new TextDecoder().decode(flash.subarray(at, to)).trim();
    // Instructions can look like letters by chance. Words have mostly letters in them.
    if (to - at >= least && flash[to] === 0 && text.length >= 3 && text.replace(/[^A-Za-z ]/g, '').length > text.length * 0.6) out.push({ at, text });
    at = to + 1;
  }
  return out;
}
