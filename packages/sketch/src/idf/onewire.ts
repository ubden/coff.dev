import { after, listed, memory } from '../core.ts';
import { dallas } from '../devices/climate-onewire.ts';
import { exactly, long } from '../exact.ts';
import type { Functions, Library } from '../library.ts';
import { OneWire } from '../libraries/climate-onewire.ts';
import { Ref, type Machine } from '../machine.ts';
import { ticksOver } from '../tasks.ts';
import { ERRORS, fields, givesOut, handle, held, log, refuse } from './help.ts';
import { appOf } from './mode.ts';

/** onewire_bus and ds18b20, two components from the registry of Espressif: a wire that several sensors share, and the thermometer on it. */

const { ESP_OK: OK, ESP_ERR_INVALID_ARG: WRONG, ESP_ERR_INVALID_STATE: STATE, ESP_ERR_NOT_FOUND: NONE, ESP_ERR_NOT_SUPPORTED: OTHER, ESP_ERR_TIMEOUT: LATE, ESP_ERR_INVALID_CRC: BROKEN } = ERRORS;
/** A signal that nobody hears is waited for this long, in milliseconds. */
const PATIENCE = 1000;

class Bus {
  readonly wire: OneWire;
  /** So many bytes fit into one answer. */
  readonly most: number;
  constructor(wire: OneWire, most: number) {
    [this.wire, this.most] = [wire, most];
  }
}
class Search {
  readonly bus: Bus;
  over = false;
  constructor(bus: Bus) {
    this.bus = bus;
  }
}
class Sensor {
  readonly bus: Bus;
  /** Its number, or nothing when it is alone on the wire. */
  readonly number: readonly number[] | undefined;
  /** 0 to 3 for 9 to 12 bits. */
  fine = 3;
  constructor(bus: Bus, number: readonly number[] | undefined) {
    [this.bus, this.number] = [bus, number];
  }
}

/** Lets the time of `ms` go by for the task and gives the value after it. */
const later = (m: Machine, ms: number, value: () => number): number => after(m, ticksOver(m, Math.ceil((ms * (appOf(m)?.hertz ?? 1000)) / 1000)) - m.time, value);
/** The wire never went up: the chip waits for a change that does not come. */
const mute = (m: Machine, last: () => number): number => later(m, PATIENCE, () => (log(m, 1, '1-wire.rmt', 'onewire_bus_rmt_reset(416): 1-wire reset pulse receive timeout'), last()));
/** The signal in front of everything. Goes on with `next` when somebody answers, else with `not`. */
function reset(m: Machine, bus: Bus, next: () => number, not: (code: number) => number = (code) => code): number {
  if (bus.wire.reset(m)) return next();
  return bus.wire.held(m) ? not(NONE) : mute(m, () => not(LATE));
}
/** The 8 bytes of a sensor as one number. The first one is the lowest. */
const address = (bytes: readonly number[]): number => long(bytes.reduceRight((sum, b) => (sum << 8n) | BigInt(b), 0n));

const TAG = '1-wire';
const empty = (m: Machine, where: string, tag = TAG): number => refuse(m, tag, where, 'invalid argument', WRONG);
const busOf = (m: Machine, h: unknown): Bus => held(m, h, Bus, 'onewire_new_bus_rmt');
const onBus = (name: string, line: number, what: (m: Machine, bus: Bus, ...more: never[]) => number) => (m: Machine, h: unknown, ...more: never[]): number => (!h || more.includes(0 as never) ? empty(m, `${name}(${line})`) : what(m, busOf(m, h), ...more));
/** A bit is a number, so a 0 is allowed there. */
const bit = (m: Machine, h: unknown, value: number): number => (h ? (busOf(m, h).wire.writeBit(m, value ? 1 : 0), OK) : empty(m, 'onewire_bus_write_bit(33)'));
const give = (to: Ref, bytes: readonly number[]): number => (bytes.forEach((b, i) => (to.at[to.i + i] = b)), OK);

