import { dallas, Ds18b20 } from '../../devices/climate-onewire.ts';
import { OneWire } from '../../libraries/climate-onewire.ts';
import { wait, type Steps } from '../later.ts';
import { core } from '../modules/board.ts';
import { computer } from '../native.ts';
import type { Runner } from '../runner.ts';
import type { Value } from '../value.ts';
import { shows, slowly } from './system.ts';

/**
 * Thermometers on one wire. Linux reads them itself (https://docs.kernel.org/w1/slaves/w1_therm.html) and shows each one as a folder
 * under /sys/bus/w1/devices. A Raspberry Pi has the wire on GPIO4 (dtoverlay=w1-gpio).
 */

const PIN = 4;
/** The kernel looks for new parts every ten seconds. */
const LOOKS = 10e6;
const NAME: Record<number, string> = { 0x10: 'DS18S20', 0x22: 'DS1822', 0x28: 'DS18B20', 0x3b: 'DS1825', 0x42: 'DS28EA00' };

interface Wire {
  wire: OneWire;
  found: Map<string, number[]>;
  looked: number;
  /** Until then Linux itself has the wire. */
  free: number;
  /** Somebody measures. Only one thread at a time has the wire. */
  busy: boolean;
}
const wireOf = (m: Runner): Wire => m.keep('w1', () => ({ wire: new OneWire(PIN), found: new Map(), looked: -Infinity, free: 0, busy: false }));
/** `28-0000075a1b2c`: the family, then the number from its last byte to its first. */
const idOf = (rom: readonly number[]): string => `${hex(rom[0]!)}-${rom.slice(1, 7).reverse().map(hex).join('')}`;
const hex = (n: number): string => n.toString(16).padStart(2, '0');

function found(m: Runner): Map<string, number[]> {
  const w = wireOf(m);
  if (m.time - w.looked < LOOKS) return w.found;
  w.looked = m.time;
  w.found = new Map();
  const { bus, chip } = m.world;
  const on = (n: number) => bus.at(n).some((c) => c.device instanceof Ds18b20 && c.device.data === c.pin);
  if (!on(PIN)) {
    const other = [...chip.pins].find(([n]) => on(n))?.[1].id;
    m.world.note('w1 pin', other ? `DS18B20 ${other} pinine bağlı. Raspberry Pi 1-Wire için GPIO4 (Pin 7) pinini kullanır. DQ ucunu oraya bağla.` : 'GPIO4 (Pin 7) pininde DS18B20 yok. DQ ucunu bu pine, VDD ucunu 3V3 pinine, GND ucunu GND pinine bağla. DQ ile 3V3 arasına 4,7 kΩ direnç tak.', other ? `The DS18B20 is connected to ${other}. A Raspberry Pi uses GPIO4 (Pin 7) for 1-Wire. Connect DQ there.` : 'No DS18B20 on GPIO4 (Pin 7). Connect DQ to this pin, VDD to 3V3 and GND to GND. Put 4.7 kΩ between DQ and 3V3.');
    return w.found;
  }
  // Linux does this next to the program, so the program does not wait for it.
  const [c, before] = [core(m), m.time];
  w.wire.restart(c);
  for (let rom = w.wire.search(c); rom; rom = w.wire.search(c)) w.found.set(idOf(rom), rom);
  [w.free, m.time] = [m.time, before];
  return w.found;
}

const [CONVERT, READ, WRITE] = [0x44, 0xbe, 0x4e];
/** The nine bytes of a thermometer, or nothing when it does not answer. */
function scratch(m: Runner, rom: readonly number[]): number[] | undefined {
  const [{ wire, free }, c] = [wireOf(m), core(m)];
  m.time = Math.max(m.time, free);
  if (!wire.reset(c)) return undefined;
  wire.select(c, rom);
  wire.write(c, READ);
  return wire.read(c, 9);
}
/** Measures, which takes as long as the number of bits needs, and reads the result. */
function* measure(m: Runner, rom: readonly number[]): Steps<number[] | undefined> {
  const w = wireOf(m);
  while (w.busy) yield* wait(Infinity, () => (w.busy ? undefined : true));
  w.busy = true;
  if (m.time < w.free) yield* wait(w.free);
  try {
    const c = core(m);
    const bits = scratch(m, rom)?.[4] ?? 0x7f;
    if (!w.wire.reset(c)) return undefined;
    w.wire.select(c, rom);
    w.wire.write(c, CONVERT);
    yield* wait(m.time + 750_000 / 2 ** (3 - ((bits >> 5) & 3)));
    return scratch(m, rom);
  } finally {
    w.busy = false;
  }
}
const thousandths = (b: readonly number[]): number => Math.trunc(((((b[1]! << 8) | b[0]!) << 16) >> 16) * 1000 / 16);

