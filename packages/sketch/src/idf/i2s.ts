import { takes } from '../core.ts';
import type { Functions, Library } from '../library.ts';
import { FnRef, Ref, type Machine } from '../machine.ts';
import { given, taken } from '../libraries/talk-sound.ts';
import { SoundIn, SoundOut, type SoundShape } from '../sound.ts';
import type { Type } from '../types.ts';
import type { SoundLines } from '../wiring.ts';
import { bell } from './beats.ts';
import { ERRORS, fields, handle, held, isChip, log, perChip, play, refuse, type Work } from './help.ts';
import { Sent } from './i2s-sent.ts';

/** driver/i2s_std.h and driver/i2s_pdm.h: digital sound, out to an amplifier and in from a microphone. The engine behind it is the one of ESP_I2S.h. */

const { ESP_OK: OK, ESP_ERR_INVALID_ARG: WRONG, ESP_ERR_INVALID_STATE: STATE, ESP_ERR_TIMEOUT: LATE, ESP_ERR_NOT_FOUND: MISSING, ESP_ERR_NOT_SUPPORTED: NOT_HERE } = ERRORS;
const COMMON = 'i2s_common';
const [RX, TX] = [1, 2];
const [STD, PDM, NONE] = [0, 1, 3];
const second = (m: Machine): number => m.time / 1e6;
/** So many bytes fit into one piece of the memory that sends by itself. */
const PIECE = 4092;

class Channel {
  readonly port: number;
  readonly way: number;
  readonly slave: boolean;
  readonly pieces: number;
  /** Samples of each side in a piece. */
  length: number;
  state: 'new' | 'ready' | 'runs' = 'new';
  mode = NONE;
  shape: SoundShape = { rate: 16_000, bits: 16, sides: 2 };
  lines: SoundLines = { clock: -1 };
  out: SoundOut | undefined;
  into: SoundIn | undefined;
  /** What `i2s_channel_preload_data` has laid in before the start. */
  early: number[] = [];
  sent: Sent | undefined;
  clears = false;
  calls: unknown[] = [];
  context: unknown = 0;
  self: unknown;
  pair: Channel | undefined;
  /** Looks whether the memory ran empty. */
  dry: (() => void) | undefined;
  constructor(port: number, way: number, slave: boolean, pieces: number, length: number) {
    [this.port, this.way, this.slave, this.pieces, this.length] = [port, way, slave, pieces, length];
  }
  /** Bytes of one moment, as they lie in the memory of this chip. */
  get frame(): number {
    const { bits, sides } = this.shape;
    return (bits <= 8 ? 1 : bits <= 16 ? 2 : 4) * sides;
  }
  get room(): number {
    return this.pieces * this.length;
  }
}
const chip = perChip<{ all: Channel[] }>(() => ({ all: [] }));
const channel = (m: Machine, h: unknown): Channel => held(m, h, Channel, 'i2s_new_channel');
const note = (m: Machine) => (key: string, tr: string, en: string): void => m.world.note(key, tr, en);
/** On the two oldest chips both ways of a port hang together, so one channel takes the whole port. */
const whole = (m: Machine): boolean => isChip(m, 'esp32', 'esp32s2');
const ports = (m: Machine): number => (isChip(m, 'esp32', 'esp32s3') ? 2 : 1);

/** Gives bytes to the parts, and keeps them for the chip itself. */
function send(m: Machine, c: Channel, bytes: Uint8Array): void {
  const out = c.out!;
  out.write(bytes, second(m));
  c.sent?.add(bytes, out.until);
  if (c.clears) return;
  c.dry ??= () => {
    if (c.state === 'runs' && c.sent?.loud && !(c.pair && loop(c.pair))) m.world.note('sound again', 'Program şu anda yeni ses göndermiyor. Gerçek çip böyle bir arada belleğindeki son sesi tekrar tekrar gönderir, hoparlör takılmış gibi öter. Coff\'ta ise sessizlik olur. i2s_new_channel(…) satırından önce chan_cfg.auto_clear = true; yaz.', 'The program gives no new sound at the moment. In such a pause a real chip sends the last sound in its memory again and again, so the speaker sounds stuck. In Coff there is silence. Write chan_cfg.auto_clear = true; before i2s_new_channel(…).');
  };
  // A little later than the end: no real program gives its sound at the very last moment.
  bell(m).at(c.dry, out.until * 1e6 + 20_000);
}
/** The channel whose sound comes back on the same pin. Both ways of a port have one clock. */
const loop = (c: Channel): Sent | undefined => {
  const to = c.pair;
  return to && c.lines.in !== undefined && c.lines.in === to.lines.out && c.frame === to.frame && c.shape.rate === to.shape.rate ? to.sent : undefined;
};

