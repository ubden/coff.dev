import { memory } from '../../core.ts';
import { Lasting } from '../../lasting.ts';
import { EXECCTRL, PINCTRL, SHIFTCTRL, write, type Bits, type Registers } from '../../pio/registers.ts';
import { call, got, wait, type Steps } from '../later.ts';
import { apply, data, int, kind, MISSING, register, room, type Table } from '../native.ts';
import type { Runner } from '../runner.ts';
import { bare, Bytes, Class, Fn, hinted, Instance, isInt, MemoryView, NumberList, OS_ERROR, raise, TYPE_ERROR, typeOf, VALUE_ERROR, type Value } from '../value.ts';
import { callable, CLOCK, core, errno, given } from './board.ts';
import { pinAt, pinOf } from './pins.ts';
import { ASM_PIO, ENCODE, listOf, PIOASM_ERROR, PROG, PROG_LENGTH } from './rp2-asm.ts';
import { DMA, DMA_TIMER } from './rp2-dma.ts';
import { Machine as Port, pioOf } from './rp2-pio.ts';

/** The rp2 module: what only a Pico has. Signatures and errors are those of MicroPython for the rp2. */

/** Steps of the clock in which a state machine can go: once in 1 to 65536 of them, in 256ths. */
function divider(m: Runner, freq: number): number {
  if (freq < 0) return 0x10000;
  if (!freq) return 0;
  const clock = CLOCK(m);
  const div = Math.floor((clock * 256) / freq);
  const [low, high] = [Math.ceil(clock / 65536), clock / 1e6];
  if (div < 256 || div > 65536 * 256) hinted(VALUE_ERROR, `Bir durum makinesi bu kartta saniyede en az ${low}, en çok ${high} milyon adım atar. freq bu ikisinin arasında olmalı. Daha yavaş bir iş için programa bekleme ekle: nop() [31]`, `A state machine on this board takes at least ${low} and at most ${high} million steps a second. freq has to lie between them. For something slower let the program wait: nop() [31]`, 'freq out of range');
  // The whole part in the upper half of the register, the 256ths below it.
  return (div << 8) >>> 0;
}

function program(prog: Value): Value[] {
  if (prog instanceof Fn) hinted(TYPE_ERROR, 'Bu fonksiyonun üstünde @asm_pio(...) satırı eksik, bu yüzden PIO programı değil.', 'The line @asm_pio(...) is missing above this function, so it is no program for the PIO.', "object 'function' isn't a tuple or list");
  const list = listOf(prog);
  if (!list) return raise(TYPE_ERROR, `object '${typeOf(prog).name}' isn't a tuple or list`);
  if (list.length !== PROG_LENGTH) raise(VALUE_ERROR, `requested length ${PROG_LENGTH} but object has length ${list.length}`);
  return list as Value[];
}
const wordsOf = (prog: readonly Value[]): Uint16Array => {
  const bytes = data(prog[PROG.DATA]);
  return new Uint16Array(bytes.buffer, bytes.byteOffset, bytes.byteLength >> 1);
};

/** Puts a program into the memory of a PIO. */
function add(m: Runner, block: number, prog: Value[]): number {
  const words = wordsOf(prog);
  const pio = pioOf(m);
  const at = pio.place32(block, words.length, int(prog[PROG.ORIGIN]));
  if (at < 0) {
    const left = [...pio.blocks[block]!.used.toString(2)].filter((c) => c === '0').length + Math.clz32(pio.blocks[block]!.used);
    const free = pio.blocks[block]!.used ? left : 32;
    const other = words.length > 32 ? undefined : block ? 0 : 4;
    hinted(
      OS_ERROR,
      `Program ${words.length} komut uzunluğunda ama ${block}. PIO'nun belleğinde ${free} komutluk yer var. Bir PIO'ya en çok 32 komut sığar. Programı kısalt${other === undefined ? '.' : ` ya da başka bir PIO'daki durum makinesini kullan: StateMachine(${other}, ...)`}`,
      `The program is ${words.length} instructions long, but the memory of PIO ${block} has room for ${free}. One PIO holds 32 instructions at most. Make the program shorter${other === undefined ? '.' : ` or take a state machine of another PIO: StateMachine(${other}, ...)`}`,
      errno(m, 'ENOMEM'),
    );
  }
  pio.load(block, at, words, m.time);
  prog[PROG.PLACE + block] = at;
  return at;
}

