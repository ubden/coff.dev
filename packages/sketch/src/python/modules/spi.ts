import { mode } from '../../core.ts';
import { restsAt, shift } from '../../libraries/spi.ts';
import { data, int, kind, room, type Table } from '../native.ts';
import type { Runner } from '../runner.ts';
import { bare, Bytes, Class, hinted, Instance, raise, TYPE_ERROR, VALUE_ERROR, type Value } from '../value.ts';
import { choices, CLOCK, core, each, either, familyOf, given, nameOf } from './board.ts';
import { pinOf, type Pin } from './pins.ts';

/** machine.SPI and machine.SoftSPI. */
export class Spi extends Instance {
  id: number;
  sck: Pin;
  mosi: Pin | undefined;
  miso: Pin | undefined;
  hertz: number;
  polarity = 0;
  phase = 0;
  constructor(cls: Class, id: number, sck: Pin, mosi: Pin | undefined, miso: Pin | undefined, hertz: number) {
    super(cls);
    this.id = id;
    this.sck = sck;
    this.mosi = mosi;
    this.miso = miso;
    this.hertz = hertz;
  }
  begin(m: Runner): void {
    for (const p of [this.sck, this.mosi, this.miso]) p?.lend('SPI');
    mode(core(m), this.sck.n, 'out');
    restsAt(core(m), this.sck.n, this.polarity * 2);
    if (this.mosi) mode(core(m), this.mosi.n, 'out');
    if (this.miso) mode(core(m), this.miso.n, 'in');
  }
  /** Sends bytes to whoever is selected and gives back what came in. */
  swap(m: Runner, bytes: ArrayLike<number>): number[] {
    m.took(10);
    return bytes.length ? shift(core(m), { clock: this.sck.n, out: this.mosi?.n, in: this.miso?.n, mode: this.polarity * 2 + this.phase }, bytes, this.hertz) : [];
  }
  show(m: Runner): string {
    const { sck, mosi, miso, polarity, phase } = this;
    const pins = `sck=${sck.n}, mosi=${mosi?.n ?? -1}, miso=${miso?.n ?? -1}`;
    if (this.id < 0) return `SoftSPI(baudrate=${this.hertz}, polarity=${polarity}, phase=${phase}, ${pins})`;
    if (familyOf(m) === 'rp2040') return `SPI(${this.id}, baudrate=${this.hertz}, polarity=${polarity}, phase=${phase}, bits=8, ${pins})`;
    return `SPI(id=${this.id}, baudrate=${this.hertz}, polarity=${polarity}, phase=${phase}, bits=8, firstbit=0, ${pins})`;
  }
}

/** The Pico makes the speed out of its clock with two whole numbers, so it is a little slower than asked for. */
function picoHertz(clock: number, hertz: number): number {
  let pre = 2;
  while (pre <= 254 && clock >= (pre + 2) * 256 * hertz) pre += 2;
  let post = 256;
  while (post > 1 && clock / (pre * (post - 1)) <= hertz) post--;
  return Math.floor(clock / (pre * post));
}

/** What each pin of the Pico can be, by its last two bits. Every eight pins the other SPI comes. */
const ROLES = { SCK: 2, MOSI: 3, MISO: 0 } as const;
const GPIO_NAMES = ['MISO (RX)', 'CS', 'SCK', 'MOSI (TX)'];

