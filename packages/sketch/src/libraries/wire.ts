import { byName, printing, SERIAL_METHODS, takes } from '../core.ts';
import type { Functions, Library } from '../library.ts';
import type { FnRef, Machine, Ref } from '../machine.ts';
import type { I2cPeer, Open } from '../peers.ts';

interface State {
  wire: TwoWire;
  sda: number | undefined;
  scl: number | undefined;
  hertz: number;
  begun: boolean;
  address: number;
  /** Between beginTransmission and endTransmission. */
  open: boolean;
  out: number[];
  inbox: number[];
  /** Bytes that fit into one message, when the program wants another number of them than usual. */
  room: number | undefined;
  /** A byte came for which there was no room. */
  full: boolean;
  /** Milliseconds that readBytes and its sisters wait for more, as on every line that bytes come out of. */
  timeout: number;
  /** Milliseconds that it waits for a board that holds the clock line. */
  patience: number;
  /** That happened. */
  gaveUp: boolean;
  /** Set while other boards can call this one. */
  called: Called | undefined;
  onReceive: FnRef | undefined;
  onRequest: FnRef | undefined;
}

/** How long the cores wait for a board that holds the clock line, in milliseconds. The one for the ATmega waits for ever (twi.c), the one for the Pico takes the usual time of a Stream. */
function patienceOf({ family, model }: Machine['world']['chip']): number {
  if (family === 'esp32') return 50;
  if (family === 'rp2040') return 1000;
  // I2C_TIMEOUT_TICK of the core for the STM32, WIRE_DEFAULT_TIMEOUT_US of the one for the Uno R4.
  return /^(stm32|ra4m1)/.test(model) ? 100 : Infinity;
}
/** The line of a program that sets this time. Undefined: the core has none. */
function patienceLine({ family, model }: Machine['world']['chip'], name: string): string | undefined {
  if (family === 'avr' || model.startsWith('ra4m1')) return `${name}.setWireTimeout(25000);`;
  if (family === 'esp32') return `${name}.setTimeOut(25);`;
  if (family === 'rp2040') return `${name}.setTimeout(25);`;
  return family === 'esp8266' ? `${name}.setClockStretchLimit(25000);` : undefined;
}

/** A program with an address of its own. How it answers differs from chip to chip. */
class Called implements I2cPeer {
  readonly address: number;
  private readonly m: Machine;
  private readonly state: State;
  private readonly name: string;
  /** Functions of the program that have not come to their end yet. */
  private running = 0;
  /** What the function for an answer has written so far. Undefined outside of it. */
  reply: number[] | undefined;
  private wanted = 0;
  /** Nobody knows yet whether `wanted` is right. */
  private open = false;
  private done: number[] | undefined;
  /** Bytes that wait in the chip until somebody asks: the first ESP32 sends them before the program knows about the question. */
  private ready: number[] = [];

  constructor(m: Machine, state: State, name: string, address: number) {
    this.m = m;
    this.state = state;
    this.name = name;
    this.address = address;
  }

  /** The first ESP32 cannot hold the clock line. */
  private get early(): boolean {
    return this.m.world.chip.model === 'esp32';
  }

  busy(): boolean {
    return this.running > 0;
  }

  private run(fn: FnRef | undefined, values: unknown[], end: () => void): void {
    if (!fn) return end();
    this.running++;
    this.m.serve(fn, values, () => (this.running--, end()));
  }

