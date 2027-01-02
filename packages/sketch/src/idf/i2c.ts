import { bytesAt, putAt } from '../libraries/store-bytes.ts';
import { patient, TwoWire } from '../libraries/wire.ts';
import type { Functions, Library } from '../library.ts';
import { Ref, type Machine } from '../machine.ts';
import type { Type } from '../types.ts';
import { ERRORS } from './mode.ts';

/** I2C as ESP-IDF has it: driver/i2c_master.h with a bus and its devices, and the older driver/i2c.h with a port and lists of steps. */

const { ESP_OK: OK, ESP_FAIL: FAIL, ESP_ERR_INVALID_ARG: WRONG, ESP_ERR_INVALID_STATE: STATE, ESP_ERR_NOT_FOUND: MISSING, ESP_ERR_TIMEOUT: LATE } = ERRORS;

/** Lines of the chip for I2C. */
const count = (m: Machine): number => (/^esp32$|s2|s3|h2|p4/.test(m.world.chip.model) ? 2 : 1);
/** The lines that are open, by number. */
const open = new WeakMap<Machine, Map<number, TwoWire>>();
const linesOf = (m: Machine): Map<number, TwoWire> => {
  let all = open.get(m);
  if (!all) open.set(m, (all = new Map()));
  return all;
};
function begin(m: Machine, n: number, sda: number, scl: number, hertz?: number): TwoWire {
  const wire = new TwoWire(n, [sda, scl]);
  wire.begin(m, sda, scl);
  if (hertz) wire.of(m).hertz = hertz;
  linesOf(m).set(n, wire);
  return wire;
}

/** One message, and how it went. `no`: what a refusal is called here. */
function write(m: Machine, wire: TwoWire, address: number, bytes: readonly number[], no: number): number {
  const said = wire.send(m, address, bytes);
  const code = (answer: number | undefined): number => (answer === undefined ? LATE : answer ? no : OK);
  return patient(m, wire, (given) => code(given?.[0])) ?? code(said);
}
function read(m: Machine, wire: TwoWire, address: number, size: number, no: number, take: (bytes: number[]) => void): number {
  const bytes = wire.ask(m, address, size);
  const got = (all: number[] | undefined): number => {
    if (!all) return LATE;
    const came = all.length > 0;
    if (came) take(all);
    return came || !size ? OK : no;
  };
  return patient(m, wire, got) ?? got(bytes);
}

// ---- driver/i2c_master.h

export class Device {
  readonly wire: TwoWire;
  address: number;
  readonly hertz: number;
  constructor(wire: TwoWire, address: number, hertz: number) {
    [this.wire, this.address, this.hertz] = [wire, address, hertz];
  }
}
const handle = (thing: object): Ref => new Ref([[thing]], 0);
const behind = (h: unknown): unknown => (h instanceof Ref ? (h.at[h.i] as unknown[])[0] : undefined);
const busOf = (m: Machine, h: unknown): TwoWire => {
  const b = behind(h);
  return b instanceof TwoWire ? b : m.stop('I2C hattı daha yok: önce i2c_new_master_bus(…) yazılmalı.', 'The I2C bus is not there yet: i2c_new_master_bus(…) has to come first.');
};
const deviceOf = (m: Machine, h: unknown): Device => {
  const d = behind(h);
  if (!(d instanceof Device)) return m.stop('I2C cihazı daha yok: önce i2c_master_bus_add_device(…) yazılmalı.', 'The I2C device is not there yet: i2c_master_bus_add_device(…) has to come first.');
  d.wire.of(m).hertz = d.hertz;
  return d;
};
/** The address in a program is often the one with the bit for reading, from an old data sheet. */
const wide = (m: Machine, address: number): void => {
  if (address > 127 && address < 256) m.world.note(`i2c wide ${address}`, `0x${address.toString(16)} 8 bitlik bir adres. ESP-IDF 7 bitlik olanı ister: 0x${(address >> 1).toString(16)} yaz.`, `0x${address.toString(16)} is an address with 8 bits. ESP-IDF wants the one with 7 bits: write 0x${(address >> 1).toString(16)}.`);
};

// For displays, which stand on this driver

/** A device on an open bus: one of i2c_master.h, or the number of an old one. */
export const i2cDevice = (m: Machine, bus: unknown, address: number, hertz: number): Device | undefined => {
  const wire = typeof bus === 'number' ? portOf(m, bus) : busOf(m, bus);
  wide(m, address);
  return wire && new Device(wire, address, hertz || wire.of(m).hertz);
};
export function i2cSend(m: Machine, d: Device, bytes: readonly number[]): number {
  d.wire.of(m).hertz = d.hertz;
  const answer = d.wire.send(m, d.address, bytes);
  return answer === undefined ? LATE : answer ? STATE : OK;
}
export const i2cAsk = (m: Machine, d: Device, count: number): number[] => d.wire.ask(m, d.address, count) ?? [];

