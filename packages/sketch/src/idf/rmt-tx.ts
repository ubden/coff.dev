import { mode } from '../core.ts';
import type { Functions, Library } from '../library.ts';
import { bytesOf } from '../libraries/radio-bytes.ts';
import { FnRef, Ref, type Machine } from '../machine.ts';
import { Sender, type Pulse } from '../rmt.ts';
import type { Type } from '../types.ts';
import { bell } from './beats.ts';
import { ERRORS, fields, givesOut, handle, held, isChip, log, patient, patientMs, refuse, thingOf } from './help.ts';
import { Ear } from './rmt-rx.ts';
import { driverOf } from './old.ts';
import { channelFor, pulsesIn, rmtOf, TAG } from './rmt-line.ts';

/** driver/rmt_tx.h and driver/rmt_encoder.h: pulses with exact lengths, made from the data of the program by an encoder. */

const { ESP_OK: OK, ESP_ERR_INVALID_ARG: WRONG, ESP_ERR_INVALID_STATE: STATE, ESP_ERR_TIMEOUT: LATE, ESP_ERR_NOT_SUPPORTED: CANNOT } = ERRORS;
/** What an encoder says about its work. */
const [COMPLETE, FULL, WITH_EOF] = [1, 2, 4];
/** So long a list of data is looked at again after it has been sent. */
const LOOKED_AT = 4096;

interface Job {
  pulses: Pulse[];
  symbols: number;
  rounds: number;
  end: 0 | 1;
  /** The data as it was, to see whether the program has changed it too early. */
  kept: (() => boolean) | undefined;
}
export class Tx {
  private readonly m: Machine;
  readonly pin: number;
  readonly out: Sender;
  /** Items that fit into its memory, and how many may wait. */
  readonly room: number;
  readonly depth: number;
  enabled = false;
  calls: unknown;
  context: unknown = 0;
  self: unknown;
  /** What the encoder writes: its items, and how many of them still fit. */
  words: number[] = [];
  free = 0;
  /** Others that begin together with this one. */
  team: Team | undefined;
  private readonly jobs: Job[] = [];
  private now: Job | undefined;
  constructor(m: Machine, out: Sender, room: number, depth: number) {
    [this.m, this.out, this.pin, this.room, this.depth] = [m, out, out.pin, room, depth];
  }
  get busy(): number {
    return this.jobs.length + (this.now ? 1 : 0);
  }
  add(job: Job): void {
    this.jobs.push(job);
    this.next();
  }
  /** Sends the next one, if it may. */
  next(alone = false): void {
    if (!this.enabled || this.now || !this.jobs.length || (this.team && !alone)) return this.team?.look();
    const { m, out } = this;
    this.now = this.jobs.shift()!;
    out.end = this.now.end;
    out.send(this.now.pulses, this.now.rounds, m.time);
    bell(m).at(this.done, this.now.rounds === Infinity ? Infinity : out.over);
  }
  private readonly done = (): void => {
    const { m, now } = this;
    this.now = undefined;
    if (now?.kept && !now.kept()) m.world.note('rmt payload', 'rmt_transmit(…) ile verilen liste daha gönderilirken değişti. Gerçek kart bozuk darbeler gönderebilir: önce rmt_tx_wait_all_done(…) yaz.', 'The list given to rmt_transmit(…) has changed while it was still being sent. A real board may send broken pulses: write rmt_tx_wait_all_done(…) first.');
    if (this.calls instanceof FnRef && now) m.serve(this.calls, [this.self, new Ref([[now.symbols]], 0), this.context], () => undefined);
    this.next();
  };
  stop(): void {
    this.enabled = false;
    bell(this.m).at(this.done, Infinity);
    if (this.now) this.out.stop(this.m.time);
    this.now = undefined;
  }
}
/** Channels that begin at the same moment: as soon as each of them has something to send. */
class Team {
  readonly all: readonly Tx[];
  private gone = new Set<Tx>();
  constructor(all: readonly Tx[]) {
    this.all = all;
  }
  look(): void {
    if (this.gone.size || !this.all.every((t) => t.enabled && t.busy)) return;
    this.gone = new Set(this.all);
    for (const t of this.all) t.next(true);
  }
  reset(): void {
    this.gone.clear();
    this.look();
  }
}
const txOf = (m: Machine, h: unknown): Tx => held(m, h, Tx, 'rmt_new_tx_channel');
const teamOf = (m: Machine, h: unknown): Team => held(m, h, Team, 'rmt_new_sync_manager');
const direction = (m: Machine, where: string): number => refuse(m, TAG, where, 'invalid channel direction', WRONG, 'Bu kanal dinlemek için açılmış. Göndermek için rmt_new_tx_channel(…) ile açılan bir kanal gerekir.', 'This channel was opened to listen. Sending needs one from rmt_new_tx_channel(…).');

