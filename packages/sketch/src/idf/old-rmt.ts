import { mode } from '../core.ts';
import type { Functions, Library } from '../library.ts';
import { bytesOf, typed } from '../libraries/radio-bytes.ts';
import { FnRef, Ref, type Machine } from '../machine.ts';
import { Listener, Sender } from '../rmt.ts';
import type { Type } from '../types.ts';
import { bell, Watch } from './beats.ts';
import { clockNames, SLOW } from './chips.ts';
import { ERRORS, fields, givesOut, handle, log, patient, perChip, play, refuse, type Work } from './help.ts';
import { driverOf } from './old.ts';
import { Ring } from './ringbuf.ts';
import { pulsesIn, rmtOf, wordOf } from './rmt-line.ts';

/** driver/rmt.h: the old way to send pulses and to listen to them. Channels have numbers, and what arrives goes into a ring buffer. */

const { ESP_OK: OK, ESP_FAIL: FAIL, ESP_ERR_INVALID_ARG: WRONG, ESP_ERR_INVALID_STATE: STATE, ESP_ERR_TIMEOUT: LATE } = ERRORS;
const TAG = 'rmt(legacy)';
const [TX, RX] = [0, 1];
const INVERT = 2;

class Line {
  way = TX;
  pin = -1;
  divider = 1;
  blocks = 1;
  flip = false;
  quiet = 0;
  filter: number | undefined;
  carrier: Sender['carrier'];
  loop = false;
  count = 0;
  level: 0 | 1 = 0;
  /** There is a driver for it, with this list for what arrives. */
  driver: { ring: Ring | undefined; self: unknown } | undefined;
  out: Sender | undefined;
  into: Listener | undefined;
  watch: Watch | undefined;
  /** Items that the program has put into the memory by itself, and those of a translator. */
  words: number[] = [];
  translates = false;
  context: unknown = 0;
  /** It has been sending since rmt_write_items. */
  busy = false;
  done: () => void = () => undefined;
}
interface Unit {
  readonly lines: readonly Line[];
  /** What the program wants to be called at each end. */
  ended: [call: unknown, value: unknown];
  /** The type of an item, as the program knows it. */
  item: Type | undefined;
  /** The one that works with its translator now. */
  now: Line | undefined;
}
const unit = perChip<Unit>((m) => {
  const { kind } = rmtOf(m);
  return { lines: Array.from({ length: kind.shared ? kind.blocks[0] : kind.blocks[0] + kind.blocks[1] }, () => new Line()), ended: [0, 0], item: undefined, now: undefined };
});
/** On the newer chips the first half of the channels sends and the second one listens. */
const fits = (m: Machine, n: number, way: number): boolean => {
  const { kind } = rmtOf(m);
  return n >= 0 && n < unit(m).lines.length && (kind.shared || n < kind.blocks[0] === (way === TX));
};
const noChannel = (m: Machine, where: string, way?: number): number => {
  const { kind } = rmtOf(m);
  const [first, all] = [kind.blocks[0], unit(m).lines.length];
  const range = kind.shared || way === undefined ? [0, all - 1] : way === TX ? [0, first - 1] : [first, all - 1];
  return refuse(m, TAG, where, 'RMT CHANNEL ERR', WRONG, `${way === undefined ? 'Bu çipte' : way === TX ? 'Bu çipte göndermek için' : 'Bu çipte dinlemek için'} RMT_CHANNEL_${range[0]} ile RMT_CHANNEL_${range[1]} arası var.`, `This chip has RMT_CHANNEL_${range[0]} to RMT_CHANNEL_${range[1]}${way === undefined ? '' : way === TX ? ' for sending' : ' for listening'}.`);
};
type Body = (c: Line, m: Machine, ...values: never[]) => number | void;
/** A function with the number of a channel in front. `way`: the kind of channel that it needs. */
const on = (name: string, line: number, way: number | undefined, what: Body) => (m: Machine, n: number, ...values: unknown[]): number => {
  if (way === undefined ? !unit(m).lines[n] : !fits(m, n, way)) return noChannel(m, `${name}(${line})`, way);
  return what(unit(m).lines[n]!, m, ...(values as never[])) ?? OK;
};
/** The same for those that need a driver. */
const driven = (name: string, line: number, way: number | undefined, what: Body) =>
  on(name, line, way, (c, m, ...values) => (driverOf(m, 'rmt', true), c.driver) ? what(c, m, ...values) : refuse(m, TAG, `${name}(${line + 1})`, 'RMT DRIVER ERR', FAIL, 'Önce rmt_driver_install(…) yaz.', 'Write rmt_driver_install(…) first.'));
