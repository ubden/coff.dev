import { takes } from '../core.ts';
import { REPEATS } from '../libraries/radio-bytes.ts';
import type { Library } from '../library.ts';
import { Ref, type Machine } from '../machine.ts';
import { EMPTY, FULL } from '../pio/pio.ts';
import { CLKDIV, EXECCTRL, PINCTRL, SHIFTCTRL, STATUS, write, type Bits, type Registers } from '../pio/registers.ts';
import { FUNCTION, only, pico, until, type Pico } from './chip.ts';

/** hardware/pio.h of the Pico SDK. The names, the values and the order of what happens are those of version 2 of it. */

/** The four registers in the order of `pio_sm_config`. */
type Config = [clkdiv: number, execctrl: number, shiftctrl: number, pinctrl: number];
const NAMES = ['clkdiv', 'execctrl', 'shiftctrl', 'pinctrl'] as const;
/** 32 steps, one for each step of the clock, everything shifted to the right, 32 bits. */
const USUAL: Readonly<Config> = [0x00010000, 0x0001f000, 0x000c0000, 0];

/** Registers that programs of the SDK read and write by hand. What is behind them happens at once, as in the chip. */
type Place = [read: (p: Pico) => number, write?: (p: Pico, v: number) => void];
const places = (chip: Pico, all: readonly Place[]): number[] =>
  Object.defineProperties([], Object.fromEntries(all.map(([read, write], i) => [i, { enumerable: true, get: () => read(chip) >>> 0, set: (v: number) => write?.(chip, v >>> 0) }]))) as number[];
/** Four bits of a register, one for each state machine. */
const fourBits = (p: Pico, n: number, test: (w: ReturnType<Pico['pio']['waiting']>, sm: number) => boolean): number => [0, 1, 2, 3].reduce((all, sm) => all | (Number(test(p.pio.waiting(4 * n + sm, p.m.time), sm)) << sm), 0);

/** What a program finds behind `pio0->`: the fields of `pio_hw_t` in the order in which `code` below names them. */
class Hardware extends Array<unknown> {
  readonly n: number;
  constructor(n: number, chip: Pico) {
    super();
    this.n = n;
    const { m, pio } = chip;
    const block = pio.blocks[n]!;
    const four = (make: (sm: number) => Place) => places(chip, [0, 1, 2, 3].map((i) => make(4 * n + i)));
    const now = () => m.world.sync(m.time);
    const plain: Place[] = [
      // CTRL: bits 0 to 3 switch the state machines on, 4 to 7 start them anew.
      [() => block.machines.reduce((all, s) => all | (Number(s.on) << s.n), 0), (p, v) => (pio.enable(n, ~v & 15, false, m.time), each(v >> 4).forEach((sm) => p.pio.restart(4 * n + sm, m.time)), pio.enable(n, v & 15, true, m.time))],
      [(p) => fourBits(p, n, (w) => w.rx >= w.rxRoom) | (fourBits(p, n, (w) => !w.rx) << 8) | (fourBits(p, n, (w) => w.tx >= w.txRoom) << 16) | (fourBits(p, n, (w) => !w.tx) << 24)],
      // FDEBUG remembers every state machine that has waited. Here it tells which ones wait now, and that is what programs want to know.
      [() => (now(), block.machines.reduce((all, s) => all | (Number(s.stall === FULL) << s.n) | (Number(s.stall === EMPTY) << (24 + s.n)), 0)), () => undefined],
      [() => (now(), block.machines.reduce((all, s) => all | ((s.tx.length | (s.rx.length << 4)) << (8 * s.n)), 0))],
    ];
    const rest: Place[] = [
      // Writing a 1 clears a flag.
      [() => (now(), block.flags), (_p, v) => pio.putFlags(n, v & 255, 0, m.time)],
      [() => 0, (_p, v) => pio.putFlags(n, 0, v & 255, m.time)],
      [() => (now(), block.out)],
      [() => (now(), block.dirs)],
    ];
    const wishes = [0, 1].flatMap((i): Place[] => [
      [(p) => wishesOf(p)[n]![i]!, (p, v) => {
        const { wait } = m;
        listen(p, n, i, 0xffff, 0);
        listen(p, n, i, v, 1);
        // A function may wait for a moment, but a value that is written may not.
        m.wait = wait;
      }],
      [(p) => (now(), asks(p, n, i))],
    ]);
    const fields: Place[] = [...plain, ...rest, ...wishes];
    // The lists of the struct stand between the numbers.
    fields.forEach(([read, write], i) => Object.defineProperty(this, FIELDS[i]!, { enumerable: true, get: () => read(chip) >>> 0, set: (v: number) => write?.(chip, v >>> 0) }));
    this[4] = Object.assign(four((sm) => [() => 0, (p, v) => p.pio.put(sm, v, m.time)]), { [REPEATS]: true });
    this[5] = four((sm) => [(p) => p.pio.get(sm, m.time) ?? 0]);
    this[8] = places(chip, Array.from({ length: 32 }, (_, i): Place => [() => 0, (p, v) => p.pio.store(n, i, [v & 0xffff], m.time)]));
    this[9] = [0, 1, 2, 3].map((sm) => {
      const s = 4 * n + sm;
      const own = (name: (typeof NAMES)[number]): Place => [() => block.machines[sm]!.regs[name], (p, v) => p.pio.configure(s, { [name]: v }, m.time)];
      return places(chip, [own('clkdiv'), own('execctrl'), own('shiftctrl'), [(p) => p.pio.look(s, m.time).pc], [(p) => block.memory[p.pio.look(s, m.time).pc]!, (p, v) => p.pio.exec(s, v & 0xffff, m.time)], own('pinctrl')]);
    });
  }
}
/** Where the numbers of `pio_hw_t` stand among its fields. */
const FIELDS = [0, 1, 2, 3, 6, 7, 10, 11, 12, 13, 14, 15];

