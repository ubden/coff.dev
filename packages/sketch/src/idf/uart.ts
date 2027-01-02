import { SerialLine, takes } from '../core.ts';
import { bytesAt, putAt } from '../libraries/store-bytes.ts';
import { background, forget } from '../libraries/tools-help.ts';
import type { Functions, Library } from '../library.ts';
import { Ref, type Machine } from '../machine.ts';
import { crew, enqueue, newQueue, ticksOver } from '../tasks.ts';
import type { Type } from '../types.ts';
import { Format } from '../uart.ts';
import { log } from './kit.ts';
import { ERRORS } from './mode.ts';

/** driver/uart.h: serial lines as ESP-IDF has them. */

const { ESP_OK: OK, ESP_FAIL: FAIL, ESP_ERR_INVALID_ARG: WRONG, ESP_ERR_TIMEOUT: LATE, ESP_ERR_INVALID_STATE: STATE } = ERRORS;
/** Byte times of silence after which the chip says that something came. */
const QUIET = 10;
/** The chip speaks up after so many bytes at the latest: its own memory has 128. */
const FULL = 120;

/** One line with its settings. `line` is there from uart_driver_install on. */
class Port {
  readonly n: number;
  baud = 115_200;
  format = new Format();
  rx: number | undefined;
  tx: number | undefined;
  line: SerialLine | undefined;
  /** Where the events go, and who looks for them. */
  queue: Ref | undefined;
  watch: number | undefined;
  /** Bytes in the box that the events have counted already. */
  had = 0;
  /** The letters that the chip looks for, how many of them in a row, and the silence that has to follow. */
  seek: { letter: number; count: number; rest: number } | undefined;
  /** Where in the box such letters begin. Without uart_pattern_queue_reset(…) there is no room for them. */
  found: number[] = [];
  places = 0;
  flow = 0;
  /** Bytes after which the driver takes them out of the chip, and the silence in letters that ends a text. 0: nothing ends it. */
  full = FULL;
  quiet = QUIET;
  /** So many changes on RX wake the chip from a light sleep. */
  wakes = 0;
  /** source_clk of uart_config_t. */
  clock = 4;
  /** Room for bytes that wait to go out. */
  out = 0;
  constructor(n: number) {
    this.n = n;
  }
  /** Begins again with what is set now. */
  open(m: Machine): void {
    const { line } = this;
    if (!line) return;
    const usual = m.world.chip.uarts[this.n];
    const [rx, tx] = [this.rx ?? usual?.rx, this.tx ?? usual?.tx];
    line.format = this.format;
    if (rx === undefined || tx === undefined) return m.world.note(`uart pins ${this.n}`, `UART_NUM_${this.n} hangi pinleri kullanacağını bilmiyor: uart_set_pin(UART_NUM_${this.n}, TX, RX, UART_PIN_NO_CHANGE, UART_PIN_NO_CHANGE); yaz.`, `UART_NUM_${this.n} does not know which pins to use: write uart_set_pin(UART_NUM_${this.n}, TX, RX, UART_PIN_NO_CHANGE, UART_PIN_NO_CHANGE);`);
    line.begin(m, this.baud, { rx, tx });
  }
}
const ports = new WeakMap<Machine, Map<number, Port>>();
/** Takes bytes out of the box. What was found in it moves along. */
function pull(m: Machine, n: number, count = Infinity): number[] {
  const p = portOf(m, n);
  const bytes = p?.line?.inbox(m).splice(0, count) ?? [];
  if (!p || !bytes.length) return bytes;
  p.had = Math.max(0, p.had - bytes.length);
  p.found = p.found.map((at) => at - bytes.length).filter((at) => at >= 0);
  return bytes;
}
export function portOf(m: Machine, n: number): Port | undefined {
  let all = ports.get(m);
  if (!all) ports.set(m, (all = new Map()));
  const count = /s3|^esp32$|p4/.test(m.world.chip.model) ? 3 : 2;
  if (n < 0 || n >= count) return m.world.note(`uart number ${n}`, `Bu çipte ${count} seri hat var: UART_NUM_0 ile UART_NUM_${count - 1} arası.`, `This chip has ${count} serial lines: UART_NUM_0 to UART_NUM_${count - 1}.`), undefined;
  let p = all.get(n);
  if (!p) all.set(n, (p = new Port(n)));
  return p;
}
/** The line, when uart_driver_install was there. */
function lineOf(m: Machine, n: number): SerialLine | undefined {
  const { line } = portOf(m, n) ?? {};
  if (!line) m.world.note(`uart install ${n}`, `UART_NUM_${n} için uart_driver_install(…) yazılmadığı için seri hat çalışmıyor.`, `The serial line does not work, because uart_driver_install(…) for UART_NUM_${n} is missing.`);
  return line;
}