/** Pins that a program sets: how many, and how they begin. */
function group(m: Runner, block: number, name: 'out' | 'set' | 'sideset', init: Value, base: Value): { base: number; count: number; go: () => void } | undefined {
  const ways = init === null ? [] : (listOf(init) ?? [init]).map(int);
  if (!given(base)) {
    if (ways.length) m.world.note(`pio ${name}_base`, `Program ${name}_init ile pin istiyor ama hangi pin olduğu yazılmamış. StateMachine(...) içine ${name}_base=Pin(15) gibi bir değer ekle.`, `The program asks for pins with ${name}_init, but nobody says which. Add something like ${name}_base=Pin(15) to StateMachine(...).`);
    return undefined;
  }
  const pin = plain(m, base).n;
  if (!ways.length) m.world.note(`pio ${name}_init`, `${name}_base verilmiş ama @asm_pio(...) içinde ${name}_init yok. Bu yüzden program hiçbir pini değiştirmez. Şunu ekle: ${name}_init=PIO.OUT_LOW`, `${name}_base is given, but @asm_pio(...) has no ${name}_init, so the program changes no pin. Add ${name}_init=PIO.OUT_LOW`);
  const spread = (bit: number): number => ways.reduce((v, w, i) => v + ((w >> bit) & 1) * 2 ** ((pin + i) & 31), 0);
  const mask = ways.reduce<number>((v, _, i) => v + 2 ** ((pin + i) & 31), 0);
  return {
    base: pin,
    count: ways.length,
    go: () => {
      const pio = pioOf(m);
      pio.force(block, false, mask, spread(0), m.time);
      pio.force(block, true, mask, spread(1), m.time);
      ways.forEach((_, i) => {
        const n = (pin + i) & 31;
        if (n > 29) return;
        pio.lend(block, n, m.time);
        pinAt(m, n).lend(`PIO${block}`);
      });
    },
  };
}
function plain(m: Runner, v: Value): ReturnType<typeof pinOf> {
  const p = pinOf(m, v);
  if (p.outside) hinted(VALUE_ERROR, "Bu kartın ışığı WiFi çipine bağlıdır, PIO ona ulaşamaz. Bir pine LED bağla ya da ışığı Pin('LED', Pin.OUT) ile yak.", "The light of this board hangs on the WiFi chip, where the PIO cannot reach it. Connect an LED to a pin, or use Pin('LED', Pin.OUT) for the light.", 'expecting a regular GPIO Pin');
  return p;
}

/** What `sm.irq(...)` and `PIO(0).irq(...)` give. */
class Irq extends Instance {
  readonly parent: Instance;
  handler: Value = null;
  trigger: number;
  flags = 0;
  constructor(parent: Instance, trigger: number) {
    super(IRQ);
    this.parent = parent;
    this.trigger = trigger;
  }
}
const IRQ = kind('irq', undefined, {
  'flags()': (_: Runner, self: Irq) => self.flags,
  'trigger(trigger=None, /)': (_: Runner, self: Irq, t: Value) => {
    const before = self.trigger;
    if (t !== null) self.trigger = int(t);
    return before;
  },
  *'__call__()'(_: Runner, self: Irq): Steps {
    return self.handler === null ? null : yield* call(self.handler, self.parent);
  },
});

class PioBlock extends Instance {
  readonly n: number;
  irq: Irq | undefined;
  /** Which flags may interrupt the program, as the register INTE has them. */
  wants = 0;
  constructor(n: number) {
    super(PIO);
    this.n = n;
  }
}
class Machine extends Port {
  irq: Irq | undefined;
}

/** All objects of one run, and the interrupts. */
class All {
  readonly blocks: readonly PioBlock[];
  readonly machines: readonly Machine[];
  private news = false;
  constructor(m: Runner) {
    const pio = pioOf(m);
    this.blocks = pio.blocks.map((b) => new PioBlock(b.n));
    this.machines = pio.blocks.flatMap((b) => b.machines.map((s) => new Machine(STATE_MACHINE, b.n * 4 + s.n)));
    pio.raised = () => void (this.news = true);
  }
  /** Somebody wants to hear about flags. */
  listen(m: Runner): void {
    this.news = true;
    m.watchers.add(this.look);
  }
  readonly look = (m: Runner): void => {
    if (!this.news) return;
    this.news = false;
    const pio = pioOf(m);
    for (const b of this.blocks) {
      const flags = pio.blocks[b.n]!.flags & (b.wants >> 8) & 15;
      if (!flags) continue;
      // The interrupt puts the flags out before it calls anybody.
      pio.putFlags(b.n, flags, 0, m.time);
      const tell = (irq: Irq | undefined, seen: number): void => {
        if (!irq || !seen) return;
        irq.flags = seen;
        if (irq.handler !== null) m.interrupt(irq.handler, irq.parent);
      };
      tell(b.irq, (flags << 8) & (b.irq?.trigger ?? 0));
      for (let i = 0; i < 4; i++) tell(this.machines[b.n * 4 + i]!.irq, (flags >> i) & 1 & (this.machines[b.n * 4 + i]!.irq?.trigger ?? 0));
    }
  };
}
const all = (m: Runner): All => m.keep(All, () => new All(m));

