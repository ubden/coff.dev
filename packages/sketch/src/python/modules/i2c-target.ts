import { mode } from '../../core.ts';
import type { I2cPeer, Open } from '../../peers.ts';
import { call, type Steps } from '../later.ts';
import { data, field, func, int, kind, MISSING, room, type Table } from '../native.ts';
import type { Runner } from '../runner.ts';
import { type Class, hinted, Instance, raise, TYPE_ERROR, VALUE_ERROR, type Value } from '../value.ts';
import { callable, core, each, familyOf, given } from './board.ts';
import { check, usual } from './i2c.ts';
import { pinOf, type Pin } from './pins.ts';

/** machine.I2CTarget: a board with an address of its own that others call. New in MicroPython 1.26. */

/** What can happen, with the numbers of the documentation. */
const [MATCH_READ, MATCH_WRITE, READ_REQ, WRITE_REQ, END_READ, END_WRITE] = [1, 2, 4, 8, 16, 32];
/** These need an answer at once, so the program has to be called from the interrupt itself. */
const AT_ONCE = MATCH_READ | MATCH_WRITE | READ_REQ | WRITE_REQ;

class Target extends Instance implements I2cPeer {
  readonly address: number;
  readonly id: number;
  readonly sda: Pin;
  readonly scl: Pin;
  /** Memory that others read and write without any help of the program, and how many bytes choose a place in it. */
  private readonly mem: Value;
  private readonly wide: number;
  /** The place that was chosen last, and the one that is next. */
  memaddr = 0;
  private place = 0;
  private readonly m: Runner;

  handler: Value = null;
  trigger = 0;
  hard = false;
  flags = 0;
  readonly irq = new TargetIrq(this);
  /** What still has to happen, one after the other: the program sees to each before the next one comes. */
  private steps: { flag: number; act?: () => void; left?: (called: boolean) => void }[] = [];
  private open = false;
  /** Bytes that came in and wait for `readinto`, and those that the program gives with `write`. */
  private inbox: number[] = [];
  private outbox: number[] = [];
  private reply: number[] | undefined;

  constructor(cls: Class, m: Runner, id: number, address: number, sda: Pin, scl: Pin, mem: Value, bits: number) {
    super(cls);
    this.m = m;
    this.id = id;
    this.address = address;
    this.sda = sda;
    this.scl = scl;
    this.mem = mem;
    this.wide = bits / 8;
  }

  seat(on: boolean): void {
    if (on) for (const p of [this.scl, this.sda]) {
      p.lend('I2C');
      mode(core(this.m), p.n, 'up');
    }
    this.m.world.bus.answer?.(this.sda.n, this.scl.n, on ? this : undefined);
  }

  busy(): boolean {
    return this.open;
  }
  /** Goes on to the next step. The program is only called for what it asked for. */
  private next(): void {
    for (;;) {
      const step = this.steps.shift();
      this.open = !!step;
      if (!step) return;
      step.act?.();
      const called = given(this.handler) && !!(this.trigger & step.flag);
      if (called) {
        this.flags = step.flag;
        // Without `hard` the program is called a little later, and the wires do not wait for it.
        if (!this.hard) this.m.interrupt(this.after(step.flag));
        else if (this.m.interrupt(this.step(step))) return;
      }
      step.left?.(called);
    }
  }
  /** The next message may be there before the program gets to this one, so each call sees its own flag and place. */
  private after(flag: number): Value {
    const [self, place] = [this, this.memaddr];
    return func('step()', function* (): Steps {
      const last = self.memaddr;
      [self.flags, self.memaddr] = [flag, place];
      try {
        yield* call(self.handler, self);
      } finally {
        self.memaddr = last;
      }
      return null;
    });
  }
  private step(step: Target['steps'][number]): Value {
    const self = this;
    return func('step()', function* (): Steps {
      try {
        yield* call(self.handler, self);
      } finally {
        step.left?.(true);
        self.next();
      }
      return null;
    });
  }

  private readonly note = (key: string, tr: string, en: string): void => this.m.world.note(`target ${this.id} ${key}`, tr, en);

