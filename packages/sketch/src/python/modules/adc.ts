import { memory } from '../../core.ts';
import { int, kind, type Table } from '../native.ts';
import type { Runner } from '../runner.ts';
import { bare, Class, hinted, Instance, isInt, raise, VALUE_ERROR, type Value } from '../value.ts';
import { core, each, failed, familyOf, given, nameOf } from './board.ts';
import { Pin, pinOf } from './pins.ts';

/** machine.ADC, machine.DAC and machine.TouchPad: pins that measure or make a voltage. */

/** The channel of the sensor inside of the Pico, and what it feels here: the chip is always at this temperature. */
const TEMPERATURE = 4;
const CHIP_CELSIUS = 25;
/** The largest voltage of each range of the ESP32, about. The last one goes up to all that a pin may get. */
const RANGES = [1.1, 1.5, 2.2, 3.3];
/** Pins that the ESP32 cannot measure while its WiFi works. */
const SECOND = new Set([0, 2, 4, 12, 13, 14, 15, 25, 26, 27]);

class Adc extends Instance {
  /** Undefined: the sensor inside. */
  readonly n: number | undefined;
  readonly channel: number;
  range = 0;
  constructor(cls: Class, n: number | undefined, channel: number) {
    super(cls);
    this.n = n;
    this.channel = channel;
  }

  /** Volts at the pin. When nothing holds it, it picks up whatever is in the air. */
  private volts(m: Runner, top: number): number {
    const { world } = m;
    if (this.n === undefined) {
      world.note('chip celsius', `Çipin içindeki sıcaklık sensörü Coff'ta hep yaklaşık ${CHIP_CELSIUS} °C gösterir.`, `The temperature sensor inside the chip always shows about ${CHIP_CELSIUS} °C in Coff.`);
      return 0.706 - (CHIP_CELSIUS + 0.6 * (world.chance() - 0.5) - 27) * 0.001721;
    }
    return world.volts(this.n) ?? top * (0.3 + 0.12 * Math.sin(m.time * 3.14159e-4) + 0.1 * world.chance());
  }
  /** Steps from 0 to the largest number of `bits` bits. */
  steps(m: Runner, bits: number): number {
    const { chip, net, uid } = m.world;
    const esp32 = chip.family === 'esp32';
    m.took(esp32 ? 40 : 4);
    if (chip.model === 'esp32' && SECOND.has(this.n ?? -1) && net.boards.some((h) => h.uid === uid && h.networks.length > 0)) failed(m, 'ETIMEDOUT', `WiFi açıkken ${this.n} numaralı pinle ölçüm yapılamaz. 32 ile 39 arasından bir pin seç.`, `Pin ${this.n} cannot measure while WiFi is on. Choose a pin from 32 to 39.`);
    const top = esp32 ? (this.range === 3 ? chip.adcVolts : RANGES[this.range]!) : chip.adcVolts;
    const v = this.volts(m, top);
    if (esp32 && this.range < 3 && v > top + 0.05) m.world.note(`atten ${this.n}`, `${nameOf(m, this.n!)} pininde ${v.toFixed(1)} V var ama ADC şu anda en çok ${top} V ölçüyor, sonuç hep en büyük sayı oluyor. Şunu ekle: adc.atten(ADC.ATTN_11DB)`, `There are ${v.toFixed(1)} V on ${nameOf(m, this.n!)}, but the ADC measures only up to ${top} V now, so the result is always the largest number. Add adc.atten(ADC.ATTN_11DB).`);
    return Math.max(0, Math.min(2 ** bits - 1, Math.floor((v / top) * 2 ** bits)));
  }
  u16(m: Runner): number {
    const bits = this.bits(m);
    const raw = this.steps(m, bits);
    return Math.min(65535, ((raw << (16 - bits)) | (raw >> (2 * bits - 16))) >>> 0);
  }
  bits(m: Runner): number {
    return m.world.chip.family === 'esp32' ? m.keep('adc width', () => ({ bits: m.world.chip.adcBits })).bits : m.world.chip.adcBits;
  }
}