function machineAt(m: Runner, id: number, most = all(m).machines.length): Machine {
  const s = id >= 0 && id < most ? all(m).machines[id] : undefined;
  return s ?? hinted(VALUE_ERROR, `${id} numaralı bir durum makinesi yok. Burada numaralar 0 ile ${most - 1} arasındadır.`, `There is no state machine ${id}. The numbers go from 0 to ${most - 1} here.`, 'invalid StateMachine');
}

const SETTINGS = 'freq=-1, *, in_base=None, out_base=None, set_base=None, jmp_pin=None, sideset_base=None, in_shiftdir=None, out_shiftdir=None, push_thresh=None, pull_thresh=None';

function init(m: Runner, self: Machine, prog: Value, freq: Value, ...[inBase, outBase, setBase, jmpPin, sideBase, inWay, outWay, pushAt, pullAt]: Value[]): void {
  const pio = pioOf(m);
  const list = program(prog);
  const block = self.n >> 2;
  let at = int(list[PROG.PLACE + block]);
  if (at < 0) at = add(m, block, list);
  self.start = at;
  const clkdiv = divider(m, int(freq));
  pio.enable(block, 1 << (self.n & 3), false, m.time);
  // 12 and 7: where the ends of the round stand. They move with the program.
  const regs: Registers = { clkdiv, execctrl: (int(list[PROG.EXECCTRL]) + at * 0x1080) >>> 0, shiftctrl: int(list[PROG.SHIFTCTRL]) >>> 0, pinctrl: 0 };
  const put = (register: keyof Registers, bits: Bits, v: number): void => void (regs[register] = write(regs[register], bits, v));
  if (given(inBase)) put('pinctrl', PINCTRL.IN_BASE, plain(m, inBase).n);
  const out = group(m, block, 'out', list[PROG.OUT], outBase);
  if (out) (put('pinctrl', PINCTRL.OUT_BASE, out.base), put('pinctrl', PINCTRL.OUT_COUNT, out.count));
  const set = group(m, block, 'set', list[PROG.SET], setBase);
  if (set) (put('pinctrl', PINCTRL.SET_BASE, set.base), put('pinctrl', PINCTRL.SET_COUNT, set.count));
  if (given(jmpPin)) put('execctrl', EXECCTRL.JMP_PIN, plain(m, jmpPin).n);
  const side = group(m, block, 'sideset', list[PROG.SIDESET], sideBase);
  if (side) {
    put('pinctrl', PINCTRL.SIDESET_BASE, side.base);
    put('pinctrl', PINCTRL.SIDESET_COUNT, side.count + Number((regs.execctrl & 0x40000000) !== 0));
  }
  if (given(inWay)) put('shiftctrl', SHIFTCTRL.IN_SHIFTDIR, int(inWay));
  if (given(outWay)) put('shiftctrl', SHIFTCTRL.OUT_SHIFTDIR, int(outWay));
  if (given(pushAt)) put('shiftctrl', SHIFTCTRL.PUSH_THRESH, int(pushAt));
  if (given(pullAt)) put('shiftctrl', SHIFTCTRL.PULL_THRESH, int(pullAt));
  pio.configure(self.n, regs, m.time);
  pio.clear(self.n, m.time);
  restart(m, self);
  for (const g of [out, set, side]) g?.go();
  if (given(jmpPin)) {
    const pin = plain(m, jmpPin);
    // The pins of an RP2350 are cut off at the start. This one is set up on the way.
    if (pio.version && !memory(core(m)).mode.has(pin.n) && !pio.pads.has(pin.n)) {
      pio.lend(block, pin.n, m.time);
      pin.lend(`PIO${block}`);
    }
  }
  m.took(120);
}
function restart(m: Runner, self: Machine): void {
  pioOf(m).restart(self.n, m.time);
  // jmp to its first instruction
  pioOf(m).exec(self.n, self.start, m.time);
}

