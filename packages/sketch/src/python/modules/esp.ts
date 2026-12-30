import { data, int, kind, MISSING, register, room, text, type Table } from '../native.ts';
import type { Runner } from '../runner.ts';
import { type Class, hinted, Instance, OS_ERROR, raise, VALUE_ERROR, type Value } from '../value.ts';
import { familyOf, nameOf } from './board.ts';
import { nothing } from './machine.ts';
import { pinOf } from './pins.ts';
import { lastingOf, wakeOf } from './timer.ts';

/** The modules esp and esp32: what only these chips have. */

const logs: Table = { LOG_NONE: 0, LOG_ERROR: 1, LOG_WARNING: 2, LOG_INFO: 3, LOG_DEBUG: 4, LOG_VERBOSE: 5 };
register(
  'esp',
  (m) => {
    const esp32 = !m || familyOf(m) === 'esp32';
    return {
      // Coff shows no messages of the chip itself, so there is nothing to switch off.
      'osdebug(uart, level=None, /)': () => null,
      ...(esp32 && logs),
      // As most boards have it: four megabytes.
      'flash_size()': () => 4 * 1024 * 1024,
      'flash_read(offset, buffer, /)': nothing('esp.flash_read', 'esp.flash_read'),
      'flash_write(offset, buffer, /)': nothing('esp.flash_write', 'esp.flash_write'),
      'flash_erase(sector, /)': nothing('esp.flash_erase', 'esp.flash_erase'),
      // The number of a common memory chip with four megabytes.
      ...(!esp32 && { 'flash_id()': () => 0x1640e0, 'freemem()': (r: Runner) => Math.max(0, r.chip.heap - r.used) }),
    } as Table;
  },
  ['esp32', 'esp8266'],
);

/** Pins that are awake while the chip sleeps. */
const AWAKE = { first: [0, 2, 4, 12, 13, 14, 15, 25, 26, 27, 32, 33, 34, 35, 36, 37, 38, 39], later: Array.from({ length: 22 }, (_, n) => n) };
function wakePin(m: Runner, v: Value): number {
  const { n } = pinOf(m, v);
  const can = m.world.chip.model === 'esp32' ? AWAKE.first : AWAKE.later;
  if (!can.includes(n)) hinted(VALUE_ERROR, `${nameOf(m, n)} uyuyan kartı uyandıramaz. Bunu yapabilen pinler: ${can.join(', ')}.`, `${nameOf(m, n)} cannot wake the board. These pins can: ${can.join(', ')}.`, 'invalid pin');
  return n;
}

class Store extends Instance {
  readonly values: Map<string, number | Uint8Array>;
  constructor(cls: Class, values: Map<string, number | Uint8Array>) {
    super(cls);
    this.values = values;
  }
  get<T>(key: string, is: (v: unknown) => v is T): T {
    const v = this.values.get(key);
    return is(v) ? v : hinted(OS_ERROR, `Kartın belleğinde "${key}" adında bir değer yok. Önce onu yazmak gerekir.`, `There is no value "${key}" in the memory of the board. It has to be written first.`, -0x1102, 'ESP_ERR_NVS_NOT_FOUND');
  }
}
const keyOf = (v: Value): string => {
  const key = text(v);
  if (key.length > 15) hinted(OS_ERROR, `"${key}" çok uzun: bir ad en çok 15 harf olabilir.`, `"${key}" is too long: a name has 15 letters at most.`, -0x1109, 'ESP_ERR_NVS_KEY_TOO_LONG');
  return key;
};
const STORE = kind(
  'NVS(namespace, /)',
  (m: Runner, cls: Class, name: Value) => {
    const all = lastingOf(m).store;
    const key = keyOf(name);
    if (!all.has(key)) all.set(key, new Map());
    return new Store(cls, all.get(key)!);
  },
  {
    'set_i32(key, value, /)': (_: Runner, s: Store, key: Value, v: Value) => void s.values.set(keyOf(key), int(v) | 0),
    'get_i32(key, /)': (_: Runner, s: Store, key: Value) => s.get(text(key), (v): v is number => typeof v === 'number'),
    'set_blob(key, value, /)': (_: Runner, s: Store, key: Value, v: Value) => void s.values.set(keyOf(key), data(v).slice()),
    'get_blob(key, buffer, /)': (_: Runner, s: Store, key: Value, to: Value) => {
      const bytes = s.get(text(key), (v): v is Uint8Array => v instanceof Uint8Array);
      const place = room(to);
      if (place.length < bytes.length) hinted(OS_ERROR, `Bu değer ${bytes.length} bayt, verilen yer ise ${place.length} bayt.`, `This value has ${bytes.length} bytes, but there is room for ${place.length}.`, -0x110c, 'ESP_ERR_NVS_INVALID_LENGTH');
      place.set(bytes);
      return bytes.length;
    },
    'erase_key(key, /)': (_: Runner, s: Store, key: Value) => {
      s.get(text(key), (v): v is number | Uint8Array => v !== undefined);
      s.values.delete(text(key));
    },
    'commit()': () => null,
  },
);