const MASTER: Functions = {
  'esp_err_t i2c_new_master_bus(const i2c_master_bus_config_t* config, i2c_master_bus_handle_t* to)': (m: Machine, config: Ref, to: Ref) => {
    const [port, sda, scl] = config.at[config.i] as [number, number, number];
    const all = linesOf(m);
    const n = port < 0 ? [0, 1].find((k) => k < count(m) && !all.has(k)) : port;
    if (n === undefined) return MISSING;
    if (n >= count(m)) return WRONG;
    if (all.has(n)) return m.world.note(`i2c taken ${n}`, `${n} numaralı I2C hattı zaten açık. Bir hat bir kez kurulur, her parça i2c_master_bus_add_device ile eklenir.`, `I2C line ${n} is open already. A bus is set up once, and each part is added with i2c_master_bus_add_device.`), STATE;
    if (sda === scl) return WRONG;
    to.at[to.i] = handle(begin(m, n, sda, scl));
    return OK;
  },
  'esp_err_t i2c_del_master_bus(i2c_master_bus_handle_t bus)': (m: Machine, h: unknown) => {
    const wire = busOf(m, h);
    wire.end(m);
    linesOf(m).delete(wire.number);
    return OK;
  },
  'esp_err_t i2c_master_bus_add_device(i2c_master_bus_handle_t bus, const i2c_device_config_t* config, i2c_master_dev_handle_t* to)': (m: Machine, h: unknown, config: Ref, to: Ref) => {
    const wire = busOf(m, h);
    const [, address, hertz] = config.at[config.i] as [number, number, number];
    wide(m, address);
    if (!hertz) return m.world.note('i2c speed', 'i2c_device_config_t içinde scl_speed_hz yok: 100000 yaz.', 'There is no scl_speed_hz in i2c_device_config_t: write 100000.'), WRONG;
    to.at[to.i] = handle(new Device(wire, address, hertz));
    return OK;
  },
  'esp_err_t i2c_master_bus_rm_device(i2c_master_dev_handle_t device)': (m: Machine, h: unknown) => (deviceOf(m, h), OK),
  'esp_err_t i2c_master_transmit(i2c_master_dev_handle_t device, any from, size_t count, int ms)': (m: Machine, h: unknown, from: unknown, t: Type, size: number) => {
    const d = deviceOf(m, h);
    return write(m, d.wire, d.address, bytesAt(m, from, t, size), STATE);
  },
  'esp_err_t i2c_master_receive(i2c_master_dev_handle_t device, any to, size_t count, int ms)': (m: Machine, h: unknown, to: unknown, t: Type, size: number) => {
    const d = deviceOf(m, h);
    return read(m, d.wire, d.address, size, STATE, (bytes) => putAt(m, to, t, bytes));
  },
  'esp_err_t i2c_master_transmit_receive(i2c_master_dev_handle_t device, any from, size_t count, any to, size_t size, int ms)': (m: Machine, h: unknown, from: unknown, t: Type, size: number, to: unknown, u: Type, want: number) => {
    const d = deviceOf(m, h);
    return write(m, d.wire, d.address, bytesAt(m, from, t, size), STATE) || read(m, d.wire, d.address, want, STATE, (bytes) => putAt(m, to, u, bytes));
  },
  'esp_err_t i2c_master_probe(i2c_master_bus_handle_t bus, uint16_t address, int ms)': (m: Machine, h: unknown, address: number) => write(m, busOf(m, h), address, [], MISSING),
  'esp_err_t i2c_master_bus_reset(i2c_master_bus_handle_t bus)': (m: Machine, h: unknown) => (busOf(m, h), OK),
  'esp_err_t i2c_master_bus_wait_all_done(i2c_master_bus_handle_t bus, int ms)': (m: Machine, h: unknown) => (busOf(m, h), OK),
  'esp_err_t i2c_master_device_change_address(i2c_master_dev_handle_t device, uint16_t address, int ms)': (m: Machine, h: unknown, address: number) => ((deviceOf(m, h).address = address), OK),
};

