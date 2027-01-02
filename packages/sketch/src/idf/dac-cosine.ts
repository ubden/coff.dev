import { beside, type Beside, type Worker } from '../beside.ts';
import type { Functions, Library } from '../library.ts';
import type { Ref, Machine } from '../machine.ts';
import { claim, DAC_ONCE, dacPin, isNull, noChannel, release, voltsOf } from './dac.ts';
import { ERRORS, fields, handle, held, perChip, refuse } from './help.ts';
import { driverOf } from './old.ts';

/** driver/dac_cosine.h: the chip draws a smooth wave by itself. Both channels have the same frequency. */

const { ESP_OK: OK, ESP_ERR_INVALID_STATE: STATE, ESP_ERR_NOT_SUPPORTED: CANNOT } = ERRORS;
const TAG = 'dac_cosine';
/** Slowest wave of the generator. */
const SLOWEST = 130;
/** The circuit gets so many steps of a wave, and not more than so many in a second. */
const [STEPS, PACE] = [32, 64_000];

/** One pin that goes up and down as a cosine. */
export class Cosine implements Worker {
  private readonly m: Machine;
  private readonly beside: Beside;
  readonly pin: number;
  readonly channel: number;
  hertz: number;
  private readonly size: number;
  private readonly middle: number;
  started = false;
  next = Infinity;
  private from = 0;
  private step = 0;
  constructor(m: Machine, channel: number, hertz: number, atten: number, turned: boolean, offset: number) {
    [this.m, this.beside, this.channel, this.pin, this.hertz] = [m, beside(m.world), channel, dacPin(m, channel), hertz];
    this.size = (turned ? -127 : 127) / 2 ** atten;
    this.middle = 128 + offset;
    this.beside.add(this);
  }
  /** How many steps a wave has here. Less than four: only its middle is left. */
  private get count(): number {
    return Math.min(STEPS, Math.floor(PACE / this.hertz));
  }
  start(on: boolean): void {
    const { m } = this;
    this.beside.run(m.time);
    [this.started, this.from, this.step, this.next] = [on, m.time, 0, on ? m.time : Infinity];
    if (on && this.count < 4) m.world.note('dac fast', `${this.hertz} Hz burada çizilemeyecek kadar hızlı bir dalga: pin dalganın ortasındaki gerilimi verir.`, `A wave of ${this.hertz} Hz is too fast to be drawn here: the pin gives the voltage in its middle.`);
    if (!on) m.world.drive(this.pin, undefined);
  }
  go(until: number): void {
    if (this.next >= until) return;
    const { count, m } = this;
    const wave = count < 4 ? 0 : Math.cos((2 * Math.PI * this.step) / count);
    // The chip lets a value that is too large begin at 0 again.
    this.beside.drive(this.pin, { volts: voltsOf(m, Math.round(this.middle + this.size * wave)) }, this.next);
    this.step++;
    this.next = count < 4 ? Infinity : this.from + (this.step * 1e6) / (this.hertz * count);
  }
  drop(): void {
    this.beside.drop(this);
  }
}
const all = perChip(() => new Set<Cosine>());
const waveOf = (m: Machine, h: unknown): Cosine => held(m, h, Cosine, 'dac_cosine_new_channel');

const CALLS: Functions = {
  'esp_err_t dac_cosine_new_channel(const dac_cosine_config_t* config, dac_cosine_handle_t* to)': (m: Machine, config: Ref, to: Ref) => {
    driverOf(m, 'dac', false);
    if (!config) return isNull(m, TAG, 'dac_cosine_new_channel(44)', 'cos_cfg');
    if (!to) return isNull(m, TAG, 'dac_cosine_new_channel(45)', 'ret_handle');
    const [channel, hertz, , atten, phase, offset, flags] = fields(config) as unknown as [number, number, number, number, number, number, number[]];
    if (!(channel >= 0 && channel < 2)) return noChannel(m, TAG, 'dac_cosine_new_channel(46)');
    if (hertz < SLOWEST) return refuse(m, TAG, 'dac_cosine_new_channel(47)', 'The cosine wave frequency is too low', CANNOT, '.freq_hz en az 130 olmalı.', '.freq_hz has to be 130 at least.');
    const others = [...all(m)];
    if (others.some((w) => w.hertz !== hertz) && !flags[0]) return refuse(m, TAG, 'dac_cosine_new_channel(48)', `The cosine wave frequency has set already, not allowed to update unless \`force_set_freq\` is set`, STATE, 'İki kanalın dalgası aynı hızda olmak zorunda.', 'The waves of both channels have to have the same frequency.');
    const taken = claim(m, channel, 'dac cosine');
    if (taken) return refuse(m, TAG, 'dac_cosine_new_channel(58)', `register dac channel ${channel} failed`, taken);
    for (const w of others) {
      w.hertz = hertz;
      if (w.started) w.start(true);
    }
    const w = new Cosine(m, channel, hertz, atten & 3, phase === 3, offset);
    all(m).add(w);
    to.at[to.i] = handle(w);
    return OK;
  },
  'esp_err_t dac_cosine_start(dac_cosine_handle_t handle)': (m: Machine, h: unknown) => {
    if (!h) return isNull(m, TAG, 'dac_cosine_start(109)', 'handle');
    const w = waveOf(m, h);
    if (w.started) return refuse(m, TAG, 'dac_cosine_start(110)', 'the dac channel has already started', STATE);
    w.start(true);
    return OK;
  },
  'esp_err_t dac_cosine_stop(dac_cosine_handle_t handle)': (m: Machine, h: unknown) => {
    if (!h) return isNull(m, TAG, 'dac_cosine_stop(133)', 'handle');
    const w = waveOf(m, h);
    if (!w.started) return refuse(m, TAG, 'dac_cosine_stop(134)', 'the dac channel has already stopped', STATE);
    w.start(false);
    return OK;
  },
  'esp_err_t dac_cosine_del_channel(dac_cosine_handle_t handle)': (m: Machine, h: unknown) => {
    if (!h) return isNull(m, TAG, 'dac_cosine_del_channel(92)', 'handle');
    const w = waveOf(m, h);
    if (w.started) return refuse(m, TAG, 'dac_cosine_del_channel(93)', 'the dac cosine generator is not stopped yet', STATE, 'Önce dac_cosine_stop(…) yaz.', 'Write dac_cosine_stop(…) first.');
    w.drop();
    all(m).delete(w);
    release(m, w.channel);
    return OK;
  },
};
export const DAC_COSINE: Library = {
  functions: CALLS,
  code: `struct dac_cosine_s { int id; }; typedef dac_cosine_s *dac_cosine_handle_t; struct dac_cosine_flags_ { bool force_set_freq; };
struct dac_cosine_config_t { dac_channel_t chan_id; uint32_t freq_hz; dac_cosine_clk_src_t clk_src; dac_cosine_atten_t atten; dac_cosine_phase_t phase; int8_t offset; dac_cosine_flags_ flags; };`,
  needs: ['driver/dac_types.h'],
  ...(DAC_ONCE.lacks && { lacks: DAC_ONCE.lacks }),
};