/** Lets a piece of time pass for `on_sent` and `on_recv`, one for each piece of the memory. */
function rings(m: Machine, c: Channel): void {
  const fn = c.calls[c.way === TX ? 2 : 0];
  if (!(fn instanceof FnRef)) return;
  const size = c.length * c.frame;
  const step = (c.length / c.shape.rate) * 1e6;
  const ring = (): void => {
    if (c.state !== 'runs') return;
    bell(m).at(ring, m.time + step);
    m.serve(fn, [c.self, new Ref([[0, 0, size]], 0), c.context], () => undefined);
  };
  bell(m).at(ring, m.time + step);
}

const empty = (m: Machine, where: string): number => refuse(m, COMMON, where, 'input parameter \'handle\' is NULL', WRONG);
type Act = (m: Machine, c: Channel, ...values: never[]) => unknown;
const on = (name: string, line: number, act: Act) => (m: Machine, h: unknown, ...values: unknown[]): unknown => (h ? act(m, channel(m, h), ...(values as never[])) : empty(m, `${name}(${line})`));
const C = 'i2s_chan_handle_t handle';
const fill = (to: unknown, n: number): void => {
  if (to instanceof Ref) to.at[to.i] = n;
};
/** Waits as the driver does: for each piece of the memory it has the whole time again. */
const patience = (c: Channel, ms: number): number => (ms * 1e3 >= (c.length / c.shape.rate) * 1e6 ? Infinity : ms * 1e3);
function* ready(m: Machine, c: Channel, ms: number): Generator<readonly [() => boolean, () => number], boolean> {
  const end = m.time + ms * 1e3;
  if (c.state !== 'runs' && ms > 0) yield [() => c.state === 'runs' || m.time >= end, () => Math.min(end, m.time + 1000)];
  return c.state === 'runs';
}
const off = (m: Machine, where: string): number => refuse(m, COMMON, where, 'The channel is not enabled', STATE, 'Önce i2s_channel_enable(…) yaz.', 'Write i2s_channel_enable(…) first.');