export const I2C_MASTER: Library = {
  functions: MASTER,
  constants: { I2C_NUM_0: 0, I2C_NUM_1: 1, I2C_NUM_MAX: 2, I2C_CLK_SRC_DEFAULT: 4, I2C_CLK_SRC_XTAL: 10, I2C_CLK_SRC_RC_FAST: 8, I2C_ADDR_BIT_LEN_7: 0, I2C_ADDR_BIT_LEN_10: 1, I2C_ADDR_BIT_7: 0, I2C_ADDR_BIT_10: 1, I2C_DEVICE_ADDRESS_NOT_USED: 65535 },
  code: `typedef int i2c_port_num_t; typedef int i2c_port_t; typedef int i2c_clock_source_t; typedef int i2c_addr_bit_len_t; typedef int i2c_addr_bit_t;
struct i2c_master_bus_t { int id; }; typedef i2c_master_bus_t *i2c_master_bus_handle_t; struct i2c_master_dev_t { int id; }; typedef i2c_master_dev_t *i2c_master_dev_handle_t;
struct i2c_bus_flags_ { uint32_t enable_internal_pullup; uint32_t allow_pd; }; struct i2c_dev_flags_ { uint32_t disable_ack_check; };
struct i2c_master_bus_config_t { i2c_port_num_t i2c_port; gpio_num_t sda_io_num; gpio_num_t scl_io_num; i2c_clock_source_t clk_source; uint8_t glitch_ignore_cnt; int intr_priority; size_t trans_queue_depth; i2c_bus_flags_ flags; };
struct i2c_device_config_t { i2c_addr_bit_len_t dev_addr_length; uint16_t device_address; uint32_t scl_speed_hz; uint32_t scl_wait_us; i2c_dev_flags_ flags; };`,
  needs: ['esp_err.h', 'driver/gpio.h'],
};

// ---- driver/i2c.h, from before ESP-IDF 5.2

interface Settings {
  sda: number;
  scl: number;
  hertz: number;
}
const settings = new WeakMap<Machine, Map<number, Settings>>();
/** One step of a list: start, bytes to write, places to read into, stop. */
type Step = 'start' | 'stop' | { out: number[] } | { to: unknown; type: Type; size: number };
class Steps {
  list: Step[] = [];
}
const stepsOf = (m: Machine, h: unknown): Steps => {
  const s = behind(h);
  return s instanceof Steps ? s : m.stop('Adım listesi daha yok: önce i2c_cmd_link_create() yazılmalı.', 'The list of steps is not there yet: i2c_cmd_link_create() has to come first.');
};
const portOf = (m: Machine, n: number): TwoWire | undefined => {
  const wire = linesOf(m).get(n);
  if (!wire) m.world.note(`i2c install ${n}`, `${n} numaralı I2C hattı kurulmadı: i2c_param_config(…) ve i2c_driver_install(…) yaz.`, `I2C line ${n} is not set up: write i2c_param_config(…) and i2c_driver_install(…).`);
  return wire;
};
const add = (m: Machine, h: unknown, step: Step): number => (stepsOf(m, h).list.push(step), OK);

