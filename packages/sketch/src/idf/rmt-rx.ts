import type { Functions, Library } from '../library.ts';
import { bytesInto } from '../libraries/radio-bytes.ts';
import { FnRef, Ref, type Machine } from '../machine.ts';
import { Listener, type Pulse } from '../rmt.ts';
import type { Type } from '../types.ts';
import { Watch } from './beats.ts';
import { ERRORS, fields, handle, held, isChip, refuse, thingOf } from './help.ts';
import { driverOf } from './old.ts';
import { channelFor, rmtOf, TAG, wordOf } from './rmt-line.ts';

/** driver/rmt_rx.h: writes down the lengths of pulses that arrive, and calls a function when it has become quiet. */

const { ESP_OK: OK, ESP_ERR_INVALID_ARG: WRONG, ESP_ERR_INVALID_STATE: STATE, ESP_ERR_NOT_SUPPORTED: CANNOT } = ERRORS;
/** The filter for short pulses counts 255 ticks of 80 MHz at most. */
const FILTER = 3187;

/** A channel that listens. */
export class Ear {
  private readonly m: Machine;
  readonly pin: number;
  readonly into: Listener;
  readonly hertz: number;
  readonly room: number;
  readonly flip: boolean;
  enabled = false;
  calls: unknown;
  context: unknown = 0;
  self: unknown;
  private busy = false;
  private readonly watch: Watch;
  constructor(m: Machine, into: Listener, hertz: number, room: number, flip: boolean) {
    [this.m, this.into, this.pin, this.hertz, this.room, this.flip, this.watch] = [m, into, into.pin, hertz, room, flip, new Watch(m)];
  }
  get listens(): boolean {
    return this.busy;
  }
  stop(): void {
    this.enabled = this.busy = false;
    this.into.stop();
    this.watch.set(false);
  }
  hear(buffer: Ref, type: Type, most: number, parts: boolean): void {
    const { m } = this;
    this.busy = true;
    this.watch.set(true);
    this.into.listen(m.time, Infinity, (pulses) => {
      this.busy = false;
      this.watch.set(false);
      const words: number[] = [];
      const turned = (p: Pulse): Pulse => (this.flip ? [(p[0] ^ 1) as 0 | 1, p[1]] : p);
      for (let i = 0; i < pulses.length; i += 2) words.push(wordOf(turned(pulses[i]!), turned(pulses[i + 1]!)));
      // Only the newer chips hand on one part while the next one comes in.
      const first = parts ? most : Math.min(most, rmtOf(m).kind.shared ? this.room : most);
      if (words.length > first && !parts) m.world.note('rmt rx full', `${words.length} darbe çifti geldi ama yalnız ${first} tanesine yer vardı. Listeyi${rmtOf(m).kind.shared ? ' ve .mem_block_symbols sayısını' : ''} büyüt.`, `${words.length} pairs of pulses came in, but there was room for ${first} only. Make the list${rmtOf(m).kind.shared ? ' and .mem_block_symbols' : ''} larger.`);
      const give = (from: number): void => {
        const some = words.slice(from, from + first);
        const last = !parts || from + first >= words.length;
        bytesInto(m, buffer, type, some.flatMap((w) => [w & 255, (w >>> 8) & 255, (w >>> 16) & 255, w >>> 24]));
        if (this.calls instanceof FnRef) m.serve(this.calls, [this.self, new Ref([[buffer, some.length, [last ? 1 : 0]]], 0), this.context], () => (last ? undefined : give(from + first)));
      };
      give(0);
    });
  }
}
const earOf = (m: Machine, h: unknown): Ear => held(m, h, Ear, 'rmt_new_rx_channel');
const direction = (m: Machine, where: string): number => refuse(m, TAG, where, 'invalid channel direction', WRONG, 'Bu kanal göndermek için açılmış. Dinlemek için rmt_new_rx_channel(…) ile açılan bir kanal gerekir.', 'This channel was opened to send. Listening needs one from rmt_new_rx_channel(…).');