/** Finds the pin or the channel that a program means. */
function sourceOf(m: Runner, cls: Class, v: Value): Adc {
  const { chip } = m.world;
  const family = familyOf(m);
  const o = bare(v);
  if (family === 'esp8266') {
    if (!isInt(o) || Number(o) !== 0) hinted(VALUE_ERROR, 'Bu kartın gerilim ölçen tek bir pini var: A0. Şöyle yazılır: ADC(0)', 'This board has a single pin that measures volts: A0. Write ADC(0).', `not a valid ADC Channel: ${isInt(o) ? String(o) : 0}`);
    const a0 = [...chip.pins].find(([, p]) => p.analog);
    return new Adc(cls, a0?.[0] ?? 17, 0);
  }
  if (family === 'rp2040' && isInt(o) && Number(o) >= 0 && Number(o) <= TEMPERATURE) return new Adc(cls, Number(o) === TEMPERATURE ? undefined : 26 + Number(o), Number(o));
  const pin = pinOf(m, o);
  const p = chip.pins.get(pin.n);
  if (family === 'rp2040') {
    if (pin.n < 26 || pin.outside) hinted(VALUE_ERROR, `${nameOf(m, pin.n)} gerilim ölçemez. Bu kartta yalnız GP26, GP27 ve GP28 ölçebilir.`, `${nameOf(m, pin.n)} cannot measure volts. Only GP26, GP27 and GP28 can on this board.`, "Pin doesn't have ADC capabilities");
  } else if (!p?.analog) hinted(VALUE_ERROR, `${nameOf(m, pin.n)} gerilim ölçemez. Pin sayfasında ADC yazan bir pin seç.`, `${nameOf(m, pin.n)} cannot measure volts. Choose a pin marked with ADC.`, 'invalid pin');
  pin.way = 'IN';
  pin.up = pin.down = false;
  pin.show(m);
  return new Adc(cls, pin.n, family === 'rp2040' ? pin.n - 26 : 0);
}

const read = (m: Runner, self: Adc) => self.steps(m, self.bits(m));
const ADC = each((family) => {
  const show = (_: Runner, self: Adc) => (family === 'rp2040' ? `<ADC channel=${self.channel}>` : family === 'esp32' ? `ADC(Pin(${self.n}), atten=${self.range})` : `ADC(${self.channel})`);
  const atten = (_: Runner, self: Adc, v: Value) => {
    if (int(v) < 0 || int(v) > 3) raise(VALUE_ERROR, 'invalid atten');
    self.range = int(v);
  };
  const table: Table = {
    'read_u16()': (m: Runner, self: Adc) => self.u16(m),
    '__str__()': show,
    '__repr__()': show,
    ...(family === 'rp2040' && { CORE_TEMP: TEMPERATURE }),
    ...(family !== 'rp2040' && { 'read()': read }),
    ...(family === 'esp32' && {
      ATTN_0DB: 0,
      ATTN_2_5DB: 1,
      ATTN_6DB: 2,
      ATTN_11DB: 3,
      WIDTH_9BIT: 9,
      WIDTH_10BIT: 10,
      WIDTH_11BIT: 11,
      WIDTH_12BIT: 12,
      WIDTH_13BIT: 13,
      'read_uv()': (m: Runner, self: Adc) => {
        const bits = self.bits(m);
        const top = self.range === 3 ? m.world.chip.adcVolts : RANGES[self.range]!;
        return Math.round((self.steps(m, bits) / 2 ** bits) * top * 1000) * 1000;
      },
      'init(*, atten=None)': (m: Runner, self: Adc, v: Value) => given(v) && atten(m, self, v),
      'atten(atten, /)': atten,
      'width(bits, /)': (m: Runner, _: Adc, v: Value) => {
        const bits = int(v);
        if (bits < 9 || bits > 13) raise(VALUE_ERROR, 'invalid bits');
        m.keep('adc width', () => ({ bits })).bits = bits;
      },
    }),
  };
  return kind(family === 'esp32' ? 'ADC(pin, *, atten=None)' : 'ADC(id, /)', (m: Runner, cls: Class, v: Value, range: Value) => {
    const adc = sourceOf(m, cls, v);
    if (given(range)) atten(m, adc, range);
    return adc;
  }, table);
});
export const adcClass = (m: Runner | undefined): Class => ADC[m ? familyOf(m) : 'esp32'];