  receive(bytes: readonly number[]): number {
    if (!bytes.length) return 0;
    if (given(this.mem)) {
      const mem = room(this.mem);
      if (this.wide || !mem.length) this.place = bytes.slice(0, this.wide).reduce((sum, b) => sum * 256 + b, 0);
      else this.place = 0;
      this.memaddr = this.place %= mem.length || 1;
      const values = bytes.slice(this.wide);
      for (const b of values) {
        mem[this.place] = b;
        this.place = (this.place + 1) % mem.length;
      }
      if (values.length) this.steps.push({ flag: END_WRITE });
    } else {
      if (!(this.trigger & WRITE_REQ)) this.note('mem', familyOf(this.m) === 'esp32' ? 'Başka bir kart I2C ile bayt yolladı, ama onları koyacak yer yok: I2CTarget(…, mem=bytearray(8)) yaz.' : 'Başka bir kart I2C ile bayt yolladı, ama program onları almıyor: I2CTarget(…, mem=bytearray(8)) yaz ya da IRQ_WRITE_REQ için irq(…, hard=True) kullan.', familyOf(this.m) === 'esp32' ? 'Another board sent bytes over I2C, but there is no place for them: write I2CTarget(…, mem=bytearray(8)).' : 'Another board sent bytes over I2C, but the program does not take them: write I2CTarget(…, mem=bytearray(8)), or use irq(…, hard=True) for IRQ_WRITE_REQ.');
      this.steps.push({ flag: MATCH_WRITE });
      // A byte that nobody wants to hear about is thrown away.
      for (const byte of bytes) this.steps.push({ flag: WRITE_REQ, act: () => this.inbox.push(byte), left: (called) => void (called || this.inbox.pop()) });
      this.steps.push({ flag: END_WRITE });
    }
    this.next();
    return bytes.length;
  }

  request(count: number, open?: Open): void {
    const { mem } = this;
    this.reply = [];
    this.from = this.place;
    if (given(mem)) {
      const from = room(mem);
      if (!this.wide) this.place = 0;
      for (let i = 0; i < count; i++) {
        this.reply.push(from[this.place] ?? 0);
        this.place = (this.place + 1) % (from.length || 1);
      }
      if (!open) this.steps.push({ flag: END_READ });
      return this.next();
    }
    const { reply } = this;
    if (!(this.trigger & READ_REQ)) this.note('answer', familyOf(this.m) === 'esp32' ? 'Başka bir kart I2C ile bayt istedi, ama verecek bir şey yok, 0 gitti: I2CTarget(…, mem=bytearray(8)) yaz.' : 'Başka bir kart I2C ile bayt istedi, ama program cevap vermiyor, 0 gitti: I2CTarget(…, mem=bytearray(8)) yaz ya da IRQ_READ_REQ için irq(…, hard=True) kullan.', familyOf(this.m) === 'esp32' ? 'Another board asked for bytes over I2C, but there is nothing to give, so 0 went out: write I2CTarget(…, mem=bytearray(8)).' : 'Another board asked for bytes over I2C, but the program does not answer, so 0 went out: write I2CTarget(…, mem=bytearray(8)), or use irq(…, hard=True) for IRQ_READ_REQ.');
    if (open !== 'more') this.steps.push({ flag: MATCH_READ });
    const give = (called: boolean): void => {
      if (!called) this.outbox.push(0);
      const silent = !this.outbox.length;
      reply.push(...this.outbox.splice(0, count - reply.length));
      if (reply.length >= this.wanted) return void (open || this.steps.push({ flag: END_READ }));
      // The chip holds the clock line until a byte comes.
      if (silent) return this.note('silent', 'Bir kart bayt istedi, ama IRQ_READ_REQ geldiğinde fonksiyon write(…) yapmadı. Çip saat hattını tutar ve diğer kart bekler.', 'A board asked for bytes, but the function did not write(…) when IRQ_READ_REQ came. The chip holds the clock line and the other board waits.');
      this.steps.push({ flag: READ_REQ, left: give });
    };
    this.steps.push({ flag: READ_REQ, left: give });
    this.wanted = open ? 1 : count;
    this.next();
  }
  private wanted = 0;
  /** The place at which the reading began. */
  private from = 0;
  took(count: number): void {
    if (given(this.mem)) this.place = (this.from + count) % (room(this.mem).length || 1);
    this.steps.push({ flag: END_READ });
    this.next();
  }
  answer(): number[] | undefined {
    return given(this.mem) || this.reply?.length === this.wanted ? this.reply : undefined;
  }

  take(into: Uint8Array): number {
    const bytes = this.inbox.splice(0, into.length);
    into.set(bytes);
    return bytes.length;
  }
  give(bytes: Uint8Array): number {
    this.outbox.push(...bytes);
    return bytes.length;
  }
}

/** What `irq()` gives back. */
class TargetIrq extends Instance {
  readonly target: Target;
  constructor(target: Target) {
    super(IRQ);
    this.target = target;
  }
}
const IRQ = kind('irq', undefined, {
  'flags()': (_: Runner, self: TargetIrq) => self.target.flags,
  'trigger(trigger=None, /)': (_: Runner, self: TargetIrq, t: Value) => {
    const before = self.target.trigger;
    if (t !== null) self.target.trigger = int(t);
    return before;
  },
});