/** Encoders of ESP-IDF itself: where each of them is in its data. */
interface Coder {
  /** The words for a 0 and a 1. None: it takes the data as they are. */
  bits?: readonly [number, number];
  msb?: boolean;
  at: number;
}
const coders = new WeakMap<object, Coder>();
const coderOf = (h: unknown): Coder | undefined => (h instanceof Ref ? coders.get(h.at[h.i] as object) : undefined);

const CALLS: Functions = {
  'esp_err_t rmt_new_tx_channel(const rmt_tx_channel_config_t* config, rmt_channel_handle_t* to)': (m: Machine, config: Ref, to: Ref) => {
    driverOf(m, 'rmt', false);
    const [pin, source, hertz, symbols, depth, , flags] = fields(config) as unknown as [number, number, number, number, number, number, number[]];
    if (!config || !to || !hertz || !depth) return refuse(m, TAG, 'rmt_new_tx_channel(242)', 'invalid argument', WRONG, '.resolution_hz ve .trans_queue_depth yazılmalı, örneğin 10000000 ve 4.', '.resolution_hz and .trans_queue_depth are needed, for example 10000000 and 4.');
    if (!givesOut(m, pin)) return refuse(m, TAG, 'rmt_new_tx_channel(243)', `invalid GPIO number ${pin}`, WRONG);
    const [flip, dma, , drain] = flags;
    const how = channelFor(m, true, source, hertz, symbols, dma, { most: 244, dma: 253, full: 'rmt_tx_register_to_group(152)', register: 286, clock: 324 });
    if (typeof how === 'number') return how;
    if (drain) m.world.note('rmt drain', 'io_od_mode burada yok: pin HIGH olduğunda 3,3 V verir.', 'io_od_mode is not here: the pin gives 3.3 V while it is HIGH.');
    mode(m, pin, 'out');
    const out = rmtOf(m).sender(pin, how.blocks, how.tick, m.time);
    flips.set(out, !!flip);
    if (flip) {
      out.end = 1;
      out.stop(m.time);
    }
    const t = new Tx(m, out, dma ? symbols : how.blocks * rmtOf(m).kind.symbols, depth);
    to.at[to.i] = t.self = handle(t);
    return OK;
  },
  'esp_err_t rmt_tx_register_event_callbacks(rmt_channel_handle_t channel, const rmt_tx_event_callbacks_t* calls, void* context)': (m: Machine, h: unknown, calls: Ref, context: unknown) => {
    if (!h || !calls) return refuse(m, TAG, 'rmt_tx_register_event_callbacks(507)', 'invalid argument', WRONG);
    if (thingOf(h, Ear)) return direction(m, 'rmt_tx_register_event_callbacks(508)');
    const t = txOf(m, h);
    [t.calls, t.context] = [fields<unknown[]>(calls)[0], context];
    return OK;
  },
  'esp_err_t rmt_tx_wait_all_done(rmt_channel_handle_t channel, int ms)': (m: Machine, h: unknown, ms: number) => {
    const t = txOf(m, h);
    if (ms < 0 && t.out.looping) m.world.note('rmt loop wait', 'Bu kanal listesini durmadan tekrarlıyor (loop_count = -1), bu yüzden rmt_tx_wait_all_done(…) hiç bitmez. Onu rmt_disable(…) durdurur.', 'This channel repeats its list for ever (loop_count = -1), so rmt_tx_wait_all_done(…) never ends. rmt_disable(…) stops it.');
    return patientMs(m, ms, () => (t.busy ? undefined : OK), () => refuse(m, TAG, 'rmt_tx_wait_all_done(592)', 'flush timeout', LATE), () => Math.min(t.out.over, m.time + 1000));
  },
  'esp_err_t rmt_tx_switch_gpio(rmt_channel_handle_t channel, gpio_num_t pin, bool flip)': (m: Machine) => m.stop('rmt_tx_switch_gpio(…) burada yok: her pin için ayrı bir kanal aç.', 'rmt_tx_switch_gpio(…) is not here: open a channel of its own for each pin.'),
  'esp_err_t rmt_new_sync_manager(const rmt_sync_manager_config_t* config, rmt_sync_manager_handle_t* to)': (m: Machine, config: Ref, to: Ref) => {
    if (isChip(m, 'esp32')) return refuse(m, TAG, 'rmt_new_sync_manager(397)', 'sync manager not supported', CANNOT, 'İlk ESP32 kanalları aynı anda başlatamaz.', 'The first ESP32 cannot start channels at the same moment.');
    const [list, count] = (config ? fields<unknown[]>(config) : []) as [Ref | 0, number];
    if (!to || !list || !count) return refuse(m, TAG, 'rmt_new_sync_manager(401)', 'invalid argument', WRONG);
    const all = Array.from({ length: count }, (_, i) => txOf(m, list.at[list.i + i]));
    if (all.some((t) => !t.enabled)) return refuse(m, TAG, 'rmt_new_sync_manager(422)', 'channel not in enable state', STATE, 'Önce bütün kanallar için rmt_enable(…) yaz.', 'Write rmt_enable(…) for all the channels first.');
    const team = new Team(all);
    for (const t of all) t.team = team;
    to.at[to.i] = handle(team);
    return OK;
  },
  'esp_err_t rmt_del_sync_manager(rmt_sync_manager_handle_t manager)': (m: Machine, h: unknown) => {
    for (const t of teamOf(m, h).all) {
      t.team = undefined;
      t.next();
    }
    return OK;
  },
  'esp_err_t rmt_sync_reset(rmt_sync_manager_handle_t manager)': (m: Machine, h: unknown) => (teamOf(m, h).reset(), OK),

  // The functions of the header stand below in C++, because an encoder is made of functions that a program may call or write itself.
  'esp_err_t rmt_begin_(rmt_channel_handle_t channel, rmt_encoder_t* encoder, any data, size_t size, const rmt_transmit_config_t* config)': (m: Machine, h: unknown, encoder: unknown, data: unknown, _t: Type, size: number, config: Ref | 0) => {
    if (!h || !encoder || !data || !size || !config) return refuse(m, TAG, 'rmt_transmit(527)', 'invalid argument', WRONG);
    if (thingOf(h, Ear)) return direction(m, 'rmt_transmit(528)');
    const t = txOf(m, h);
    const [rounds, [, hurry]] = fields(config) as unknown as [number, number[]];
    if (rounds > 0 && !rmtOf(m).kind.counts) return refuse(m, TAG, 'rmt_transmit(530)', 'loop count is not supported', CANNOT, 'İlk ESP32 tekrarları sayamaz. loop_count için 0 (bir kez) ya da -1 (durmadan) yaz.', 'The first ESP32 cannot count how often it repeats. Write 0 (once) or -1 (for ever) as loop_count.');
    if (!t.enabled) m.world.note('rmt enable', 'rmt_transmit(…) bekliyor: kanal önce rmt_enable(…) ile açılmalı.', 'rmt_transmit(…) waits: the channel has to be switched on with rmt_enable(…) first.');
    const free = () => {
      if (t.busy >= t.depth) return undefined;
      [t.words, t.free] = [[], t.room];
      return OK;
    };
    if (hurry && t.busy >= t.depth) return refuse(m, TAG, 'rmt_transmit(548)', 'no free transaction descriptor, please consider increasing trans_queue_depth', STATE);
    return patient(m, 0xffffffff, free, STATE, () => Math.min(t.out.over, m.time + 1000));
  },
  /** The encoder has given a part. Does it go on? */
  'int rmt_more_(rmt_channel_handle_t channel, int state)': (m: Machine, h: unknown, state: number) => {
    const t = txOf(m, h);
    if (state & COMPLETE) return 0;
    if (t.words.length > 1 << 20 || t.free === t.room) m.stop('Bu kodlayıcı (encoder) hiç bitmiyor: encode fonksiyonu sonunda *ret_state içine RMT_ENCODING_COMPLETE yazmalı.', 'This encoder never ends: at the end its function encode has to write RMT_ENCODING_COMPLETE into *ret_state.');
    // From now on the two halves of the memory are filled in turns.
    t.free = t.room / 2;
    return 1;
  },
  'esp_err_t rmt_go_(rmt_channel_handle_t channel, int state, any data, size_t size, const rmt_transmit_config_t* config)': (m: Machine, h: unknown, state: number, data: unknown, type: Type, size: number, config: Ref) => {
    const t = txOf(m, h);
    const [rounds, [end]] = fields(config) as unknown as [number, number[]];
    const flip = flips.get(t.out) ? 1 : 0;
    if (rounds && t.words.length > t.room) log(m, 1, TAG, "encoding artifacts can't exceed hw memory block for loop transmission");
    const look = () => bytesOf(m, data, type, size).join();
    const before = size <= LOOKED_AT && !rounds ? look() : undefined;
    t.add({
      pulses: pulsesIn(rounds ? t.words.slice(0, t.room) : t.words).map(([level, ticks]): Pulse => [(level ^ flip) as 0 | 1, ticks]),
      symbols: t.words.length * Math.max(1, rounds) + (state & WITH_EOF ? 0 : 1),
      rounds: rounds < 0 ? Infinity : rounds || 1,
      end: ((end ? 1 : 0) ^ flip) as 0 | 1,
      kept: before === undefined ? undefined : () => look() === before,
    });
    return OK;
  },
};
/** What every channel can do. */
const BOTH: Functions = {
  'esp_err_t rmt_del_channel(rmt_channel_handle_t channel)': (m: Machine, h: unknown) => {
    const c = thingOf(h, Ear) ?? txOf(m, h);
    if (c.enabled) return refuse(m, TAG, 'rmt_del_tx_channel(382)', 'channel not in init state', STATE, 'Önce rmt_disable(…) yaz.', 'Write rmt_disable(…) first.');
    rmtOf(m).drop(c.pin);
    return OK;
  },
  'esp_err_t rmt_enable(rmt_channel_handle_t channel)': (m: Machine, h: unknown) => {
    const c = thingOf(h, Ear) ?? txOf(m, h);
    if (c.enabled) return refuse(m, TAG, c instanceof Ear ? 'rmt_rx_enable(495)' : 'rmt_tx_enable(765)', 'channel not in init state', STATE);
    c.enabled = true;
    if (c instanceof Tx) c.next();
    return OK;
  },
  'esp_err_t rmt_disable(rmt_channel_handle_t channel)': (m: Machine, h: unknown) => {
    const c = thingOf(h, Ear) ?? txOf(m, h);
    if (!c.enabled) return refuse(m, TAG, c instanceof Ear ? 'rmt_rx_disable(538)' : 'rmt_tx_disable(842)', c instanceof Ear ? 'channel not in enable or run state' : "channel can't be disabled in state 0", STATE);
    c.stop();
    return OK;
  },
  'esp_err_t rmt_apply_carrier(rmt_channel_handle_t channel, const rmt_carrier_config_t* config)': (m: Machine, h: unknown, config: Ref | 0) => {
    const ear = thingOf(h, Ear);
    if (ear) {
      if (isChip(m, 'esp32')) return refuse(m, TAG, 'rmt_rx_demodulate_carrier(455)', 'rx demodulation not supported', CANNOT, 'İlk ESP32 taşıyıcı dalgayı ayıramaz. VS1838B gibi bir kızılötesi alıcı bunu kendisi yapar.', 'The first ESP32 cannot take the carrier off. A receiver for infrared such as the VS1838B does that by itself.');
      if (config) m.world.note('rmt demodulate', 'Gelen sinyalden taşıyıcı dalga burada ayrılmaz. VS1838B gibi bir alıcı bunu kendisi yapar, rmt_apply_carrier(…) satırı gerekmez.', 'The carrier is not taken off an incoming signal here. A receiver such as the VS1838B does that by itself, so rmt_apply_carrier(…) is not needed.');
      return OK;
    }
    const t = txOf(m, h);
    const [hertz, duty, flags] = (config ? fields(config) : []) as unknown as [number, number, number[]];
    t.out.carrier = hertz ? { hertz, duty, level: flags[0] ? 0 : 1 } : undefined;
    return OK;
  },
};
/** What the encoders below need from here. */
const CODING: Functions = {
  'int rmt_free_(rmt_channel_handle_t channel)': (m: Machine, h: unknown) => txOf(m, h).free,
  /** Items from a function of the program go into the memory of the channel. */
  'void rmt_put_(rmt_channel_handle_t channel, any items, size_t count)': (m: Machine, h: unknown, items: unknown, type: Type, count: number) => {
    const t = txOf(m, h);
    t.words.push(...wordsIn(bytesOf(m, items, type, 4 * count)));
    t.free = Math.max(0, t.free - count);
  },
  'void rmt_coder_(rmt_encoder_t* encoder, int kind, any bit0, any bit1, int msb)': (m: Machine, h: Ref, kind: number, zero: unknown, zeroType: Type, one: unknown, oneType: Type, msb: number) => {
    const word = (v: unknown, t: Type): number => wordsIn(bytesOf(m, v, t, 4))[0]!;
    coders.set(h.at[h.i] as object, kind ? { bits: [word(zero, zeroType), word(one, oneType)], msb: !!msb, at: 0 } : { at: 0 });
  },
  'void rmt_rewind_(rmt_encoder_t* encoder)': (_m: Machine, h: unknown) => {
    const c = coderOf(h);
    if (c) c.at = 0;
  },
  'size_t rmt_work_(rmt_encoder_t* encoder, rmt_channel_handle_t channel, any data, size_t size, int* state)': (m: Machine, h: unknown, channel: unknown, data: unknown, type: Type, size: number, state: Ref) => {
    const [c, t] = [coderOf(h)!, txOf(m, channel)];
    const all = c.bits ? size * 8 : size / 4;
    const count = Math.min(all - c.at, t.free);
    if (!c.bits) t.words.push(...wordsIn(bytesOf(m, data, type, 4 * (c.at + count))).slice(c.at));
    else {
      const bytes = bytesOf(m, data, type, Math.ceil((c.at + count) / 8));
      for (let i = c.at; i < c.at + count; i++) t.words.push(c.bits[(bytes[i >> 3]! >> (c.msb ? 7 - (i & 7) : i & 7)) & 1]!);
    }
    c.at += count;
    t.free -= count;
    m.time += 0.05 * count;
    const over = c.at >= all;
    if (over) c.at = 0;
    state.at[state.i] = (over ? COMPLETE : 0) | (t.free ? 0 : FULL);
    return count;
  },
};
const flips = new WeakMap<Sender, boolean>();
const wordsIn = (bytes: readonly number[]): number[] => Array.from({ length: bytes.length >> 2 }, (_, i) => (bytes[4 * i]! | (bytes[4 * i + 1]! << 8) | (bytes[4 * i + 2]! << 16) | (bytes[4 * i + 3]! << 24)) >>> 0);