  receive(bytes: readonly number[]): number {
    const { m, state, name } = this;
    const { family } = m.world.chip;
    const room = state.wire.room(m);
    if (bytes.length && !state.onReceive) m.world.note(`${name} onReceive`, `Başka bir kart bu karta bayt yolladı, ama program onları almıyor: setup() içine ${name}.onReceive(fonksiyon); yaz.`, `Another board sent bytes to this one, but the program does not take them: write ${name}.onReceive(function); into setup().`);
    // The cores for the ATmega and the STM32 drop a message while bytes of the last one are still there (onReceiveService in Wire.cpp).
    else if (state.inbox.length && (family === 'avr' || (family === 'other' && /^stm32/.test(m.world.chip.model)))) m.world.note(`${name} left`, `Bir I2C iletisi kayboldu: ${name}.onReceive fonksiyonu öncekinden ${state.inbox.length} baytı okumadan bıraktı. Hepsini oku: while (${name}.available()) ${name}.read();`, `An I2C message is lost: the function of ${name}.onReceive left ${state.inbox.length} bytes of the one before. Read all of them: while (${name}.available()) ${name}.read();`);
    // The first cores also call the function when only the address came, as somebody does who looks who is there. These two do not.
    else if (bytes.length || (family !== 'esp32' && family !== 'rp2040')) {
      state.inbox = bytes.slice(0, room);
      this.run(state.onReceive, [state.inbox.length], () => {});
    }
    // These chips say no to a byte for which there is no room, the others take it and drop it.
    return (family === 'avr' || family === 'other') && bytes.length > room ? room : bytes.length;
  }

  request(count: number, open?: Open): void {
    const { m, state, name } = this;
    this.wanted = count;
    this.open = !!open;
    this.done = undefined;
    if (!state.onRequest) m.world.note(`${name} onRequest`, `Başka bir kart bu karttan bayt istedi, ama program cevap vermiyor: setup() içine ${name}.onRequest(fonksiyon); yaz.`, `Another board asked this one for bytes, but the program does not answer: write ${name}.onRequest(function); into setup().`);
    if (this.early) {
      if (!this.ready.length) m.world.note(`${name} early`, `ESP32 bu soruya boş cevap verdi: bu çip onRequest fonksiyonunu ancak cevap gittikten sonra çağırır. Cevabı önceden hazırla: ${name}.slaveWrite(baytlar, sayı);`, `The ESP32 gave an empty answer: this chip calls the onRequest function only after the answer has left. Prepare the answer before: ${name}.slaveWrite(bytes, count);`);
      this.done = this.filled(this.ready.splice(0, count));
    }
    this.collect();
  }
  private collect(): void {
    this.reply = [];
    this.run(this.state.onRequest, [], () => {
      const { reply = [] } = this;
      this.reply = undefined;
      if (this.early) {
        if (reply.length) this.ready = reply;
      } else this.done = this.finished(reply);
    });
  }

  /** What goes over the wires after the function has written this. */
  private finished(reply: number[]): number[] | undefined {
    const { m, wanted, name, state } = this;
    const { family } = m.world.chip;
    // This chip asks again as long as bytes are missing, and it holds the clock line until it gets one (RD_REQ in the data sheet).
    if (family === 'rp2040') {
      this.ready.push(...reply);
      if (this.ready.length >= (this.open ? 1 : wanted)) return this.ready.splice(0).slice(0, wanted);
      if (reply.length && state.onRequest) return void this.collect();
      m.world.note(`${name} holds`, `Diğer kart ${wanted} bayt istedi, ama onRequest fonksiyonu yalnız ${this.ready.length} bayt yazdı. Bu çip eksik baytlar gelene kadar saat hattını tutar ve diğer kart bekler. ${name}.write(…) ile hepsini yaz.`, `The other board asked for ${wanted} bytes, but the onRequest function wrote only ${this.ready.length}. This chip holds the clock line until the missing bytes come, and the other board waits. Write all of them with ${name}.write(…).`);
      return undefined;
    }
    // The core for the ATmega sends a single 0 when the function wrote nothing (twi.c). Nobody holds the line after that, so ones follow.
    if (!reply.length && family === 'avr') reply = [0];
    return this.filled(reply);
  }
  private filled(bytes: readonly number[]): number[] {
    return Array.from({ length: this.wanted }, (_, i) => bytes[i] ?? 255);
  }

  answer(): number[] | undefined {
    return this.done;
  }

  /** Bytes that the program puts there before anybody asks. */
  prepare(bytes: readonly number[]): number {
    this.ready = bytes.slice(0, this.state.wire.room(this.m));
    return this.ready.length;
  }
}