/** Microseconds between two looks at a queue that is full or empty. */
const PACE = 5;
/** A state machine that is off never empties its queue: the program would hang without a word. */
function hangs(m: Runner, self: Machine): void {
  if (pioOf(m).machine(self.n)[1].on) return;
  m.world.note(`pio off ${self.n}`, `Durum makinesi kapalı olduğu için program burada bekliyor. Önce şunu yaz: sm.active(1)`, `The program waits here because the state machine is off. Write sm.active(1) first.`);
}

function* put(m: Runner, self: Machine, v: Value, shift: Value): Steps {
  const o = bare(v);
  let list: ArrayLike<number>;
  if (isInt(o)) list = [typeof o === 'bigint' ? Number(BigInt.asUintN(32, o)) : Number(o)];
  else if (o instanceof NumberList || o instanceof MemoryView) list = 'BHI'.includes(o.code) ? (o.data as Uint32Array) : raise(VALUE_ERROR, 'unsupported buffer type');
  else if (o instanceof Bytes || typeof o === 'string') list = data(o);
  else list = [int(v)];
  const by = int(shift);
  const pio = pioOf(m);
  for (let i = 0; i < list.length; i++) {
    const word = by ? Number(BigInt.asUintN(32, BigInt(list[i]!) << BigInt(by))) : list[i]!;
    m.took(1);
    if (pio.put(self.n, word, m.time)) continue;
    hangs(m, self);
    yield* wait(Infinity, () => (pio.put(self.n, word, m.time) ? true : undefined), PACE);
  }
  return null;
}

function* get(m: Runner, self: Machine, buf: Value, shift: Value): Steps {
  const pio = pioOf(m);
  const by = int(shift);
  const one = function* (): Steps {
    let v = pio.get(self.n, m.time);
    if (v === undefined) {
      hangs(m, self);
      v = (yield* wait(Infinity, () => pio.get(self.n, m.time), PACE)) as number;
    }
    return by > 31 ? 0 : v >>> by;
  };
  if (buf === null) return yield* one();
  const bytes = room(buf);
  const o = bare(buf);
  const code = o instanceof NumberList || o instanceof MemoryView ? o.code.toLowerCase() : 'b';
  const list = code === 'b' ? bytes : code === 'h' ? new Uint16Array(bytes.buffer, bytes.byteOffset, bytes.length >> 1) : code === 'i' ? new Uint32Array(bytes.buffer, bytes.byteOffset, bytes.length >> 2) : raise(VALUE_ERROR, 'unsupported buffer type');
  for (let i = 0; i < list.length; i++) list[i] = (yield* one()) as number;
  return buf;
}

/** `irq(...)` with something between the brackets. False: it was only asked for. */
function settle(m: Runner, irq: Irq, handler: Value, trigger: Value, usual: number): boolean {
  if (handler === MISSING && trigger === MISSING) return false;
  if (given(handler) && !callable(m, handler)) hinted(VALUE_ERROR, 'handler için fonksiyonun adı parantezsiz yazılır: sm.irq(yanson)', 'handler takes the name of the function without brackets: sm.irq(blink)', 'handler must be callable');
  irq.handler = given(handler) ? handler : null;
  irq.trigger = trigger === MISSING ? usual : int(trigger);
  irq.flags = 0;
  return true;
}