function listen(m: Runner, self: Target, handler: Value, trigger: Value, hard: Value): TargetIrq {
  // Without any value it only gives back what is there, so that a function can ask for the flags.
  if ([handler, trigger, hard].every((v) => v === MISSING)) return self.irq;
  const [on, now] = [trigger === MISSING ? END_READ | END_WRITE : int(trigger), hard !== MISSING && m.truth(hard)];
  if (handler === MISSING) handler = null;
  if (now && familyOf(m) === 'esp32') hinted(VALUE_ERROR, 'ESP32 burada hard=True kabul etmez. Baytları mem=bytearray(…) ile alıp ver, sonunu IRQ_END_READ ve IRQ_END_WRITE ile öğren.', 'An ESP32 does not take hard=True here. Pass the bytes through mem=bytearray(…), and hear about the end with IRQ_END_READ and IRQ_END_WRITE.', 'hard IRQ unsupported');
  if (on & AT_ONCE && !now) hinted(VALUE_ERROR, 'Bu olaylar hemen cevap ister. Satıra hard=True ekle: irq(fonksiyon, trigger=..., hard=True)', 'These events need an answer at once. Add hard=True: irq(function, trigger=..., hard=True)', 'hard IRQ required');
  if (handler !== null && !callable(m, handler)) raise(VALUE_ERROR, 'handler must be None or callable');
  Object.assign(self, { handler, trigger: on, hard: now });
  return self.irq;
}

const TARGET = each((family) => {
  const table: Table = {
    ...(family === 'rp2040' && { IRQ_ADDR_MATCH_READ: MATCH_READ, IRQ_ADDR_MATCH_WRITE: MATCH_WRITE, IRQ_READ_REQ: READ_REQ, IRQ_WRITE_REQ: WRITE_REQ }),
    IRQ_END_READ: END_READ,
    IRQ_END_WRITE: END_WRITE,
    memaddr: field((_: Runner, self: Target) => self.memaddr),
    'deinit()': (_: Runner, self: Target) => self.seat(false),
    'readinto(buf, /)': (_: Runner, self: Target, buf: Value) => self.take(room(buf)),
    'write(buf, /)': (_: Runner, self: Target, buf: Value) => self.give(data(buf)),
    'irq(handler=..., trigger=..., hard=...)': listen,
    '__repr__()': (_: Runner, self: Target) => `I2CTarget(${self.id}, addr=${self.address}, scl=${self.scl.n}, sda=${self.sda.n})`,
    '__str__()': (_: Runner, self: Target) => `I2CTarget(${self.id}, addr=${self.address}, scl=${self.scl.n}, sda=${self.sda.n})`,
  };
  return kind('I2CTarget(id=0, addr=..., *, addrsize=7, mem=None, mem_addrsize=8, scl=None, sda=None)', (m: Runner, cls: Class, number: Value, address: Value, size: Value, mem: Value, bits: Value, scl: Value, sda: Value) => {
    if (!given(address)) hinted(TYPE_ERROR, 'Bu kartın adresi yazılmamış. Örnek: I2CTarget(0, addr=0x42, mem=bytearray(8))', 'The address of this board is missing. Example: I2CTarget(0, addr=0x42, mem=bytearray(8))', "'addr' argument required");
    const id = int(number);
    if (id < 0 || id > (/c3|c6/.test(m.world.chip.model) ? 0 : 1)) raise(VALUE_ERROR, `I2CTarget(${id}) doesn't exist`);
    if (int(size) !== 7) hinted(VALUE_ERROR, 'Burada yalnız 7 bitlik adresler var: addrsize=7. Gerçek kart 10 biti de bilir.', 'Only addresses of 7 bits are here: addrsize=7. A real board also knows 10 bits.', 'addrsize must be 7 or 10');
    if (![0, 8, 16, 24, 32].includes(int(bits))) raise(VALUE_ERROR, 'mem_addrsize must be 0, 8, 16, 24 or 32');
    if (given(mem)) room(mem);
    const [c, d] = usual(m, id);
    const pins = [given(sda) ? pinOf(m, sda) : pinOf(m, d), given(scl) ? pinOf(m, scl) : pinOf(m, c)] as const;
    if (family === 'rp2040') {
      check(m, id, pins[1], true);
      check(m, id, pins[0], false);
    }
    const one = new Target(cls, m, id, int(address) & 127, ...pins, mem, int(bits));
    m.keep('targets', () => new Map<number, Target>()).get(id)?.seat(false);
    m.keep('targets', () => new Map<number, Target>()).set(id, one);
    one.seat(true);
    return one;
  }, table);
});
export const i2cTargetClass = (m: Runner): Class => TARGET[familyOf(m)];