export const installed = (m: Machine, n: number): boolean => !!portOf(m, n)?.line;
/** uart_driver_install(…) without a queue. */
export function openPort(m: Machine, n: number, room: number): void {
  const p = portOf(m, n);
  if (!p || p.line) return;
  p.line = new SerialLine(n);
  p.line.most = room;
  p.open(m);
}

/** What the events are called in uart_event_type_t. */
const [DATA, FILLED, FOUND] = [0, 2, 7];
/** Puts an event into the queue of the program when bytes came, when the letters it looks for came, or when the room is full. */
function attend(m: Machine, p: Port): void {
  forget(m, p.watch);
  let [fresh, since, run, full, wait] = [0, 0, 0, false, -1];
  p.had = 0;
  const say = (kind: number, size: number, quiet: boolean): void => {
    if (!p.queue || enqueue(m, p.queue, [kind, size, Number(quiet)])) return;
    m.world.note(`uart queue ${p.n}`, `UART_NUM_${p.n} olay kuyruğu doldu ve bir olay kayboldu: olayları okuyan görev yetişemiyor.`, `The event queue of UART_NUM_${p.n} was full and lost an event: the task that reads the events is too slow.`);
  };
  const found = (at: number, size: number): void => {
    if (p.found.length < p.places) p.found.push(at);
    say(FOUND, size, false);
  };
  p.watch = background(m, () => {
    const box = p.line?.inbox(m) ?? [];
    const { seek } = p;
    if (box.length > p.had) {
      // Something came behind the letters before the silence was long enough.
      wait = -1;
      let from = p.had;
      for (let i = p.had; seek && i < box.length; i++) {
        run = box[i] === seek.letter ? run + 1 : 0;
        if (run < seek.count) continue;
        run = 0;
        if (seek.rest) {
          wait = i === box.length - 1 ? box.length : -1;
          continue;
        }
        found(i + 1 - seek.count, fresh + i + 1 - from);
        [fresh, from] = [0, i + 1];
      }
      fresh += box.length - from;
      since = m.time;
      p.had = box.length;
    }
    if (seek && wait === box.length && m.time - since >= (seek.rest * 1e6) / p.baud) {
      found(box.length - seek.count, fresh);
      [fresh, wait] = [0, -1];
    }
    if (full !== box.length >= (p.line?.most ?? Infinity)) {
      full = !full;
      if (full) say(FILLED, 0, false);
    }
    if (wait >= 0) return;
    for (; fresh >= p.full; fresh -= p.full) say(DATA, p.full, false);
    if (!fresh || !p.quiet || m.time - since < (p.quiet * p.format.bits * 1e6) / p.baud) return;
    say(DATA, fresh, true);
    fresh = 0;
  });
}

const CHECKS: Record<number, 'N' | 'E' | 'O'> = { 0: 'N', 2: 'E', 3: 'O' };
const set = (change: (p: Port, v: number) => void) => (m: Machine, n: number, v: number): number => {
  const p = portOf(m, n);
  if (!p) return WRONG;
  change(p, v);
  p.open(m);
  return OK;
};