const get = (to: Ref, value: unknown): void => {
  to.at[to.i] = value;
};

const tick = (m: Machine, c: Line): number => c.divider / (rmtOf(m).kind.clock / 1e6);
/** Opens the channel with its numbers. */
function open(m: Machine, c: Line): void {
  if (c.pin < 0) return;
  const r = rmtOf(m);
  c.into?.stop();
  c.watch?.set(false);
  c.out = c.into = undefined;
  if (c.way === TX) {
    mode(m, c.pin, 'out');
    c.out = r.sender(c.pin, c.blocks, tick(m, c), m.time);
    dress(m, c);
    c.out.stop(m.time);
  } else {
    // The direction says nothing about the resistors, but the driver switches one on.
    mode(m, c.pin, 'up');
    c.into = r.listener(c.pin, c.blocks, tick(m, c), c.quiet * tick(m, c));
    dress(m, c);
  }
}
function dress(m: Machine, c: Line): void {
  const turned = c.flip ? 1 : 0;
  if (c.out) {
    c.out.carrier = c.carrier && { ...c.carrier, level: (c.carrier.level ^ turned) as 0 | 1 };
    c.out.end = (c.level ^ turned) as 0 | 1;
  }
  if (c.into) {
    c.into.quiet = c.quiet * tick(m, c);
    c.into.shortest = (c.filter ?? 0) / (rmtOf(m).kind.clock / 1e6);
  }
}
function setPin(m: Machine, c: Line, n: number, way: number, pin: number, flip: boolean): number {
  if (way > RX) return refuse(m, TAG, 'rmt_set_gpio(547)', 'RMT MODE ERROR', WRONG);
  if (way === TX ? !givesOut(m, pin) : pin < 0 || pin >= 49) return refuse(m, TAG, 'rmt_set_gpio(548)', 'RMT GPIO ERROR', WRONG);
  if (!fits(m, n, way)) return noChannel(m, `rmt_set_gpio(${way === TX ? 553 : 557})`, way);
  [c.way, c.pin, c.flip] = [way, pin, flip];
  return OK;
}

/** Sends what is in `words`. It is over after `rounds`. */
function send(m: Machine, c: Line, n: number, words: readonly number[]): void {
  const { out } = c;
  if (!out) return void m.world.note('rmt config', `Kanal ${n} ayarlanmadı: önce rmt_config(…) yaz.`, `Channel ${n} is not set up: write rmt_config(…) first.`);
  const turned = c.flip ? 1 : 0;
  const room = c.blocks * rmtOf(m).kind.symbols;
  const rounds = !c.loop ? 1 : rmtOf(m).kind.counts && c.count ? c.count : Infinity;
  out.send(pulsesIn(c.loop ? words.slice(0, room) : words).map(([level, ticks]) => [(level ^ turned) as 0 | 1, ticks]), rounds, m.time);
  c.busy = true;
  c.done = () => {
    c.busy = false;
    const [call, value] = unit(m).ended;
    if (call instanceof FnRef) m.call(call, n, value);
  };
  bell(m).at(c.done, rounds === Infinity ? Infinity : out.over);
}
const free = (c: Line) => [() => !c.busy, () => c.out?.over ?? Infinity] as const;
function* writing(m: Machine, c: Line, n: number, words: readonly number[], wait: boolean): Work {
  if (c.busy && c.loop) m.world.note('rmt loop wait', 'Bu kanal listesini durmadan tekrarlıyor, bu yüzden yeni liste hiç sıraya giremez. Önce rmt_tx_stop(…) yaz.', 'This channel repeats its list for ever, so a new one never gets its turn. Write rmt_tx_stop(…) first.');
  if (c.busy) yield free(c);
  send(m, c, n, words);
  // While the list is repeated, only the chips that count give a sign.
  if (wait && (!c.loop || rmtOf(m).kind.counts)) yield free(c);
  return OK;
}
function hear(m: Machine, c: Line): void {
  const { into, driver } = c;
  if (!into) return void m.world.note('rmt config', 'Bu kanal dinlemek için ayarlanmadı: önce rmt_config(…) yaz.', 'This channel is not set up to listen: write rmt_config(…) first.');
  (c.watch ??= new Watch(m)).set(true);
  const { kind } = rmtOf(m);
  // Only the newer chips hand on one half of the memory while the other one fills.
  const room = kind.shared ? c.blocks * kind.symbols : Infinity;
  into.listen(m.time, Infinity, (pulses) => {
    const words: number[] = [];
    for (let i = 0; i < pulses.length && words.length < room; i += 2) {
      const [a, b] = [pulses[i]!, pulses[i + 1]!].map(([level, ticks]) => [(level ^ (c.flip ? 1 : 0)) as 0 | 1, ticks] as const) as [(typeof pulses)[0], (typeof pulses)[0]];
      words.push(wordOf(a, b));
    }
    if (!driver?.ring) log(m, 1, TAG, 'RMT RX BUFFER ERROR');
    else if (!driver.ring.put(typed(m, unit(m).item!, words.flatMap((w) => [w & 255, (w >>> 8) & 255, (w >>> 16) & 255, w >>> 24])), 4 * words.length)) log(m, 1, TAG, 'RMT RX BUFFER FULL');
    // It goes on by itself.
    hear(m, c);
  });
}
const wordsAt = (m: Machine, items: unknown, type: Type, count: number): number[] => {
  const b = bytesOf(m, items, type, 4 * count);
  return Array.from({ length: count }, (_, i) => (b[4 * i]! | (b[4 * i + 1]! << 8) | (b[4 * i + 2]! << 16) | (b[4 * i + 3]! << 24)) >>> 0);
};
const C = 'rmt_channel_t channel';