const STATE_MACHINE: Class = kind(
  `StateMachine(id, prog=..., ${SETTINGS})`,
  (m: Runner, _: Class, id: Value, prog: Value, ...how: Value[]) => {
    const self = machineAt(m, int(id));
    if (prog !== MISSING) init(m, self, prog, how[0], ...how.slice(1));
    return self;
  },
  {
    [`init(prog, ${SETTINGS})`]: (m: Runner, self: Machine, prog: Value, freq: Value, ...how: Value[]) => init(m, self, prog, freq, ...how),
    'active(value=..., /)': (m: Runner, self: Machine, v: Value) => {
      if (v !== MISSING) pioOf(m).enable(self.n >> 2, 1 << (self.n & 3), m.truth(v), m.time);
      return pioOf(m).machine(self.n)[1].on;
    },
    'restart()': restart,
    *'exec(instr, /)'(m: Runner, self: Machine, line: Value): Steps {
      const { count, optional } = pioOf(m).machine(self.n)[1].side;
      const code = isInt(line) ? line : yield* got(apply(m, ENCODE, [line, count, optional]));
      pioOf(m).exec(self.n, int(code) & 0xffff, m.time);
      return null;
    },
    'get(buf=None, shift=0, /)': get,
    'put(value, shift=0, /)': put,
    'rx_fifo()': (m: Runner, self: Machine) => pioOf(m).waiting(self.n, m.time).rx,
    'tx_fifo()': (m: Runner, self: Machine) => pioOf(m).waiting(self.n, m.time).tx,
    'irq(handler=..., trigger=..., hard=False)': (m: Runner, self: Machine, handler: Value, trigger: Value) => {
      const irq = (self.irq ??= new Irq(self, 1));
      if (!settle(m, irq, handler, trigger, 1)) return irq;
      const block = all(m).blocks[self.n >> 2]!;
      const bit = 0x100 << (self.n & 3);
      block.wants = irq.handler === null ? block.wants & ~bit : block.wants | bit;
      all(m).listen(m);
      return irq;
    },
    '__str__()': (_: Runner, self: Machine) => `StateMachine(${self.n})`,
    '__repr__()': (_: Runner, self: Machine) => `StateMachine(${self.n})`,
  },
);

const PIO: Class = kind(
  'PIO(id, /)',
  (m: Runner, _: Class, id: Value) => {
    const { blocks } = all(m);
    return blocks[int(id)] ?? hinted(VALUE_ERROR, `${int(id)} numaralı bir PIO yok. Bu kartta ${blocks.length} tane var, numaraları 0'dan başlar.`, `There is no PIO ${int(id)}. This board has ${blocks.length}, and their numbers begin with 0.`, 'invalid PIO');
  },
  {
    IN_LOW: 0,
    IN_HIGH: 1,
    OUT_LOW: 2,
    OUT_HIGH: 3,
    SHIFT_LEFT: 0,
    SHIFT_RIGHT: 1,
    JOIN_NONE: 0,
    JOIN_TX: 1,
    JOIN_RX: 2,
    IRQ_SM0: 0x100,
    IRQ_SM1: 0x200,
    IRQ_SM2: 0x400,
    IRQ_SM3: 0x800,
    'add_program(prog, /)': (m: Runner, self: PioBlock, prog: Value) => void add(m, self.n, program(prog)),
    'remove_program(prog=..., /)': (m: Runner, self: PioBlock, prog: Value) => {
      if (prog === MISSING) return pioOf(m).unload(self.n, 0, 32);
      const list = program(prog);
      const at = int(list[PROG.PLACE + self.n]);
      if (at < 0) raise(VALUE_ERROR, 'prog not in instruction memory');
      list[PROG.PLACE + self.n] = -1;
      pioOf(m).unload(self.n, at, wordsOf(list).length);
    },
    [`state_machine(id, prog=..., ${SETTINGS})`]: (m: Runner, self: PioBlock, id: Value, prog: Value, ...how: Value[]) => {
      machineAt(m, int(id), 4);
      const s = machineAt(m, self.n * 4 + int(id));
      if (prog !== MISSING) init(m, s, prog, how[0], ...how.slice(1));
      return s;
    },
    'irq(handler=..., trigger=..., hard=False)': (m: Runner, self: PioBlock, handler: Value, trigger: Value) => {
      const irq = (self.irq ??= new Irq(self, 0xf00));
      if (!settle(m, irq, handler, trigger, 0xf00)) return irq;
      if (irq.handler !== null) {
        self.wants = irq.trigger;
        if (self.wants & 0xff) m.world.note('pio irq fifo', 'PIO kesmesi burada yalnız irq komutuyla gelir: PIO.IRQ_SM0 ile PIO.IRQ_SM3 arası. Kuyrukların dolması ya da boşalması kesme yapmaz, bunun için sm.rx_fifo() ile bak.', 'Interrupts of the PIO come only from the irq instruction here: PIO.IRQ_SM0 to PIO.IRQ_SM3. For words in a queue look with sm.rx_fifo().');
      }
      all(m).listen(m);
      return irq;
    },
    '__str__()': (_: Runner, self: PioBlock) => `PIO(${self.n})`,
    '__repr__()': (_: Runner, self: PioBlock) => `PIO(${self.n})`,
  } satisfies Table,
);

// ---- the memory for files, piece by piece