const CALLS: Functions = {
  'esp_err_t i2s_new_channel(const i2s_chan_config_t* config, i2s_chan_handle_t* tx, i2s_chan_handle_t* rx)': (m: Machine, config: Ref, tx: Ref | 0, rx: Ref | 0) => {
    takes(m, 0, 100);
    const [id, role, pieces, length, [after], before] = fields(config) as [number, number, number, number, number[], number];
    const bad = (line: number, text: string, code: number, tr?: string, en?: string): number => refuse(m, COMMON, `i2s_new_channel(${line})`, text, code, tr, en);
    if (!tx && !rx) return bad(964, 'input parameter \'tx_handle || rx_handle\' is NULL', WRONG);
    const auto = ports(m);
    if (id > auto || id < 0) return bad(965, 'invalid I2S port id', WRONG);
    if (pieces < 2) return bad(966, 'there should be at least 2 DMA buffers', WRONG);
    const { all } = chip(m);
    const ways = whole(m) ? RX | TX : (tx ? TX : 0) | (rx ? RX : 0);
    const free = (port: number): boolean => !all.some((c) => c.port === port && (whole(m) || c.way & ways));
    const port = id === auto ? Array.from({ length: auto }, (_, i) => i).find(free) : free(id) ? id : undefined;
    if (port === undefined) return bad(996, 'no available channel found', MISSING, 'Boş I2S birimi kalmadı. Ses çıkışı ve girişi aynı birimde olacaksa ikisini tek i2s_new_channel(&cfg, &tx, &rx) ile al.', 'No free I2S unit is left. For sound out and in on the same unit take both with one i2s_new_channel(&cfg, &tx, &rx).');
    const made = ([[tx, TX], [rx, RX]] as const).flatMap(([to, way]) => {
      if (!to) return [];
      const c = new Channel(port, way, role === 1, pieces, length);
      c.clears = !!(after || before);
      to.at[to.i] = c.self = handle(c);
      all.push(c);
      return [c];
    });
    if (made.length === 2) [made[0]!.pair, made[1]!.pair] = [made[1], made[0]];
    return OK;
  },
  [`esp_err_t i2s_del_channel(${C})`]: on('i2s_del_channel', 1052, (m, c) => {
    if (c.state === 'runs') return refuse(m, COMMON, 'i2s_del_channel(1053)', "the channel can't be deleted unless it is disabled", STATE);
    const { all } = chip(m);
    all.splice(all.indexOf(c), 1);
    if (c.pair) c.pair.pair = undefined;
    return OK;
  }),
  // Everything that i2s_channel_init_std_mode and its neighbours take out of their structs.
  [`esp_err_t i2s_set_(${C}, int mode, int fresh, int rate, int bits, int sides, bool right, int clock, int word, int out, int in)`]: on('i2s_channel_init_std_mode', 223, (m, c, mode: number, fresh: number, rate: number, bits: number, sides: number, right: number, clock: number, word: number, out: number, into: number) => {
    const [tag, what] = mode === PDM ? ['i2s_pdm', c.way === TX ? 'pdm_tx' : 'pdm_rx'] : ['i2s_std', 'std'];
    const bad = (line: number, text: string, code: number, tr?: string, en?: string): number => refuse(m, tag!, `i2s_channel_${fresh ? 'init' : 'reconfig'}_${what}_mode(${line})`, text, code, tr, en);
    if (mode === PDM && c.port) return bad(521, 'This channel handle is registered on I2S1, but PDM is only supported on I2S0', WRONG);
    if (fresh ? c.state !== 'new' : c.state !== 'ready') return bad(234, fresh ? 'the channel has initialized already' : 'invalid state, I2S should be disabled before reconfiguring', STATE);
    if (rate <= 0 || rate > 200_000) return bad(67, rate > 0 ? 'sample rate is too large' : 'sample rate is too small', WRONG);
    for (const [pin, name] of [[clock, 'bclk'], [word, 'ws']] as const) if (pin >= 0 && !m.world.chip.pins.has(pin)) return bad(162, `${name} invalid`, WRONG);
    c.mode = mode;
    c.shape = { rate, bits, sides: sides === 1 ? 1 : 2, right: !!right };
    c.lines = { clock, ...(mode === STD && { word }), ...(out >= 0 && c.way === TX && { out }), ...(into >= 0 && c.way === RX && { in: into }) };
    c.state = 'ready';
    if (c.length * c.frame > PIECE) {
      c.length = Math.floor(PIECE / c.frame);
      log(m, 2, COMMON, `dma frame num is out of dma buffer size, limited to ${c.length}`);
    }
    return OK;
  }),
  // The raw bits of PDM come too fast to be worked out here.
  'esp_err_t i2s_raw_(int way)': (m: Machine, way: number) => {
    m.world.note('sound raw', 'Ham PDM bitleri (I2S_PDM_DATA_FMT_RAW) burada yok. ESP32 ya da ESP32-S3 ile I2S_PDM_DATA_FMT_PCM kullan ya da I2S hattı olan bir mikrofon bağla (INMP441).', 'The raw bits of PDM (I2S_PDM_DATA_FMT_RAW) are not here. Use I2S_PDM_DATA_FMT_PCM with an ESP32 or ESP32-S3, or connect a microphone with I2S (INMP441).');
    return refuse(m, 'i2s_pdm', `i2s_pdm_${way ? 'tx' : 'rx'}_set_slot(434)`, 'raw PDM is not supported', NOT_HERE);
  },
  [`esp_err_t i2s_channel_enable(${C})`]: on('i2s_channel_enable', 1184, (m, c) => {
    if (c.state !== 'ready') return refuse(m, COMMON, 'i2s_channel_enable(1189)', 'the channel has already enabled or not initialized', STATE, 'Önce i2s_channel_init_std_mode(…) yaz, ve kanalı bir kez aç.', 'Write i2s_channel_init_std_mode(…) first, and enable the channel only once.');
    takes(m, 0, 50);
    c.state = 'runs';
    const now = second(m);
    if (c.slave) m.world.note('sound slave', 'I2S_ROLE_SLAVE ile saati karşıdaki cihaz verir. Burada saati veren bir cihaz yok, bu yüzden ses akmaz. I2S_ROLE_MASTER kullan.', 'With I2S_ROLE_SLAVE the other device gives the clock. There is no such device here, so no sound flows. Use I2S_ROLE_MASTER.');
    else if (c.way === TX) {
      c.out = new SoundOut(m.world.bus, note(m), c.lines, { ...c.shape }, c.room);
      c.sent = new Sent(c.room * c.frame, c.frame, c.shape.rate, c.clears);
      if (c.early.length) send(m, c, Uint8Array.from(c.early));
    } else {
      c.into = new SoundIn(m.world.bus, note(m), c.lines, { ...c.shape }, c.room, now);
    }
    c.early = [];
    rings(m, c);
    return OK;
  }),
  [`esp_err_t i2s_channel_disable(${C})`]: on('i2s_channel_disable', 1214, (m, c) => {
    if (c.state !== 'runs') return refuse(m, COMMON, 'i2s_channel_disable(1218)', 'the channel has not been enabled yet', STATE);
    c.state = 'ready';
    c.out?.hush(second(m));
    c.out = c.into = c.sent = undefined;
    return OK;
  }),
  [`esp_err_t i2s_channel_preload_data(${C}, const any from, size_t size, size_t* done)`]: on('i2s_channel_preload_data', 1248, (m, c, from: unknown, t: Type, size: number, done: Ref | 0) => {
    if (c.way !== TX) return refuse(m, COMMON, 'i2s_channel_preload_data(1249)', 'this channel is not tx channel', WRONG);
    if (c.state !== 'ready') return refuse(m, COMMON, 'i2s_channel_preload_data(1250)', 'data can only be preloaded when the channel is READY', STATE);
    const count = Math.min(size, c.room * c.frame - c.early.length);
    c.early.push(...taken(m, from, t, size).subarray(0, count));
    fill(done, count);
    return OK;
  }),
  [`esp_err_t i2s_channel_write(${C}, const any from, size_t size, size_t* done, uint32_t ms)`]: on('i2s_channel_write', 1305, (m, c, from: unknown, t: Type, size: number, done: Ref | 0, ms: number) => {
    if (c.way !== TX) return refuse(m, COMMON, 'i2s_channel_write(1306)', 'this channel is not tx channel', WRONG);
    fill(done, 0);
    const bytes = taken(m, from, t, size);
    takes(m, 0, 2 + size / 100);
    return play(m, (function* (): Work {
      if (!(yield* ready(m, c, ms))) return off(m, 'i2s_channel_write(1317)');
      const { out } = c;
      const long = patience(c, ms);
      if (!out) return yield [() => false, () => m.time + Math.min(long, 1e5)];
      // All of it lies in the memory at once, and the program goes on when it would have fitted in.
      const most = long === Infinity || size < out.frame ? size : Math.min(size, out.free(second(m)) + Math.floor((long / 1e6) * out.shape.rate) * out.frame);
      send(m, c, bytes.subarray(0, most));
      const until = (most < size ? Math.max(m.time / 1e6 + long / 1e6, out.when(0)) : out.when(0)) * 1e6;
      if (until > m.time) yield until - m.time;
      fill(done, most);
      return most < size ? LATE : OK;
    })());
  }),
  [`esp_err_t i2s_channel_read(${C}, any to, size_t size, size_t* done, uint32_t ms)`]: on('i2s_channel_read', 1351, (m, c, to: unknown, t: Type, size: number, done: Ref | 0, ms: number) => {
    if (c.way !== RX) return refuse(m, COMMON, 'i2s_channel_read(1352)', 'this channel is not rx channel', WRONG);
    fill(done, 0);
    takes(m, 0, 2 + size / 100);
    return play(m, (function* (): Work {
      if (!(yield* ready(m, c, ms))) return off(m, 'i2s_channel_read(1363)');
      const { into } = c;
      const long = patience(c, ms);
      if (!into) {
        if (long === Infinity) yield [() => false, () => m.time + 1e5];
        yield long;
        return LATE;
      }
      into.ready(second(m));
      const until = Math.min(into.when(size) * 1e6, m.time + long);
      if (until > m.time) yield until - m.time;
      const now = second(m);
      const count = Math.min(size - (size % into.frame), Math.floor((now - into.from) * into.shape.rate + 1e-6) * into.frame);
      const own = loop(c)?.heard(into.from, count / into.frame);
      const silence = into.read(count, now);
      const bytes = own ?? silence;
      given(m, to, t, bytes);
      fill(done, bytes.length);
      return bytes.length + into.frame <= size ? LATE : OK;
    })());
  }),
  [`esp_err_t i2s_channel_register_event_callback(${C}, const i2s_event_callbacks_t* calls, void* context)`]: on('i2s_channel_register_event_callback', 387, (m, c, calls: Ref, context: unknown) => {
    if (c.state === 'runs') return refuse(m, COMMON, 'i2s_channel_register_event_callback(409)', 'invalid state, I2S has enabled', STATE, 'Bunu i2s_channel_enable(…) satırından önce yaz.', 'Write this before i2s_channel_enable(…).');
    c.calls = fields(calls);
    c.context = context;
    m.world.note('sound events', 'on_sent ve on_recv zamanında çağrılır, ama event->dma_buf boş (NULL) gelir. Sesi i2s_channel_write(…) ile gönder, i2s_channel_read(…) ile al.', 'on_sent and on_recv are called at their time, but event->dma_buf is empty (NULL). Send sound with i2s_channel_write(…) and get it with i2s_channel_read(…).');
    return OK;
  }),
  [`esp_err_t i2s_channel_get_info(${C}, i2s_chan_info_t* to)`]: on('i2s_channel_get_info', 1147, (_m, c, to: Ref) => {
    to.at[to.i] = [c.port, c.slave ? 1 : 0, c.way, c.mode, c.pair?.self ?? 0, c.state === 'new' ? 0 : c.room * c.frame];
    return OK;
  }),
};