const chips = new WeakMap<Pico, Ref[]>();
/** The same address for the same PIO, whoever asks for it. */
function instance(m: Machine, n: number): Ref {
  const p = pico(m);
  let all = chips.get(p);
  if (!all) chips.set(p, (all = p.pio.blocks.map((_, i) => new Ref([new Hardware(i, p)], 0))));
  if (n === 2 && !all[n]) return m.stop('pio2 yalnız Pico 2 gibi RP2350 taşıyan kartlarda var. pio0 ya da pio1 yaz.', 'Only boards with an RP2350, such as the Pico 2, have pio2. Write pio0 or pio1.');
  return all[n] ?? m.stop(`Bu kartta PIO ${n} yok, en büyük numara ${all.length - 1}.`, `This board has no PIO ${n}, the highest number is ${all.length - 1}.`);
}

/** Number of the PIO that a program means. */
function blockOf(m: Machine, pio: Ref | 0): number {
  takes(m, 1, 0.02);
  if (!(pio instanceof Ref)) return m.stop('Hangi PIO kullanılacağı belli değil: PIO pio = pio0; yaz.', 'The program does not say which PIO: write PIO pio = pio0;');
  const { n } = pio.at[pio.i] as Hardware;
  return n;
}
/** Number of a state machine, counted over all PIOs. */
function machineOf(m: Machine, pio: Ref | 0, sm: number): number {
  const block = blockOf(m, pio);
  if (sm > 3) return m.stop(`Bir PIO'da 0 ile 3 arasında dört durum makinesi var, ${sm} yok.`, `A PIO has four state machines, 0 to 3. There is no ${sm}.`);
  return 4 * block + sm;
}

const valueOf = (c: Ref): number[] => c.at[c.i] as number[];
/** Writes pieces of one of the registers of a config. */
const put = (which: 0 | 1 | 2 | 3, ...bits: Bits[]) => (m: Machine, c: Ref, ...values: number[]): void => {
  takes(m, 1, 0.02);
  const config = valueOf(c);
  bits.forEach((b, i) => (config[which] = write(config[which]!, b, values[i]!)));
};
/** 32 is written as 0. */
const divider = (div: number): number => {
  // The SDK rounds to the nearest 256th.
  const parts = Math.floor((div + 0.5 / 256) * 256);
  return ((Math.floor(parts / 256) & 0xffff) * 65536 + (parts & 255) * 256) >>> 0;
};
const speed = (m: Machine, div: number): number => {
  if (div >= 1 && div <= 65536) return divider(div);
  m.world.note('pio clkdiv', `Bir durum makinesinin saati en az 1'e, en çok 65536'ya bölünebilir, ${Math.round(div * 100) / 100} olmaz. Daha yavaş bir iş için PIO programına bekleme ekle: [31]`, `The clock of a state machine can be divided by 1 to 65536, not by ${Math.round(div * 100) / 100}. For something slower let the PIO program wait: [31]`);
  return divider(Math.max(1, Math.min(65536, div)));
};

const regs = (m: Machine, n: number, change: (config: Config) => void): void => {
  const { pio } = pico(m);
  const now = pio.machine(n)[1].regs;
  const config = NAMES.map((k) => now[k]) as Config;
  change(config);
  pio.configure(n, Object.fromEntries(NAMES.map((k, i) => [k, config[i]])) as unknown as Registers, m.time);
};
const setter = (which: 0 | 1 | 2 | 3, ...bits: Bits[]) => (m: Machine, pio: Ref, sm: number, ...values: number[]): void =>
  regs(m, machineOf(m, pio, sm), (config) => bits.forEach((b, i) => (config[which] = write(config[which], b, values[i]!))));

function setup(m: Machine, pio: Ref, sm: number, pc: number, c: Ref | 0): number {
  const n = machineOf(m, pio, sm);
  const { pio: all } = pico(m);
  const [block, one] = [n >> 2, 1 << (n & 3)];
  all.enable(block, one, false, m.time);
  configure(m, n, c instanceof Ref ? valueOf(c) : [...USUAL]);
  all.clear(n, m.time);
  all.restart(n, m.time);
  all.exec(n, pc, m.time);
  return 0;
}
const configure = (m: Machine, n: number, config: readonly number[]): void => pico(m).pio.configure(n, Object.fromEntries(NAMES.map((k, i) => [k, config[i]! >>> 0])) as unknown as Registers, m.time);

// ---- programs

/** Words, length and origin of a `pio_program`. */
function programOf(m: Machine, p: Ref | 0): { words: number[]; origin: number } {
  if (!(p instanceof Ref)) return m.stop('PIO programı verilmemiş: &ad yaz, örneğin &blink_program.', 'The PIO program is missing: write &name, for example &blink_program.');
  const [list, length, origin] = p.at[p.i] as [Ref | 0, number, number];
  if (!(list instanceof Ref)) return m.stop('PIO programının komutları yok: .instructions boş.', 'The PIO program has no instructions: .instructions is empty.');
  return { words: (list.at as number[]).slice(list.i, list.i + length), origin };
}
function add(m: Machine, pio: Ref, p: Ref, at?: number): number {
  const block = blockOf(m, pio);
  const { words, origin } = programOf(m, p);
  const { pio: all } = pico(m);
  const place = at === undefined || (origin >= 0 && origin !== at) ? all.place32(block, words.length, at === undefined ? origin : -2) : all.place32(block, words.length, at);
  if (place < 0 || (at !== undefined && origin >= 0 && origin !== at)) {
    m.world.note(`pio room ${block}`, `${words.length} komutluk program pio${block} belleğine sığmadı ve pio_add_program eksi bir sayı verdi. Bir PIO'ya en çok 32 komut sığar. Öteki PIO'yu kullan ya da artık gerekmeyen programı pio_remove_program ile çıkar.`, `The program with ${words.length} instructions did not fit into the memory of pio${block}, and pio_add_program gave a negative number. One PIO holds 32 instructions at most. Use the other PIO, or take a program out that is not needed any more with pio_remove_program.`);
    // PICO_ERROR_INSUFFICIENT_RESOURCES
    return -13;
  }
  all.load(block, place, words, m.time);
  return place;
}