/** One pair of I2C wires. What it does belongs to the running program, the object itself lives as long as its text. */
export class TwoWire {
  readonly number: number;
  private readonly states = new WeakMap<Machine, State>();
  /** Pins that the program gave to it when it made it. */
  private readonly own: readonly [sda: number, scl: number] | undefined;
  constructor(number = 0, own?: readonly [sda: number, scl: number]) {
    this.number = number;
    this.own = own;
  }

  of(m: Machine): State {
    let s = this.states.get(m);
    if (!s) {
      // The second pair has no usual pins of its own on most boards.
      const { sda, scl, sda1, scl1 } = m.world.chip.lines;
      const [data, clock] = this.own ?? (this.number ? [sda1, scl1] : [sda, scl]);
      this.states.set(m, (s = { wire: this, sda: data, scl: clock, hertz: 100_000, begun: false, address: 0, open: false, out: [], inbox: [], room: undefined, full: false, timeout: 1000, patience: patienceOf(m.world.chip), gaveUp: false, called: undefined, onReceive: undefined, onRequest: undefined }));
    }
    return s;
  }

  /** As the program calls it. */
  get name(): string {
    return this.number ? `Wire${this.number}` : 'Wire';
  }

  begin(m: Machine, sda?: number, scl?: number): void {
    const s = this.of(m);
    // The core does not know the name there, and a real program does not even get to the board.
    if (this.number && m.world.chip.family === 'avr') return m.stop(`Bu kartta yalnız bir I2C hattı var, ${this.name} yok. Wire yaz: ikinci parçayı ya da kartı aynı iki kabloya bağla.`, `This board has only one I2C bus and no ${this.name}. Write Wire, and connect the second part or board to the same two wires.`);
    // A large board has to stop being called before it can call others.
    if (s.called && m.world.chip.family !== 'avr') return this.one(m);
    if (sda !== undefined && sda >= 0) s.sda = sda;
    if (scl !== undefined && scl >= 0) s.scl = scl;
    takes(m, 20, 40);
    if (s.sda === undefined || s.scl === undefined) {
      const { name } = this;
      // Only the boards of Espressif take the pins here.
      if (/^esp/.test(m.world.chip.family)) return m.world.note(`wire${this.number}`, `Bu kartta I2C için pin yazılmalı: ${name}.begin(SDA pini, SCL pini);`, `This board needs the pins for I2C: ${name}.begin(SDA pin, SCL pin);`);
      return m.world.note(`wire${this.number}`, `${name} bu kartın pinlerine çıkmıyor, bu yüzden I2C çalışmıyor.${this.number ? ' Onun yerine Wire yaz.' : ''}`, `${name} does not lead to any pins of this board, so I2C does not work.${this.number ? ' Write Wire instead.' : ''}`);
    }
    s.begun = true;
    // Both wires are held up by weak resistors while nobody speaks.
    for (const n of [s.sda, s.scl]) if (m.world.chip.pins.has(n)) m.world.drive(n, 'up');
  }

  /** Other boards can call this one from now on. */
  serve(m: Machine, address: number, sda?: number, scl?: number): boolean {
    const s = this.of(m);
    if (address < 8 || address > 119) m.world.note(`${this.name} address`, `I2C adresi 8 ile 119 arasında olmalı, programda ${address} yazıyor. Kalanlar özel işlere ayrılmıştır.`, `An I2C address lies between 8 and 119, the program says ${address}. The others are kept for special uses.`);
    if (s.begun && !s.called && m.world.chip.family === 'esp32') {
      this.one(m);
      return false;
    }
    if (s.called) this.end(m);
    this.begin(m, sda, scl);
    if (!s.begun) return false;
    s.called = new Called(m, s, this.name, address & 127);
    m.world.bus.answer?.(s.sda!, s.scl!, s.called);
    return true;
  }
  end(m: Machine): void {
    const s = this.of(m);
    if (s.called) m.world.bus.answer?.(s.sda!, s.scl!, undefined);
    Object.assign(s, { begun: false, called: undefined });
  }
  /** It can call others now. */
  calls(m: Machine): boolean {
    const s = this.of(m);
    return s.begun && (!s.called || m.world.chip.family === 'avr');
  }
  /** Only the small boards call others and can be called themselves on the same wires. */
  private one(m: Machine): void {
    const { name } = this;
    m.world.note(`${name} one`, `Bu kart aynı I2C hattında ya çağırır ya da çağrılır, ikisi birden olmaz. ${name} için ya ${name}.begin(); ya da ${name}.begin(adres); yaz. İkinci iş için kartın öbür I2C hattını kullan.`, `On one I2C bus this board either calls others or is called, not both. For ${name} write either ${name}.begin(); or ${name}.begin(address);. Use the other I2C bus of the board for the second job.`);
  }