const CALLS: Functions = {
  'esp_err_t rmt_set_up_(const rmt_config_t* config, any item)': (m: Machine, config: Ref, _item: unknown, type: Type) => {
    driverOf(m, 'rmt', true);
    unit(m).item = type.k === 'ptr' ? type.to : type;
    const [way, n, pin, divider, blocks, flags, both] = fields<unknown[]>(config) as unknown as [number, number, number, number, number, number, [number[], number[]]];
    if (!unit(m).lines[n]) return noChannel(m, 'rmt_set_gpio(546)');
    const c = unit(m).lines[n]!;
    const wrong = setPin(m, c, n, way, pin, !!(flags & INVERT));
    if (wrong) return refuse(m, TAG, 'rmt_config(704)', 'set gpio for RMT driver failed', wrong);
    const bad = !blocks || blocks + n > unit(m).lines.length ? ['587', 'RMT MEM BLOCK NUM ERR'] : !divider ? ['588', 'RMT CLK DIV ERR'] : way === TX && both[0][5] && !both[0][0] ? ['591', "RMT carrier frequency can't be zero"] : undefined;
    if (bad) {
      log(m, 1, TAG, `rmt_internal_config(${bad[0]}): ${bad[1]}`);
      return refuse(m, TAG, 'rmt_config(705)', 'initialize RMT driver failed', WRONG);
    }
    [c.divider, c.blocks] = [divider, blocks];
    if (way === TX) {
      const [hertz, high, level, duty, count, carried, loop, drives] = both[0] as [number, number, number, number, number, number, number, number];
      c.carrier = carried ? { hertz, duty: duty / 100, level: high ? 1 : 0 } : undefined;
      [c.level, c.loop, c.count] = [drives && level ? 1 : 0, !!loop, count];
    } else {
      const [quiet, shortest, filters, takesOff] = both[1] as [number, number, number, number];
      [c.quiet, c.filter] = [quiet, filters ? shortest : undefined];
      if (takesOff) m.world.note('rmt demodulate', 'Gelen sinyalden taşıyıcı dalga burada ayrılmaz. VS1838B gibi bir alıcı bunu kendisi yapar, rm_carrier gerekmez.', 'The carrier is not taken off an incoming signal here. A receiver such as the VS1838B does that by itself, so rm_carrier is not needed.');
    }
    open(m, c);
    return OK;
  },
  [`esp_err_t rmt_driver_install(${C}, size_t size, int flags)`]: on('rmt_driver_install', 1016, undefined, (c, m, size: number) => {
    driverOf(m, 'rmt', true);
    if (c.driver) return STATE;
    const ring = size ? new Ring(size, 0) : undefined;
    c.driver = { ring, self: ring ? handle(ring) : 0 };
    return OK;
  }),
  [`esp_err_t rmt_driver_uninstall(${C})`]: on('rmt_driver_uninstall', 957, undefined, (c, m) => {
    if (c.busy && !c.loop) return play(m, (function* (): Work { yield free(c); return close(m, c); })());
    return close(m, c);
  }),
  [`esp_err_t rmt_write_items(${C}, any items, int count, bool wait)`]: (m: Machine, n: number, items: unknown, type: Type, count: number, wait: number) =>
    driven('rmt_write_items', 1118, TX, (c) => {
      if (!items) return refuse(m, TAG, 'rmt_write_items(1120)', 'RMT ADDRESS ERR', FAIL);
      if (!(count > 0)) return refuse(m, TAG, 'rmt_write_items(1121)', 'RMT PARAM LEN ERROR', WRONG);
      return play(m, writing(m, c, n, wordsAt(m, items, type, count), !!wait));
    })(m, n),
  [`esp_err_t rmt_fill_tx_items(${C}, any items, uint16_t count, uint16_t from)`]: (m: Machine, n: number, items: unknown, type: Type, count: number, from: number) =>
    on('rmt_fill_tx_items', 723, TX, (c) => {
      if (!items) return refuse(m, TAG, 'rmt_fill_tx_items(724)', 'RMT ADDRESS ERR', WRONG);
      if (!(count > 0)) return refuse(m, TAG, 'rmt_fill_tx_items(725)', 'RMT PARAM LEN ERROR', WRONG);
      if (c.blocks * rmtOf(m).kind.symbols < count) return refuse(m, TAG, 'rmt_fill_tx_items(728)', 'RMT WR MEM OVERFLOW', WRONG);
      wordsAt(m, items, type, count).forEach((w, i) => (c.words[from + i] = w));
      return OK;
    })(m, n),
  [`esp_err_t rmt_wait_tx_done(${C}, TickType_t ticks)`]: driven('rmt_wait_tx_done', 1177, TX, (c, m, ticks: number) =>
    patient(m, ticks, () => (c.busy ? undefined : OK), () => {
      if (ticks) log(m, 1, TAG, 'Timeout on wait_tx_done');
      return LATE;
    }, () => c.out?.over ?? Infinity)),
  [`esp_err_t rmt_tx_start(${C}, bool again)`]: (m: Machine, n: number) => on('rmt_tx_start', 279, TX, (c) => send(m, c, n, Array.from(c.words, (w) => w ?? 0)))(m, n),
  [`esp_err_t rmt_tx_stop(${C})`]: on('rmt_tx_stop', 303, TX, (c, m) => {
    bell(m).at(c.done, Infinity);
    c.out?.stop(m.time);
    c.busy = false;
  }),
  [`esp_err_t rmt_rx_start(${C}, bool again)`]: on('rmt_rx_start', 338, RX, (c, m) => hear(m, c)),
  [`esp_err_t rmt_rx_stop(${C})`]: on('rmt_rx_stop', 361, RX, (c) => {
    c.into?.stop();
    c.watch?.set(false);
  }),
  [`esp_err_t rmt_get_ringbuf_handle(${C}, RingbufHandle_t* to)`]: driven('rmt_get_ringbuf_handle', 1194, undefined, (c, _m, to: Ref) => get(to, c.driver!.self)),
  'esp_err_t rmt_get_channel_status(rmt_channel_status_result_t* to)': (m: Machine, to: Ref) => {
    const [list] = fields<unknown[]>(to) as [number[]];
    unit(m).lines.forEach((c, i) => (list[i] = !c.driver ? 0 : c.busy ? 2 : 1));
    return OK;
  },
  'rmt_tx_end_callback_t rmt_register_tx_end_callback(rmt_tx_end_fn_t call, void* value)': (m: Machine, call: unknown, value: unknown) => {
    const before = unit(m).ended;
    unit(m).ended = [call, value];
    return before;
  },
  [`esp_err_t rmt_set_gpio(${C}, rmt_mode_t way, gpio_num_t pin, bool flip)`]: (m: Machine, n: number, way: number, pin: number, flip: number) =>
    on('rmt_set_gpio', 546, undefined, (c) => setPin(m, c, n, way, pin, !!flip) || open(m, c))(m, n),
  [`esp_err_t rmt_set_clk_div(${C}, uint8_t divider)`]: on('rmt_set_clk_div', 170, undefined, (c, m, divider: number) => ((c.divider = divider || 256), open(m, c))),
  [`esp_err_t rmt_get_clk_div(${C}, uint8_t* to)`]: on('rmt_get_clk_div', 183, undefined, (c, _m, to: Ref) => get(to, c.divider & 255)),
  [`esp_err_t rmt_set_mem_block_num(${C}, uint8_t blocks)`]: on('rmt_set_mem_block_num', 216, undefined, (c, m, blocks: number) => {
    if (blocks > unit(m).lines.length - unit(m).lines.indexOf(c)) return refuse(m, TAG, 'rmt_set_mem_block_num(217)', 'RMT MEM BLOCK NUM ERR', WRONG);
    c.blocks = blocks;
    return OK;
  }),
  [`esp_err_t rmt_get_mem_block_num(${C}, uint8_t* to)`]: on('rmt_get_mem_block_num', 230, undefined, (c, _m, to: Ref) => get(to, c.blocks)),
  [`esp_err_t rmt_set_rx_idle_thresh(${C}, uint16_t ticks)`]: on('rmt_set_rx_idle_thresh', 197, RX, (c, m, ticks: number) => ((c.quiet = ticks), dress(m, c))),
  [`esp_err_t rmt_get_rx_idle_thresh(${C}, uint16_t* to)`]: on('rmt_get_rx_idle_thresh', 206, RX, (c, _m, to: Ref) => get(to, c.quiet)),
  [`esp_err_t rmt_set_rx_filter(${C}, bool filters, uint8_t ticks)`]: on('rmt_set_rx_filter', 431, RX, (c, m, filters: number, ticks: number) => ((c.filter = filters ? ticks : undefined), dress(m, c))),
  [`esp_err_t rmt_set_tx_carrier(${C}, bool carried, uint16_t high, uint16_t low, rmt_carrier_level_t level)`]: on('rmt_set_tx_carrier', 245, TX, (c, m, carried: number, high: number, low: number, level: number) => {
    if (level > 1) return refuse(m, TAG, 'rmt_set_tx_carrier(246)', 'RMT CARRIER LEVEL ERR', WRONG);
    c.carrier = carried && high + low ? { hertz: rmtOf(m).kind.clock / (high + low), duty: high / (high + low), level: level ? 1 : 0 } : undefined;
    dress(m, c);
    return OK;
  }),
  [`esp_err_t rmt_set_tx_loop_mode(${C}, bool loop)`]: on('rmt_set_tx_loop_mode', 413, TX, (c, _m, loop: number) => void (c.loop = !!loop)),
  [`esp_err_t rmt_get_tx_loop_mode(${C}, bool* to)`]: on('rmt_get_tx_loop_mode', 422, TX, (c, _m, to: Ref) => get(to, c.loop ? 1 : 0)),
  [`esp_err_t rmt_set_tx_loop_count(${C}, uint32_t count)`]: on('rmt_set_tx_loop_count', 1380, TX, (c, m, count: number) => {
    if (!rmtOf(m).kind.counts) return m.stop('İlk ESP32 tekrarları sayamaz: rmt_set_tx_loop_count(…) bu çip için yok. rmt_set_tx_loop_mode(…) ile durmadan tekrarla ve rmt_tx_stop(…) ile durdur.', 'The first ESP32 cannot count how often it repeats: there is no rmt_set_tx_loop_count(…) for this chip. Repeat with rmt_set_tx_loop_mode(…) and stop with rmt_tx_stop(…).');
    if (count > 1023) return refuse(m, TAG, 'rmt_set_tx_loop_count(1381)', 'Invalid count value', WRONG);
    c.count = count;
    return OK;
  }),
  [`esp_err_t rmt_enable_tx_loop_autostop(${C}, bool stops)`]: on('rmt_enable_tx_loop_autostop', 1390, TX, () => OK),
  [`esp_err_t rmt_set_idle_level(${C}, bool drives, rmt_idle_level_t level)`]: on('rmt_set_idle_level', 464, undefined, (c, m, drives: number, level: number) => {
    if (level > 1) return refuse(m, TAG, 'rmt_set_idle_level(465)', 'RMT IDLE LEVEL ERR', WRONG);
    c.level = drives && level ? 1 : 0;
    dress(m, c);
    if (!c.busy) c.out?.stop(m.time);
    return OK;
  }),
  [`esp_err_t rmt_get_idle_level(${C}, bool* drives, rmt_idle_level_t* level)`]: on('rmt_get_idle_level', 474, undefined, (c, _m, drives: Ref, level: Ref) => (get(drives, 1), get(level, c.level))),
  [`esp_err_t rmt_set_source_clk(${C}, rmt_source_clk_t source)`]: on('rmt_set_source_clk', 441, undefined, (_c, m, source: number) => {
    if (source === SLOW) m.world.note('rmt ref tick', 'RMT_BASECLK_REF (1 MHz) burada yok: kanal 80 MHz ile sayar. clk_div = 80 bir adımı 1 mikrosaniye yapar.', 'RMT_BASECLK_REF (1 MHz) is not here: the channel counts with 80 MHz. With clk_div = 80 one tick is 1 microsecond.');
  }),
  [`esp_err_t rmt_get_counter_clock(${C}, uint32_t* hertz)`]: on('rmt_get_counter_clock', 1332, undefined, (c, m, to: Ref) => get(to, Math.floor(rmtOf(m).kind.clock / c.divider))),
  ...Object.fromEntries(['rmt_tx_memory_reset', 'rmt_rx_memory_reset'].map((name) => [`esp_err_t ${name}(${C})`, on(name, 375, undefined, () => OK)])),
  [`esp_err_t rmt_set_mem_pd(${C}, bool off)`]: on('rmt_set_mem_pd', 257, undefined, () => OK),
  'esp_err_t rmt_isr_register(any fn, ...)': (m: Machine) => m.stop('rmt_isr_register(…) burada yok: rmt_driver_install(…) kesmeleri kendisi yönetir. Gönderme bitince çağrılacak fonksiyonu rmt_register_tx_end_callback(…) ile ver.', 'rmt_isr_register(…) is not here: rmt_driver_install(…) handles the interrupts by itself. Give the function that is called after sending with rmt_register_tx_end_callback(…).'),
  // The parts of rmt_write_sample: the functions of the program run between them.
  [`esp_err_t rmt_translator_ready_(${C}, bool has)`]: driven('rmt_translator_init', 1212, TX, (c, _m, has: number) => void (c.translates = !!has)),
  [`esp_err_t rmt_sample_(${C})`]: driven('rmt_write_sample', 1263, TX, (c, m) => {
    if (!c.translates) return refuse(m, TAG, 'rmt_write_sample(1265)', 'RMT translator not init', FAIL, 'Önce rmt_translator_init(…) yaz.', 'Write rmt_translator_init(…) first.');
    c.words = [];
    unit(m).now = c;
    return c.busy ? play(m, (function* (): Work { yield free(c); return OK; })()) : OK;
  }),
  [`size_t rmt_room_(${C})`]: (m: Machine, n: number) => unit(m).lines[n]!.blocks * rmtOf(m).kind.symbols,
  [`void rmt_part_(${C}, any items, size_t count)`]: (m: Machine, n: number, items: unknown, type: Type, count: number) => void unit(m).lines[n]!.words.push(...wordsAt(m, items, type, count)),
  [`esp_err_t rmt_sample_go_(${C}, bool wait)`]: (m: Machine, n: number, wait: number) => {
    const c = unit(m).lines[n]!;
    return play(m, writing(m, c, n, c.words, !!wait));
  },
  [`esp_err_t rmt_translator_set_context(${C}, void* value)`]: driven('rmt_translator_set_context', 1242, undefined, (c, _m, value: unknown) => void (c.context = value)),
  'esp_err_t rmt_translator_get_context(const size_t* count, void** to)': (m: Machine, count: unknown, to: Ref) => (count && to ? (get(to, unit(m).now?.context ?? 0), OK) : refuse(m, TAG, 'rmt_translator_get_context(1251)', 'invalid arguments', WRONG)),
};
function close(m: Machine, c: Line): number {
  bell(m).at(c.done, Infinity);
  c.out?.stop(m.time);
  c.into?.stop();
  c.watch?.set(false);
  [c.driver, c.busy, c.translates] = [undefined, false, false];
  return OK;
}