const claim = (m: Machine, block: number, mask: number): void => {
  const { claimed } = pico(m);
  if (claimed[block]! & mask) m.stop(`pio${block} içindeki ${31 - Math.clz32(claimed[block]! & mask)} numaralı durum makinesi zaten kullanılıyor. Gerçek kart burada durur. Boş bir tane almak için pio_claim_unused_sm(pio${block}, true) yaz.`, `State machine ${31 - Math.clz32(claimed[block]! & mask)} of pio${block} is in use already. A real board stops here. Write pio_claim_unused_sm(pio${block}, true) to get a free one.`);
  claimed[block]! |= mask;
};
function free(m: Machine, pio: Ref, required: number): number {
  const block = blockOf(m, pio);
  const { claimed } = pico(m);
  const sm = [0, 1, 2, 3].find((n) => !((claimed[block]! >> n) & 1));
  if (sm === undefined) return required ? m.stop(`pio${block} içinde boş durum makinesi kalmadı, dördü de kullanılıyor. Gerçek kart burada durur. Öteki PIO'yu kullan.`, `No state machine of pio${block} is free, all four are in use. A real board stops here. Use the other PIO.`) : -1;
  claim(m, block, 1 << sm);
  return sm;
}
function anywhere(m: Machine, p: Ref, pioOut: Ref, smOut: Ref, offsetOut: Ref): number {
  const { pio: all, claimed } = pico(m);
  const { words, origin } = programOf(m, p);
  // The SDK begins with the last one.
  for (let block = all.blocks.length - 1; block >= 0; block--) {
    const sm = [0, 1, 2, 3].find((n) => !((claimed[block]! >> n) & 1));
    const at = all.place32(block, words.length, origin);
    if (sm === undefined || at < 0) continue;
    claim(m, block, 1 << sm);
    all.load(block, at, words, m.time);
    pioOut.at[pioOut.i] = instance(m, block);
    smOut.at[smOut.i] = sm;
    offsetOut.at[offsetOut.i] = at;
    return 1;
  }
  return 0;
}
// ---- pins

const force = (dirs: boolean) => (m: Machine, pio: Ref, sm: number, values: number, mask: number): void => {
  const n = machineOf(m, pio, sm);
  pico(m).pio.force(n >> 2, dirs, mask >>> 0, values >>> 0, m.time);
};

// ---- queues

function send(m: Machine, pio: Ref, sm: number, word: number): void {
  const n = machineOf(m, pio, sm);
  const { pio: all } = pico(m);
  if (all.put(n, word, m.time)) return;
  if (!all.machine(n)[1].on) m.world.note('pio off', 'Durum makinesi kapalı olduğu için program burada bekliyor: kuyruğu kimse boşaltmıyor. Önce pio_sm_set_enabled(pio, sm, true); yaz.', 'The program waits here because the state machine is off: nobody empties its queue. Write pio_sm_set_enabled(pio, sm, true); first.');
  until(m, () => (all.put(n, word, m.time) ? 0 : undefined));
}
function receive(m: Machine, pio: Ref, sm: number): number {
  const n = machineOf(m, pio, sm);
  const { pio: all } = pico(m);
  if (!all.machine(n)[1].on && !all.waiting(n, m.time).rx) m.world.note('pio off', 'Durum makinesi kapalı olduğu için program burada bekliyor: ondan hiçbir şey gelmez. Önce pio_sm_set_enabled(pio, sm, true); yaz.', 'The program waits here because the state machine is off: nothing comes from it. Write pio_sm_set_enabled(pio, sm, true); first.');
  return until(m, () => all.get(n, m.time));
}
const queues = <T,>(what: (w: ReturnType<Pico['pio']['waiting']>) => T) => (m: Machine, pio: Ref, sm: number): T => {
  const n = machineOf(m, pio, sm);
  takes(m, 1, 0.03);
  return what(pico(m).pio.waiting(n, m.time));
};
/** Until this instruction from outside is done. */
function execute(m: Machine, pio: Ref, sm: number, word: number, waits: boolean): void {
  const n = machineOf(m, pio, sm);
  const { pio: all } = pico(m);
  all.exec(n, word & 0xffff, m.time);
  if (waits) until(m, () => (all.look(n, m.time).given ? undefined : 0));
}
function drain(m: Machine, pio: Ref, sm: number): void {
  pico(m).pio.clear(machineOf(m, pio, sm), m.time, 'tx');
}

// ---- interrupts