shows((m, path, ask) => {
  if (!path.startsWith('sys/bus/w1')) return undefined;
  const [, , , devices, id, file, more] = path.split('/');
  if (devices === undefined) return ['devices', 'drivers'];
  if (devices !== 'devices' || more) return undefined;
  const list = found(m);
  if (id === undefined) return [...list.keys(), 'w1_bus_master1'];
  if (id === 'w1_bus_master1') {
    if (file === undefined) return [...list.keys(), 'w1_master_name', 'w1_master_slave_count', 'w1_master_slaves'];
    return file === 'w1_master_name' ? 'w1_bus_master1\n' : file === 'w1_master_slave_count' ? `${list.size}\n` : file === 'w1_master_slaves' ? ([...list.keys()].join('\n') || 'not found.') + '\n' : undefined;
  }
  const rom = list.get(id);
  if (!rom) return undefined;
  const files = ['name', 'resolution', 'temperature', 'w1_slave'];
  if (file === undefined) return files;
  if (!files.includes(file)) return undefined;
  return ask || file === 'temperature' || file === 'w1_slave' ? '' : file === 'name' ? `${id}\n` : `${(((scratch(m, rom)?.[4] ?? 0x7f) >> 5) & 3) + 9}\n`;
});
slowly((m, path) => {
  const [, id = '', file] = /^sys\/bus\/w1\/devices\/([^/]+)\/(temperature|w1_slave)$/.exec(path) ?? [];
  const rom = file && found(m).get(id);
  return rom ? (function* () {
    const b = yield* measure(m, rom);
    if (!b) return '';
    if (file === 'temperature') return dallas(b) ? '' : `${thousandths(b)}\n`;
    const words = b.map(hex).join(' ');
    return `${words} : crc=${hex(b[8]!)} ${dallas(b) ? 'NO' : 'YES'}\n${words} t=${thousandths(b)}\n`;
  })() : undefined;
});

// ---- w1thermsensor, https://github.com/timofurrer/w1thermsensor

