import { SerialLine, takes } from '../core.ts';
import { bytesAt, putAt } from '../libraries/store-bytes.ts';
import { background, forget } from '../libraries/tools-help.ts';
import type { Functions, Library } from '../library.ts';
import { Ref, type Machine } from '../machine.ts';
import { crew, enqueue, newQueue, ticksOver } from '../tasks.ts';
import type { Type } from '../types.ts';
import { Format } from '../uart.ts';
import { ERRORS } from './mode.ts';

/** driver/uart.h: serial lines as ESP-IDF has them. */

const { ESP_OK: OK, ESP_FAIL: FAIL, ESP_ERR_INVALID_ARG: WRONG, ESP_ERR_TIMEOUT: LATE } = ERRORS;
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
function portOf(m: Machine, n: number): Port | undefined {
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

/** Puts an event into the queue of the program when bytes came. */
function attend(m: Machine, p: Port): void {
  forget(m, p.watch);
  let [had, fresh, since] = [0, 0, 0];
  p.watch = background(m, () => {
    const n = p.line?.inbox(m).length ?? 0;
    if (n > had) [fresh, since] = [fresh + n - had, m.time];
    had = n;
    const quiet = m.time - since >= (QUIET * p.format.bits * 1e6) / p.baud;
    if (!fresh || (!quiet && fresh < FULL)) return;
    if (!enqueue(m, p.queue, [0, fresh, Number(quiet)])) m.world.note(`uart queue ${p.n}`, `UART_NUM_${p.n} olay kuyruğu doldu ve bir olay kayboldu: olayları okuyan görev yetişemiyor.`, `The event queue of UART_NUM_${p.n} was full and lost an event: the task that reads the events is too slow.`);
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
    const [baud, data, check, stop] = config.at[config.i] as [number, number, number, number];
    return set((p) => {
      p.baud = baud;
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
  'esp_err_t uart_driver_install(int port, int room, int out, int events, QueueHandle_t* queue, int flags)': (m: Machine, n: number, room: number, _out: number, events: number, queue: unknown) => {
    const p = portOf(m, n);
    if (!p) return WRONG;
    if (p.line) return FAIL;
    if (room <= 128) return m.world.note('uart room', 'uart_driver_install: okuma tamponu 128 bayttan büyük olmalı.', 'uart_driver_install: the buffer for reading has to be larger than 128 bytes.'), FAIL;
    p.line = new SerialLine(n);
    p.line.most = room;
    p.open(m);
    if (events && queue instanceof Ref) {
      queue.at[queue.i] = p.queue = newQueue(events, 12);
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
    return OK;
  },
  'bool uart_is_driver_installed(int port)': (m: Machine, n: number) => Number(!!portOf(m, n)?.line),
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
      const box = line.inbox(m);
      if (box.length < count && m.time < end) return undefined;
      const bytes = box.splice(0, count);
      if (bytes.length) putAt(m, to, t, bytes);
      return bytes.length;
    };
    const now = ticks ? test() : Math.min(count, line.inbox(m).length);
    if (!ticks) {
      const bytes = line.inbox(m).splice(0, count);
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
  'esp_err_t uart_flush(int port)': (m: Machine, n: number) => (lineOf(m, n)?.inbox(m).splice(0), OK),
  'esp_err_t uart_flush_input(int port)': (m: Machine, n: number) => (lineOf(m, n)?.inbox(m).splice(0), OK),
  'esp_err_t uart_wait_tx_done(int port, TickType_t ticks)': (m: Machine, n: number, ticks: number) => {
    const end = ticksOver(m, ticks);
    lineOf(m, n)?.flush(m);
    return m.time > end ? LATE : OK;
  },
  'esp_err_t uart_set_baudrate(int port, uint32_t baud)': set((p, v) => (p.baud = v)),
  'esp_err_t uart_get_baudrate(int port, uint32_t* to)': (m: Machine, n: number, to: Ref) => {
    to.at[to.i] = portOf(m, n)?.baud ?? 0;
    return OK;
  },
  'esp_err_t uart_set_parity(int port, int check)': set((p, v) => (p.format = new Format(p.format.data, CHECKS[v], p.format.stop))),
  'esp_err_t uart_set_stop_bits(int port, int stop)': set((p, v) => (p.format = new Format(p.format.data, p.format.check, v === 3 ? 2 : 1))),
  'esp_err_t uart_set_word_length(int port, int data)': set((p, v) => (p.format = new Format(5 + v, p.format.check, p.format.stop))),
  ...Object.fromEntries(['uart_set_mode(int port, int mode)', 'uart_set_rx_timeout(int port, uint8_t time)', 'uart_set_rx_full_threshold(int port, int count)', 'uart_set_hw_flow_ctrl(int port, int how, uint8_t count)', 'uart_set_tx_empty_threshold(int port, int count)', 'uart_enable_rx_intr(int port)', 'uart_disable_rx_intr(int port)'].map((text) => [`esp_err_t ${text}`, () => OK])),
};

export const UART: Library = {
  functions: FUNCTIONS,
  constants: {
    ...Object.fromEntries([0, 1, 2].map((n) => [`UART_NUM_${n}`, n])), UART_NUM_MAX: 3, UART_PIN_NO_CHANGE: -1,
    ...Object.fromEntries([5, 6, 7, 8].map((n, i) => [`UART_DATA_${n}_BITS`, i])),
    UART_PARITY_DISABLE: 0, UART_PARITY_EVEN: 2, UART_PARITY_ODD: 3,
    UART_STOP_BITS_1: 1, UART_STOP_BITS_1_5: 2, UART_STOP_BITS_2: 3,
    UART_HW_FLOWCTRL_DISABLE: 0, UART_HW_FLOWCTRL_RTS: 1, UART_HW_FLOWCTRL_CTS: 2, UART_HW_FLOWCTRL_CTS_RTS: 3,
    UART_SCLK_DEFAULT: 4, UART_SCLK_APB: 4, UART_SCLK_XTAL: 10, UART_SCLK_RTC: 8,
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
