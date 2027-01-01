import { takes } from '../core.ts';
import type { Library } from '../library.ts';
import type { Machine } from '../machine.ts';
import { only, pico, until, type Pico } from './chip.ts';

/** hardware/adc.h of the Pico SDK. What the converter does: 4.9 of the data sheet of the RP2040, 12.4 of that of the RP2350. */

/** Pin of the first channel. */
const FIRST = 26;
/** The channel of the sensor inside of the chip, which is always at this temperature here. */
const TEMPERATURE = 4;
const CHIP_CELSIUS = 25;
/** One measurement takes 96 steps of a clock of 48 MHz: 2 microseconds. */
const CLOCK = 48;
const STEPS = 96;
/** So many numbers wait for the program. */
const ROOM = 8;

class Adc {
  readonly p: Pico;
  on = false;
  input = 0;
  inside = false;
  /** Channels that take turns, as bits. */
  turns = 0;
  /** Measures by itself, and the microseconds between two of these. */
  runs = false;
  pace = STEPS / CLOCK;
  queue: number[] | undefined;
  short = false;
  listens = false;
  /** So many numbers have to wait before the interrupt comes. */
  least = 1;
  private busy = false;
  private next = 0;
  constructor(p: Pico) {
    this.p = p;
    // ADC_IRQ_FIFO
    p.line(p.version ? 35 : 22).wants = () => this.listens && (this.queue?.length ?? 0) >= this.least;
  }

  /** 0 to 4095. */
  measure(): number {
    const { m } = this.p;
    const { world } = m;
    const { input } = this;
    if (this.turns) for (let k = 1; k <= 5; k++) if ((this.turns >> (input + k) % 5) & 1) {
      this.input = (input + k) % 5;
      break;
    }
    if (!this.on) world.note('adc init', 'adc_read hep 0 verir, çünkü ölçüm birimi kapalı. Önce adc_init(); yaz.', 'adc_read only gives 0, because the converter is off. Write adc_init(); first.');
    if (!this.on) return 0;
    let volts: number;
    if (input === TEMPERATURE) {
      if (!this.inside) world.note('adc inside', 'Çipin içindeki sıcaklık sensörü kapalı. Önce adc_set_temp_sensor_enabled(true); yaz.', 'The temperature sensor inside of the chip is off. Write adc_set_temp_sensor_enabled(true); first.');
      else world.note('chip celsius', `Çipin içindeki sıcaklık sensörü Coff'ta hep yaklaşık ${CHIP_CELSIUS} °C gösterir.`, `The temperature sensor inside the chip always shows about ${CHIP_CELSIUS} °C in Coff.`);
      // 4.9.5: 0.706 V at 27 °C, and 1.721 mV less for each degree more.
      volts = this.inside ? 0.706 - (CHIP_CELSIUS + 0.6 * (world.chance() - 0.5) - 27) * 0.001721 : 0;
    } else volts = world.volts(FIRST + input) ?? 3.3 * (0.3 + 0.12 * Math.sin(m.time * 3.14159e-4) + 0.1 * world.chance());
    return Math.max(0, Math.min(4095, Math.floor((volts / 3.3) * 4096)));
  }

  /** Goes on measuring by itself. While the queue is full nothing would come of it. */
  go(): void {
    if (this.busy || !this.runs || !this.queue || this.queue.length >= ROOM) return;
    this.busy = true;
    const { m } = this.p;
    this.next = Math.max(this.next, m.time + STEPS / CLOCK);
    this.p.ring(this.next, () => {
      this.busy = false;
      if (!this.runs || !this.queue) return;
      m.world.sync(m.time);
      const v = this.measure();
      this.queue.push(this.short ? v >> 4 : v);
      this.next += this.pace;
      if (this.listens) this.p.stir();
      this.go();
    });
  }
  take(): number | undefined {
    const v = this.queue?.shift();
    this.go();
    return v;
  }
}
const all = new WeakMap<Pico, Adc>();
const adc = (m: Machine): Adc => {
  const p = pico(m);
  let a = all.get(p);
  if (!a) all.set(p, (a = new Adc(p)));
  return a;
};
/** `analogReadTemp` of the Arduino core: switches the sensor on, waits for a millisecond and gives degrees (wiring_analog.cpp). */
export function chipDegrees(m: Machine, volts: number): number {
  const a = adc(m);
  const before = { on: a.on, inside: a.inside, input: a.input, turns: a.turns };
  Object.assign(a, { on: true, inside: true, input: TEMPERATURE, turns: 0 });
  const v = a.measure();
  Object.assign(a, before);
  m.time += 1000 + STEPS / CLOCK;
  return 27 - ((v * volts) / 4096 - 0.706) / 0.001721;
}
const quick = (m: Machine): Adc => (takes(m, 1, 0.02), adc(m));