const PIECE = 4096;
/** What programs have written into the flash, by the number of the piece. It stays when the power is gone. */
const FLASHES = new Lasting<Map<number, Uint8Array>>();
/** What a program wrote past the files of this board, piece by piece. */
export const piecesOf = (board: Pick<Runner['world'], 'net' | 'uid'>): Map<number, Uint8Array> => FLASHES.of(board, () => new Map());
class Flash extends Instance {
  constructor() {
    super(FLASH);
  }
}
const piece = (m: Runner, n: number): Uint8Array => {
  const kept = FLASHES.of(m.world, () => new Map<number, Uint8Array>());
  if (n < 0 || n >= Math.floor(m.disk.room / PIECE)) raise(OS_ERROR, errno(m, 'EINVAL'));
  let bytes = kept.get(n);
  // Empty flash is full of ones.
  if (!bytes) kept.set(n, (bytes = new Uint8Array(PIECE).fill(255)));
  return bytes;
};
/** Goes through the pieces that a list of bytes covers. */
function through(m: Runner, first: number, offset: number, bytes: Uint8Array, each: (flash: Uint8Array, at: number, from: number) => void): void {
  for (let i = 0; i < bytes.length; i++) each(piece(m, first + Math.floor((offset + i) / PIECE)), (offset + i) % PIECE, i);
}
const FLASH: Class = kind('Flash()', (m: Runner) => m.keep(Flash, () => new Flash()), {
  '__repr__()': () => '<Flash>',
  'readblocks(block_num, buf, offset=0, /)': (m: Runner, _: Flash, n: Value, buf: Value, offset: Value) => {
    const bytes = room(buf);
    through(m, int(n), int(offset), bytes, (flash, at, i) => (bytes[i] = flash[at]!));
    return 0;
  },
  'writeblocks(block_num, buf, offset=..., /)': (m: Runner, _: Flash, n: Value, buf: Value, offset: Value) => {
    const bytes = data(buf);
    m.world.note('flash files', 'rp2.Flash, kartın dosyalarının durduğu belleğe doğrudan yazar. Gerçek kartta bu, main.py dahil bütün dosyaları bozabilir. Bir şey saklamak için open("veri.txt", "w") daha güvenlidir.', 'rp2.Flash writes straight into the memory where the files of the board are. On a real board this can destroy all files, main.py included. open("data.txt", "w") is safer for keeping something.');
    // Without an offset the pieces are wiped first. With one the ones in them can only become zeros.
    if (offset === MISSING) for (let i = 0; i * PIECE < bytes.length; i++) piece(m, int(n) + i).fill(255);
    through(m, int(n), offset === MISSING ? 0 : int(offset), bytes, (flash, at, i) => (flash[at]! &= bytes[i]!));
    // Data sheet of the W25Q16JV: 0.4 ms for a page of 256 bytes, 45 ms for wiping 4096.
    m.sleep(Math.ceil(bytes.length / 256) * 400 + (offset === MISSING ? Math.ceil(bytes.length / PIECE) * 45_000 : 0));
    return 0;
  },
  'ioctl(cmd, arg, /)': (m: Runner, _: Flash, what: Value, arg: Value) => {
    switch (int(what)) {
      case 4:
        return Math.floor(m.disk.room / PIECE);
      case 5:
        return PIECE;
      case 6:
        piece(m, int(arg)).fill(255);
        m.sleep(45_000);
        return 0;
      default:
        return int(what) >= 1 && int(what) <= 3 ? 0 : null;
    }
  },
});

register(
  'rp2 _rp2',
  {
    asm_pio: ASM_PIO,
    asm_pio_encode: ENCODE,
    PIOASMError: PIOASM_ERROR,
    PIO,
    StateMachine: STATE_MACHINE,
    DMA,
    DMATimer: DMA_TIMER,
    Flash: FLASH,
    'bootsel_button()': (m: Runner) => {
      m.world.note('bootsel', 'BOOTSEL düğmesine burada basılamaz, bu yüzden rp2.bootsel_button() hep 0 verir. Denemek için bir pine düğme bağla.', 'The BOOTSEL button cannot be pressed here, so rp2.bootsel_button() always gives 0. Connect a button to a pin to try it out.');
      // The pin of the flash needs this long to settle.
      m.took(20);
      return 0;
    },
    // The two letters of the country only change the channels of the radio.
    'country(country=None)': (m: Runner, c: Value) => {
      const kept = m.keep('country', () => ({ c: 'XX' }));
      if (typeof c === 'string') return void (kept.c = c);
      return kept.c;
    },
  },
  ['rp2040'],
);