const OLD = '#if CONFIG_IDF_TARGET_ESP32 || CONFIG_IDF_TARGET_ESP32S2';
const four = (name: string): [string, number][] => [8, 16, 24, 32].map((n) => [`I2S_${name}_BIT_WIDTH_${n}BIT`, n]);
export const I2S_COMMON: Library = {
  functions: CALLS,
  constants: {
    I2S_ROLE_MASTER: 0, I2S_ROLE_SLAVE: 1, I2S_DIR_RX: RX, I2S_DIR_TX: TX, I2S_SLOT_MODE_MONO: 1, I2S_SLOT_MODE_STEREO: 2, I2S_COMM_MODE_STD: STD, I2S_COMM_MODE_PDM: PDM, I2S_COMM_MODE_TDM: 2, I2S_COMM_MODE_NONE: NONE, I2S_GPIO_UNUSED: -1,
    ...Object.fromEntries([...four('DATA'), ...four('SLOT')]), I2S_SLOT_BIT_WIDTH_AUTO: 0,
    ...Object.fromEntries([128, 192, 256, 384, 512, 576, 768, 1024, 1152].map((n) => [`I2S_MCLK_MULTIPLE_${n}`, n])),
    I2S_CLK_SRC_DEFAULT: 1, I2S_CLK_SRC_PLL_160M: 1, I2S_CLK_SRC_APLL: 2, I2S_CLK_SRC_XTAL: 3, I2S_CLK_SRC_EXTERNAL: -1,
  },
  code: `typedef int i2s_port_t; typedef int i2s_role_t; typedef int i2s_dir_t; typedef int i2s_comm_mode_t; typedef int i2s_data_bit_width_t; typedef int i2s_slot_bit_width_t; typedef int i2s_slot_mode_t; typedef int i2s_mclk_multiple_t; typedef int i2s_clock_src_t;
#if SOC_I2S_NUM > 1
enum { I2S_NUM_0, I2S_NUM_1, I2S_NUM_AUTO };
#else
enum { I2S_NUM_0, I2S_NUM_AUTO };
#endif
struct i2s_channel_obj_t { int id; }; typedef i2s_channel_obj_t *i2s_chan_handle_t;
struct i2s_event_data_t { void *data; void *dma_buf; size_t size; }; typedef bool (*i2s_isr_callback_t)(i2s_chan_handle_t handle, i2s_event_data_t *event, void *user_ctx);
struct i2s_event_callbacks_t { i2s_isr_callback_t on_recv; i2s_isr_callback_t on_recv_q_ovf; i2s_isr_callback_t on_sent; i2s_isr_callback_t on_send_q_ovf; };
struct i2s_chan_config_t { i2s_port_t id; i2s_role_t role; uint32_t dma_desc_num; uint32_t dma_frame_num; union { bool auto_clear; bool auto_clear_after_cb; }; bool auto_clear_before_cb; bool allow_pd; int intr_priority; };
struct i2s_chan_info_t { i2s_port_t id; i2s_role_t role; i2s_dir_t dir; i2s_comm_mode_t mode; i2s_chan_handle_t pair_chan; uint32_t total_dma_buf_size; };`,
  needs: ['esp_err.h', 'driver/gpio.h'],
};