const FUNCTIONS: Functions = {
  'esp_err_t uart_param_config(int port, const uart_config_t* config)': (m: Machine, n: number, config: Ref) => {
    const [baud, data, check, stop, flow, , clock] = config.at[config.i] as [number, number, number, number, number, number, number];
    return set((p) => {
      p.baud = baud;
      p.flow = flow;
      p.clock = clock;
      // Without stop_bits in the list its value is 0, which the chip takes for one.
      p.format = new Format(5 + data, CHECKS[check] ?? 'N', stop === 3 ? 2 : 1);
      if (!baud) m.world.note(`uart baud ${n}`, 'uart_config_t içinde baud_rate yok, hız 0 kaldı.', 'There is no baud_rate in uart_config_t, so the speed stays 0.');
    })(m, n, 0);
  },
  'esp_err_t uart_set_pin(int port, int tx, int rx, int rts, int cts)': (m: Machine, n: number, tx: number, rx: number) =>
    set((p) => {
      if (tx >= 0) p.tx = tx;
      if (rx >= 0) p.rx = rx;
    })(m, n, 0),
  'esp_err_t uart_driver_install(int port, int room, int out, int events, QueueHandle_t* queue, int flags)': (m: Machine, n: number, room: number, out: number, events: number, queue: unknown) => {
    const p = portOf(m, n);
    if (!p) return WRONG;
    if (p.line) return m.world.note(`uart twice ${n}`, `UART_NUM_${n} için uart_driver_install(…) ikinci kez çalıştı. Gerçek kart da ESP_FAIL verir. Satırın birini sil.`, `uart_driver_install(…) ran a second time for UART_NUM_${n}. A real board gives ESP_FAIL as well. Delete one of the lines.`), FAIL;
    if (room <= 128) return m.world.note('uart room', 'uart_driver_install: okuma tamponu 128 bayttan büyük olmalı.', 'uart_driver_install: the buffer for reading has to be larger than 128 bytes.'), FAIL;
    openPort(m, n, room);
    [p.out, p.found, p.places] = [out, [], 10];
    if (events && queue instanceof Ref) {
      queue.at[queue.i] = p.queue = newQueue(events, 12);
      log(m, 3, 'uart', `queue free spaces: ${events}`);
      attend(m, p);
    }
    return OK;
  },
  'esp_err_t uart_driver_delete(int port)': (m: Machine, n: number) => {
    const p = portOf(m, n);
    if (!p?.line) return OK;
    p.line.end(m);
    p.line = undefined;
    forget(m, p.watch);
    [p.queue, p.seek, p.found] = [undefined, undefined, []];
    return OK;
  },
  'bool uart_is_driver_installed(int port)': (m: Machine, n: number) => Number(installed(m, n)),
  'int uart_write_bytes(int port, any from, size_t count)': (m: Machine, n: number, from: unknown, t: Type, count: number) => lineOf(m, n)?.write(m, String.fromCharCode(...bytesAt(m, from, t, count))) ?? -1,
  'int uart_write_bytes_with_break(int port, any from, size_t count, int rest)': (m: Machine, n: number, from: unknown, t: Type, count: number) => lineOf(m, n)?.write(m, String.fromCharCode(...bytesAt(m, from, t, count))) ?? -1,
  'int uart_tx_chars(int port, any from, uint32_t count)': (m: Machine, n: number, from: unknown, t: Type, count: number) => lineOf(m, n)?.write(m, String.fromCharCode(...bytesAt(m, from, t, count))) ?? -1,
  // It waits until all bytes are there or the time is over, and gives how many it got.
  'int uart_read_bytes(int port, any to, uint32_t count, TickType_t ticks)': (m: Machine, n: number, to: unknown, t: Type, count: number, ticks: number) => {
    const line = lineOf(m, n);
    if (!line) return -1;
    takes(m, 10, 3);
    const end = ticksOver(m, ticks);
    const test = (): number | undefined => {
      if (line.inbox(m).length < count && m.time < end) return undefined;
      const bytes = pull(m, n, count);
      if (bytes.length) putAt(m, to, t, bytes);
      return bytes.length;
    };
    const now = ticks ? test() : Math.min(count, line.inbox(m).length);
    if (!ticks) {
      const bytes = pull(m, n, count);
      if (bytes.length) putAt(m, to, t, bytes);
    }
    if (now === undefined) {
      crew(m);
      m.wait = { until: Infinity, each: 1000, test };
    }
    return now ?? 0;
  },
  'esp_err_t uart_get_buffered_data_len(int port, size_t* to)': (m: Machine, n: number, to: Ref) => {
    to.at[to.i] = lineOf(m, n)?.inbox(m).length ?? 0;
    return OK;
  },
  'esp_err_t uart_flush(int port)': (m: Machine, n: number) => (lineOf(m, n) ? (pull(m, n), OK) : FAIL),
  'esp_err_t uart_flush_input(int port)': (m: Machine, n: number) => (lineOf(m, n) ? (pull(m, n), OK) : FAIL),
  'esp_err_t uart_get_tx_buffer_free_size(int port, size_t* to)': (m: Machine, n: number, to: unknown) => {
    const p = portOf(m, n);
    if (!p?.line || !(to instanceof Ref)) return WRONG;
    to.at[to.i] = p.out;
    return OK;
  },
  // So many of one letter in a row, like the "+++" that takes a modem back to its commands.
  'esp_err_t uart_enable_pattern_det_baud_intr(int port, char letter, uint8_t count, int gap, int after, int before)': (m: Machine, n: number, letter: number, count: number, gap: number, after: number, before: number) => {
    const p = portOf(m, n);
    if (!p || !count || [gap, after, before].some((v) => v < 0 || v > 65_535)) return FAIL;
    if (!p.queue) m.world.note(`uart seek ${n}`, `UART_NUM_${n} aranan harfleri bir olayla bildirir: uart_driver_install(…) çağrısına bir olay kuyruğu ver.`, `UART_NUM_${n} tells with an event that the letters came: give uart_driver_install(…) a queue for events.`);
    p.seek = { letter: letter & 255, count, rest: after };
    return OK;
  },
  'esp_err_t uart_disable_pattern_det_intr(int port)': (m: Machine, n: number) => {
    const p = portOf(m, n);
    if (!p) return FAIL;
    p.seek = undefined;
    return OK;
  },
  'esp_err_t uart_pattern_queue_reset(int port, int places)': (m: Machine, n: number, places: number) => {
    const p = portOf(m, n);
    if (!p) return FAIL;
    if (!p.line) return STATE;
    [p.found, p.places] = [[], places];
    return OK;
  },
  'int uart_pattern_pop_pos(int port)': (m: Machine, n: number) => portOf(m, n)?.found.shift() ?? -1,
  'int uart_pattern_get_pos(int port)': (m: Machine, n: number) => portOf(m, n)?.found[0] ?? -1,
  'esp_err_t uart_wait_tx_done(int port, TickType_t ticks)': (m: Machine, n: number, ticks: number) => {
    const end = ticksOver(m, ticks);
    lineOf(m, n)?.flush(m);
    return m.time > end ? LATE : OK;
  },
  'esp_err_t uart_wait_tx_idle_polling(int port)': (m: Machine, n: number) => {
    // It only looks at the unit, which works without a driver as well.
    const p = portOf(m, n);
    p?.line?.flush(m);
    return p ? OK : WRONG;
  },
  'esp_err_t uart_set_loop_back(int port, bool on)': (m: Machine, n: number, on: number) => {
    if (on) m.world.note(`uart loop ${n}`, 'Çipin içinden TX ile RX birleşmez burada. Aynı sonuç için TX pininden RX pinine bir kablo çek.', 'TX and RX are not joined inside of the chip here. Run a wire from the TX pin to the RX pin for the same.');
    return portOf(m, n) ? OK : WRONG;
  },
  ...Object.fromEntries(
    Object.entries<(p: Port) => number>({ 'parity(int port, uart_parity_t': (p) => ({ N: 0, E: 2, O: 3 })[p.format.check as 'N'], 'word_length(int port, uart_word_length_t': (p) => p.format.data - 5, 'stop_bits(int port, uart_stop_bits_t': (p) => (p.format.stop === 2 ? 3 : 1), 'hw_flow_ctrl(int port, uart_hw_flowcontrol_t': (p) => p.flow }).map(
      ([text, get]) => [`esp_err_t uart_get_${text}* to)`, (m: Machine, n: number, to: unknown) => {
        const p = portOf(m, n);
        if (!p || !(to instanceof Ref)) return WRONG;
        to.at[to.i] = get(p);
        return OK;
      }],
    ),
  ),
  'esp_err_t uart_set_hw_flow_ctrl(int port, uart_hw_flowcontrol_t how, uint8_t count)': set((p, v) => (p.flow = v)),
  'esp_err_t uart_set_baudrate(int port, uint32_t baud)': set((p, v) => (p.baud = v)),
  'esp_err_t uart_get_baudrate(int port, uint32_t* to)': (m: Machine, n: number, to: Ref) => {
    to.at[to.i] = portOf(m, n)?.baud ?? 0;
    return OK;
  },
  'esp_err_t uart_set_wakeup_threshold(int port, int changes)': (m: Machine, n: number, changes: number) => {
    const p = portOf(m, n);
    if (!p || changes < 3 || changes > 0x3ff) return WRONG;
    p.wakes = changes;
    return OK;
  },
  'esp_err_t uart_get_wakeup_threshold(int port, int* to)': (m: Machine, n: number, to: Ref) => {
    const p = portOf(m, n);
    if (!p) return WRONG;
    to.at[to.i] = p.wakes;
    return OK;
  },
  'esp_err_t uart_set_parity(int port, int check)': set((p, v) => (p.format = new Format(p.format.data, CHECKS[v], p.format.stop))),
  'esp_err_t uart_set_stop_bits(int port, int stop)': set((p, v) => (p.format = new Format(p.format.data, p.format.check, v === 3 ? 2 : 1))),
  'esp_err_t uart_set_word_length(int port, int data)': set((p, v) => (p.format = new Format(5 + v, p.format.check, p.format.stop))),
  'esp_err_t uart_set_rx_timeout(int port, uint8_t letters)': (m: Machine, n: number, letters: number) => {
    const p = portOf(m, n);
    if (!p || letters > 126) return WRONG;
    p.quiet = letters;
    return OK;
  },
  'esp_err_t uart_set_rx_full_threshold(int port, int count)': (m: Machine, n: number, count: number) => {
    const p = portOf(m, n);
    if (!p || count <= 0 || count >= (m.world.chip.model === 'esp32' ? 127 : 1023)) return WRONG;
    p.full = count;
    return OK;
  },
  ...Object.fromEntries(['uart_set_mode(int port, int mode)', 'uart_set_tx_empty_threshold(int port, int count)', 'uart_enable_rx_intr(int port)', 'uart_disable_rx_intr(int port)', 'uart_disable_tx_intr(int port)', 'uart_enable_tx_intr(int port, int on, int count)', 'uart_set_tx_idle_num(int port, uint16_t count)', 'uart_clear_intr_status(int port, uint32_t which)'].map((text) => [`esp_err_t ${text}`, () => OK])),
};

