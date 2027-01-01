import { compileProgram } from '../compile.ts';
import { call, type Steps } from '../later.ts';
import { attrs, func, int, kind, text, type Table } from '../native.ts';
import { parse } from '../parse.ts';
import type { Runner } from '../runner.ts';
import { str } from '../show.ts';
import { ASSERTION_ERROR, Class, EXCEPTION, Fn, hinted, Instance, keyOf, Module, NAME_ERROR, Native, NumberList, raise, Raised, Tuple, TYPE_ERROR, type Cell, type Value } from '../value.ts';
import { given } from './board.ts';

/**
 * The assembler of the rp2 module: a function of Python whose lines are instructions of a PIO. The function runs twice,
 * first to count and to find the labels, then to write the words. While it runs it knows only the words of the assembler,
 * as on the board. The codes are those of chapter 3.4 of the data sheet of the RP2040.
 */

export const PIOASM_ERROR = new Class('PIOASMError', [EXCEPTION]);

/** Places in the list that `asm_pio` makes out of a function. 1 to 3: where it lies in the memory of each PIO, -1 for nowhere. */
export const PROG = { DATA: 0, PLACE: 1, EXECCTRL: 4, SHIFTCTRL: 5, OUT: 6, SET: 7, SIDESET: 8, ORIGIN: 9 } as const;
export const PROG_LENGTH = 10;

/** The items of a tuple or a list. */
export const listOf = (v: Value): readonly Value[] | undefined => (v instanceof Tuple ? v.items : Array.isArray(v) ? v : undefined);

/** What the assembler calls the things that an instruction works with. Some depend on the instruction. */
const WORDS: Table = {
  gpio: 0,
  pins: 0,
  x: 1,
  y: 2,
  null: 3,
  pindirs: 4,
  pc: 5,
  status: 5,
  isr: 6,
  osr: 7,
  exec: 8,
  not_x: 1,
  x_dec: 2,
  not_y: 3,
  y_dec: 4,
  x_not_y: 5,
  pin: 6,
  not_osre: 7,
  noblock: 0x01,
  block: 0x21,
  iffull: 0x40,
  ifempty: 0x40,
  clear: 0x40,
  'invert(x, /)': (_: Runner, v: Value) => int(v) | 8,
  'reverse(x, /)': (_: Runner, v: Value) => int(v) | 16,
  'rel(x, /)': (_: Runner, v: Value) => int(v) | 16,
};

/** Every instruction gives this back, so that `[3]` and `.side(1)` can follow it. */
class Emit extends Instance {
  readonly asm: Assembler;
  constructor(asm: Assembler) {
    super(EMIT);
    this.asm = asm;
  }
}
const delay = (_: Runner, self: Emit, n: Value): Value => {
  self.asm.delay(int(n));
  return self;
};
const EMIT = kind('PIOASMEmit', undefined, {
  'delay(delay)': delay,
  '__getitem__(key)': delay,
  'side(value)': (_: Runner, self: Emit, v: Value) => {
    self.asm.side(int(v));
    return self;
  },
});

class Assembler {
  readonly words: number[] = [];
  /** 0: counts, 1: writes. */
  pass: 0 | 1 = 0;
  /** Bits for side-set, with the one that says whether there is any. */
  sides = 0;
  optional = false;
  target = 0;
  end: number | undefined;
  private count = 0;
  private sided = 0;
  private readonly labels = new Map<unknown, number>();
  private readonly emit = new Emit(this);

  /** The second time through: now it is known how many instructions there are and how many of them have a `.side`. */
  again(): void {
    if (this.end === undefined && this.count) this.end = this.count - 1;
    if (this.sides && this.sided !== this.count) {
      this.optional = true;
      this.sides++;
    }
    this.pass = 1;
    this.count = this.sided = 0;
  }