function check(m: Runner, id: number, pin: Pin, role: keyof typeof ROLES): void {
  const { n } = pin;
  const bus = (n >> 3) & 1;
  if (!pin.outside && n % 4 === ROLES[role] && bus === id) return;
  const name = nameOf(m, n);
  const can = choices(m).filter((k) => k % 4 === ROLES[role] && ((k >> 3) & 1) === id).map((k) => nameOf(m, k));
  const words = `bad ${role} pin`;
  if (!pin.outside && n % 4 === ROLES[role])
    hinted(VALUE_ERROR, `${name} SPI(${id}) için değil, SPI(${1 - id}) için ${role} olabilir. SPI(${1 - id}, ...) yaz ya da şu pinlerden birini seç: ${either(can, 'ya da')}.`, `${name} can be ${role} of SPI(${1 - id}), but not of SPI(${id}). Write SPI(${1 - id}, ...), or choose ${either(can, 'or')}.`, words);
  hinted(VALUE_ERROR, `${name} ${role} olamaz, bu pin ${GPIO_NAMES[n % 4]} içindir. SPI(${id}) için ${role} şunlar olabilir: ${either(can, 'ya da')}.`, `${name} cannot be ${role}, it is for ${GPIO_NAMES[n % 4]}. ${role} of SPI(${id}) can be ${either(can, 'or')}.`, words);
}

/** Pins of each SPI when the program names none: SCK, MOSI, MISO. */
function usual(m: Runner, id: number): readonly [number, number, number] | undefined {
  const { family, model } = m.world.chip;
  if (family === 'rp2040') return ([[18, 19, 16], [10, 11, 8]] as const)[id];
  if (family === 'esp8266') return id === 1 ? [14, 13, 12] : undefined;
  if (id === 1) return model === 'esp32' ? [14, 13, 12] : /c3|c6/.test(model) ? [6, 7, 2] : /h2/.test(model) ? [4, 5, 0] : [12, 11, 13];
  if (id === 2 && model === 'esp32') return [18, 23, 19];
  return id === 2 && /s2|s3/.test(model) ? [36, 35, 37] : undefined;
}

/** `sck=..., mosi=..., miso=...`: None takes the pin away, leaving it out takes the usual one. */
function pinsOf(m: Runner, usualPins: readonly number[] | undefined, values: readonly Value[]): (Pin | undefined)[] {
  return values.map((v, i) => (given(v) ? pinOf(m, v) : v === null || !usualPins ? undefined : pinOf(m, usualPins[i]!)));
}

function settings(m: Runner, self: Spi, baud: Value, polarity: Value, phase: Value, bits: Value, first: Value): void {
  if (given(baud)) {
    const hertz = int(baud);
    if (hertz <= 0) raise(VALUE_ERROR, 'invalid baudrate');
    const { family } = m.world.chip;
    self.hertz = self.id < 0 ? Math.min(hertz, 500_000) : family === 'rp2040' ? picoHertz(CLOCK(m), Math.min(hertz, CLOCK(m) / 2)) : Math.min(hertz, 80e6);
  }
  if (given(polarity)) self.polarity = int(polarity) ? 1 : 0;
  if (given(phase)) self.phase = int(phase) ? 1 : 0;
  if (given(bits) && int(bits) !== 8 && self.id < 0) raise(VALUE_ERROR, 'bits must be 8');
  if (given(first) && int(first) !== 0) m.world.note('spi lsb', 'Coff SPI baytlarını hep en büyük bitten başlayarak gönderir. Bu programdaki SPI.LSB burada bir şey değiştirmez.', 'Coff always sends SPI bytes with the highest bit first. SPI.LSB changes nothing here.');
}