const list = (...names: string[]): Record<string, number> => Object.fromEntries(names.map((name, i) => [`RMT_${name}`, i]));
export const OLD_RMT: Library = {
  functions: CALLS,
  constants: {
    ...clockNames('RMT'),
    ...list('CHANNEL_0', 'CHANNEL_1', 'CHANNEL_2', 'CHANNEL_3', 'CHANNEL_4', 'CHANNEL_5', 'CHANNEL_6', 'CHANNEL_7', 'CHANNEL_MAX'),
    ...list('MODE_TX', 'MODE_RX', 'MODE_MAX'), ...list('IDLE_LEVEL_LOW', 'IDLE_LEVEL_HIGH'), ...list('CARRIER_LEVEL_LOW', 'CARRIER_LEVEL_HIGH'), ...list('CHANNEL_UNINIT', 'CHANNEL_IDLE', 'CHANNEL_BUSY'),
    ...list('MEM_OWNER_TX', 'MEM_OWNER_RX'), ...list('DATA_MODE_FIFO', 'DATA_MODE_MEM'),
    RMT_CHANNEL_FLAGS_AWARE_DFS: 1, RMT_CHANNEL_FLAGS_INVERT_SIG: INVERT, RMT_BASECLK_APB: 4, RMT_BASECLK_REF: SLOW,
  },
  code: `${['channel', 'mem_owner', 'source_clk', 'data_mode', 'mode', 'idle_level', 'carrier_level', 'channel_status'].map((name) => `typedef int rmt_${name}_t;`).join(' ')}
typedef struct { union { struct { uint32_t duration0 : 15; uint32_t level0 : 1; uint32_t duration1 : 15; uint32_t level1 : 1; }; uint32_t val; }; } rmt_item32_t;
struct rmt_channel_status_result_t { rmt_channel_status_t status[8]; };
struct rmt_tx_config_t { uint32_t carrier_freq_hz; rmt_carrier_level_t carrier_level; rmt_idle_level_t idle_level; uint8_t carrier_duty_percent; uint32_t loop_count; bool carrier_en; bool loop_en; bool idle_output_en; };
struct rmt_rx_config_t { uint16_t idle_threshold; uint8_t filter_ticks_thresh; bool filter_en; bool rm_carrier; uint32_t carrier_freq_hz; uint8_t carrier_duty_percent; rmt_carrier_level_t carrier_level; };
struct rmt_config_t { rmt_mode_t rmt_mode; rmt_channel_t channel; gpio_num_t gpio_num; uint8_t clk_div; uint8_t mem_block_num; uint32_t flags; union { rmt_tx_config_t tx_config; rmt_rx_config_t rx_config; }; };
typedef void *rmt_isr_handle_t; typedef void (*rmt_tx_end_fn_t)(rmt_channel_t channel, void *arg);
struct rmt_tx_end_callback_t { rmt_tx_end_fn_t function; void *arg; };
typedef void (*sample_to_rmt_t)(const void *src, rmt_item32_t *dest, size_t src_size, size_t wanted_num, size_t *translated_size, size_t *item_num);
sample_to_rmt_t rmt_translators_[8];
esp_err_t rmt_config(const rmt_config_t *rmt_param) { rmt_item32_t *one = NULL; return rmt_set_up_(rmt_param, one); }
esp_err_t rmt_translator_init(rmt_channel_t channel, sample_to_rmt_t fn) { esp_err_t err = rmt_translator_ready_(channel, fn != NULL); if (!err) rmt_translators_[channel] = fn; return err; }
esp_err_t rmt_write_sample(rmt_channel_t channel, const uint8_t *src, size_t src_size, bool wait_tx_done) {
  esp_err_t err = rmt_sample_(channel);
  if (err) return err;
  size_t room = rmt_room_(channel); size_t at = 0;
  rmt_item32_t *items = (rmt_item32_t *)malloc(room * sizeof(rmt_item32_t));
  while (at < src_size) {
    size_t done = 0; size_t num = 0;
    rmt_translators_[channel](src + at, items, src_size - at, at ? room / 2 : room, &done, &num);
    rmt_part_(channel, items, num);
    if (!done) break;
    at += done;
  }
  free(items);
  return rmt_sample_go_(channel, wait_tx_done);
}`,
  needs: ['esp_err.h', 'stdlib.h', 'driver/gpio.h', 'freertos/ringbuf.h'],
};