export const I2S_STD: Library = {
  constants: { I2S_STD_SLOT_LEFT: 1, I2S_STD_SLOT_RIGHT: 2, I2S_STD_SLOT_BOTH: 3 },
  code: `typedef int i2s_std_slot_mask_t;
struct i2s_std_slot_config_t { i2s_data_bit_width_t data_bit_width; i2s_slot_bit_width_t slot_bit_width; i2s_slot_mode_t slot_mode; i2s_std_slot_mask_t slot_mask; uint32_t ws_width; bool ws_pol; bool bit_shift;
${OLD}
bool msb_right; };
struct i2s_std_clk_config_t { uint32_t sample_rate_hz; i2s_clock_src_t clk_src; i2s_mclk_multiple_t mclk_multiple; uint32_t bclk_div; };
#else
bool left_align; bool big_endian; bool bit_order_lsb; };
struct i2s_std_clk_config_t { uint32_t sample_rate_hz; i2s_clock_src_t clk_src; uint32_t ext_clk_freq_hz; i2s_mclk_multiple_t mclk_multiple; uint32_t bclk_div; };
#endif
struct i2s_std_invert_ { uint32_t mclk_inv : 1; uint32_t bclk_inv : 1; uint32_t ws_inv : 1; };
struct i2s_std_gpio_config_t { gpio_num_t mclk; gpio_num_t bclk; gpio_num_t ws; gpio_num_t dout; gpio_num_t din; i2s_std_invert_ invert_flags; };
struct i2s_std_config_t { i2s_std_clk_config_t clk_cfg; i2s_std_slot_config_t slot_cfg; i2s_std_gpio_config_t gpio_cfg; };
static i2s_std_config_t i2s_std_kept_[4];
static i2s_std_config_t *i2s_std_of_(i2s_chan_handle_t handle) { i2s_chan_info_t info; i2s_channel_get_info(handle, &info); return &i2s_std_kept_[info.id * 2 + info.dir - 1]; }
static esp_err_t i2s_std_set_(i2s_chan_handle_t handle, const i2s_std_config_t *c, int fresh) { return i2s_set_(handle, I2S_COMM_MODE_STD, fresh, c->clk_cfg.sample_rate_hz, c->slot_cfg.data_bit_width, c->slot_cfg.slot_mode, c->slot_cfg.slot_mask == I2S_STD_SLOT_RIGHT, c->gpio_cfg.bclk, c->gpio_cfg.ws, c->gpio_cfg.dout, c->gpio_cfg.din); }
esp_err_t i2s_channel_init_std_mode(i2s_chan_handle_t handle, const i2s_std_config_t *config) { if (handle) *i2s_std_of_(handle) = *config; return i2s_std_set_(handle, config, 1); }
esp_err_t i2s_channel_reconfig_std_clock(i2s_chan_handle_t handle, const i2s_std_clk_config_t *config) { i2s_std_config_t *c = i2s_std_of_(handle); c->clk_cfg = *config; return i2s_std_set_(handle, c, 0); }
esp_err_t i2s_channel_reconfig_std_slot(i2s_chan_handle_t handle, const i2s_std_slot_config_t *config) { i2s_std_config_t *c = i2s_std_of_(handle); c->slot_cfg = *config; return i2s_std_set_(handle, c, 0); }
esp_err_t i2s_channel_reconfig_std_gpio(i2s_chan_handle_t handle, const i2s_std_gpio_config_t *config) { i2s_std_config_t *c = i2s_std_of_(handle); c->gpio_cfg = *config; return i2s_std_set_(handle, c, 0); }`,
  needs: ['driver/i2s_common.h'],
};

