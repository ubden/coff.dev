import { sampleBytes, SoundIn, SoundOut, type SoundShape } from '../../sound.ts';
import { Wait, type Steps } from '../later.ts';
import { data, int, kind, room } from '../native.ts';
import type { Runner } from '../runner.ts';
import { hinted, Instance, raise, VALUE_ERROR, type Class, type Value } from '../value.ts';
import { familyOf } from './board.ts';
import { pinOf } from './pins.ts';

/** `machine.I2S`: digital sound. */

const WAY = { RX: 0, TX: 1, MONO: 0, STEREO: 1 };
const second = (m: Runner): number => m.time / 1e6;

class I2s extends Instance {
  readonly id: number;
  out: SoundOut | undefined;
  into: SoundIn | undefined;
  /** Called when a buffer is done. With it nothing waits. */
  handler: Value = null;
  words = '';
  constructor(cls: Class, id: number) {
    super(cls);
    this.id = id;
  }

  start(m: Runner, sck: Value, ws: Value, sd: Value, mode: Value, bits: Value, format: Value, rate: Value, ibuf: Value): void {
    const pico = familyOf(m) === 'rp2040';
    const [clock, word, line] = [sck, ws, sd].map((v) => pinOf(m, v).n) as [number, number, number];
    if (pico && word !== clock + 1)
      hinted(VALUE_ERROR, `Pico'da ws pini sck pininden bir sonraki pin olmalı: sck=Pin(${clock}) için ws=Pin(${clock + 1}).`, `On the Pico ws has to be the pin after sck: with sck=Pin(${clock}) it is ws=Pin(${clock + 1}).`, 'invalid ws (must be sck+1)');
    const way = int(mode);
    if (way !== WAY.RX && way !== WAY.TX) raise(VALUE_ERROR, 'invalid mode');
    const wide = int(bits);
    if (wide !== 16 && wide !== 32) raise(VALUE_ERROR, 'invalid bits');
    const how = int(format);
    if (how !== WAY.MONO && how !== WAY.STEREO) raise(VALUE_ERROR, 'invalid format');
    const bytes = int(ibuf);
    if (bytes <= 0) raise(VALUE_ERROR, 'invalid ibuf');
    const pace = int(rate);
    if (pace <= 0) raise(VALUE_ERROR, 'invalid rate');
    this.stop(m);
    const shape: SoundShape = { rate: pace, bits: wide, sides: how === WAY.STEREO ? 2 : 1 };
    const space = Math.floor(bytes / (sampleBytes(wide) * shape.sides));
    const note = (key: string, tr: string, en: string) => m.world.note(key, tr, en);
    if (way === WAY.TX) this.out = new SoundOut(m.world.bus, note, { clock, word, out: line }, shape, space);
    else this.into = new SoundIn(m.world.bus, note, { clock, word, in: line }, shape, space, second(m));
    this.words = `I2S(id=${this.id},\nsck=Pin(${clock}),\nws=Pin(${word}),\nsd=Pin(${line}),\nmode=${way},\nbits=${wide}, format=${how},\nrate=${pace}, ibuf=${bytes})`;
  }

  stop(m: Runner): void {
    this.out?.hush(second(m));
    this.out = this.into = undefined;
  }

  /** What belongs to a buffer happens at this second: at once in the program, or later with a call. */
  *done(m: Runner, at: number, act: () => void, count: number): Steps {
    const { handler } = this;
    if (handler === null) {
      if (at > second(m)) yield new Wait(at * 1e6);
      act();
      return count;
    }
    m.at(Math.max(m.time, at * 1e6), () => {
      act();
      m.interrupt(handler, this);
    });
    return count;
  }
}

const AFTER = '*, sck, ws, sd, mck=None, mode, bits, format, rate, ibuf';
const closed = (what: string): never => hinted(VALUE_ERROR, what === 'write' ? 'write() yalnız mode=I2S.TX ile çalışır.' : 'readinto() yalnız mode=I2S.RX ile çalışır.', what === 'write' ? 'write() only works with mode=I2S.TX.' : 'readinto() only works with mode=I2S.RX.', `${what}: wrong mode`);

export const I2S = kind(
  `I2S(id, /, ${AFTER})`,
  (m: Runner, cls: Class, id: Value, sck: Value, ws: Value, sd: Value, _mck: Value, mode: Value, bits: Value, format: Value, rate: Value, ibuf: Value) => {
    const n = int(id);
    const most = familyOf(m) === 'rp2040' || /^esp32(-s3)?$/.test(m.world.chip.model) ? 1 : 0;
    if (n < 0 || n > most) hinted(VALUE_ERROR, `Bu çipte I2S(${n}) yok, ${most ? 'I2S(0) ya da I2S(1)' : 'I2S(0)'} yaz.`, `This chip has no I2S(${n}). Write ${most ? 'I2S(0) or I2S(1)' : 'I2S(0)'}.`, 'invalid id');
    const self = new I2s(cls, n);
    self.start(m, sck, ws, sd, mode, bits, format, rate, ibuf);
    return self;
  },
  {
    ...WAY,
    [`init(${AFTER})`]: (m: Runner, self: I2s, sck: Value, ws: Value, sd: Value, _mck: Value, mode: Value, bits: Value, format: Value, rate: Value, ibuf: Value) => self.start(m, sck, ws, sd, mode, bits, format, rate, ibuf),
    'deinit()': (m: Runner, self: I2s) => self.stop(m),
    *'write(buf, /)'(m: Runner, self: I2s, buf: Value): Steps {
      const { out } = self;
      if (!out) return closed('write');
      const bytes = data(buf);
      m.took(20 + bytes.length / 50);
      // The chip takes it over while the program goes on, so the bytes of now count.
      out.write(bytes.slice(), second(m));
      return yield* self.done(m, out.when(0), () => undefined, bytes.length);
    },
    *'readinto(buf, /)'(m: Runner, self: I2s, buf: Value): Steps {
      const { into } = self;
      if (!into) return closed('readinto');
      const to = room(buf);
      const count = to.length - (to.length % into.frame);
      m.took(20 + count / 50);
      into.ready(second(m));
      return yield* self.done(m, into.when(count), () => to.set(into.read(count, second(m))), count);
    },
    'irq(handler, /)': (_: Runner, self: I2s, handler: Value) => void (self.handler = handler),
    /** Louder or quieter by steps of 6 dB. */
    'static shift(*, buf, bits, shift)': (_: Runner, buf: Value, bits: Value, shift: Value) => {
      const to = room(buf);
      const [wide, by] = [int(bits), int(shift)];
      if (![8, 16, 32].includes(wide)) raise(VALUE_ERROR, 'invalid bits');
      const view = new DataView(to.buffer, to.byteOffset, to.byteLength);
      const moved = (v: number) => (by >= 0 ? v << Math.min(31, by) : v >> Math.min(31, -by));
      for (let i = 0; i + wide / 8 <= to.length; i += wide / 8)
        if (wide === 8) view.setInt8(i, moved(view.getInt8(i)));
        else if (wide === 16) view.setInt16(i, moved(view.getInt16(i, true)), true);
        else view.setInt32(i, moved(view.getInt32(i, true)), true);
    },
    '__str__()': (_: Runner, self: I2s) => self.words,
    '__repr__()': (_: Runner, self: I2s) => self.words,
  },
);
