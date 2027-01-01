import { mode, takes, write } from '../core.ts';
import { Hx711 } from '../devices/measure-weight.ts';
import { unheard } from '../devices/own.ts';
import type { Library } from '../library.ts';
import type { Machine } from '../machine.ts';

/** Microseconds between two looks while the program waits for a result. */
const LOOK = 100;

/** The HX711 as the library sees it: two pins, a zero point and what one gram is worth. */
class Scale {
  data = -1;
  clock = -1;
  gain = 128;
  offset = 0;
  scale = 1;

  /** The chip, when both wires are as the program says. */
  private chip(m: Machine): Hx711 | undefined {
    const { bus } = m.world;
    const found = bus.at(this.data).find((c) => c.device instanceof Hx711 && c.pin === c.device.data);
    return found && bus.at(this.clock).some((c) => c.device === found.device && c.pin === (found.device as Hx711).clock) ? (found.device as Hx711) : undefined;
  }

  ready(m: Machine): boolean {
    takes(m, 4, 0.2);
    const chip = this.chip(m);
    if (!chip) this.explain(m);
    return !!chip && !chip.out;
  }
  /** Says why no result ever comes. */
  private explain(m: Machine): void {
    const { bus } = m.world;
    if (this.data < 0) return m.world.note('hx711 begin', 'Tartı okunamıyor, çünkü setup içinde scale.begin(DT pini, SCK pini) yok.', 'The scale cannot be read because scale.begin(DT pin, SCK pin) is missing in setup.');
    const swapped = bus.at(this.data).some((c) => c.device instanceof Hx711 && c.pin === c.device.clock);
    if (swapped) return m.world.note('hx711 wires', `HX711 ters bağlı: ${this.data} numaralı pinde SCK, ${this.clock} numaralı pinde DT var. scale.begin(DT, SCK) içindeki sırayı ya da kabloları değiştir.`, `The HX711 is the wrong way round: SCK is on pin ${this.data} and DT on pin ${this.clock}. Change the order in scale.begin(DT, SCK) or swap the wires.`);
    const own = unheard([...bus.at(this.data), ...bus.at(this.clock)], 'HX711');
    if (own) return m.world.note('hx711 wires', own.tr, own.en);
    m.world.note('hx711 wires', `HX711 cevap vermiyor. DT ${this.data}, SCK ${this.clock} numaralı pine bağlı olmalı, modülün de elektriği olmalı.`, `The HX711 does not answer. DT belongs to pin ${this.data} and SCK to pin ${this.clock}, and the module needs power.`);
  }

  begin(m: Machine, data: number, clock: number, gain: number): void {
    Object.assign(this, { data, clock });
    mode(m, clock, 'out');
    mode(m, data, 'up');
    this.set(gain);
  }
  set(gain: number): void {
    if ([128, 64, 32].includes(gain)) this.gain = gain;
  }

  /** Sends the pulses and reads a bit after each one. The ones at the end choose the input for the next time. */
  fetch(m: Machine): number {
    let value = 0;
    const pulses = this.gain === 128 ? 25 : this.gain === 32 ? 26 : 27;
    for (let i = 0; i < pulses; i++) {
      const chip = this.chip(m);
      chip?.edge(chip.clock, true);
      m.time += 1;
      takes(m, 8, 0.3);
      if (i < 24) value = value * 2 + (chip?.out === false ? 0 : 1);
      this.chip(m)?.edge(chip!.clock, false);
      m.time += 1;
      takes(m, 8, 0.3);
    }
    return value >= 2 ** 23 ? value - 2 ** 24 : value;
  }

  /** Waits for some results and goes on with their mean. */
  read(m: Machine, times: number, then: (mean: number) => number): unknown {
    const count = Math.max(1, times);
    let [left, sum] = [count, 0];
    m.wait = {
      until: Infinity,
      each: LOOK,
      test: () => {
        if (!this.ready(m)) return undefined;
        sum += this.fetch(m);
        return --left ? undefined : then(Math.trunc(sum / count));
      },
    };
    return 0;
  }
  /** Waits until a result is there, without fetching it. */
  wait(m: Machine, us: number, each: number): unknown {
    if (this.ready(m)) return 1;
    m.wait = { until: m.time + us, each: Math.max(LOOK, each), test: () => (this.ready(m) ? 1 : undefined), late: 0 };
    return 0;
  }
}

export const HX711: Library = {
  classes: {
    HX711: {
      make: { '()': () => new Scale() },
      methods: {
        'void begin(uint8_t data, uint8_t clock, uint8_t gain = 128)': (m: Machine, s: Scale, data: number, clock: number, gain: number) => s.begin(m, data, clock, gain),
        'bool is_ready()': (m: Machine, s: Scale) => Number(s.ready(m)),
        'void wait_ready(unsigned long ms = 0)': (m: Machine, s: Scale, ms: number) => void s.wait(m, Infinity, ms * 1000),
        'bool wait_ready_retry(int times = 3, unsigned long ms = 0)': (m: Machine, s: Scale, times: number, ms: number) => s.wait(m, times * ms * 1000, ms * 1000),
        'bool wait_ready_timeout(unsigned long timeout = 1000, unsigned long ms = 0)': (m: Machine, s: Scale, timeout: number, ms: number) => s.wait(m, timeout * 1000, ms * 1000),
        'void set_gain(uint8_t gain = 128)': (_m: Machine, s: Scale, gain: number) => s.set(gain),
        'long read()': (m: Machine, s: Scale) => s.read(m, 1, (n) => n),
        'long read_average(uint8_t times = 10)': (m: Machine, s: Scale, times: number) => s.read(m, times, (n) => n),
        'double get_value(uint8_t times = 1)': (m: Machine, s: Scale, times: number) => s.read(m, times, (n) => n - s.offset),
        'float get_units(uint8_t times = 1)': (m: Machine, s: Scale, times: number) => s.read(m, times, (n) => Math.fround((n - s.offset) / s.scale)),
        'void tare(uint8_t times = 10)': (m: Machine, s: Scale, times: number) =>
          void s.read(m, times, (n) => {
            s.offset = n;
            return 0;
          }),
        'void set_scale(float scale = 1)': (_m: Machine, s: Scale, scale: number) => void (s.scale = scale),
        'float get_scale()': (_m: Machine, s: Scale) => s.scale,
        'void set_offset(long offset = 0)': (_m: Machine, s: Scale, offset: number) => void (s.offset = offset),
        'long get_offset()': (_m: Machine, s: Scale) => s.offset,
        'void power_down()': (m: Machine, s: Scale) => {
          write(m, s.clock, 0);
          write(m, s.clock, 1);
        },
        'void power_up()': (m: Machine, s: Scale) => write(m, s.clock, 0),
      },
    },
  },
};

/** A header of the ESP32 for the speed of its clock. Here the speed stays as it is. */
export const SLOWER: Library = {
  code: 'typedef enum { RTC_CPU_FREQ_XTAL, RTC_CPU_FREQ_80M, RTC_CPU_FREQ_160M, RTC_CPU_FREQ_240M, RTC_CPU_FREQ_2M } rtc_cpu_freq_t;',
  functions: { 'void rtc_clk_cpu_freq_set(rtc_cpu_freq_t speed)': () => undefined },
};
