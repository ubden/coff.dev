import { byName, printing, takes } from '../core.ts';
import type { Library } from '../library.ts';
import type { Machine, Ref } from '../machine.ts';

interface State {
  sda: number | undefined;
  scl: number | undefined;
  hertz: number;
  begun: boolean;
  address: number;
  out: number[];
  inbox: number[];
}

/** One pair of I2C wires. What it does belongs to the running program, the object itself lives as long as its text. */
export class TwoWire {
  readonly number: number;
  private readonly states = new WeakMap<Machine, State>();
  constructor(number = 0) {
    this.number = number;
  }

  of(m: Machine): State {
    let s = this.states.get(m);
    if (!s) {
      // The second pair has no usual pins of its own on most boards.
      const { sda, scl, sda1, scl1 } = m.world.chip.lines;
      this.states.set(m, (s = { sda: this.number ? sda1 : sda, scl: this.number ? scl1 : scl, hertz: 100_000, begun: false, address: 0, out: [], inbox: [] }));
    }
    return s;
  }

  begin(m: Machine, sda?: number, scl?: number): void {
    const s = this.of(m);
    if (sda !== undefined && sda >= 0) s.sda = sda;
    if (scl !== undefined && scl >= 0) s.scl = scl;
    takes(m, 20, 40);
    if (s.sda === undefined || s.scl === undefined) {
      const name = this.number ? `Wire${this.number}` : 'Wire';
      return m.world.note(`wire${this.number}`, `Bu kartta I2C için pin yazılmalı: ${name}.begin(SDA pini, SCL pini);`, `This board needs the pins for I2C: ${name}.begin(SDA pin, SCL pin);`);
    }
    s.begun = true;
    // Both wires are held up by weak resistors while nobody speaks.
    for (const n of [s.sda, s.scl]) if (m.world.chip.pins.has(n)) m.world.drive(n, 'up');
  }

  /** Bytes that fit into one message. */
  static room = (m: Machine): number => ({ avr: 32, esp32: 128, esp8266: 128, rp2040: 256, other: 255 })[m.world.chip.family];

  private ready(m: Machine): (State & { sda: number; scl: number }) | undefined {
    const s = this.of(m);
    if (s.begun && s.sda !== undefined && s.scl !== undefined) return s as State & { sda: number; scl: number };
    m.world.note('wire begin', 'Wire.begin(); yazılmadığı için I2C çalışmıyor.', 'I2C does not work because Wire.begin(); is missing.');
    return undefined;
  }

  /** Sends a whole message. 0: it arrived, 2: nobody at this address, 3: refused, 4: something else. */
  send(m: Machine, address: number, bytes: readonly number[]): 0 | 2 | 3 | 4 {
    const s = this.ready(m);
    if (!s) return 4;
    const answer = m.world.bus.send(s.sda, s.scl, address, bytes, s.hertz);
    // Nine bits for the address and for each byte, one more at both ends.
    m.time += (((answer === 2 ? 1 : bytes.length + 1) * 9 + 2) * 1e6) / s.hertz;
    takes(m, 12 + bytes.length * 2, 8);
    return answer;
  }

  /** Asks for bytes. Empty when nobody answers. */
  ask(m: Machine, address: number, count: number): number[] {
    const s = this.ready(m);
    if (!s) return [];
    const bytes = m.world.bus.ask(s.sda, s.scl, address, count, s.hertz) ?? [];
    m.time += (((bytes.length + 1) * 9 + 2) * 1e6) / s.hertz;
    takes(m, 12 + bytes.length * 2, 8);
    return bytes;
  }

  /** Writes the number of a register and reads what is there. */
  read(m: Machine, address: number, register: number, count: number): number[] {
    return this.send(m, address, [register]) ? [] : this.ask(m, address, count);
  }
}

const put = (m: Machine, w: TwoWire, bytes: readonly number[]): number => {
  const { out } = w.of(m);
  const fits = Math.min(bytes.length, TwoWire.room(m) - out.length);
  if (fits < bytes.length) m.world.note('wire full', `Bir I2C iletisine bu kartta en çok ${TwoWire.room(m)} bayt sığar, kalanı gönderilmedi.`, `One I2C message holds ${TwoWire.room(m)} bytes on this board. The rest was not sent.`);
  out.push(...bytes.slice(0, fits));
  takes(m, 2 + fits, 0.2);
  return fits;
};
const ask = (m: Machine, w: TwoWire, address: number, count: number): number => {
  const s = w.of(m);
  s.inbox = w.ask(m, address, Math.min(count, TwoWire.room(m)));
  return s.inbox.length;
};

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
      make: { '(uint8_t number = 0)': (_m: Machine, n: number) => new TwoWire(n) },
      methods: {
        ...printing<TwoWire>((m, w, text) => put(m, w, Array.from(text, (c) => c.charCodeAt(0) & 255))),
        'bool begin()': (m: Machine, w: TwoWire) => (w.begin(m), 1),
        'bool begin(int sda, int scl, uint32_t hertz = 0)': (m: Machine, w: TwoWire, sda: number, scl: number, hertz: number) => {
          if (m.world.chip.family === 'avr') m.world.note('wire pins', 'Bu kartta I2C pinleri değiştirilemez. Yalnız Wire.begin(); yaz.', 'This board cannot change its I2C pins. Just write Wire.begin();.');
          w.begin(m, sda, scl);
          if (hertz) w.of(m).hertz = hertz;
          return 1;
        },
        'bool setPins(int sda, int scl)': (m: Machine, w: TwoWire, sda: number, scl: number) => (Object.assign(w.of(m), { sda, scl }), 1),
        'bool setSDA(int pin)': (m: Machine, w: TwoWire, pin: number) => ((w.of(m).sda = pin), 1),
        'bool setSCL(int pin)': (m: Machine, w: TwoWire, pin: number) => ((w.of(m).scl = pin), 1),
        'void end()': (m: Machine, w: TwoWire) => void (w.of(m).begun = false),
        'void setClock(uint32_t hertz)': (m: Machine, w: TwoWire, hertz: number) => void (w.of(m).hertz = Math.max(1000, hertz)),
        'void setTimeout(unsigned long ms)': () => 0,
        'void setWireTimeout(uint32_t us = 25000, bool reset = false)': () => 0,
        'void beginTransmission(int address)': (m: Machine, w: TwoWire, address: number) => void Object.assign(w.of(m), { address: address & 127, out: [] }),
        'uint8_t endTransmission(bool stop = true)': (m: Machine, w: TwoWire) => {
          const s = w.of(m);
          const { out } = s;
          s.out = [];
          return w.send(m, s.address, out);
        },
        'uint8_t requestFrom(int address, int count, bool stop = true)': ask,
        'int available()': (m: Machine, w: TwoWire) => (takes(m, 1), w.of(m).inbox.length),
        'int read()': (m: Machine, w: TwoWire) => (takes(m, 1.5), w.of(m).inbox.shift() ?? -1),
        'int peek()': (m: Machine, w: TwoWire) => w.of(m).inbox[0] ?? -1,
        'size_t readBytes(uint8_t* to, size_t count)': (m: Machine, w: TwoWire, to: Ref, count: number) => {
          const bytes = w.of(m).inbox.splice(0, count);
          bytes.forEach((b, i) => (to.at[to.i + i] = b));
          return bytes.length;
        },
        'void flush()': () => 0,
      },
    },
  },
  objects: { Wire: ['TwoWire', () => new TwoWire(0)], Wire1: ['TwoWire', () => new TwoWire(1)] },
};

