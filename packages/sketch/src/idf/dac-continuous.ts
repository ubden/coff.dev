import { beside, type Beside, type Worker } from '../beside.ts';
import type { Functions, Library } from '../library.ts';
import { bytesOf } from '../libraries/radio-bytes.ts';
import { FnRef, Ref, type Machine } from '../machine.ts';
import type { Type } from '../types.ts';
import { bell } from './beats.ts';
import { claim, DAC_ONCE, dacPin, isNull, noChannel, release, voltsOf } from './dac.ts';
import { ERRORS, fields, handle, held, isChip, log, perChip, play, refuse, VOID_PTR, type Work } from './help.ts';
import { driverOf } from './old.ts';

/** driver/dac_continuous.h: a list of numbers becomes a voltage that changes at an even pace, such as a sound. */

const { ESP_OK: OK, ESP_ERR_INVALID_ARG: WRONG, ESP_ERR_INVALID_STATE: STATE, ESP_ERR_TIMEOUT: LATE, ESP_ERR_NOT_FOUND: MISSING } = ERRORS;
const TAG = 'dac_continuous';
/** The circuit gets a new voltage every so many microseconds at most. Of a faster list it gets every second or third one. */
const LEAST = 4;

/** A part of the memory that goes to the pins by itself. */
interface Buffer {
  /** What the program gets as its address. */
  readonly ref: Ref;
  readonly data: number[];
  /** Numbers in it, and when they are on the pins. */
  count: number;
  from: number;
  to: number;
}
class Stream implements Worker {
  private readonly m: Machine;
  private readonly beside: Beside;
  readonly channels: readonly number[];
  readonly size: number;
  readonly offset: number;
  private readonly period: number;
  /** Two numbers at a time, one for each pin. */
  private readonly pairs: boolean;
  /** On the first ESP32 each number takes two bytes. */
  readonly wide: number;
  readonly all: Buffer[];
  free: Buffer[] = [];
  enabled = false;
  /** 0: one list after the other, 1: round and round, 2: a function of the program fills it. */
  mode: 0 | 1 | 2 = 0;
  calls: unknown[] = [];
  context: unknown = 0;
  self: unknown;
  private tape: Buffer[] = [];
  private chain: Buffer[] = [];
  private i = 0;
  private readonly last: (number | undefined)[] = [];
  private half = false;
  constructor(m: Machine, channels: readonly number[], count: number, size: number, hertz: number, offset: number, pairs: boolean) {
    [this.m, this.beside, this.channels, this.size, this.offset, this.pairs] = [m, beside(m.world), channels, size, offset, pairs];
    this.period = 1e6 / hertz;
    this.wide = isChip(m, 'esp32') ? 2 : 1;
    this.all = Array.from({ length: count }, () => ({ ref: new Ref([0], 0), data: [], count: 0, from: 0, to: 0 }));
    this.beside.add(this);
  }
  get running(): boolean {
    return this.chain.length > 0;
  }
  /** Moment at which the next buffer is free again. */
  get over(): number {
    return this.chain[0]?.to ?? Infinity;
  }
  get next(): number {
    const now = this.tape[0];
    return now ? now.from + this.i * this.period : Infinity;
  }
  go(until: number): void {
    const now = this.tape[0];
    const time = this.next;
    if (!now || time >= until) return;
    const group = this.pairs ? 2 : 1;
    this.channels.forEach((channel, k) => {
      const value = ((now.data[this.i * group + (this.pairs ? k : 0)] ?? 0) + this.offset) & 255;
      if (this.last[k] === value) return;
      this.last[k] = value;
      this.beside.drive(dacPin(this.m, channel), { volts: voltsOf(this.m, value) }, time);
    });
    this.i += Math.max(1, Math.ceil(LEAST / this.period));
    if (this.i * group < now.count) return;
    this.i = 0;
    this.tape.shift();
  }
  /** Puts numbers into a buffer. Gives how many went in. */
  load(b: Buffer, list: readonly number[]): number {
    b.count = Math.min(list.length, Math.floor(this.size / this.wide));
    for (let i = 0; i < b.count; i++) b.data[i] = list[i]!;
    return b.count;
  }
  /** As much of the rest as the driver puts into the next buffer: it shares the last part between two. */
  part(left: number): number {
    if (left * this.wide >= 2 * this.size) return left;
    this.half = !this.half;
    return this.half ? left >> 1 : left;
  }
  /** This buffer comes after the others. */
  add(b: Buffer): void {
    const { m } = this;
    b.from = Math.max(m.time, this.chain.at(-1)?.to ?? 0);
    b.to = b.from + Math.max(1, Math.ceil(b.count / (this.pairs ? 2 : 1))) * this.period;
    this.chain.push(b);
    this.tape.push(b);
    if (this.chain.length === 1) bell(m).at(this.done, b.to);
  }
  private readonly done = (): void => {
    const { m } = this;
    this.beside.run(m.time);
    const b = this.chain.shift();
    if (!b) return;
    if (this.chain[0]) bell(m).at(this.done, this.chain[0].to);
    const rest = (): void => {
      if (this.mode && this.enabled) this.add(b);
      else if (this.enabled) {
        this.free.push(b);
        if (!this.chain.length && this.calls[1] instanceof FnRef) m.serve(this.calls[1], [this.self, 0, this.context], () => undefined);
      }
    };
    // The list that goes round and round has no pause.
    if (this.mode === 1) rest();
    if (this.calls[0] instanceof FnRef) m.serve(this.calls[0], [this.self, new Ref([[b.ref, this.size, b.count * this.wide]], 0), this.context], () => void (this.mode !== 1 && rest()));
    else if (this.mode !== 1) rest();
  };
  /** Ends after the buffer that is on its way now. */
  cut(): void {
    this.chain.length = Math.min(1, this.chain.length);
    this.tape.length = Math.min(1, this.tape.length);
    this.free = this.all.filter((b) => b !== this.chain[0]);
    this.mode = 0;
  }
  enable(on: boolean): void {
    this.enabled = on;
    this.mode = 0;
    [this.chain, this.tape, this.i] = [[], [], 0];
    this.free = [...this.all];
    bell(this.m).at(this.done, Infinity);
    for (const channel of this.channels) this.m.world.drive(dacPin(this.m, channel), on ? { volts: 0 } : undefined);
    this.last.length = 0;
  }
  drop(): void {
    this.beside.drop(this);
  }
}
const one = perChip<{ now: Stream | undefined }>(() => ({ now: undefined }));
const streamOf = (m: Machine, h: unknown): Stream => held(m, h, Stream, 'dac_continuous_new_channels');
const act = (name: string, lines: readonly [empty: number, state: number], needs: boolean | undefined, words: string, what: (s: Stream, m: Machine, ...values: never[]) => number | void) => (m: Machine, h: unknown, ...values: unknown[]): number => {
  if (!h) return isNull(m, TAG, `${name}(${lines[0]})`, 'handle');
  const s = streamOf(m, h);
  if (needs !== undefined && s.enabled !== needs) return refuse(m, TAG, `${name}(${lines[1]})`, words, STATE, needs ? 'Önce dac_continuous_enable(…) yaz.' : '', needs ? 'Write dac_continuous_enable(…) first.' : '');
  return what(s, m, ...(values as never[])) ?? OK;
};
const tell = (to: unknown, n: number): void => {
  if (to instanceof Ref) to.at[to.i] = n;
};
const quiet = (s: Stream) => [() => !s.running, () => s.over] as const;
const H = 'dac_continuous_handle_t handle';
const NOT_ON = 'This set of DAC channels has not been enabled';