const methods: Table = {
  MSB: 0,
  LSB: 1,
  'init(baudrate=..., *, polarity=..., phase=..., bits=..., firstbit=..., sck=..., mosi=..., miso=...)': (m: Runner, self: Spi, baud: Value, polarity: Value, phase: Value, bits: Value, first: Value, ...pins: Value[]) => {
    settings(m, self, baud, polarity, phase, bits, first);
    const [sck, mosi, miso] = pinsOf(m, [self.sck.n, self.mosi?.n ?? self.sck.n, self.miso?.n ?? self.sck.n], pins);
    if (given(pins[0])) self.sck = sck!;
    if (given(pins[1])) self.mosi = mosi;
    if (given(pins[2])) self.miso = miso;
    self.begin(m);
  },
  'deinit()': () => null,
  'read(nbytes, write=0, /)': (m: Runner, self: Spi, n: Value, w: Value) => new Bytes(Uint8Array.from(self.swap(m, new Uint8Array(int(n)).fill(int(w))))),
  'readinto(buf, write=0, /)': (m: Runner, self: Spi, buf: Value, w: Value) => {
    const to = room(buf);
    to.set(self.swap(m, new Uint8Array(to.length).fill(int(w))));
  },
  'write(buf, /)': (m: Runner, self: Spi, buf: Value) => void self.swap(m, data(buf)),
  'write_readinto(write_buf, read_buf, /)': (m: Runner, self: Spi, out: Value, buf: Value) => {
    const [from, to] = [data(out), room(buf)];
    if (from.length !== to.length) raise(VALUE_ERROR, 'buffers must be the same length');
    to.set(self.swap(m, from));
  },
  '__str__()': (m: Runner, self: Spi) => self.show(m),
  '__repr__()': (m: Runner, self: Spi) => self.show(m),
};

const SOFT = kind('SoftSPI(baudrate=500000, *, polarity=0, phase=0, bits=8, firstbit=0, sck=None, mosi=None, miso=None)', (m: Runner, cls: Class, baud: Value, polarity: Value, phase: Value, bits: Value, first: Value, ...pins: Value[]) => {
  if (!pins.every(given)) hinted(VALUE_ERROR, 'SoftSPI için üç pin de yazılmalı: sck, mosi ve miso. Parçanın MISO ucu yoksa boş bir pin yaz.', 'SoftSPI needs all three pins: sck, mosi and miso. If the part has no MISO, name a pin that is free.', 'must specify all of sck/mosi/miso');
  const [sck, mosi, miso] = pinsOf(m, undefined, pins);
  const spi = new Spi(cls, -1, sck!, mosi, miso, 500_000);
  settings(m, spi, baud, polarity, phase, bits, first);
  spi.begin(m);
  return spi;
}, methods);

const HARD = each((family) =>
  kind(`SPI(id, baudrate=${family === 'rp2040' ? 1_000_000 : 500_000}, *, polarity=0, phase=0, bits=8, firstbit=0, sck=..., mosi=..., miso=...)`, (m: Runner, cls: Class, number: Value, baud: Value, polarity: Value, phase: Value, bits: Value, first: Value, ...values: Value[]) => {
    const id = int(number);
    if (id === -1 && family !== 'rp2040') return SOFT.make!(m, SOFT, [baud], new Map(Object.entries({ polarity, phase, sck: values[0], mosi: values[1], miso: values[2] })));
    const pins = usual(m, id);
    if (!pins) {
      const ids = [0, 1, 2].filter((i) => usual(m, i)).map((i) => `SPI(${i})`);
      hinted(VALUE_ERROR, `Bu çipte SPI(${id}) yok, ${either(ids, 'ya da')} yaz.`, `This chip has no SPI(${id}). Write ${either(ids, 'or')}.`, `SPI(${id}) doesn't exist`);
    }
    const [sck, mosi, miso] = pinsOf(m, pins, values);
    if (family === 'rp2040') {
      check(m, id, sck!, 'SCK');
      if (mosi) check(m, id, mosi, 'MOSI');
      if (miso) check(m, id, miso, 'MISO');
    }
    const spi = new Spi(cls, id, sck!, mosi, miso, 1e6);
    settings(m, spi, baud, polarity, phase, bits, first);
    spi.begin(m);
    return spi;
  }, methods),
);
export const spiClass = (m: Runner | undefined): Class => HARD[m ? familyOf(m) : 'rp2040'];
export const softSpiClass = SOFT;

/** The bus that a program hands to a driver. */
export function spiOf(v: Value, example: string): Spi {
  const o = bare(v);
  if (o instanceof Spi) return o;
  return hinted(TYPE_ERROR, `Burada bir SPI nesnesi gerekiyor. Örnek: ${example}`, `An SPI object is needed here. Example: ${example}`, 'SPI object expected');
}