  /** Bytes that fit into one message. */
  static room = (m: Machine): number => ({ avr: 32, esp32: 128, esp8266: 128, rp2040: 256, linux: 255, microbit: 255, other: 255 })[m.world.chip.family];
  room(m: Machine): number {
    return this.of(m).room ?? TwoWire.room(m);
  }

  /** What has come, for the functions that wait for more of it. */
  source(m: Machine): { timeout: number; inbox: () => number[] } {
    const s = this.of(m);
    // Nothing more comes in the middle of a message. In a function that the bus calls, millis() stands still on the small boards, and the waiting never ends.
    const stands = m.world.chip.family === 'avr' && m.masked > 0;
    let looks = 0;
    return {
      timeout: stands ? Infinity : s.timeout,
      inbox: () => {
        // The second look means that what is there was not enough.
        if (stands && looks++) m.world.note(`${this.name} stands`, `Program burada takılıyor: readString(), readBytes(), parseInt() ve benzerleri yeni bayt bekler ve süreyi millis() ile sayar. ${this.name}.onReceive fonksiyonunun içinde ise millis() durur, bekleme hiç bitmez. Bunun yerine while (${this.name}.available()) ${this.name}.read(); kullan.`, `The program gets stuck here: readString(), readBytes(), parseInt() and the like wait for more bytes and count that time with millis(). But millis() stands still inside of the ${this.name}.onReceive function. Use while (${this.name}.available()) ${this.name}.read(); instead.`);
        return s.inbox;
      },
    };
  }

  private ready(m: Machine): (State & { sda: number; scl: number }) | undefined {
    const s = this.of(m);
    if (s.called && m.world.chip.family !== 'avr') return void this.one(m);
    if (s.begun && s.sda !== undefined && s.scl !== undefined) return s as State & { sda: number; scl: number };
    m.world.note(`wire begin${this.number || ''}`, `${this.name}.begin(); yazılmadığı için I2C çalışmıyor.`, `I2C does not work because ${this.name}.begin(); is missing.`);
    return undefined;
  }

  /** Sends a whole message. 0: it arrived, 2: nobody at this address, 3: refused, 4: something else. */
  send(m: Machine, address: number, bytes: readonly number[]): 0 | 2 | 3 | 4 {
    const s = this.ready(m);
    if (!s) return 4;
    const answer = m.world.bus.send(s.sda, s.scl, address, bytes, s.hertz);
    // Nine bits for the address and for each byte, one more at both ends.
    m.time += (((answer === 2 ? 1 : bytes.length + 1) * 9 + 2) * 1e6) / s.hertz + (m.world.bus.held ?? 0);
    takes(m, 12 + bytes.length * 2, 8);
    return answer;
  }

  /** Asks for bytes. Empty when nobody answers. */
  ask(m: Machine, address: number, count: number): number[] {
    const s = this.ready(m);
    if (!s) return [];
    const bytes = m.world.bus.ask(s.sda, s.scl, address, count, s.hertz) ?? [];
    m.time += (((bytes.length + 1) * 9 + 2) * 1e6) / s.hertz + (m.world.bus.held ?? 0);
    takes(m, 12 + bytes.length * 2, 8);
    return bytes;
  }

  /** Writes the number of a register and reads what is there. */
  read(m: Machine, address: number, register: number, count: number): number[] {
    return this.send(m, address, [register]) ? [] : this.ask(m, address, count);
  }
}