export const I2S_PDM: Library = {
  constants: {
    I2S_PDM_SLOT_RIGHT: 1, I2S_PDM_SLOT_LEFT: 2, I2S_PDM_SLOT_BOTH: 3, I2S_PDM_DATA_FMT_PCM: 0, I2S_PDM_DATA_FMT_RAW: 1, I2S_PDM_DSR_8S: 0, I2S_PDM_DSR_16S: 1, I2S_PDM_DSR_MAX: 2,
    I2S_PDM_SIG_SCALING_DIV_2: 0, I2S_PDM_SIG_SCALING_MUL_1: 1, I2S_PDM_SIG_SCALING_MUL_2: 2, I2S_PDM_SIG_SCALING_MUL_4: 3, I2S_PDM_TX_ONE_LINE_CODEC: 0, I2S_PDM_TX_ONE_LINE_DAC: 1, I2S_PDM_TX_TWO_LINE_DAC: 2,
  },
  code: `typedef int i2s_pdm_slot_mask_t; typedef int i2s_pdm_data_fmt_t; typedef int i2s_pdm_dsr_t; typedef int i2s_pdm_sig_scale_t; typedef int i2s_pdm_tx_line_mode_t;
struct i2s_pdm_rx_slot_config_t { i2s_data_bit_width_t data_bit_width; i2s_slot_bit_width_t slot_bit_width; i2s_slot_mode_t slot_mode; i2s_pdm_slot_mask_t slot_mask; i2s_pdm_data_fmt_t data_fmt; bool hp_en; float hp_cut_off_freq_hz; uint32_t amplify_num; };
struct i2s_pdm_rx_clk_config_t { uint32_t sample_rate_hz; i2s_clock_src_t clk_src; i2s_mclk_multiple_t mclk_multiple; i2s_pdm_dsr_t dn_sample_mode; uint32_t bclk_div; };
struct i2s_pdm_invert_ { uint32_t clk_inv : 1; };
struct i2s_pdm_rx_gpio_config_t { gpio_num_t clk; union { gpio_num_t din; gpio_num_t dins[1]; }; i2s_pdm_invert_ invert_flags; };
struct i2s_pdm_rx_config_t { i2s_pdm_rx_clk_config_t clk_cfg; i2s_pdm_rx_slot_config_t slot_cfg; i2s_pdm_rx_gpio_config_t gpio_cfg; };
struct i2s_pdm_tx_slot_config_t { i2s_data_bit_width_t data_bit_width; i2s_slot_bit_width_t slot_bit_width; i2s_slot_mode_t slot_mode; i2s_pdm_slot_mask_t slot_mask; i2s_pdm_data_fmt_t data_fmt; uint32_t sd_prescale; i2s_pdm_sig_scale_t sd_scale; i2s_pdm_sig_scale_t hp_scale; i2s_pdm_sig_scale_t lp_scale; i2s_pdm_sig_scale_t sinc_scale; i2s_pdm_tx_line_mode_t line_mode; bool hp_en; float hp_cut_off_freq_hz; uint32_t sd_dither; uint32_t sd_dither2; };
struct i2s_pdm_tx_clk_config_t { uint32_t sample_rate_hz; i2s_clock_src_t clk_src; i2s_mclk_multiple_t mclk_multiple; uint32_t up_sample_fp; uint32_t up_sample_fs; uint32_t bclk_div; };
struct i2s_pdm_tx_gpio_config_t { gpio_num_t clk; gpio_num_t dout; gpio_num_t dout2; i2s_pdm_invert_ invert_flags; };
struct i2s_pdm_tx_config_t { i2s_pdm_tx_clk_config_t clk_cfg; i2s_pdm_tx_slot_config_t slot_cfg; i2s_pdm_tx_gpio_config_t gpio_cfg; };
static i2s_pdm_rx_config_t i2s_pdm_rx_kept_; static i2s_pdm_tx_config_t i2s_pdm_tx_kept_;
static esp_err_t i2s_pdm_rx_(i2s_chan_handle_t handle, int fresh) { const i2s_pdm_rx_config_t *c = &i2s_pdm_rx_kept_; if (c->slot_cfg.data_fmt == I2S_PDM_DATA_FMT_RAW) return i2s_raw_(0); return i2s_set_(handle, I2S_COMM_MODE_PDM, fresh, c->clk_cfg.sample_rate_hz, c->slot_cfg.data_bit_width, c->slot_cfg.slot_mode, c->slot_cfg.slot_mask == I2S_PDM_SLOT_RIGHT, c->gpio_cfg.clk, -1, -1, c->gpio_cfg.din); }
static esp_err_t i2s_pdm_tx_(i2s_chan_handle_t handle, int fresh) { const i2s_pdm_tx_config_t *c = &i2s_pdm_tx_kept_; if (c->slot_cfg.data_fmt == I2S_PDM_DATA_FMT_RAW) return i2s_raw_(1); return i2s_set_(handle, I2S_COMM_MODE_PDM, fresh, c->clk_cfg.sample_rate_hz, c->slot_cfg.data_bit_width, c->slot_cfg.slot_mode, 0, c->gpio_cfg.clk, -1, c->gpio_cfg.dout, -1); }
esp_err_t i2s_channel_init_pdm_rx_mode(i2s_chan_handle_t handle, const i2s_pdm_rx_config_t *config) { i2s_pdm_rx_kept_ = *config; return i2s_pdm_rx_(handle, 1); }
esp_err_t i2s_channel_reconfig_pdm_rx_clock(i2s_chan_handle_t handle, const i2s_pdm_rx_clk_config_t *config) { i2s_pdm_rx_kept_.clk_cfg = *config; return i2s_pdm_rx_(handle, 0); }
esp_err_t i2s_channel_reconfig_pdm_rx_slot(i2s_chan_handle_t handle, const i2s_pdm_rx_slot_config_t *config) { i2s_pdm_rx_kept_.slot_cfg = *config; return i2s_pdm_rx_(handle, 0); }
esp_err_t i2s_channel_init_pdm_tx_mode(i2s_chan_handle_t handle, const i2s_pdm_tx_config_t *config) { i2s_pdm_tx_kept_ = *config; return i2s_pdm_tx_(handle, 1); }
esp_err_t i2s_channel_reconfig_pdm_tx_clock(i2s_chan_handle_t handle, const i2s_pdm_tx_clk_config_t *config) { i2s_pdm_tx_kept_.clk_cfg = *config; return i2s_pdm_tx_(handle, 0); }
esp_err_t i2s_channel_reconfig_pdm_tx_slot(i2s_chan_handle_t handle, const i2s_pdm_tx_slot_config_t *config) { i2s_pdm_tx_kept_.slot_cfg = *config; return i2s_pdm_tx_(handle, 0); }`,
  needs: ['driver/i2s_common.h'],
  lacks: (macros) =>
    macros['CONFIG_IDF_TARGET_ESP32S2']
      ? { tr: 'ESP32-S2 içinde PDM yok. Ses için driver/i2s_std.h kullan.', en: 'The ESP32-S2 has no PDM. Use driver/i2s_std.h for sound.' }
      : undefined,
};