const CALLS: Functions = {
  'esp_err_t rmt_new_rx_channel(const rmt_rx_channel_config_t* config, rmt_channel_handle_t* to)': (m: Machine, config: Ref, to: Ref) => {
    driverOf(m, 'rmt', false);
    const [pin, source, hertz, symbols, , flags] = fields(config) as unknown as [number, number, number, number, number, number[]];
    if (!config || !to || !hertz) return refuse(m, TAG, 'rmt_new_rx_channel(179)', 'invalid argument', WRONG, '.resolution_hz yazılmalı, örneğin 1000000.', '.resolution_hz is needed, for example 1000000.');
    if (!m.world.chip.pins.has(pin)) return refuse(m, TAG, 'rmt_new_rx_channel(180)', `invalid GPIO number ${pin}`, WRONG);
    const [flip, dma] = flags;
    const how = channelFor(m, false, source, hertz, symbols, dma, { most: 181, dma: 190, full: 'rmt_rx_register_to_group(125)', register: 230, clock: 271 });
    if (typeof how === 'number') return how;
    const into = rmtOf(m).listener(pin, how.blocks, how.tick, 0);
    const e = new Ear(m, into, how.hertz, dma ? symbols : how.blocks * rmtOf(m).kind.symbols, !!flip);
    to.at[to.i] = e.self = handle(e);
    return OK;
  },
  'esp_err_t rmt_rx_register_event_callbacks(rmt_channel_handle_t channel, const rmt_rx_event_callbacks_t* calls, void* context)': (m: Machine, h: unknown, calls: Ref, context: unknown) => {
    if (!h || !calls) return refuse(m, TAG, 'rmt_rx_register_event_callbacks(345)', 'invalid argument', WRONG);
    if (!thingOf(h, Ear)) return direction(m, 'rmt_rx_register_event_callbacks(346)');
    const e = earOf(m, h);
    [e.calls, e.context] = [fields<unknown[]>(calls)[0], context];
    return OK;
  },
  'esp_err_t rmt_receive(rmt_channel_handle_t channel, any buffer, size_t size, const rmt_receive_config_t* config)': (m: Machine, h: unknown, buffer: unknown, type: Type, size: number, config: Ref | 0) => {
    if (!h || !(buffer instanceof Ref) || !size || !config) return refuse(m, TAG, 'rmt_receive(365)', 'invalid argument', WRONG);
    if (!thingOf(h, Ear)) return direction(m, 'rmt_receive(366)');
    const e = earOf(m, h);
    const [least, most, [parts]] = fields(config) as unknown as [number, number, number[]];
    if (parts && isChip(m, 'esp32', 'esp32s2')) return refuse(m, TAG, 'rmt_receive(368)', 'partial receive not supported', CANNOT, 'Bu çip uzun bir sinyali parça parça alamaz. Listeyi ve .mem_block_symbols sayısını büyüt.', 'This chip cannot take a long signal piece by piece. Make the list and .mem_block_symbols larger.');
    if (Math.floor((80 * least) / 1000) > 255) return refuse(m, TAG, 'rmt_receive(396)', `signal_range_min_ns too big, should be less than ${FILTER} ns`, WRONG, `.signal_range_min_ns en çok ${FILTER} olabilir: bundan kısa darbeler gürültü sayılır.`, `.signal_range_min_ns can be ${FILTER} at most: pulses shorter than this count as noise.`);
    const idle = rmtOf(m).kind.idle;
    if (Math.floor((e.hertz / 1000) * most / 1e6) > idle) {
      const limit = Math.floor((idle * 1e9) / e.hertz);
      return refuse(m, TAG, 'rmt_receive(397)', `signal_range_max_ns too big, should be less than ${limit} ns`, WRONG, `.signal_range_max_ns bu hızda en çok ${limit} olabilir. Daha uzun beklemek için resolution_hz sayısını küçült.`, `.signal_range_max_ns can be ${limit} at most at this speed. To wait longer make resolution_hz smaller.`);
    }
    if (!e.enabled || e.listens) return refuse(m, TAG, 'rmt_receive(401)', 'channel not in enable state', STATE, e.enabled ? 'Bu kanal daha önceki sinyali bekliyor.' : 'Önce rmt_enable(…) yaz.', e.enabled ? 'This channel still waits for the signal before.' : 'Write rmt_enable(…) first.');
    [e.into.shortest, e.into.quiet] = [least / 1000, most / 1000];
    e.hear(buffer, type, size >> 2, !!parts);
    return OK;
  },
};

export const RMT_RX: Library = {
  functions: CALLS,
  code: `struct rmt_rx_done_flags_ { uint32_t is_last; };
struct rmt_rx_done_event_data_t { rmt_symbol_word_t *received_symbols; size_t num_symbols; rmt_rx_done_flags_ flags; };
typedef bool (*rmt_rx_done_callback_t)(rmt_channel_handle_t rx_chan, const rmt_rx_done_event_data_t *edata, void *user_ctx);
struct rmt_rx_event_callbacks_t { rmt_rx_done_callback_t on_recv_done; };
struct rmt_rx_channel_flags_ { uint32_t invert_in; uint32_t with_dma; uint32_t io_loop_back; uint32_t allow_pd; };
struct rmt_rx_channel_config_t { gpio_num_t gpio_num; rmt_clock_source_t clk_src; uint32_t resolution_hz; size_t mem_block_symbols; int intr_priority; rmt_rx_channel_flags_ flags; };
struct extra_rmt_receive_flags { uint32_t en_partial_rx; };
struct rmt_receive_config_t { uint32_t signal_range_min_ns; uint32_t signal_range_max_ns; extra_rmt_receive_flags flags; };`,
  needs: ['driver/rmt_common.h'],
};