/** The other board holds the clock line: the program waits for it, as long as it has the patience. Undefined: the exchange went well at once. */
export const patient = (m: Machine, w: TwoWire, then: (bytes: number[] | undefined) => number): number | undefined => {
  const { bus } = m.world;
  const { held = 0 } = bus;
  const s = w.of(m);
  const { name } = w;
  const most = s.patience * 1000;
  if (!bus.late && held <= most) return undefined;
  const until = m.time - held + most;
  const stop = (): number => {
    bus.late = undefined;
    s.gaveUp = true;
    m.world.note(`${name} timeout`, `Karşı kart saat hattını (SCL) ${s.patience} ms tuttu ve cevap vermedi: ${name} vazgeçti. Karşı karttaki fonksiyon kısa olmalı ve cevap yazmalı.`, `The other board held the clock line (SCL) for ${s.patience} ms and did not answer: ${name} gave up. The function on the other board has to be short and has to write an answer.`);
    return then(undefined);
  };
  if (!bus.late) {
    m.time = until;
    return stop();
  }
  const [began, line] = [m.time, patienceLine(m.world.chip, name)];
  m.wait = {
    until: Infinity,
    each: 100,
    test: () => {
      const bytes = bus.late?.();
      if (bytes) return then(bytes);
      // A board that calls itself over its second bus is ready in the next moment.
      if (most === Infinity && m.time > began + 1000) m.world.note(`${name} held`, `${name} bekliyor: karşı kart saat hattını (SCL) tutuyor, çünkü programı hazır değil. Gerçek kart da burada sınırsız bekler.${line ? ` ${line} beklemeye bir sınır koyar.` : ''}`, `${name} waits: the other board holds the clock line (SCL), because its program is not ready. A real board waits here without a limit as well.${line ? ` ${line} sets one.` : ''}`);
      return m.time < until ? undefined : stop();
    },
  };
  return 0;
};

const put = (m: Machine, w: TwoWire, bytes: readonly number[]): number => {
  const { out, called, open } = w.of(m);
  // Inside of the function for an answer the bytes belong to it.
  if (called && !open) {
    const { reply } = called;
    const free = w.room(m) - (reply?.length ?? 0);
    // On the small boards a list goes in as a whole or not at all (twi_transmit in twi.c).
    if (m.world.chip.family === 'avr' && reply && bytes.length > free) {
      m.world.note(`${w.name} answer full`, `Bir cevaba bu kartta en çok ${w.room(m)} bayt sığar. ${bytes.length} baytlık ${w.name}.write() bu yüzden hiçbir şey göndermedi.`, `One answer holds ${w.room(m)} bytes on this board. So ${w.name}.write() with ${bytes.length} bytes sent nothing at all.`);
      return bytes.length;
    }
    if (!reply) m.world.note(`${w.name} write`, `${w.name}.write() burada bir şey göndermez: çağrılan kart yalnız ${w.name}.onRequest fonksiyonunun içinde cevap verir.`, `${w.name}.write() sends nothing here: a board that is called only answers inside of its ${w.name}.onRequest function.`);
    const fits = Math.min(bytes.length, free);
    reply?.push(...bytes.slice(0, fits));
    takes(m, 2 + fits, 0.2);
    return fits;
  }
  const fits = Math.min(bytes.length, w.room(m) - out.length);
  if (fits < bytes.length) w.of(m).full = true;
  if (fits < bytes.length) m.world.note('wire full', `Bir I2C iletisine bu kartta en çok ${w.room(m)} bayt sığar, kalanı gönderilmedi.`, `One I2C message holds ${w.room(m)} bytes on this board. The rest was not sent.`);
  out.push(...bytes.slice(0, fits));
  takes(m, 2 + fits, 0.2);
  // For a list the core for the ATmega does not tell how many of its bytes had room (Wire.cpp).
  return m.world.chip.family === 'avr' && bytes.length > 1 ? bytes.length : fits;
};
/** The small boards send with the help of interrupts, which are off in a function that an interrupt has called. So the program never gets out of there (twi.c). */
const stuck = (m: Machine, { name }: TwoWire, s: State, late: number): boolean => {
  if (m.world.chip.family !== 'avr' || !m.masked || !s.begun) return false;
  m.world.note(`${name} masked`, `Program burada takılıyor: ${name} bu kartta kesmelerle çalışır, ama kesmenin çağırdığı bir fonksiyonun içinde (attachInterrupt, onReceive, onRequest, ISR) ya da noInterrupts() sonrasında kesmeler kapalıdır. Fonksiyonda yalnız bir değişkene not al, ${name} ile konuşmayı loop() içinde yap.`, `The program gets stuck here: on this board ${name} works with interrupts, but those are off inside of a function that an interrupt has called (attachInterrupt, onReceive, onRequest, ISR) and after noInterrupts(). Only put a note into a variable there, and talk over ${name} in loop().`);
  m.wait = { until: m.time + s.patience * 1000, late };
  return true;
};
const ask = (m: Machine, w: TwoWire, address: number, count: number): number => {
  const s = w.of(m);
  if (stuck(m, w, s, 0)) return 0;
  s.inbox = w.ask(m, address, Math.min(count, w.room(m)));
  return patient(m, w, (bytes = []) => (s.inbox = bytes).length) ?? s.inbox.length;
};