class Dac extends Instance {
  readonly pin: Pin;
  constructor(cls: Class, pin: Pin) {
    super(cls);
    this.pin = pin;
  }
  write(m: Runner, v: number): void {
    memory(core(m)).mode.set(this.pin.n, 'out');
    if (m.world.chip.pins.has(this.pin.n)) m.world.drive(this.pin.n, { volts: (v / 255) * m.world.chip.volts });
  }
}
/** Pins with a voltage that can be set, by the chip. */
const DACS: Record<string, readonly number[]> = { esp32: [25, 26], 'esp32-s2': [17, 18] };
export const DAC = kind(
  'DAC(pin, /)',
  (m: Runner, cls: Class, v: Value) => {
    const pin = pinOf(m, v);
    const can = DACS[m.world.chip.model] ?? [];
    if (!can.includes(pin.n))
      hinted(
        VALUE_ERROR,
        can.length ? `DAC bu çipte yalnız ${can.join(' ve ')} numaralı pinlerde var.` : 'Bu çipte DAC yok. Ayarlanabilen bir gerilim için PWM kullanılabilir.',
        can.length ? `Only the pins ${can.join(' and ')} of this chip have a DAC.` : 'This chip has no DAC. PWM can be used instead.',
        'invalid Pin for DAC',
      );
    const dac = new Dac(cls, pin);
    pin.lend('DAC');
    dac.write(m, 0);
    return dac;
  },
  {
    'write(value, /)': (m: Runner, self: Dac, v: Value) => {
      const n = int(v);
      if (n < 0 || n > 255) hinted(VALUE_ERROR, `write 0 ile 255 arasında bir sayı alır, ${n} verildi.`, `write takes a number from 0 to 255, but ${n} was given.`, 'value out of range');
      self.write(m, n);
    },
    '__str__()': (_: Runner, self: Dac) => `DAC(Pin(${self.pin.n}))`,
    '__repr__()': (_: Runner, self: Dac) => `DAC(Pin(${self.pin.n}))`,
  },
);

class Touch extends Instance {
  readonly n: number;
  constructor(cls: Class, n: number) {
    super(cls);
    this.n = n;
  }
}
/** The pins that the program uses as touch pads. */
export const padsOf = (m: Runner): Set<number> => m.keep('touch pads', () => new Set<number>());
export const TOUCH = kind(
  'TouchPad(pin, /)',
  (m: Runner, cls: Class, v: Value) => {
    const { n } = pinOf(m, v);
    if (!m.world.chip.pins.get(n)?.touch) hinted(VALUE_ERROR, `${nameOf(m, n)} dokunmayı algılayamaz. Pin sayfasında TOUCH yazan bir pin seç.`, `${nameOf(m, n)} cannot feel a touch. Choose a pin marked with TOUCH.`, 'invalid pin for touchpad');
    m.world.touched(n);
    padsOf(m).add(n);
    return new Touch(cls, n);
  },
  {
    'read()': (m: Runner, self: Touch) => {
      m.took(30);
      const touched = m.world.touched(self.n);
      const jitter = m.world.chance() - 0.5;
      // The first ESP32 counts down when a finger comes near, the S2 and S3 count up.
      return m.world.chip.model === 'esp32' ? Math.round((touched ? 140 : 720) + 12 * jitter) : Math.round((touched ? 98_000 : 31_000) + 900 * jitter);
    },
    'config(value, /)': () => null,
  },
);