const CALLS: Functions = {
  'esp_err_t dac_continuous_new_channels(const dac_continuous_config_t* config, dac_continuous_handle_t* to)': (m: Machine, config: Ref, to: Ref) => {
    driverOf(m, 'dac', false);
    if (!config) return isNull(m, TAG, 'dac_continuous_new_channels(203)', 'cont_cfg');
    if (!to) return isNull(m, TAG, 'dac_continuous_new_channels(204)', 'ret_handle');
    const [mask, count, size, hertz, offset, source, way] = fields(config) as [number, number, number, number, number, number, number];
    if (!mask || mask > 3) return noChannel(m, TAG, 'dac_continuous_new_channels(205)');
    if (count < 2) return refuse(m, TAG, 'dac_continuous_new_channels(206)', 'at least two DMA descriptor needed', STATE, '.desc_num en az 2 olmalı.', '.desc_num has to be 2 at least.');
    if (one(m).now) return refuse(m, TAG, 'dac_continuous_new_channels(207)', 'DMA already in use', STATE, 'Sürekli çalışan DAC yalnız bir kez açılır. İki kanal için .chan_mask = DAC_CHANNEL_MASK_ALL yaz.', 'The DAC that runs all the time can be opened once only. Write .chan_mask = DAC_CHANNEL_MASK_ALL for both channels.');
    const channels = [0, 1].filter((n) => mask & (1 << n));
    for (const [i, n] of channels.entries()) {
      const taken = claim(m, n, 'dac continuous');
      if (!taken) continue;
      for (const before of channels.slice(0, i)) release(m, before);
      return refuse(m, TAG, 'dac_continuous_new_channels(214)', `register dac channel ${n} failed`, taken);
    }
    // Hertz that the clock of this chip can make.
    const [least, most] = isChip(m, 'esp32') ? [source === 9 ? 648 : 19532, 2.51e6] : [source === 9 ? 6 : 77, 4e7];
    if (hertz < least || hertz > most) {
      for (const n of channels) release(m, n);
      log(m, 1, 'dac_dma', `Frequency is too ${hertz < least ? 'small, the mclk division exceed the maximum value 255' : 'large, the mclk division is below minimum value 2'}`);
      return refuse(m, TAG, 'dac_continuous_new_channels(246)', 'Failed to initialize DAC DMA peripheral', WRONG, `.freq_hz = ${hertz} olmaz: bu saat ile en az ${least} Hz. Daha yavaşı için DAC_DIGI_CLK_SRC_APLL yaz.`, `.freq_hz = ${hertz} is not possible: this clock makes ${least} Hz at least. Write DAC_DIGI_CLK_SRC_APLL for slower ones.`);
    }
    const s = (one(m).now = new Stream(m, channels, count, size, hertz, offset, way === 1 && channels.length === 2));
    to.at[to.i] = s.self = handle(s);
    return OK;
  },
  [`esp_err_t dac_continuous_del_channels(${H})`]: act('dac_continuous_del_channels', [286, 287], false, 'dac continuous output not disabled yet', (s, m) => {
    s.drop();
    for (const n of s.channels) release(m, n);
    one(m).now = undefined;
  }),
  [`esp_err_t dac_continuous_enable(${H})`]: act('dac_continuous_enable', [356, 357], false, 'dac continuous has already enabled', (s) => s.enable(true)),
  [`esp_err_t dac_continuous_disable(${H})`]: act('dac_continuous_disable', [385, 386], true, 'dac continuous has already disabled', (s) => s.enable(false)),
  [`esp_err_t dac_continuous_register_event_callback(${H}, const dac_event_callbacks_t* calls, void* context)`]: act('dac_continuous_register_event_callback', [332, 0], undefined, '', (s, _m, calls: Ref, context: unknown) => {
    [s.calls, s.context] = [[...fields<unknown[]>(calls)], context];
  }),
  [`esp_err_t dac_continuous_write(${H}, any data, size_t size, size_t* loaded, int ms)`]: (m: Machine, h: unknown, data: unknown, type: Type, size: number, loaded: unknown, ms: number) => act('dac_continuous_write', [582, 584], true, NOT_ON, (s) => {
    if (!data) return isNull(m, TAG, 'dac_continuous_write(583)', 'buf');
    if (s.mode === 2) return refuse(m, TAG, 'dac_continuous_write(585)', "Asynchronous writing is running, can't write synchronously", STATE);
    const list = bytesOf(m, data, type, size);
    return play(m, (function* (): Work {
      if (s.mode) s.cut();
      let at = 0;
      let patience = ms < 0 ? Infinity : m.time + ms * 1000;
      while (at < list.length) {
        if (!s.free.length) yield [() => s.free.length > 0 || m.time >= patience, () => Math.min(patience, s.over)];
        const b = s.free.shift();
        if (!b) {
          log(m, 1, TAG, 's_dac_wait_to_load_dma_data(551): Get available descriptor timeout');
          tell(loaded, at);
          return refuse(m, TAG, 'dac_continuous_write(618)', 'Load data failed', LATE);
        }
        at += s.load(b, list.slice(at, at + s.part(list.length - at)));
        s.add(b);
        if (ms >= 0) patience = m.time + ms * 1000;
      }
      tell(loaded, at);
      return OK;
    })());
  })(m, h),
  [`esp_err_t dac_continuous_write_cyclically(${H}, any data, size_t size, size_t* loaded)`]: (m: Machine, h: unknown, data: unknown, type: Type, size: number, loaded: unknown) => act('dac_continuous_write_cyclically', [502, 503], true, NOT_ON, (s) => {
    if (s.mode === 2) return refuse(m, TAG, 'dac_continuous_write_cyclically(504)', "Asynchronous writing is running, can't write cyclically", STATE);
    const room = s.size * s.all.length;
    if (size > room) return refuse(m, TAG, 'dac_continuous_write_cyclically(505)', `The cyclic buffer size exceeds the total DMA buffer size: ${s.all.length}(desc_num) * ${s.size}(buf_size) = ${room}`, WRONG);
    const list = bytesOf(m, data, type, size);
    return play(m, (function* (): Work {
      if (s.mode) s.cut();
      if (s.running) yield quiet(s);
      let at = 0;
      let split = 1;
      for (const b of s.all) {
        const left = list.length - at;
        if (!left) break;
        split = left * s.wide < 2 * s.size ? 3 - split : 1;
        at += s.load(b, list.slice(at, at + Math.floor(left / split)));
        s.add(b);
      }
      if (at < list.length) m.world.note('dac room', `Listenin yalnız ilk ${at} sayısı belleğe sığdı: bu çipte her sayı ${s.wide} bayt yer tutar. .buf_size ya da .desc_num değerini büyüt.`, `Only the first ${at} numbers of the list fit into the memory: each one takes ${s.wide} bytes on this chip. Make .buf_size or .desc_num larger.`);
      s.mode = 1;
      tell(loaded, at);
      return OK;
    })());
  })(m, h),
  [`esp_err_t dac_continuous_start_async_writing(${H})`]: act('dac_continuous_start_async_writing', [407, 408], true, 'dac continuous has not been enabled', (s, m) => {
    if (!(s.calls[0] instanceof FnRef)) return refuse(m, TAG, 'dac_continuous_start_async_writing(409)', "please register 'on_convert_done' callback before starting asynchronous writing", STATE);
    return play(m, (function* (): Work {
      if (s.mode) s.cut();
      if (s.running) yield quiet(s);
      for (const b of s.all) {
        b.data.fill(0);
        b.count = Math.floor(s.size / s.wide);
        s.add(b);
      }
      s.mode = 2;
      return OK;
    })());
  }),
  [`esp_err_t dac_continuous_stop_async_writing(${H})`]: act('dac_continuous_stop_async_writing', [436, 437], undefined, '', (s, m) => {
    if (s.mode !== 2) return refuse(m, TAG, 'dac_continuous_stop_async_writing(437)', 'dac asynchronous writing has not been started', STATE);
    s.cut();
    return OK;
  }),
  [`esp_err_t dac_continuous_write_asynchronously(${H}, void* buffer, size_t room, any data, size_t size, size_t* loaded)`]: (m: Machine, h: unknown, buffer: unknown, _room: number, data: unknown, type: Type, size: number, loaded: unknown) => act('dac_continuous_write_asynchronously', [480, 483], undefined, '', (s) => {
    if (s.mode !== 2) return refuse(m, TAG, 'dac_continuous_write_asynchronously(483)', 'The asynchronous writing has not started', STATE);
    const b = s.all.find((x) => buffer instanceof Ref && x.ref.at === buffer.at);
    if (!b) return refuse(m, TAG, 'dac_continuous_write_asynchronously(491)', 'Not found the corresponding DMA buffer', MISSING);
    tell(loaded, s.load(b, bytesOf(m, data, type.k === 'ptr' ? type : VOID_PTR, size)));
    return OK;
  })(m, h),
};
export const DAC_STREAM: Library = {
  functions: CALLS,
  constants: { DAC_CHANNEL_MASK_CH0: 1, DAC_CHANNEL_MASK_CH1: 2, DAC_CHANNEL_MASK_ALL: 3 },
  code: `typedef int dac_channel_mask_t; struct dac_continuous_s { int id; }; typedef dac_continuous_s *dac_continuous_handle_t;
struct dac_continuous_config_t { dac_channel_mask_t chan_mask; uint32_t desc_num; size_t buf_size; uint32_t freq_hz; int8_t offset; dac_continuous_digi_clk_src_t clk_src; dac_continuous_channel_mode_t chan_mode; };
struct dac_event_data_t { void *buf; size_t buf_size; size_t write_bytes; };
typedef bool (*dac_isr_callback_t)(dac_continuous_handle_t handle, const dac_event_data_t *event, void *user_data);
struct dac_event_callbacks_t { dac_isr_callback_t on_convert_done; dac_isr_callback_t on_stop; };`,
  needs: ['driver/dac_types.h'],
  ...(DAC_ONCE.lacks && { lacks: DAC_ONCE.lacks }),
};