register(
  'esp32',
  (m) => {
    const first = !m || m.world.chip.model === 'esp32';
    const table: Table = {
      WAKEUP_ALL_LOW: false,
      WAKEUP_ANY_HIGH: true,
      HEAP_DATA: 4,
      HEAP_EXEC: 1,
      NVS: STORE,
      'wake_on_ext0(pin=..., level=...)': (r: Runner, pin: Value, level: Value) => {
        const w = wakeOf(r);
        if (w.touch) raise(VALUE_ERROR, 'no resources');
        if (pin !== MISSING) w.one = pin === null ? undefined : wakePin(r, pin);
        if (level !== MISSING) w.oneLevel = r.truth(level) ? 1 : 0;
      },
      'wake_on_ext1(pins=None, level=...)': (r: Runner, pins: Value, level: Value) => {
        const w = wakeOf(r);
        if (pins !== null) {
          const list = r.items(pins);
          if (!list) return hinted(VALUE_ERROR, 'wake_on_ext1 bir pin listesi ister: esp32.wake_on_ext1([Pin(14)], esp32.WAKEUP_ANY_HIGH)', 'wake_on_ext1 takes a list of pins: esp32.wake_on_ext1([Pin(14)], esp32.WAKEUP_ANY_HIGH)', "object of type 'Pin' has no len()");
          w.some = list.map((p) => wakePin(r, p));
        }
        if (level !== MISSING) w.someLevel = r.truth(level) ? 1 : 0;
        return null;
      },
      'wake_on_touch(wake, /)': (r: Runner, on: Value) => {
        const w = wakeOf(r);
        if (w.one !== undefined) raise(VALUE_ERROR, 'no resources');
        w.touch = r.truth(on);
      },
      'gpio_deep_sleep_hold(enable, /)': () => null,
      'wake_on_ulp(wake, /)': nothing('ULP', 'ULP'),
      'Partition(*args, **named)': nothing('esp32.Partition', 'esp32.Partition'),
      'RMT(*args, **named)': nothing('esp32.RMT', 'esp32.RMT'),
      'ULP(*args, **named)': nothing('ULP', 'ULP'),
      'idf_heap_info(capabilities, /)': nothing('idf_heap_info', 'idf_heap_info'),
      ...(first ? { 'raw_temperature()': (r: Runner) => warm(r, 'raw_temperature()', 127, ' °F') } : { 'mcu_temperature()': (r: Runner) => warm(r, 'mcu_temperature()', 40, ' °C') }),
    };
    return table;
  },
  ['esp32'],
);
/** The sensor inside of the chip. It feels the chip, not the room. */
function warm(m: Runner, name: string, value: number, unit: string): number {
  m.world.note('chip celsius', `${name} çipin içindeki sıcaklığı verir, odanınkini değil. Coff'ta hep yaklaşık ${value}${unit} gösterir.`, `${name} gives the temperature inside the chip, not in the room. In Coff it always shows about ${value}${unit}.`);
  return value + Math.round(2 * (m.world.chance() - 0.5));
}