  delay(n: number): void {
    if (!this.pass) return;
    const most = 31 >> this.sides;
    if (n > most) hinted(PIOASM_ERROR, `Bu programda bir komutun ardından en çok ${most} adım beklenebilir: [${most}].${this.sides ? ' .side() bekleme için ayrılan bitlerden yer alır.' : ''} Daha uzun beklemek için araya nop() ekle ya da freq değerini küçült.`, `In this program an instruction can wait ${most} cycles at most: [${most}].${this.sides ? ' .side() takes some of the bits for waiting.' : ''} To wait longer add a nop() or use a smaller freq.`, 'delay too large');
    this.words[this.words.length - 1]! |= n << 8;
  }
  side(v: number): void {
    this.sided++;
    if (!this.pass) return;
    if (!this.sides) hinted(PIOASM_ERROR, 'Programda .side() var ama onun için pin ayrılmamış. Şöyle yaz: @asm_pio(sideset_init=PIO.OUT_LOW)', 'The program uses .side(), but there is no pin for it. Write @asm_pio(sideset_init=PIO.OUT_LOW)', 'no sideset');
    if (v >= 1 << this.sides) raise(PIOASM_ERROR, 'sideset too large');
    this.words[this.words.length - 1]! |= (Number(this.optional) << 12) | (v << (13 - this.sides));
  }
  wrap(): void {
    if (!this.count) raise(ASSERTION_ERROR);
    this.end = this.count - 1;
  }
  label(name: Value): void {
    if (this.pass) return;
    const key = keyOf(name);
    if (this.labels.has(key)) raise(PIOASM_ERROR, `duplicate label ${str(name)}`);
    this.labels.set(key, this.count);
  }
  word(code: number, label?: Value): Emit {
    this.count++;
    if (this.pass) {
      const at = given(label) ? this.labels.get(keyOf(label)) : 0;
      if (at === undefined) hinted(PIOASM_ERROR, `Programda label("${str(label)}") satırı yok, bu yüzden oraya atlanamaz.`, `The program has no line label("${str(label)}"), so it cannot jump there.`, `unknown label ${str(label)}`);
      this.words.push((code | at!) & 0xffff);
    }
    return this.emit;
  }

  /** The names that the function knows. */
  names(m: Runner): Map<string, Value> {
    const bits = (n: number): number => (n > 0 && n <= 32 ? n & 31 : raise(PIOASM_ERROR, `invalid bit count ${n}`));
    const queue = (code: number) => (_: Runner, a: Value, b: Value) => {
      const how = int(a) | int(b);
      // It waits unless `noblock` stands there.
      return this.word(code | ((how & 1 ? how : how | 0x20) & 0x60));
    };
    return attrs(
      {
        ...WORDS,
        'wrap_target()': () => void (this.target = this.count),
        'wrap()': () => this.wrap(),
        'label(label)': (_: Runner, name: Value) => this.label(name),
        'word(instr, label=None)': (_: Runner, code: Value, label: Value) => this.word(int(code), label),
        'nop()': () => this.word(0xa042),
        'jmp(cond, label=None)': (_: Runner, cond: Value, label: Value) => (label === null ? this.word(0, cond) : this.word(int(cond) << 5, label)),
        // `pin` is a condition of jmp too and `irq` an instruction, so both are translated here.
        'wait(polarity, src, index)': (_: Runner, level: Value, from: Value, n: Value) => this.word(0x2000 | (int(level) << 7) | ((from === 0 ? 0 : from === 6 ? 1 : 2) << 5) | int(n)),
        'in_(src, data)': (_: Runner, from: Value, n: Value) => this.word(0x4000 | (int(from) << 5) | bits(int(n))),
        'out(dest, data)': (_: Runner, to: Value, n: Value) => this.word(0x6000 | (Math.min(7, int(to)) << 5) | bits(int(n))),
        'push(value=0, value2=0)': queue(0x8000),
        'pull(value=0, value2=0)': queue(0x8080),
        'mov(dest, src)': (_: Runner, to: Value, from: Value) => this.word(0xa000 | ((int(to) === 8 ? 4 : int(to)) << 5) | int(from)),
        'irq(mod, index=None)': (_: Runner, how: Value, n: Value) => this.word(0xc000 | (n === null ? int(how) : (int(how) & 0x60) | int(n))),
        'set(dest, data)': (_: Runner, to: Value, v: Value) => {
          if (int(v) > 31) m.world.note('pio set', `PIO'nun set komutuna en çok 31 yazılabilir, ${int(v)} sığmaz. Daha büyük sayılar sm.put(...) ile gönderilir ve pull ile alınır.`, `The set instruction of the PIO takes 31 at most, ${int(v)} does not fit. Send larger numbers with sm.put(...) and take them with pull.`);
          return this.word(0xe000 | (int(to) << 5) | int(v));
        },
      },
      false,
    );
  }
}

/** What a function under @asm_pio is written with, for the suggestions of the editor. */
export const ASSEMBLER: ReadonlyMap<string, Value> = new Map([...new Assembler().names({} as Runner)].filter(([name, v]) => name !== 'word' && v instanceof Native));