const PORTS: Functions = {
  'esp_err_t i2c_param_config(int port, const i2c_config_t* config)': (m: Machine, n: number, config: Ref) => {
    const [mode, sda, scl, , , master] = config.at[config.i] as [number, number, number, number, number, [number]];
    if (n >= count(m)) return WRONG;
    if (!mode) return m.stop('Burada ESP32 I2C hattında yalnız çağıran kart olabilir (I2C_MODE_MASTER).', 'Here an ESP32 can only be the one that calls on the I2C bus (I2C_MODE_MASTER).');
    if (!settings.has(m)) settings.set(m, new Map());
    settings.get(m)!.set(n, { sda, scl, hertz: master[0] || 100_000 });
    return OK;
  },
  'esp_err_t i2c_driver_install(int port, int mode, size_t in, size_t out, int flags)': (m: Machine, n: number) => {
    const s = settings.get(m)?.get(n);
    if (!s) return portOf(m, n), WRONG;
    if (linesOf(m).has(n)) return FAIL;
    begin(m, n, s.sda, s.scl, s.hertz);
    return OK;
  },
  'esp_err_t i2c_driver_delete(int port)': (m: Machine, n: number) => {
    linesOf(m).get(n)?.end(m);
    return linesOf(m).delete(n) ? OK : WRONG;
  },
  'esp_err_t i2c_master_write_to_device(int port, uint8_t address, any from, size_t count, TickType_t ticks)': (m: Machine, n: number, address: number, from: unknown, t: Type, size: number) => {
    const wire = portOf(m, n);
    return wire ? write(m, wire, address, bytesAt(m, from, t, size), FAIL) : STATE;
  },
  'esp_err_t i2c_master_read_from_device(int port, uint8_t address, any to, size_t count, TickType_t ticks)': (m: Machine, n: number, address: number, to: unknown, t: Type, size: number) => {
    const wire = portOf(m, n);
    return wire ? read(m, wire, address, size, FAIL, (bytes) => putAt(m, to, t, bytes)) : STATE;
  },
  'esp_err_t i2c_master_write_read_device(int port, uint8_t address, any from, size_t count, any to, size_t size, TickType_t ticks)': (m: Machine, n: number, address: number, from: unknown, t: Type, size: number, to: unknown, u: Type, want: number) => {
    const wire = portOf(m, n);
    if (!wire) return STATE;
    return write(m, wire, address, bytesAt(m, from, t, size), FAIL) || read(m, wire, address, want, FAIL, (bytes) => putAt(m, to, u, bytes));
  },
  'i2c_cmd_handle_t i2c_cmd_link_create()': () => handle(new Steps()),
  'void i2c_cmd_link_delete(i2c_cmd_handle_t steps)': () => 0,
  'esp_err_t i2c_master_start(i2c_cmd_handle_t steps)': (m: Machine, h: unknown) => add(m, h, 'start'),
  'esp_err_t i2c_master_stop(i2c_cmd_handle_t steps)': (m: Machine, h: unknown) => add(m, h, 'stop'),
  'esp_err_t i2c_master_write_byte(i2c_cmd_handle_t steps, uint8_t byte, bool ack)': (m: Machine, h: unknown, byte: number) => add(m, h, { out: [byte] }),
  'esp_err_t i2c_master_write(i2c_cmd_handle_t steps, any from, size_t count, bool ack)': (m: Machine, h: unknown, from: unknown, t: Type, size: number) => add(m, h, { out: bytesAt(m, from, t, size) }),
  'esp_err_t i2c_master_read_byte(i2c_cmd_handle_t steps, any to, int ack)': (m: Machine, h: unknown, to: unknown, type: Type) => add(m, h, { to, type, size: 1 }),
  'esp_err_t i2c_master_read(i2c_cmd_handle_t steps, any to, size_t count, int ack)': (m: Machine, h: unknown, to: unknown, type: Type, size: number) => add(m, h, { to, type, size }),
  'esp_err_t i2c_master_cmd_begin(int port, i2c_cmd_handle_t steps, TickType_t ticks)': (m: Machine, n: number, h: unknown) => {
    const wire = portOf(m, n);
    if (!wire) return STATE;
    const { list } = stepsOf(m, h);
    if (list.at(-1) !== 'stop') m.world.note('i2c stop', 'Adım listesi i2c_master_stop(…) ile bitmiyor: hat meşgul kalır.', 'The list of steps does not end with i2c_master_stop(…), so the bus stays busy.');
    for (let i = 0; i < list.length; ) {
      if (typeof list[i] === 'string') {
        i++;
        continue;
      }
      const turn: Exclude<Step, string>[] = [];
      while (typeof list[i] === 'object') turn.push(list[i++] as Exclude<Step, string>);
      const out = turn.flatMap((s) => ('out' in s ? s.out : []));
      const into = turn.flatMap((s) => ('to' in s ? [s] : []));
      const [first = 0, ...rest] = out;
      let code: number;
      if (!(first & 1)) code = write(m, wire, first >> 1, rest, FAIL);
      else {
        code = read(m, wire, first >> 1, into.reduce((sum, s) => sum + s.size, 0), FAIL, (bytes) => {
          for (const s of into) putAt(m, s.to, s.type, bytes.splice(0, s.size));
        });
      }
      if (code) return code;
    }
    return OK;
  },
  'esp_err_t i2c_set_timeout(int port, int time)': () => OK,
  'esp_err_t i2c_reset_tx_fifo(int port)': () => OK,
  'esp_err_t i2c_reset_rx_fifo(int port)': () => OK,
};

export const I2C_OLD: Library = {
  functions: PORTS,
  constants: { I2C_MODE_SLAVE: 0, I2C_MODE_MASTER: 1, I2C_MASTER_WRITE: 0, I2C_MASTER_READ: 1, I2C_MASTER_ACK: 0, I2C_MASTER_NACK: 1, I2C_MASTER_LAST_NACK: 2, I2C_SCLK_SRC_FLAG_FOR_NOMAL: 0 },
  code: `typedef int i2c_mode_t; typedef int i2c_ack_type_t; typedef int i2c_rw_t; struct i2c_cmd_desc_t { int id; }; typedef i2c_cmd_desc_t *i2c_cmd_handle_t;
struct i2c_config_master_ { uint32_t clk_speed; };
struct i2c_config_t { i2c_mode_t mode; int sda_io_num; int scl_io_num; bool sda_pullup_en; bool scl_pullup_en; i2c_config_master_ master; uint32_t clk_flags; };`,
  needs: ['driver/i2c_master.h'],
};