export const UART: Library = {
  functions: FUNCTIONS,
  constants: {
    ...Object.fromEntries([0, 1, 2].map((n) => [`UART_NUM_${n}`, n])), UART_NUM_MAX: 3, UART_PIN_NO_CHANGE: -1,
    ...Object.fromEntries([5, 6, 7, 8].map((n, i) => [`UART_DATA_${n}_BITS`, i])),
    UART_PARITY_DISABLE: 0, UART_PARITY_EVEN: 2, UART_PARITY_ODD: 3,
    UART_STOP_BITS_1: 1, UART_STOP_BITS_1_5: 2, UART_STOP_BITS_2: 3,
    UART_HW_FLOWCTRL_DISABLE: 0, UART_HW_FLOWCTRL_RTS: 1, UART_HW_FLOWCTRL_CTS: 2, UART_HW_FLOWCTRL_CTS_RTS: 3,
    UART_SCLK_DEFAULT: 4, UART_SCLK_APB: 4, UART_SCLK_XTAL: 10, UART_SCLK_REF_TICK: 10, UART_SCLK_RTC: 8,
    UART_MODE_UART: 0, UART_MODE_RS485_HALF_DUPLEX: 1, UART_MODE_IRDA: 2,
    ...Object.fromEntries(['DATA', 'BREAK', 'BUFFER_FULL', 'FIFO_OVF', 'FRAME_ERR', 'PARITY_ERR', 'DATA_BREAK', 'PATTERN_DET'].map((name, i) => [`UART_${name}`, i])),
    UART_FIFO_LEN: 128, UART_HW_FIFO_LEN_0: 128, SOC_UART_FIFO_LEN: 128,
  },
  code: `typedef int uart_port_t; typedef int uart_word_length_t; typedef int uart_parity_t; typedef int uart_stop_bits_t; typedef int uart_hw_flowcontrol_t; typedef int uart_sclk_t; typedef int uart_mode_t; typedef int uart_event_type_t;
struct uart_config_flags_ { uint32_t allow_pd; uint32_t backup_before_sleep; };
struct uart_config_t { int baud_rate; uart_word_length_t data_bits; uart_parity_t parity; uart_stop_bits_t stop_bits; uart_hw_flowcontrol_t flow_ctrl; uint8_t rx_flow_ctrl_thresh; uart_sclk_t source_clk; uart_config_flags_ flags; };
struct uart_event_t { uart_event_type_t type; size_t size; bool timeout_flag; };
`,
  needs: ['esp_err.h'],
};