/** Runs a function that knows nothing but these names. Afterwards its module is as before. */
function* apart(fn: Fn, names: Map<string, Value>, run: () => Steps): Steps {
  const cells = [...fn.module.cells].map(([name, cell]): [string, Cell, Value | undefined] => [name, cell, cell.v]);
  for (const [, cell] of cells) cell.v = undefined;
  for (const [name, v] of names) fn.module.set(name, v);
  try {
    return yield* run();
  } catch (e) {
    const name = e instanceof Raised && e.exc.cls === NAME_ERROR ? /^name '(.*)' isn't defined$/.exec(str(e.exc))?.[1] : undefined;
    if (name !== undefined && cells.some(([n, , v]) => n === name && v !== undefined))
      (e as Raised).exc.hint = {
        tr: `@asm_pio ile başlayan bir fonksiyon dışarıdaki değişkenleri görmez. ${name} için fonksiyonun içinde bir satır yaz: ${name} = ...`,
        en: `A function under @asm_pio does not see the variables outside of it. Set ${name} on a line inside of the function: ${name} = ...`,
      };
    throw e;
  } finally {
    for (const [name] of names) fn.module.set(name, undefined);
    for (const [, cell, v] of cells) cell.v = v;
  }
}

/** Ways of a pin at the start: one number, or several in a tuple. */
const pinCount = (v: Value): number => (v === null ? 0 : (listOf(v)?.length ?? 1));

export const ASM_PIO = func(
  'asm_pio(*args, out_init=None, set_init=None, sideset_init=None, side_pindir=False, in_shiftdir=0, out_shiftdir=0, autopush=False, autopull=False, push_thresh=32, pull_thresh=32, fifo_join=0, origin=-1)',
  (m: Runner, outs: Value, sets: Value, sides: Value, dirs: Value, inWay: Value, outWay: Value, push: Value, pull: Value, pushAt: Value, pullAt: Value, join: Value, origin: Value, more: Value[]) => {
    if (more.length) hinted(TYPE_ERROR, 'Parantezler eksik: fonksiyonun üstüne @asm_pio() yaz. Pinler de parantezin içinde anlatılır: @asm_pio(set_init=PIO.OUT_LOW)', 'The brackets are missing: write @asm_pio() above the function. The pins go into the brackets as well: @asm_pio(set_init=PIO.OUT_LOW)', `function takes 0 positional arguments but ${more.length} were given`);
    const asm = new Assembler();
    asm.sides = pinCount(sides);
    const execctrl = int(dirs) << 29;
    const shiftctrl = ((int(join) << 30) | ((int(pullAt) & 31) << 25) | ((int(pushAt) & 31) << 20) | (int(outWay) << 19) | (int(inWay) << 18) | (int(pull) << 17) | (int(push) << 16)) >>> 0;
    return func('dec(f)', function* (_: Runner, f: Value): Steps {
      if (!(f instanceof Fn)) return raise(TYPE_ERROR, 'asm_pio needs a function');
      const names = asm.names(m);
      yield* apart(f, names, function* () {
        yield* call(f);
        asm.again();
        yield* call(f);
        return null;
      });
      // The assembler is written in Python itself: about a tenth of a millisecond for each line, twice.
      m.took(200 * asm.words.length);
      const wraps = ((asm.end ?? 0) << 12) | (asm.target << 7);
      return [new NumberList('H', Uint16Array.from(asm.words)), -1, -1, -1, (execctrl | (Number(asm.optional) << 30) | wraps) >>> 0, shiftctrl, outs, sets, sides, origin];
    });
  },
);

/** One instruction as a text, for `sm.exec("set(pins, 1)")`. */
export const ENCODE = func('asm_pio_encode(instr, sideset_count, sideset_opt=False)', function* (m: Runner, line: Value, sides: Value, optional: Value): Steps {
  const words = text(line);
  const asm = new Assembler();
  asm.sides = int(sides);
  asm.optional = m.truth(optional);
  asm.pass = 1;
  const own = new Module('__main__');
  for (const [name, v] of asm.names(m)) if (name !== 'jmp') own.set(name, v);
  yield* call(new Fn(m.reading('<string>', () => compileProgram(parse(words), '<string>')), own));
  if (asm.words.length !== 1) raise(PIOASM_ERROR, 'expecting exactly 1 instruction');
  return asm.words[0]!;
});