const make = (m: Machine, config: unknown, more: unknown, to: unknown): number => {
  const name = 'onewire_new_bus_rmt';
  if (!config || !more || !(to instanceof Ref)) return empty(m, `${name}(250)`, '1-wire.rmt');
  const [pin, flags] = fields(config) as unknown as [number, number[]];
  const [most] = fields(more) as [number];
  if (!givesOut(m, pin)) return refuse(m, '1-wire.rmt', `${name}(251)`, 'invalid GPIO number', WRONG);
  if (!(most > 0)) return refuse(m, '1-wire.rmt', `${name}(252)`, 'invalid max_rx_bytes', WRONG, 'max_rx_bytes 0 olamaz. DS18B20 için 10 yaz.', 'max_rx_bytes cannot be 0. Write 10 for a DS18B20.');
  memory(m).mode.set(pin, flags[0] ? 'up' : 'in');
  to.at[to.i] = handle(new Bus(new OneWire(pin, flags[0] ? 'up' : 'in'), most));
  return OK;
};

export const ONEWIRE: Library = {
  functions: {
    'esp_err_t onewire_new_bus_rmt(const onewire_bus_config_t* config, const onewire_bus_rmt_config_t* more, onewire_bus_handle_t* to)': make,
    'esp_err_t onewire_new_bus_uart(const onewire_bus_config_t* config, const onewire_bus_uart_config_t* more, onewire_bus_handle_t* to)': (m: Machine) =>
      m.stop('UART üzerinden 1-Wire hattı burada yok. Aynı hattı onewire_new_bus_rmt(…) ile kur: öteki satırlar değişmez.', 'A 1-Wire line over a UART is not here. Make the same line with onewire_new_bus_rmt(…): the other lines stay as they are.'),
    'esp_err_t onewire_bus_reset(onewire_bus_handle_t bus)': onBus('onewire_bus_reset', 15, (m, bus) => reset(m, bus, () => OK)),
    'esp_err_t onewire_bus_write_bytes(onewire_bus_handle_t bus, const uint8_t* bytes, uint8_t count)': onBus('onewire_bus_write_bytes', 21, (m, bus, bytes: Ref, count: number) => (bus.wire.write(m, ...listed(bytes, count)), OK)),
    'esp_err_t onewire_bus_read_bytes(onewire_bus_handle_t bus, uint8_t* to, size_t count)': onBus('onewire_bus_read_bytes', 27, (m, bus, to: Ref, count: number) =>
      count > bus.most
        ? refuse(m, '1-wire.rmt', 'onewire_bus_rmt_read_bytes(450)', 'rx_buf_size too large for buffer to hold', WRONG, `Bu hat bir seferde ${bus.most} bayt okuyabilir: max_rx_bytes alanında yazan sayı bu.`, `This line can read ${bus.most} bytes at once: that is the number in the field max_rx_bytes.`)
        : give(to, bus.wire.read(m, count)),
    ),
    'esp_err_t onewire_bus_write_bit(onewire_bus_handle_t bus, uint8_t bit)': bit,
    'esp_err_t onewire_bus_read_bit(onewire_bus_handle_t bus, uint8_t* to)': onBus('onewire_bus_read_bit', 39, (m, bus, to: Ref) => give(to, [bus.wire.readBit(m)])),
    'esp_err_t onewire_bus_del(onewire_bus_handle_t bus)': onBus('onewire_bus_del', 45, (m, bus) => (memory(m).mode.set(bus.wire.pin, 'in'), OK)),
    'esp_err_t onewire_new_device_iter(onewire_bus_handle_t bus, onewire_device_iter_handle_t* to)': (m: Machine, h: unknown, to: unknown) => {
      if (!h || !(to instanceof Ref)) return empty(m, 'onewire_new_device_iter(26)', '1-wire.device');
      const bus = busOf(m, h);
      bus.wire.restart(m);
      to.at[to.i] = handle(new Search(bus));
      return OK;
    },
    'esp_err_t onewire_del_device_iter(onewire_device_iter_handle_t iter)': (m: Machine, h: unknown) => (h ? OK : empty(m, 'onewire_del_device_iter(39)', '1-wire.device')),
    'esp_err_t onewire_device_iter_get_next(onewire_device_iter_handle_t iter, onewire_device_t* to)': (m: Machine, h: unknown, to: unknown) => {
      if (!h || !(to instanceof Ref)) return empty(m, 'onewire_device_iter_get_next(49)', '1-wire.device');
      const search = held(m, h, Search, 'onewire_new_device_iter');
      if (search.over) return NONE;
      const { wire } = search.bus;
      const number = wire.search(m);
      if (number) {
        search.over = wire.last(m);
        fields<unknown[]>(to).splice(0, 2, handle(search.bus), address(number));
        return OK;
      }
      if (!wire.held(m)) return mute(m, () => refuse(m, '1-wire.device', 'onewire_device_iter_get_next(61)', 'reset bus failed', LATE));
      log(m, 2, '1-wire.device', 'reset bus failed: no devices found');
      return NONE;
    },
    'uint8_t onewire_crc8(uint8_t begin, const uint8_t* bytes, size_t count)': (_m: Machine, begin: number, bytes: Ref, count: number) => dallas(listed(bytes, count), begin),
  },
  constants: { ONEWIRE_CMD_SEARCH_NORMAL: 0xf0, ONEWIRE_CMD_MATCH_ROM: 0x55, ONEWIRE_CMD_SKIP_ROM: 0xcc, ONEWIRE_CMD_SEARCH_ALARM: 0xec, ONEWIRE_CMD_READ_POWER_SUPPLY: 0xb4 },
  code: `struct onewire_bus_t { int id; }; typedef onewire_bus_t *onewire_bus_handle_t; struct onewire_device_iter_t { int id; }; typedef onewire_device_iter_t *onewire_device_iter_handle_t; typedef uint64_t onewire_device_address_t;
struct onewire_bus_config_flags { uint32_t en_pull_up : 1; }; struct onewire_bus_config_t { int bus_gpio_num; onewire_bus_config_flags flags; };
struct onewire_bus_rmt_config_t { uint32_t max_rx_bytes; }; struct onewire_bus_uart_config_t { int uart_port_num; };
struct onewire_device_t { onewire_bus_handle_t bus; onewire_device_address_t address; };`,
  needs: ['esp_err.h'],
};