computer('w1thermsensor.errors', {}, `
class W1ThermSensorError(Exception):
    pass
class KernelModuleLoadError(W1ThermSensorError):
    def __init__(self):
        super().__init__('Cannot load w1 therm kernel modules')
class NoSensorFoundError(W1ThermSensorError):
    def __init__(self, message):
        super().__init__(f'\\n{message}\\nPlease check cabling and check your /boot/config.txt for\\ndtoverlay=w1-gpio')
class SensorNotReadyError(W1ThermSensorError):
    def __init__(self, sensor):
        super().__init__(f'Sensor {sensor.id} is not yet ready to read temperature')
        self.sensor = sensor
class ResetValueError(W1ThermSensorError):
    def __init__(self, sensor):
        super().__init__(f'Sensor {sensor.id} yields the reset value of 85 degree millicelsius. Please check the power-supply for the sensor.')
        self.sensor = sensor
class UnsupportedUnitError(W1ThermSensorError):
    def __init__(self):
        super().__init__('Only Degrees C, F and Kelvin are currently supported')
class UnsupportedSensorError(W1ThermSensorError):
    pass
`);
computer('w1thermsensor', {
  '_set(id, bits)': (m: Runner, id: Value, bits: Value) => {
    const rom = found(m).get(String(id));
    const [{ wire, free }, c] = [wireOf(m), core(m)];
  m.time = Math.max(m.time, free);
    const b = rom && scratch(m, rom);
    if (!b) return;
    wire.reset(c);
    wire.select(c, rom);
    wire.write(c, WRITE, b[2]!, b[3]!, ((Number(bits) - 9) << 5) | 0x1f);
    m.world.note('w1 resolution', "Gerçek Raspberry Pi'de çözünürlüğü değiştirmek yönetici izni ister. Programı orada şöyle başlat: sudo python3 main.py", 'On a real Raspberry Pi changing the resolution needs administrator rights. Start the program there with: sudo python3 main.py');
  },
  '_name(family)': (_: Runner, family: Value) => NAME[Number(family)] ?? 'DS18B20',
}, `
import os, time
from enum import Enum, IntEnum
from w1thermsensor.errors import *
class Unit(Enum):
    DEGREES_C = 'celsius'
    DEGREES_F = 'fahrenheit'
    KELVIN = 'kelvin'
class Sensor(IntEnum):
    DS18S20 = 0x10
    DS1822 = 0x22
    DS18B20 = 0x28
    DS1825 = 0x3b
    DS28EA00 = 0x42
    MAX31850K = 0x3b
    @classmethod
    def from_id_string(cls, id):
        return cls(int(id, 16))
    @property
    def id_string(self):
        return hex(self.value)[2:]
_FOLDER = '/sys/bus/w1/devices'
_TURN = {Unit.DEGREES_C: lambda t: t, Unit.DEGREES_F: lambda t: t * 1.8 + 32.0, Unit.KELVIN: lambda t: t + 273.15}
class W1ThermSensor:
    DEGREES_C, DEGREES_F, KELVIN = Unit.DEGREES_C, Unit.DEGREES_F, Unit.KELVIN
    RETRY_ATTEMPTS = 10
    RETRY_DELAY_SECONDS = 0.1
    @classmethod
    def get_available_sensors(cls, sensor_types=None):
        kinds = list(Sensor) if not sensor_types else [Sensor.from_id_string(t) if isinstance(t, str) else t for t in sensor_types]
        return [cls(Sensor.from_id_string(n[:2]), n[3:]) for n in os.listdir(_FOLDER) if '-' in n and int(n[:2], 16) in kinds]
    def __init__(self, sensor_type=None, sensor_id=None, offset=0.0, offset_unit=Unit.DEGREES_C, calibration_data=None):
        self.type = Sensor.from_id_string(sensor_type) if isinstance(sensor_type, str) else sensor_type
        self.id = sensor_id
        self.set_offset(offset, offset_unit)
        if not self.type and not self.id:
            for _ in range(self.RETRY_ATTEMPTS):
                there = self.get_available_sensors()
                if there:
                    self.type, self.id = there[0].type, there[0].id
                    break
                time.sleep(self.RETRY_DELAY_SECONDS)
            else:
                raise NoSensorFoundError('Could not find any sensor')
        elif not self.id:
            there = self.get_available_sensors([self.type])
            if not there:
                raise NoSensorFoundError(f'Could not find any sensor of type {self.type.name}')
            self.id = there[0].id
        elif not self.type:
            there = [s for s in self.get_available_sensors() if s.id == self.id]
            if not there:
                raise NoSensorFoundError(f'Could not find sensor with id {self.id}')
            self.type = there[0].type
        if not self.exists():
            raise NoSensorFoundError(f'Could not find sensor of type {self.type.name} with id {self.id}')
    def __repr__(self):
        return f"W1ThermSensor(sensor_type={self.type.name}, sensor_id='{self.id}')"
    def __str__(self):
        return f'W1ThermSensor(name="{self.name}", type={self.type.name}({hex(self.type.value)}), id="{self.id}")'
    def __eq__(self, other):
        return isinstance(other, W1ThermSensor) and self.type == other.type and self.id == other.id
    def __hash__(self):
        return hash((self.type, self.id))
    @property
    def name(self):
        return self.type.name
    @property
    def sensorpath(self):
        return f'{_FOLDER}/{self.type.id_string}-{self.id}/w1_slave'
    def exists(self):
        return os.path.isdir(os.path.dirname(self.sensorpath))
    def get_raw_sensor_strings(self):
        try:
            with open(self.sensorpath) as f:
                return f.readlines()
        except OSError:
            raise NoSensorFoundError(f'Could not find sensor of type {self.type.name} with id {self.id}')
    def set_offset(self, offset, unit=Unit.DEGREES_C):
        self.offset = offset if _unit(unit) == Unit.DEGREES_C else offset / 1.8 if _unit(unit) == Unit.DEGREES_F else offset
    def get_temperature(self, unit=Unit.DEGREES_C):
        lines = self.get_raw_sensor_strings()
        if not lines or lines[0].strip()[-3:] != 'YES':
            raise SensorNotReadyError(self)
        value = int(lines[1].split('t=')[1])
        if value == 85000 and lines[0].startswith('50 05 ') and lines[0].split()[6] == '0c':
            raise ResetValueError(self)
        return _TURN[_unit(unit)](value / 1000 + self.offset)
    def get_corrected_temperature(self, unit=Unit.DEGREES_C):
        return self.get_temperature(unit)
    def get_temperatures(self, units):
        value = self.get_temperature(Unit.DEGREES_C)
        return [_TURN[_unit(u)](value) for u in units]
    def get_resolution(self):
        return ((int(self.get_raw_sensor_strings()[0].split()[4], 16) >> 5) & 3) + 9
    def set_resolution(self, resolution, persist=False):
        if not 9 <= resolution <= 12:
            raise ValueError(f'The given sensor resolution {resolution!r} is out of range (9-12)')
        _set(f'{self.type.id_string}-{self.id}', resolution)
def _unit(unit):
    try:
        return unit if isinstance(unit, Unit) else Unit(unit)
    except ValueError:
        raise UnsupportedUnitError()
`);
computer('w1thermsensor.core w1thermsensor.sensors w1thermsensor.units', {}, 'from w1thermsensor import *\n');