/** The time to wait for the other board, by one of the names that the cores have for it. */
const patience = (names: string, how: RegExp, put: (m: Machine, w: TwoWire, v: number) => void) => (m: Machine, w: TwoWire, v: number): void => {
  const { family, model } = m.world.chip;
  if (how.test(family === 'other' ? model : family)) return put(m, w, v);
  const line = patienceLine(m.world.chip, w.name);
  m.stop(`Bu kartta ${w.name}.${names}() yok.${line ? ` Onun yerine ${line} yaz.` : ' O satırı sil.'}`, `This board has no ${w.name}.${names}().${line ? ` Write ${line} instead.` : ' Delete that line.'}`);
};
/** The functions that wait for more bytes, as every Stream has them. */
const READS: Functions = Object.fromEntries(
  Object.entries(SERIAL_METHODS).flatMap(([how, act]) => (/\b(read[A-Z]\w*|parse(Int|Float)|find\w*)\(/.test(how) ? [[how, (m: Machine, w: TwoWire, ...values: unknown[]) => (act as (...v: unknown[]) => unknown)(m, w.source(m), ...values)]] : [])),
);

const wires = new WeakMap<Machine, TwoWire>();
/** The I2C wires that a library takes when the program names none: those of the object Wire. */
export function theWire(m: Machine): TwoWire {
  let wire = wires.get(m);
  if (!wire) wires.set(m, (wire = byName(m, TwoWire, (w) => w.number === 0) ?? new TwoWire(0)));
  return wire;
}

export const WIRE: Library = {
  classes: {
    TwoWire: {
      make: {
        '(uint8_t number = 0)': (_m: Machine, n: number) => new TwoWire(n),
        '(uint8_t sda, uint8_t scl)': (m: Machine, a: number, b: number) => {
          const { family, model } = m.world.chip;
          if (family !== 'other') return m.stop('Bu kartta TwoWire bir hat numarası ister, pin değil: TwoWire(1). Pinleri begin satırına yaz.', 'On this board TwoWire wants the number of a bus, not pins: TwoWire(1). The pins belong into the line with begin.');
          // The core for the Uno R4 has them the other way round.
          return new TwoWire(1, model.startsWith('ra4m1') ? [b, a] : [a, b]);
        },
      },
      methods: {
        ...READS,
        ...printing<TwoWire>((m, w, text) => put(m, w, Array.from(text, (c) => c.charCodeAt(0) & 255))),
        'bool begin()': (m: Machine, w: TwoWire) => (w.begin(m), Number(w.calls(m))),
        'bool begin(int address)': (m: Machine, w: TwoWire, address: number) => Number(w.serve(m, address)),
        'bool begin(int address, int sda, int scl, uint32_t hertz)': (m: Machine, w: TwoWire, address: number, sda: number, scl: number, hertz: number) => {
          if (hertz) w.of(m).hertz = hertz;
          return Number(w.serve(m, address, sda, scl));
        },
        'void onReceive(function take)': (m: Machine, w: TwoWire, fn: FnRef) => void (w.of(m).onReceive = fn),
        'void onRequest(function give)': (m: Machine, w: TwoWire, fn: FnRef) => void (w.of(m).onRequest = fn),
        'size_t slaveWrite(uint8_t* bytes, size_t count)': (m: Machine, w: TwoWire, from: Ref, count: number) => {
          const { called } = w.of(m);
          if (!called) m.world.note(`${w.name} slaveWrite`, `${w.name}.slaveWrite() yalnız çağrılan bir kartta çalışır: önce ${w.name}.begin(adres); yaz.`, `${w.name}.slaveWrite() only works on a board that is called: write ${w.name}.begin(address); first.`);
          return called?.prepare(Array.from({ length: count }, (_, i) => Number(from.at[from.i + i]) & 255)) ?? 0;
        },
        'bool begin(int sda, int scl, uint32_t hertz = 0)': (m: Machine, w: TwoWire, sda: number, scl: number, hertz: number) => {
          // The core for the ESP8266 has the own address of the board in the third place.
          if (m.world.chip.family === 'esp8266' && hertz) return Number(w.serve(m, hertz, sda, scl));
          if (m.world.chip.family === 'avr') m.world.note('wire pins', 'Bu kartta I2C pinleri değiştirilemez. Yalnız Wire.begin(); yaz.', 'This board cannot change its I2C pins. Just write Wire.begin();.');
          if (hertz) w.of(m).hertz = hertz;
          w.begin(m, sda, scl);
          return Number(w.calls(m));
        },
        'bool setPins(int sda, int scl)': (m: Machine, w: TwoWire, sda: number, scl: number) => (Object.assign(w.of(m), { sda, scl }), 1),
        'bool setSDA(int pin)': (m: Machine, w: TwoWire, pin: number) => ((w.of(m).sda = pin), 1),
        'bool setSCL(int pin)': (m: Machine, w: TwoWire, pin: number) => ((w.of(m).scl = pin), 1),
        'void end()': (m: Machine, w: TwoWire) => w.end(m),
        'void setClock(uint32_t hertz)': (m: Machine, w: TwoWire, hertz: number) => void (w.of(m).hertz = Math.max(1000, hertz)),
        'uint32_t getClock()': (m: Machine, w: TwoWire) => w.of(m).hertz,
        // Usually for readBytes and its sisters. Only the core for the Pico takes it for the bus as well.
        'void setTimeout(unsigned long ms = 25, bool reset = false)': (m: Machine, w: TwoWire, ms: number) => {
          const s = w.of(m);
          s.timeout = ms;
          if (m.world.chip.family === 'rp2040') s.patience = ms;
        },
        'unsigned long getTimeout()': (m: Machine, w: TwoWire) => w.of(m).timeout,
        'bool getTimeoutFlag()': (m: Machine, w: TwoWire) => Number(w.of(m).gaveUp),
        'void clearTimeoutFlag()': (m: Machine, w: TwoWire) => void (w.of(m).gaveUp = false),
        'void setTimeOut(uint16_t ms)': patience('setTimeOut', /^esp32$/, (m, w, ms) => void (w.of(m).patience = ms)),
        'uint16_t getTimeOut()': (m: Machine, w: TwoWire) => w.of(m).patience,
        'void setClockStretchLimit(uint32_t us)': patience('setClockStretchLimit', /^esp8266$/, (m, w, us) => void (w.of(m).patience = us / 1000)),
        'void setWireTimeout(uint32_t us = 25000, bool reset = false)': patience('setWireTimeout', /^(avr|ra4m1.*)$/, (m, w, us) => void (w.of(m).patience = us / 1000 || Infinity)),
        // The large boards can be told how long a message may be. It never gets shorter than the store of the chip.
        'size_t setBufferSize(size_t bytes)': (m: Machine, w: TwoWire, bytes: number) => {
          if (!['esp32', 'rp2040'].includes(m.world.chip.family)) return m.stop(`Bu kartta ${w.name}.setBufferSize() yok: bir iletiye en çok ${w.room(m)} bayt sığar.`, `This board has no ${w.name}.setBufferSize(): one message holds ${w.room(m)} bytes.`);
          return bytes < 32 ? 0 : (w.of(m).room = bytes);
        },
        'int getWriteError()': (m: Machine, w: TwoWire) => Number(w.of(m).full),
        'void clearWriteError()': (m: Machine, w: TwoWire) => void (w.of(m).full = false),
        'bool getWireTimeoutFlag()': (m: Machine, w: TwoWire) => Number(w.of(m).gaveUp),
        'void clearWireTimeoutFlag()': (m: Machine, w: TwoWire) => void (w.of(m).gaveUp = false),
        'void beginTransmission(int address)': (m: Machine, w: TwoWire, address: number) => void Object.assign(w.of(m), { address: address & 127, out: [], open: true }),
        'uint8_t endTransmission(bool stop = true)': (m: Machine, w: TwoWire, stop: number) => {
          const s = w.of(m);
          const { out } = s;
          Object.assign(s, { out: [], open: false });
          if (stuck(m, w, s, 5)) return 5;
          const answer = w.send(m, s.address, out);
          if (!stop) m.world.bus.stays?.();
          // The ESP32 only knows 2 when no bytes go with the address, and calls every other refusal 4. Without a stop
          // it keeps the message until requestFrom comes and says 0 in any case (Wire.cpp, esp32-hal-i2c-ng.c).
          const said = (n: number): number => (m.world.chip.family !== 'esp32' ? n : !stop ? 0 : n === 3 || (n === 2 && out.length) ? 4 : n);
          return patient(m, w, (given) => said(given?.[0] ?? 5)) ?? said(answer);
        },
        // Their names before Arduino 1.0. Old programs still have them.
        'void send(any value)': (m: Machine, w: TwoWire) => m.stop(`${w.name}.send() artık yok. Onun yerine ${w.name}.write() yaz.`, `${w.name}.send() is gone. Write ${w.name}.write() instead.`),
        'uint8_t receive()': (m: Machine, w: TwoWire) => m.stop(`${w.name}.receive() artık yok. Onun yerine ${w.name}.read() yaz.`, `${w.name}.receive() is gone. Write ${w.name}.read() instead.`),
        'uint8_t requestFrom(int address, int count, bool stop = true)': ask,
        // First the number of a register, the highest byte first, then the question.
        'uint8_t requestFrom(int address, int count, uint32_t register, uint8_t bytes, bool stop)': (m: Machine, w: TwoWire, address: number, count: number, register: number, bytes: number) => {
          if (!['avr', 'other'].includes(m.world.chip.family)) return m.stop(`Bu kartta requestFrom en çok üç değer alır. Yazmaç numarasını ${w.name}.beginTransmission(${address}); ${w.name}.write(${register}); ${w.name}.endTransmission(false); ile yolla.`, `On this board requestFrom takes three values at most. Send the number of the register with ${w.name}.beginTransmission(${address}); ${w.name}.write(${register}); ${w.name}.endTransmission(false);`);
          if (bytes) w.send(m, address, Array.from({ length: Math.min(3, bytes) }, (_, i, n = Math.min(3, bytes)) => (register >>> (8 * (n - 1 - i))) & 255));
          // The other board is not ready for the number yet: there is no answer to wait for.
          return m.world.bus.late ? (patient(m, w, () => 0) ?? 0) : ask(m, w, address, count);
        },
        'int available()': (m: Machine, w: TwoWire) => (takes(m, 1), w.of(m).inbox.length),
        'int read()': (m: Machine, w: TwoWire) => (takes(m, 1.5), w.of(m).inbox.shift() ?? -1),
        'int peek()': (m: Machine, w: TwoWire) => w.of(m).inbox[0] ?? -1,
        'void flush()': () => 0,
      },
    },
  },
  objects: { Wire: ['TwoWire', () => new TwoWire(0)], Wire1: ['TwoWire', () => new TwoWire(1)] },
};