export const RMT_ENCODERS: Library = {
  functions: CODING,
  constants: { RMT_ENCODING_RESET: 0, RMT_ENCODING_COMPLETE: COMPLETE, RMT_ENCODING_MEM_FULL: FULL, RMT_ENCODING_WITH_EOF: WITH_EOF },
  code: `typedef int rmt_encode_state_t; struct rmt_encoder_t;
struct rmt_encoder_t { size_t (*encode)(rmt_encoder_t *encoder, rmt_channel_handle_t tx_channel, const void *primary_data, size_t data_size, rmt_encode_state_t *ret_state); esp_err_t (*reset)(rmt_encoder_t *encoder); esp_err_t (*del)(rmt_encoder_t *encoder); };
typedef rmt_encoder_t *rmt_encoder_handle_t;
typedef size_t (*rmt_encode_simple_cb_t)(const void *data, size_t data_size, size_t symbols_written, size_t symbols_free, rmt_symbol_word_t *symbols, bool *done, void *arg);
struct rmt_bytes_encoder_flags_ { uint32_t msb_first; };
struct rmt_bytes_encoder_config_t { rmt_symbol_word_t bit0; rmt_symbol_word_t bit1; rmt_bytes_encoder_flags_ flags; };
struct rmt_copy_encoder_config_t { int none_; };
struct rmt_simple_encoder_config_t { rmt_encode_simple_cb_t callback; void *arg; size_t min_chunk_size; };
struct rmt_simple_encoder_ { rmt_encoder_t base; rmt_encode_simple_cb_t callback; void *arg; size_t chunk; size_t room; rmt_symbol_word_t *items; size_t written; bool done; };
size_t rmt_own_encode_(rmt_encoder_t *e, rmt_channel_handle_t c, const void *data, size_t size, rmt_encode_state_t *state) { return rmt_work_(e, c, data, size, state); }
esp_err_t rmt_own_reset_(rmt_encoder_t *e) { rmt_rewind_(e); return ESP_OK; }
esp_err_t rmt_own_del_(rmt_encoder_t *e) { free(e); return ESP_OK; }
rmt_encoder_t *rmt_own_() { rmt_encoder_t *e = (rmt_encoder_t *)malloc(sizeof(rmt_encoder_t)); e->encode = rmt_own_encode_; e->reset = rmt_own_reset_; e->del = rmt_own_del_; return e; }
esp_err_t rmt_new_bytes_encoder(const rmt_bytes_encoder_config_t *config, rmt_encoder_handle_t *ret_encoder) { if (!config || !ret_encoder) return ESP_ERR_INVALID_ARG; rmt_encoder_t *e = rmt_own_(); rmt_coder_(e, 1, &config->bit0, &config->bit1, config->flags.msb_first); *ret_encoder = e; return ESP_OK; }
esp_err_t rmt_bytes_encoder_update_config(rmt_encoder_handle_t e, const rmt_bytes_encoder_config_t *config) { if (!e || !config) return ESP_ERR_INVALID_ARG; rmt_coder_(e, 1, &config->bit0, &config->bit1, config->flags.msb_first); return ESP_OK; }
esp_err_t rmt_new_copy_encoder(const rmt_copy_encoder_config_t *config, rmt_encoder_handle_t *ret_encoder) { if (!config || !ret_encoder) return ESP_ERR_INVALID_ARG; rmt_encoder_t *e = rmt_own_(); rmt_coder_(e, 0, &e, &e, 0); *ret_encoder = e; return ESP_OK; }
size_t rmt_simple_encode_(rmt_encoder_t *e, rmt_channel_handle_t c, const void *data, size_t size, rmt_encode_state_t *state) {
  rmt_simple_encoder_ *own = (rmt_simple_encoder_ *)e; size_t sum = 0;
  while (!own->done && rmt_free_(c)) {
    size_t free = rmt_free_(c); if (free > own->room) free = own->room;
    size_t n = own->callback(data, size, own->written, free, own->items, &own->done, own->arg);
    if (!n && !own->done) n = own->callback(data, size, own->written, own->chunk, own->items, &own->done, own->arg);
    if (!n && !own->done) break;
    rmt_put_(c, own->items, n); own->written += n; sum += n;
  }
  *state = (own->done ? RMT_ENCODING_COMPLETE : 0) | (rmt_free_(c) ? 0 : RMT_ENCODING_MEM_FULL);
  return sum;
}
esp_err_t rmt_simple_reset_(rmt_encoder_t *e) { rmt_simple_encoder_ *own = (rmt_simple_encoder_ *)e; own->written = 0; own->done = false; return ESP_OK; }
esp_err_t rmt_new_simple_encoder(const rmt_simple_encoder_config_t *config, rmt_encoder_handle_t *ret_encoder) {
  if (!config || !ret_encoder || !config->callback) return ESP_ERR_INVALID_ARG;
  rmt_simple_encoder_ *own = (rmt_simple_encoder_ *)malloc(sizeof(rmt_simple_encoder_));
  own->base.encode = rmt_simple_encode_; own->base.reset = rmt_simple_reset_; own->base.del = rmt_own_del_;
  own->callback = config->callback; own->arg = config->arg; own->chunk = config->min_chunk_size ? config->min_chunk_size : 64;
  own->room = own->chunk > 64 ? own->chunk : 64; own->items = (rmt_symbol_word_t *)malloc(own->room * sizeof(rmt_symbol_word_t)); own->written = 0; own->done = false;
  *ret_encoder = &own->base; return ESP_OK;
}
esp_err_t rmt_del_encoder(rmt_encoder_handle_t encoder) { if (!encoder) return ESP_ERR_INVALID_ARG; return encoder->del(encoder); }
esp_err_t rmt_encoder_reset(rmt_encoder_handle_t encoder) { if (!encoder) return ESP_ERR_INVALID_ARG; return encoder->reset(encoder); }
void *rmt_alloc_encoder_mem(size_t size) { return malloc(size); }`,
  needs: ['esp_err.h', 'stdlib.h', 'driver/rmt_types.h'],
};
export const RMT_TX: Library = {
  functions: CALLS,
  code: `struct rmt_tx_done_event_data_t { size_t num_symbols; };
typedef bool (*rmt_tx_done_callback_t)(rmt_channel_handle_t tx_chan, const rmt_tx_done_event_data_t *edata, void *user_ctx);
struct rmt_tx_event_callbacks_t { rmt_tx_done_callback_t on_trans_done; };
struct rmt_tx_channel_flags_ { uint32_t invert_out; uint32_t with_dma; uint32_t io_loop_back; uint32_t io_od_mode; uint32_t allow_pd; };
struct rmt_tx_channel_config_t { gpio_num_t gpio_num; rmt_clock_source_t clk_src; uint32_t resolution_hz; size_t mem_block_symbols; size_t trans_queue_depth; int intr_priority; rmt_tx_channel_flags_ flags; };
struct rmt_transmit_flags_ { uint32_t eot_level; uint32_t queue_nonblocking; };
struct rmt_transmit_config_t { int loop_count; rmt_transmit_flags_ flags; };
struct rmt_sync_manager_config_t { const rmt_channel_handle_t *tx_channel_array; size_t array_size; };
esp_err_t rmt_transmit(rmt_channel_handle_t tx_channel, rmt_encoder_handle_t encoder, const void *payload, size_t payload_bytes, const rmt_transmit_config_t *config) {
  esp_err_t err = rmt_begin_(tx_channel, encoder, payload, payload_bytes, config);
  if (err) return err;
  encoder->reset(encoder);
  rmt_encode_state_t state;
  do { state = 0; encoder->encode(encoder, tx_channel, payload, payload_bytes, &state); } while (rmt_more_(tx_channel, state));
  return rmt_go_(tx_channel, state, payload, payload_bytes, config);
}`,
  needs: ['driver/rmt_common.h', 'driver/rmt_encoder.h'],
};
export const RMT_COMMON: Library = {
  functions: BOTH,
  needs: ['esp_err.h', 'driver/rmt_types.h'],
};