/** Which of its sources each of the two interrupts of a PIO listens to, by PIO. */
const wishes = new WeakMap<Pico, number[][]>();
function wishesOf(p: Pico): number[][] {
  let all = wishes.get(p);
  if (!all) wishes.set(p, (all = [[0, 0], [0, 0], [0, 0]]));
  return all;
}
/** The sources of an interrupt that want it now. Bits 0 to 3: something lies in the outbox, 4 to 7: there is room in the inbox, from 8 on: the flags. */
function asks(p: Pico, block: number, index: number): number {
  const b = p.pio.blocks[block]!;
  let now = (b.flags & (p.version ? 255 : 15)) << 8;
  for (const s of b.machines) now |= (Number(s.rx.length > 0) << s.n) | (Number(s.tx.length < s.txRoom) << (4 + s.n));
  return now & wishesOf(p)[block]![index]!;
}
function listen(p: Pico, block: number, index: number, mask: number, on: number): void {
  const wish = wishesOf(p)[block]!;
  wish[index] = on ? wish[index]! | mask : wish[index]! & ~mask;
  p.line(p.irq.PIO + 2 * block + index).wants = () => asks(p, block, index) !== 0;
  p.pio.raised = p.stir;
  for (const s of p.pio.blocks[block]!.machines) {
    s.drain = p.stir;
    s.feed = p.stir;
  }
  p.follow();
  p.stir();
}
const source = (index: number, single: boolean) => (m: Machine, pio: Ref, mask: number, on: number): void => {
  const block = blockOf(m, pio);
  listen(pico(m), block, index, single ? 1 << mask : mask, on);
};

const each = (mask: number): number[] => [0, 1, 2, 3].filter((n) => (mask >> n) & 1);
const encode = (op: number) => (_m: Machine, a: number, b: number): number => (op << 13) | ((a & 7) << 5) | (b & 31);
const jump = (how: number) => (_m: Machine, to: number): number => (how << 5) | (to & 31);
const irqArg = (relative: number, irq: number): number => (relative ? 0x10 : 0) | (irq & 7);

/** What the SDK calls the bits of these registers: `PIO_SM0_CLKDIV_INT_LSB`. */
const bitsOf = (start: string, bits: Record<string, Bits>): [string, number][] => Object.entries(bits).flatMap(([name, b]) => [[`${start}_${name}_LSB`, b[0]], [`${start}_${name}_BITS`, write(0, b, 0xffffffff)]]);
const four = (start: string, end: string, low: number): [string, number][] => [0, 1, 2, 3].map((n) => [`${start}_SM${n}_${end}_BITS`, 1 << (low + n)]);

/** `hw_set_bits(&pio0->inte0, …)` and its brothers. */
const alter = (how: (now: number, mask: number, extra: number) => number) => (m: Machine, r: Ref, mask: number, extra = 0): void => {
  takes(m, 1, 0.02);
  r.at[r.i] = how(r.at[r.i] as number, mask, extra) >>> 0;
};

/** pioasm writes these names into the headers that it makes. */
const SOURCES = { pio_pins: 0, pio_x: 1, pio_y: 2, pio_null: 3, pio_pindirs: 4, pio_exec_mov: 4, pio_status: 5, pio_pc: 5, pio_isr: 6, pio_osr: 7, pio_exec_out: 7, pio_exec: 7 };

