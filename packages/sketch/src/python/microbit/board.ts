import { mode } from '../../core.ts';
import { shine } from '../../libraries/lights-neopixel.ts';
import { core } from '../modules/board.ts';
import type { Steps } from '../later.ts';
import { Strip, STRIP } from '../modules/lights.ts';
import type { Pin } from '../modules/pins.ts';
import { attrs, count, data, field, float, int, kind, type Table } from '../native.ts';
import type { Runner } from '../runner.ts';
import { bare, Class, Float, hinted, Instance, Module, TYPE_ERROR, VALUE_ERROR, type Value } from '../value.ts';
import { AUDIO, SOUND } from './audio.ts';
import { I2C, SPI, UART } from './bus.ts';
import { DISPLAY, gridOf, panic, startLights } from './display.ts';
import { RUN_EVERY } from './every.ts';
import { ACCELEROMETER, COMPASS, MICROPHONE, SOUND_EVENT } from './feel.ts';
import { IMAGE } from './image.ts';
import { acquire, BUTTONS, pinOf, PINS, watchKeys, type SchoolPin } from './pins.ts';
import { setSpeaker, setVolume, speaks } from './sound.ts';

/** The module `microbit`: everything that is on the board itself. */

const SPEAKER = new Instance(
  kind('MicroBitSpeaker', undefined, {
    'on()': (m: Runner) => setSpeaker(m, true),
    'off()': (m: Runner) => setSpeaker(m, false),
    'is_on()': (m: Runner) => speaks(m),
  }),
);

/** Sends the colours of a strip of lights. */
function colours(m: Runner, pin: SchoolPin, bytes: ArrayLike<number>): void {
  m.sync();
  if (acquire(m, pin, 'write_digital')) mode(core(m), pin.n, 'out');
  shine(core(m), pin.n, Array.from(bytes));
  m.took(bytes.length * 10 + 60);
}

const pair = (m: Runner, v: Value, name: string): [Value, Value] => {
  const items = m.items(v);
  return items?.length === 2 ? [bare(items[0]), bare(items[1])] : hinted(items ? VALUE_ERROR : TYPE_ERROR, `scale için ${name} iki sayıdır: scale(değer, from_=(0, 1023), to=(0, 9))`, `In scale, ${name} is two numbers: scale(value, from_=(0, 1023), to=(0, 9))`, items ? `requested length 2 but object has length ${items.length}` : "object isn't a tuple or list");
};
/** The nearest whole number. The even one when it lies in the middle between two. */
const near = (v: number): number => (Math.abs(v % 1) === 0.5 ? 2 * Math.round(v / 2) : Math.round(v));

export const MICROBIT = (m: Runner | undefined): Table => {
  if (m) {
    startLights(m);
    watchKeys(m);
  }
  return {
    Image: IMAGE,
    Sound: SOUND,
    SoundEvent: SOUND_EVENT,
    display: DISPLAY,
    ...BUTTONS,
    accelerometer: ACCELEROMETER,
    compass: COMPASS,
    speaker: SPEAKER,
    microphone: MICROPHONE,
    audio: new Module('audio', Object.fromEntries(attrs(AUDIO, false))),
    i2c: I2C,
    uart: UART,
    spi: SPI,
    ...PINS,
    ...RUN_EVERY,
    'sleep(ms, /)': (r: Runner, ms: Value) => {
      if (typeof bare(ms) === 'string') hinted(TYPE_ERROR, 'sleep içine milisaniye olarak bir sayı yazılır: sleep(500) yarım saniyedir.', 'sleep takes a number of milliseconds: sleep(500) is half a second.', "can't convert str to int");
      const long = float(ms);
      // `sleep(0.5)` is meant in seconds, as the module time counts. What is behind the point does not count here.
      if (long > 0 && long < 10 && long % 1) r.world.note('microbit sleep short', `sleep milisaniye sayar, bu yüzden sleep(${long}) neredeyse hiç beklemez. ${long} saniye için sleep(${Math.round(long * 1000)}) yaz.`, `sleep counts in milliseconds, so sleep(${long}) hardly waits at all. Write sleep(${Math.round(long * 1000)}) for ${long} seconds.`);
      r.sleep(Math.max(0, Math.trunc(long)) * 1000);
    },
    'running_time()': (r: Runner) => count(Math.floor(r.time / 1000)),
    // The chip measures itself, and it is a little warmer than the room.
    'temperature()': (r: Runner) => {
      r.sync();
      r.took(50);
      return Math.round(gridOf(r)?.site.sense('celsius') ?? 20);
    },
    'reset()': (r: Runner) => {
      r.world.restart();
      r.rest();
    },
    *'panic(code=999, /)'(r: Runner, code: Value): Steps {
      return yield* panic(r, int(code));
    },
    'set_volume(volume, /)': (r: Runner, v: Value) => setVolume(r, int(v)),
    'scale(value, from_, to)': (r: Runner, v: Value, from: Value, to: Value) => {
      const [[a, b], [c, d]] = [pair(r, from, 'from_'), pair(r, to, 'to')];
      const [low, high, start, end] = [a, b, c, d].map(float) as [number, number, number, number];
      if (high === low) hinted(VALUE_ERROR, 'scale içinde from_ iki ayrı sayı ister, örneğin from_=(0, 1023).', 'In scale, from_ needs two different numbers, for example from_=(0, 1023).', 'divide by zero');
      const out = ((float(v) - low) / (high - low)) * (end - start) + start;
      return c instanceof Float || d instanceof Float ? r.float(out) : count(near(out));
    },
    'ws2812_write(pin, buf, /)': (r: Runner, pin: Value, buf: Value) => colours(r, pinOf(pin), data(buf)),
  };
};

/** The module `neopixel`, which also knows `clear` and `show` here. */
export const NEOPIXEL: Table = {
  NeoPixel: kind(
    'NeoPixel(pin, n, bpp=3)',
    (m: Runner, cls: Class, v: Value, n: Value, bpp: Value) => {
      const pin = pinOf(v);
      m.sync();
      if (acquire(m, pin, 'write_digital')) mode(core(m), pin.n, 'out');
      return new Strip(cls, pin as unknown as Pin, int(n), int(bpp), false);
    },
    {
      ...STRIP,
      pin: field((_, s: Strip) => s.pin),
      'show()': (m: Runner, s: Strip) => s.write(m),
      'clear()': (m: Runner, s: Strip) => {
        s.fill(m, m.tuple(new Array<number>(s.bpp).fill(0)));
        s.write(m);
      },
    },
  ),
};