export const HARDWARE_ADC: Library = {
  ...only('hardware/adc.h'),
  needs: ['hardware/gpio.h'],
  functions: {
    'void adc_init()': (m: Machine) => {
      const a = quick(m);
      Object.assign(a, { on: true, input: 0, turns: 0, runs: false, inside: false, queue: undefined });
    },
    'void adc_gpio_init(uint gpio)': (m: Machine, n: number) => {
      if (!m.world.chip.pins.get(n)?.analog) m.world.note(`analog ${n}`, `${n} numaralı pin gerilim ölçemez. Bu çipte bunu GPIO26, 27, 28 ve 29 yapar.`, `Pin ${n} cannot measure volts. On this chip GPIO26, 27, 28 and 29 can.`);
      pico(m).set(n, { func: 31, pull: undefined });
    },
    'void adc_select_input(uint input)': (m: Machine, input: number) => {
      if (input > TEMPERATURE) m.world.note('adc input', `${input} numaralı kanal yok. adc_select_input pin numarası değil kanal ister: GPIO26 için 0, GPIO27 için 1, GPIO28 için 2.`, `There is no channel ${input}. adc_select_input wants a channel and no pin: 0 for GPIO26, 1 for GPIO27, 2 for GPIO28.`);
      quick(m).input = Math.min(TEMPERATURE, input);
    },
    'uint adc_get_selected_input()': (m: Machine) => quick(m).input,
    'void adc_set_round_robin(uint mask)': (m: Machine, mask: number) => void (quick(m).turns = mask & 31),
    'void adc_set_temp_sensor_enabled(bool on)': (m: Machine, on: number) => void (quick(m).inside = !!on),
    'uint16_t adc_read()': (m: Machine) => {
      const v = adc(m).measure();
      m.time += STEPS / CLOCK;
      return v;
    },
    'void adc_run(bool on)': (m: Machine, on: number) => {
      const a = quick(m);
      a.runs = !!on;
      a.go();
    },
    'void adc_set_clkdiv(float div)': (m: Machine, div: number) => void (quick(m).pace = Math.max(STEPS, 1 + div) / CLOCK),
    'void adc_fifo_setup(bool on, bool dreq, uint16_t least, bool errors, bool bytes)': (m: Machine, on: number, _dreq: number, least: number, _errors: number, bytes: number) => {
      const a = quick(m);
      Object.assign(a, { queue: on ? (a.queue ?? []) : undefined, least: Math.max(1, least), short: !!bytes });
      a.go();
    },
    'bool adc_fifo_is_empty()': (m: Machine) => Number(!quick(m).queue?.length),
    'uint8_t adc_fifo_get_level()': (m: Machine) => quick(m).queue?.length ?? 0,
    'uint16_t adc_fifo_get()': (m: Machine) => quick(m).take() ?? 0,
    'uint16_t adc_fifo_get_blocking()': (m: Machine) => {
      const a = quick(m);
      if (!a.runs || !a.queue) m.world.note('adc fifo', 'adc_fifo_get_blocking burada sonsuza kadar bekler: önce adc_fifo_setup(true, false, 1, false, false); sonra adc_run(true); yaz.', 'adc_fifo_get_blocking waits here for ever: write adc_fifo_setup(true, false, 1, false, false); and then adc_run(true); first.');
      return until(m, () => a.take());
    },
    'void adc_fifo_drain()': (m: Machine) => {
      const a = quick(m);
      if (a.queue) a.queue.length = 0;
      a.go();
    },
    'void adc_irq_set_enabled(bool on)': (m: Machine, on: number) => {
      quick(m).listens = !!on;
      pico(m).stir();
    },
  },
  constants: { NUM_ADC_CHANNELS: 5, ADC_BASE_PIN: FIRST, ADC_TEMPERATURE_CHANNEL_NUM: TEMPERATURE },
};