export const HARDWARE_PIO: Library = {
  ...only('hardware/pio.h'),
  needs: ['hardware/gpio.h', 'hardware/irq.h'],
  functions: {
    // ---- a config
    'pio_sm_config pio_get_default_sm_config()': () => [...USUAL],
    'void sm_config_set_out_pins(pio_sm_config* c, uint base, uint count)': put(3, PINCTRL.OUT_BASE, PINCTRL.OUT_COUNT),
    'void sm_config_set_out_pin_base(pio_sm_config* c, uint base)': put(3, PINCTRL.OUT_BASE),
    'void sm_config_set_out_pin_count(pio_sm_config* c, uint count)': put(3, PINCTRL.OUT_COUNT),
    'void sm_config_set_set_pins(pio_sm_config* c, uint base, uint count)': put(3, PINCTRL.SET_BASE, PINCTRL.SET_COUNT),
    'void sm_config_set_set_pin_base(pio_sm_config* c, uint base)': put(3, PINCTRL.SET_BASE),
    'void sm_config_set_set_pin_count(pio_sm_config* c, uint count)': put(3, PINCTRL.SET_COUNT),
    'void sm_config_set_in_pins(pio_sm_config* c, uint base)': put(3, PINCTRL.IN_BASE),
    'void sm_config_set_in_pin_base(pio_sm_config* c, uint base)': put(3, PINCTRL.IN_BASE),
    'void sm_config_set_in_pin_count(pio_sm_config* c, uint count)': (m: Machine, c: Ref, count: number) => {
      if (pico(m).version) put(2, SHIFTCTRL.IN_COUNT)(m, c, count);
      else if (count !== 32) m.world.note('pio in count', 'Pico\'nun PIO\'su okuduğu pin sayısını azaltamaz, bunu yalnız Pico 2 yapar. Fazla bitleri programda kaydırarak at.', 'The PIO of the Pico cannot read fewer pins, only the Pico 2 can. Shift the other bits out in the program.');
    },
    'void sm_config_set_sideset_pins(pio_sm_config* c, uint base)': put(3, PINCTRL.SIDESET_BASE),
    'void sm_config_set_sideset_pin_base(pio_sm_config* c, uint base)': put(3, PINCTRL.SIDESET_BASE),
    'void sm_config_set_sideset(pio_sm_config* c, uint bits, bool optional, bool pindirs)': (m: Machine, c: Ref, bits: number, optional: number, dirs: number) => {
      put(3, PINCTRL.SIDESET_COUNT)(m, c, bits);
      put(1, EXECCTRL.SIDE_EN, EXECCTRL.SIDE_PINDIR)(m, c, optional, dirs);
    },
    'void sm_config_set_clkdiv(pio_sm_config* c, float div)': (m: Machine, c: Ref, div: number) => void (valueOf(c)[0] = speed(m, div)),
    ...Object.fromEntries(['sm_config_set_clkdiv_int_frac', 'sm_config_set_clkdiv_int_frac8'].map((name) => [`void ${name}(pio_sm_config* c, uint32_t whole, uint8_t parts)`, (_m: Machine, c: Ref, whole: number, parts: number) => void (valueOf(c)[0] = ((whole & 0xffff) * 65536 + parts * 256) >>> 0)])),
    'void sm_config_set_wrap(pio_sm_config* c, uint target, uint wrap)': put(1, EXECCTRL.WRAP_BOTTOM, EXECCTRL.WRAP_TOP),
    'void sm_config_set_jmp_pin(pio_sm_config* c, uint pin)': put(1, EXECCTRL.JMP_PIN),
    'void sm_config_set_in_shift(pio_sm_config* c, bool right, bool autopush, uint threshold)': put(2, SHIFTCTRL.IN_SHIFTDIR, SHIFTCTRL.AUTOPUSH, SHIFTCTRL.PUSH_THRESH),
    'void sm_config_set_out_shift(pio_sm_config* c, bool right, bool autopull, uint threshold)': put(2, SHIFTCTRL.OUT_SHIFTDIR, SHIFTCTRL.AUTOPULL, SHIFTCTRL.PULL_THRESH),
    'void sm_config_set_fifo_join(pio_sm_config* c, int join)': (m: Machine, c: Ref, join: number) => put(2, SHIFTCTRL.FJOIN_TX, SHIFTCTRL.FJOIN_RX, SHIFTCTRL.RX_GET, SHIFTCTRL.RX_PUT)(m, c, join & 1, (join >> 1) & 1, (join >> 2) & 1, (join >> 3) & 1),
    'void sm_config_set_mov_status(pio_sm_config* c, int what, uint n)': (m: Machine, c: Ref, what: number, n: number) => {
      const { SEL, N } = STATUS[pico(m).version];
      put(1, SEL, N)(m, c, what, n);
    },
    'void sm_config_set_out_special(pio_sm_config* c, bool sticky, bool enable, uint bit)': (m: Machine, c: Ref, sticky: number, enable: number, bit: number) => {
      if (sticky) m.world.note('pio sticky', 'sm_config_set_out_special ile "sticky" burada bir şey değiştirmez: birkaç durum makinesi aynı pini sürerse en son yazan kazanır. Her durum makinesine kendi pinini ver.', 'The value "sticky" of sm_config_set_out_special changes nothing here: when several state machines drive one pin, the last one that wrote wins. Give each state machine a pin of its own.');
      put(1, EXECCTRL.INLINE_OUT_EN, EXECCTRL.OUT_EN_SEL)(m, c, enable, bit);
    },

    // ---- a state machine
    'int pio_sm_init(PIO pio, uint sm, uint pc, const pio_sm_config* config)': setup,
    'int pio_sm_set_config(PIO pio, uint sm, const pio_sm_config* config)': (m: Machine, pio: Ref, sm: number, c: Ref) => (configure(m, machineOf(m, pio, sm), valueOf(c)), 0),
    'void pio_sm_set_enabled(PIO pio, uint sm, bool on)': (m: Machine, pio: Ref, sm: number, on: number) => {
      const n = machineOf(m, pio, sm);
      pico(m).pio.enable(n >> 2, 1 << (n & 3), !!on, m.time);
    },
    ...Object.fromEntries(['pio_set_sm_mask_enabled', 'pio_enable_sm_mask_in_sync'].map((name, i) => [`void ${name}(PIO pio, uint32_t mask${i ? '' : ', bool on'})`, (m: Machine, pio: Ref, mask: number, on = 1) => pico(m).pio.enable(blockOf(m, pio), mask, !!on, m.time)])),
    'void pio_sm_restart(PIO pio, uint sm)': (m: Machine, pio: Ref, sm: number) => pico(m).pio.restart(machineOf(m, pio, sm), m.time),
    'void pio_restart_sm_mask(PIO pio, uint32_t mask)': (m: Machine, pio: Ref, mask: number) => each(mask).forEach((sm) => pico(m).pio.restart(machineOf(m, pio, sm), m.time)),
    // The steps of the divider begin anew, which nobody outside can see.
    'void pio_sm_clkdiv_restart(PIO pio, uint sm)': (m: Machine) => takes(m, 1, 0.02),
    'void pio_clkdiv_restart_sm_mask(PIO pio, uint32_t mask)': (m: Machine) => takes(m, 1, 0.02),
    'uint8_t pio_sm_get_pc(PIO pio, uint sm)': (m: Machine, pio: Ref, sm: number) => pico(m).pio.look(machineOf(m, pio, sm), m.time).pc,
    'void pio_sm_exec(PIO pio, uint sm, uint instr)': (m: Machine, pio: Ref, sm: number, word: number) => execute(m, pio, sm, word, false),
    'void pio_sm_exec_wait_blocking(PIO pio, uint sm, uint instr)': (m: Machine, pio: Ref, sm: number, word: number) => execute(m, pio, sm, word, true),
    'bool pio_sm_is_exec_stalled(PIO pio, uint sm)': (m: Machine, pio: Ref, sm: number) => {
      const s = pico(m).pio.look(machineOf(m, pio, sm), m.time);
      return Number(!!s.given && s.stall !== 0);
    },
    'void pio_sm_set_wrap(PIO pio, uint sm, uint target, uint wrap)': setter(1, EXECCTRL.WRAP_BOTTOM, EXECCTRL.WRAP_TOP),
    'void pio_sm_set_out_pins(PIO pio, uint sm, uint base, uint count)': setter(3, PINCTRL.OUT_BASE, PINCTRL.OUT_COUNT),
    'void pio_sm_set_set_pins(PIO pio, uint sm, uint base, uint count)': setter(3, PINCTRL.SET_BASE, PINCTRL.SET_COUNT),
    'void pio_sm_set_in_pins(PIO pio, uint sm, uint base)': setter(3, PINCTRL.IN_BASE),
    'void pio_sm_set_sideset_pins(PIO pio, uint sm, uint base)': setter(3, PINCTRL.SIDESET_BASE),
    'void pio_sm_set_jmp_pin(PIO pio, uint sm, uint pin)': setter(1, EXECCTRL.JMP_PIN),
    'void pio_sm_set_clkdiv(PIO pio, uint sm, float div)': (m: Machine, pio: Ref, sm: number, div: number) => regs(m, machineOf(m, pio, sm), (c) => (c[0] = speed(m, div))),
    ...Object.fromEntries(['pio_sm_set_clkdiv_int_frac', 'pio_sm_set_clkdiv_int_frac8'].map((name) => [`void ${name}(PIO pio, uint sm, uint32_t whole, uint8_t parts)`, (m: Machine, pio: Ref, sm: number, whole: number, parts: number) => regs(m, machineOf(m, pio, sm), (c) => (c[0] = ((whole & 0xffff) * 65536 + parts * 256) >>> 0))])),

    // ---- its queues
    'void pio_sm_put(PIO pio, uint sm, uint32_t data)': (m: Machine, pio: Ref, sm: number, word: number) => void pico(m).pio.put(machineOf(m, pio, sm), word, m.time),
    'void pio_sm_put_blocking(PIO pio, uint sm, uint32_t data)': send,
    'uint32_t pio_sm_get(PIO pio, uint sm)': (m: Machine, pio: Ref, sm: number) => pico(m).pio.get(machineOf(m, pio, sm), m.time) ?? 0,
    'uint32_t pio_sm_get_blocking(PIO pio, uint sm)': receive,
    'bool pio_sm_is_rx_fifo_full(PIO pio, uint sm)': queues((w) => Number(w.rx >= w.rxRoom)),
    'bool pio_sm_is_rx_fifo_empty(PIO pio, uint sm)': queues((w) => Number(!w.rx)),
    'uint pio_sm_get_rx_fifo_level(PIO pio, uint sm)': queues((w) => w.rx),
    'bool pio_sm_is_tx_fifo_full(PIO pio, uint sm)': queues((w) => Number(w.tx >= w.txRoom)),
    'bool pio_sm_is_tx_fifo_empty(PIO pio, uint sm)': queues((w) => Number(!w.tx)),
    'uint pio_sm_get_tx_fifo_level(PIO pio, uint sm)': queues((w) => w.tx),
    'void pio_sm_drain_tx_fifo(PIO pio, uint sm)': drain,
    'void pio_sm_clear_fifos(PIO pio, uint sm)': (m: Machine, pio: Ref, sm: number) => pico(m).pio.clear(machineOf(m, pio, sm), m.time),

    // ---- its pins
    'void pio_gpio_init(PIO pio, uint pin)': (m: Machine, pio: Ref, pin: number) => pico(m).set(pin, { func: FUNCTION.PIO + blockOf(m, pio) }),
    'void pio_sm_set_pins(PIO pio, uint sm, uint32_t values)': (m: Machine, pio: Ref, sm: number, values: number) => force(false)(m, pio, sm, values, 0xffffffff),
    'void pio_sm_set_pins_with_mask(PIO pio, uint sm, uint32_t values, uint32_t mask)': force(false),
    'void pio_sm_set_pindirs_with_mask(PIO pio, uint sm, uint32_t dirs, uint32_t mask)': force(true),
    'int pio_sm_set_consecutive_pindirs(PIO pio, uint sm, uint base, uint count, bool out)': (m: Machine, pio: Ref, sm: number, base: number, count: number, out: number) => {
      let mask = 0;
      for (let i = 0; i < count; i++) mask |= 1 << ((base + i) & 31);
      force(true)(m, pio, sm, out ? mask : 0, mask);
      return 0;
    },

    // ---- who has what
    'void pio_sm_claim(PIO pio, uint sm)': (m: Machine, pio: Ref, sm: number) => claim(m, blockOf(m, pio), 1 << sm),
    'void pio_claim_sm_mask(PIO pio, uint mask)': (m: Machine, pio: Ref, mask: number) => claim(m, blockOf(m, pio), mask & 15),
    'void pio_sm_unclaim(PIO pio, uint sm)': (m: Machine, pio: Ref, sm: number) => void (pico(m).claimed[blockOf(m, pio)]! &= ~(1 << sm)),
    'int pio_claim_unused_sm(PIO pio, bool required)': free,
    'bool pio_sm_is_claimed(PIO pio, uint sm)': (m: Machine, pio: Ref, sm: number) => (pico(m).claimed[blockOf(m, pio)]! >> sm) & 1,
    'bool pio_can_add_program(PIO pio, const pio_program_t* program)': (m: Machine, pio: Ref, p: Ref) => {
      const { words, origin } = programOf(m, p);
      return Number(pico(m).pio.place32(blockOf(m, pio), words.length, origin) >= 0);
    },
    'bool pio_can_add_program_at_offset(PIO pio, const pio_program_t* program, uint offset)': (m: Machine, pio: Ref, p: Ref, at: number) => {
      const { words, origin } = programOf(m, p);
      return Number((origin < 0 || origin === at) && pico(m).pio.place32(blockOf(m, pio), words.length, at) >= 0);
    },
    'int pio_add_program(PIO pio, const pio_program_t* program)': (m: Machine, pio: Ref, p: Ref) => add(m, pio, p),
    'int pio_add_program_at_offset(PIO pio, const pio_program_t* program, uint offset)': add,
    'void pio_remove_program(PIO pio, const pio_program_t* program, uint offset)': (m: Machine, pio: Ref, p: Ref, at: number) => pico(m).pio.unload(blockOf(m, pio), at, programOf(m, p).words.length),
    'void pio_clear_instruction_memory(PIO pio)': (m: Machine, pio: Ref) => {
      const block = blockOf(m, pio);
      pico(m).pio.unload(block, 0, 32);
      // Each instruction jumps to itself.
      pico(m).pio.store(block, 0, Array.from({ length: 32 }, (_, i) => i), m.time);
    },
    'bool pio_claim_free_sm_and_add_program(const pio_program_t* program, PIO* pio, uint* sm, uint* offset)': anywhere,
    'bool pio_claim_free_sm_and_add_program_for_gpio_range(const pio_program_t* program, PIO* pio, uint* sm, uint* offset, uint first, uint count, bool set_base)': (m: Machine, p: Ref, pio: Ref, sm: Ref, at: Ref) => anywhere(m, p, pio, sm, at),
    'void pio_remove_program_and_unclaim_sm(const pio_program_t* program, PIO pio, uint sm, uint offset)': (m: Machine, p: Ref, pio: Ref, sm: number, at: number) => {
      const block = blockOf(m, pio);
      pico(m).pio.unload(block, at, programOf(m, p).words.length);
      pico(m).claimed[block]! &= ~(1 << sm);
    },
    'uint pio_get_index(PIO pio)': blockOf,
    'uint pio_get_funcsel(PIO pio)': (m: Machine, pio: Ref) => FUNCTION.PIO + blockOf(m, pio),
    'PIO pio_get_instance(uint n)': instance,
    'uint pio_get_gpio_base(PIO pio)': () => 0,

    // ---- interrupts
    'bool pio_interrupt_get(PIO pio, uint n)': (m: Machine, pio: Ref, n: number) => {
      const block = blockOf(m, pio);
      m.world.sync(m.time);
      return (pico(m).pio.blocks[block]!.flags >> (n & 7)) & 1;
    },
    'void pio_interrupt_clear(PIO pio, uint n)': (m: Machine, pio: Ref, n: number) => pico(m).pio.putFlags(blockOf(m, pio), 1 << (n & 7), 0, m.time),
    'void pio_set_irq0_source_enabled(PIO pio, int source, bool on)': source(0, true),
    'void pio_set_irq1_source_enabled(PIO pio, int source, bool on)': source(1, true),
    'void pio_set_irq0_source_mask_enabled(PIO pio, uint32_t mask, bool on)': source(0, false),
    'void pio_set_irq1_source_mask_enabled(PIO pio, uint32_t mask, bool on)': source(1, false),
    'void pio_set_irqn_source_enabled(PIO pio, uint index, int source, bool on)': (m: Machine, pio: Ref, index: number, what: number, on: number) => source(index & 1, true)(m, pio, what, on),
    'int pio_get_irq_num(PIO pio, uint index)': (m: Machine, pio: Ref, index: number) => pico(m).irq.PIO + 2 * blockOf(m, pio) + index,
    'int pio_get_tx_fifo_not_full_interrupt_source(uint sm)': (_m: Machine, sm: number) => 4 + sm,
    'int pio_get_rx_fifo_not_empty_interrupt_source(uint sm)': (_m: Machine, sm: number) => sm,
    'uint pio_get_dreq(PIO pio, uint sm, bool is_tx)': (m: Machine, pio: Ref, sm: number, tx: number) => 8 * blockOf(m, pio) + sm + (tx ? 0 : 4),

    // ---- the words of single instructions
    'uint pio_encode_delay(uint cycles)': (_m: Machine, n: number) => (n & 31) << 8,
    'uint pio_encode_sideset(uint bits, uint value)': (_m: Machine, bits: number, v: number) => v << (13 - bits),
    'uint pio_encode_sideset_opt(uint bits, uint value)': (_m: Machine, bits: number, v: number) => 0x1000 | (v << (12 - bits)),
    'uint pio_encode_jmp(uint addr)': jump(0),
    'uint pio_encode_jmp_not_x(uint addr)': jump(1),
    'uint pio_encode_jmp_x_dec(uint addr)': jump(2),
    'uint pio_encode_jmp_not_y(uint addr)': jump(3),
    'uint pio_encode_jmp_y_dec(uint addr)': jump(4),
    'uint pio_encode_jmp_x_ne_y(uint addr)': jump(5),
    'uint pio_encode_jmp_pin(uint addr)': jump(6),
    'uint pio_encode_jmp_not_osre(uint addr)': jump(7),
    'uint pio_encode_wait_gpio(bool level, uint gpio)': (_m: Machine, level: number, n: number) => 0x2000 | (level ? 0x80 : 0) | (n & 31),
    'uint pio_encode_wait_pin(bool level, uint pin)': (_m: Machine, level: number, n: number) => 0x2020 | (level ? 0x80 : 0) | (n & 31),
    'uint pio_encode_wait_irq(bool level, bool relative, uint irq)': (_m: Machine, level: number, rel: number, n: number) => 0x2040 | (level ? 0x80 : 0) | irqArg(rel, n),
    'uint pio_encode_in(int src, uint count)': encode(2),
    'uint pio_encode_out(int dest, uint count)': encode(3),
    'uint pio_encode_push(bool if_full, bool block)': (_m: Machine, only: number, block: number) => 0x8000 | (only ? 0x40 : 0) | (block ? 0x20 : 0),
    'uint pio_encode_pull(bool if_empty, bool block)': (_m: Machine, only: number, block: number) => 0x8080 | (only ? 0x40 : 0) | (block ? 0x20 : 0),
    'uint pio_encode_mov(int dest, int src)': (m: Machine, to: number, from: number) => encode(5)(m, to, from & 7),
    'uint pio_encode_mov_not(int dest, int src)': (m: Machine, to: number, from: number) => encode(5)(m, to, 8 | (from & 7)),
    'uint pio_encode_mov_reverse(int dest, int src)': (m: Machine, to: number, from: number) => encode(5)(m, to, 16 | (from & 7)),
    'uint pio_encode_irq_set(bool relative, uint irq)': (_m: Machine, rel: number, n: number) => 0xc000 | irqArg(rel, n),
    'uint pio_encode_irq_wait(bool relative, uint irq)': (_m: Machine, rel: number, n: number) => 0xc020 | irqArg(rel, n),
    'uint pio_encode_irq_clear(bool relative, uint irq)': (_m: Machine, rel: number, n: number) => 0xc040 | irqArg(rel, n),
    'uint pio_encode_set(int dest, uint value)': encode(7),
    'uint pio_encode_nop()': () => 0xa042,

    // ---- registers
    'void hw_set_bits(uint32_t* address, uint32_t mask)': alter((now, mask) => now | mask),
    'void hw_clear_bits(uint32_t* address, uint32_t mask)': alter((now, mask) => now & ~mask),
    'void hw_xor_bits(uint32_t* address, uint32_t mask)': alter((now, mask) => now ^ mask),
    'void hw_write_masked(uint32_t* address, uint32_t values, uint32_t mask)': alter((now, values, mask) => (now & ~mask) | (values & mask)),
  },
  constants: {
    ...SOURCES,
    PIO_FIFO_JOIN_NONE: 0, PIO_FIFO_JOIN_TX: 1, PIO_FIFO_JOIN_RX: 2, PIO_FIFO_JOIN_TXGET: 4, PIO_FIFO_JOIN_TXPUT: 8, PIO_FIFO_JOIN_PUTGET: 12,
    STATUS_TX_LESSTHAN: 0, STATUS_RX_LESSTHAN: 1, STATUS_IRQ_SET: 2,
    ...Object.fromEntries([0, 1, 2, 3].flatMap((n) => [[`pis_sm${n}_rx_fifo_not_empty`, n], [`pis_sm${n}_tx_fifo_not_full`, 4 + n]])),
    ...Object.fromEntries([0, 1, 2, 3, 4, 5, 6, 7].map((n) => [`pis_interrupt${n}`, 8 + n])),
    NUM_PIO_STATE_MACHINES: 4, NUM_PIO_IRQS: 2, PIO_INSTRUCTION_COUNT: 32,
    // hardware/regs/pio.h
    ...Object.fromEntries([
      ...bitsOf('PIO_CTRL', { SM_ENABLE: [0, 4], SM_RESTART: [4, 4], CLKDIV_RESTART: [8, 4] }),
      ...bitsOf('PIO_FSTAT', { RXFULL: [0, 4], RXEMPTY: [8, 4], TXFULL: [16, 4], TXEMPTY: [24, 4] }),
      ...bitsOf('PIO_FDEBUG', { RXSTALL: [0, 4], TXSTALL: [24, 4] }),
      ...bitsOf('PIO_SM0_CLKDIV', CLKDIV),
      ...bitsOf('PIO_SM0_EXECCTRL', EXECCTRL),
      ...bitsOf('PIO_SM0_PINCTRL', PINCTRL),
      ...bitsOf('PIO_SM0_SHIFTCTRL', (({ RX_GET: _get, RX_PUT: _put, IN_COUNT: _count, ...both }) => both)(SHIFTCTRL)),
      ...[0, 1].flatMap((i) => [...four(`PIO_IRQ${i}_INTE`, 'RXNEMPTY', 0), ...four(`PIO_IRQ${i}_INTE`, 'TXNFULL', 4), ...[0, 1, 2, 3].map((n): [string, number] => [`PIO_IRQ${i}_INTE_SM${n}_BITS`, 256 << n])]),
    ]),
  },
  // The macros of the board make a call of pio_get_instance out of these names, because the registers belong to the chip of one board.
  objects: Object.fromEntries([0, 1, 2].map((n) => [`pio${n}`, ['PIO', () => 0]] as const)),
  code: `struct pio_sm_hw_t { uint32_t clkdiv; uint32_t execctrl; uint32_t shiftctrl; uint32_t addr; uint32_t instr; uint32_t pinctrl; };
struct pio_hw_t { uint32_t ctrl; uint32_t fstat; uint32_t fdebug; uint32_t flevel; uint32_t txf[4]; uint32_t rxf[4]; uint32_t irq; uint32_t irq_force; uint32_t instr_mem[32]; pio_sm_hw_t sm[4]; uint32_t dbg_padout; uint32_t dbg_padoe; uint32_t inte0; uint32_t ints0; uint32_t inte1; uint32_t ints1; };
typedef uint32_t io_rw_32;
typedef uint32_t io_ro_32;
typedef uint32_t io_wo_32;
typedef uint16_t io_rw_16;
typedef uint8_t io_rw_8;
typedef pio_hw_t* PIO;
struct pio_program { const uint16_t* instructions; uint8_t length; int8_t origin; uint8_t pio_version; uint8_t used_gpio_ranges; };
typedef struct pio_program pio_program_t;
struct pio_sm_config { uint32_t clkdiv; uint32_t execctrl; uint32_t shiftctrl; uint32_t pinctrl; };
typedef int pio_interrupt_source_t;
typedef int pio_interrupt_source;
typedef int pio_src_dest;
typedef int pio_fifo_join;`,
};