const DS = 'ds18b20';
const sensorOf = (m: Machine, h: unknown): Sensor => held(m, h, Sensor, 'ds18b20_new_device_from_enumeration');
/** Chooses the sensor and gives it an order. */
const order = (m: Machine, s: Sensor, what: number): void => {
  if (s.number) s.bus.wire.select(m, s.number);
  else s.bus.wire.skip(m);
  s.bus.wire.write(m, what);
};
const silent = (m: Machine, where: string) => (code: number): number => refuse(m, DS, where, 'reset bus error', code);
/** Milliseconds for one measurement with 9 to 12 bits, as the driver waits. */
const WAITS = [100, 200, 400, 800];
/** Bits that say nothing in a measurement with fewer of them. */
const NOISE = [7, 3, 1, 0];

const CALLS: Functions = {
  'esp_err_t ds18b20_new_device_from_enumeration(onewire_device_t* device, const ds18b20_config_t* config, ds18b20_device_handle_t* to)': (m: Machine, device: unknown, config: unknown, to: unknown) => {
    if (!device || !config || !(to instanceof Ref)) return empty(m, 'ds18b20_new_device_from_enumeration(48)', DS);
    const [bus, place] = fields(device) as unknown as [unknown, number];
    const whole = exactly(place) ?? BigInt(place);
    const number = Array.from({ length: 8 }, (_, i) => Number((whole >> BigInt(8 * i)) & 255n));
    if (number[0] !== 0x28) return OTHER;
    to.at[to.i] = handle(new Sensor(busOf(m, bus), number));
    return OK;
  },
  'esp_err_t ds18b20_new_device_from_bus(onewire_bus_handle_t bus, const ds18b20_config_t* config, ds18b20_device_handle_t* to)': (m: Machine, bus: unknown, config: unknown, to: unknown) => {
    if (!bus || !config || !(to instanceof Ref)) return empty(m, 'ds18b20_new_device_from_bus(69)', DS);
    to.at[to.i] = handle(new Sensor(busOf(m, bus), undefined));
    return OK;
  },
  'esp_err_t ds18b20_del_device(ds18b20_device_handle_t sensor)': (m: Machine, h: unknown) => (h ? OK : empty(m, 'ds18b20_del_device(84)', DS)),
  'esp_err_t ds18b20_set_resolution(ds18b20_device_handle_t sensor, ds18b20_resolution_t bits)': (m: Machine, h: unknown, bits: number) => {
    if (!h) return empty(m, 'ds18b20_set_resolution(110)', DS);
    const s = sensorOf(m, h);
    return reset(m, s.bus, () => (order(m, s, 0x4e), s.bus.wire.write(m, 0, 0, ((bits & 3) << 5) | 0x1f), (s.fine = bits & 3), OK), silent(m, 'ds18b20_set_resolution(112)'));
  },
  'esp_err_t ds18b20_trigger_temperature_conversion(ds18b20_device_handle_t sensor)': (m: Machine, h: unknown) => {
    if (!h) return empty(m, 'ds18b20_trigger_temperature_conversion(133)', DS);
    const s = sensorOf(m, h);
    return reset(m, s.bus, () => (order(m, s, 0x44), later(m, WAITS[s.fine]!, () => OK)), silent(m, 'ds18b20_trigger_temperature_conversion(135)'));
  },
  'esp_err_t ds18b20_trigger_temperature_conversion_for_all(onewire_bus_handle_t bus)': (m: Machine, h: unknown) => {
    if (!h) return empty(m, 'ds18b20_trigger_temperature_conversion_for_all(150)', DS);
    const bus = busOf(m, h);
    return reset(m, bus, () => (bus.wire.write(m, 0xcc, 0x44), later(m, 800, () => OK)), silent(m, 'ds18b20_trigger_temperature_conversion_for_all(153)'));
  },
  'esp_err_t ds18b20_get_temperature(ds18b20_device_handle_t sensor, float* to)': (m: Machine, h: unknown, to: unknown) => {
    if (!h || !(to instanceof Ref)) return empty(m, 'ds18b20_get_temperature(168)', DS);
    const s = sensorOf(m, h);
    return reset(
      m,
      s.bus,
      () => {
        order(m, s, 0xbe);
        if (s.bus.most < 9) {
          refuse(m, '1-wire.rmt', 'onewire_bus_rmt_read_bytes(450)', 'rx_buf_size too large for buffer to hold', WRONG, 'DS18B20 9 bayt gönderir: max_rx_bytes alanına 10 yaz.', 'The DS18B20 sends 9 bytes: write 10 into the field max_rx_bytes.');
          return refuse(m, DS, 'ds18b20_get_temperature(178)', 'error while reading scratchpad data', WRONG);
        }
        const pad = s.bus.wire.read(m, 9);
        if (dallas(pad.slice(0, 8)) !== pad[8]) return refuse(m, DS, 'ds18b20_get_temperature(181)', 'scratchpad crc error', BROKEN);
        if (pad[6] === 0x0c && pad[1] === 5 && pad[0] === 0x50) {
          log(m, 2, DS, 'read power-on value (85.0)');
          m.world.note('ds18b20 first', 'DS18B20 henüz ölçüm yapmadı. Okumadan önce ds18b20_trigger_temperature_conversion(…) çağır.', 'The DS18B20 has not measured yet. Call ds18b20_trigger_temperature_conversion(…) before you read it.');
          return STATE;
        }
        const raw = (pad[1]! << 8) | (pad[0]! & ~NOISE[(pad[4]! >> 5) & 3]!);
        to.at[to.i] = ((raw << 16) >> 16) / 16;
        return OK;
      },
      silent(m, 'ds18b20_get_temperature(170)'),
    );
  },
  'esp_err_t ds18b20_get_device_address(ds18b20_device_handle_t sensor, onewire_device_address_t* to)': (m: Machine, h: unknown, to: unknown) => {
    if (!h || !(to instanceof Ref)) return empty(m, 'ds18b20_get_device_address(203)', DS);
    to.at[to.i] = address(sensorOf(m, h).number ?? []);
    return OK;
  },
};
export const THERMOMETER: Library = {
  functions: CALLS,
  constants: { DS18B20_RESOLUTION_9B: 0, DS18B20_RESOLUTION_10B: 1, DS18B20_RESOLUTION_11B: 2, DS18B20_RESOLUTION_12B: 3 },
  code: 'struct ds18b20_device_t { int id; }; typedef ds18b20_device_t *ds18b20_device_handle_t; typedef int ds18b20_resolution_t; struct ds18b20_config_t { int nothing_[0]; };',
  needs: ['onewire_bus.h', 'esp_err.h'],
};
