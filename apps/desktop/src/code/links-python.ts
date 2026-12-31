import { itemScreens, type Text } from '@coff/catalog';
import { ACTS } from '../texts-links-code.ts';
import type { OnBus } from './links-desk.ts';
import { hex, jobOn, type Act, type Kit, type Maker, type Names } from './links-kit.ts';

/** What a MicroPython program can do with chips that have a module of their own. */

/** The I2C bus of a MicroPython program: the one that it has, or a new one. */
export function busPython(names: Names, bus: OnBus): { name: string; line: string } {
  const there = /^(\w+)\s*=\s*(?:machine\.)?(?:Soft)?I2C\(/m.exec(names.read.source)?.[1];
  if (there) return { name: there, line: '' };
  const unit = /\(I2C(\d)\)/.exec(bus.sda.pin.functions?.find((f) => f.startsWith('SDA (')) ?? '')?.[1] ?? '0';
  const name = names.fresh('i2c');
  return { name, line: `${name} = I2C(${unit}, sda=Pin(${bus.sda.word}), scl=Pin(${bus.scl.word}))\n` };
}

/** In all lines `$` is the object, `#` the bus, `@` the address, `%` the size of the display and `~` a word of hello. */
interface Module {
  from: string;
  of: string;
  name: string;
  make: string;
  /** `into` is the variable for a value that stands alone. */
  acts: [say: Text, code: string, into?: string][];
}
const drawn: Module['acts'] = [[ACTS.write, '$.fill(0)\n$.text("~", 0, 0)\n$.show()'], [ACTS.writeNumber, '$.fill(0)\n$.text(str(42), 0, 0)\n$.show()'], [ACTS.clear, '$.fill(0)\n$.show()']];
const hour: Module['acts'] = [[ACTS.hour, '$.datetime()[4]', 'hour']];
const MODULES: Record<string, Module> = {
  ssd1306: { from: 'ssd1306', of: 'SSD1306_I2C', name: 'screen', make: '%, #, @', acts: drawn },
  sh1106: { from: 'sh1106', of: 'SH1106_I2C', name: 'screen', make: '%, #, addr=@', acts: drawn },
  // This module gives whole numbers in small steps, or texts with a unit.
  bme280: { from: 'bme280', of: 'BME280', name: 'weather', make: 'i2c=#, address=@', acts: [[ACTS.temperature, '$.read_compensated_data()[0] / 100', 'temperature'], [ACTS.humidity, '$.read_compensated_data()[2] / 1024', 'humidity'], [ACTS.pressure, '$.read_compensated_data()[1] / 25600', 'pressure']] },
  bmp280: { from: 'bmp280', of: 'BMP280', name: 'weather', make: '#, addr=@', acts: [[ACTS.temperature, '$.temperature', 'temperature'], [ACTS.pressure, '$.pressure / 100', 'pressure']] },
  mpu6050: { from: 'mpu6050', of: 'MPU6050', name: 'motion', make: '#, addr=@', acts: [[ACTS.motion, '$.read_accel_data()["x"]', 'side'], [ACTS.spin, '$.read_gyro_data()["z"]', 'turning']] },
  ds1307: { from: 'ds1307', of: 'DS1307', name: 'rtc', make: '#', acts: hour },
  ds3231: { from: 'ds3231', of: 'DS3231', name: 'rtc', make: '#', acts: [...hour, [ACTS.temperature, '$.temperature()', 'temperature']] },
};

const act = ([say, code, into]: Module['acts'][number], names: Names, write: (text: string) => string): Act => (into ? { say, value: write(code), into: ['', names.local(into)] } : { say, code: write(code) });

export const snake: Maker = (part, names) => {
  if (!names.read.python) return undefined;
  const known = MODULES[part.item.works?.as ?? ''];
  if (known && part.bus) {
    const there = new RegExp(`^(\\w+)\\s*=\\s*(?:\\w+\\.)?${known.of}\\(`, 'm').exec(names.read.source)?.[1];
    const name = there ?? names.fresh(known.name);
    const bus = there ? { name: '', line: '' } : busPython(names, part.bus);
    const size = (itemScreens(part.item, part.placed.props)[0]?.pixels ?? [128, 64]).join(', ');
    const write = (text: string) => text.replaceAll('$', name).replaceAll('#', bus.name).replaceAll('@', hex(part.bus!.address ?? 0x3c)).replaceAll('~', names.lang === 'tr' ? 'Merhaba' : 'Hello').replace(/^%,/, `${size},`);
    return { include: ['machine.Pin', 'machine.I2C', `${known.from}.${known.of}`], object: { name, of: known.of, there: !!there }, top: `${bus.line}${name} = ${known.of}(${write(known.make)})`, acts: known.acts.map((a) => act(a, names, write)) };
  }
  return knob(part, names) ?? dots(part, names);
};

/** A knob that turns without an end. Its module has another name on each kind of board. */
const knob: Maker = (part, names) => {
  const [a, b] = [jobOn(part, /^encoder\.a$/), jobOn(part, /^encoder\.b$/)];
  const { family } = names.read.desk.board.chip;
  if (!a || !b) return undefined;
  const it = names.made(/RotaryIRQ/, 'knob', [a, b]);
  return { include: [`${family === 'rp2040' ? 'rotary_irq_rp2' : 'rotary_irq_esp'}.RotaryIRQ`], object: it, top: `${it.name} = RotaryIRQ(pin_num_clk=${names.pin(a, 'CLK_PIN')}, pin_num_dt=${names.pin(b, 'DT_PIN')}, range_mode=RotaryIRQ.RANGE_UNBOUNDED)`, acts: [{ say: ACTS.position, value: `${it.name}.value()`, into: ['', names.local('position')] }] };
};

/** Squares of 64 lights behind a MAX7219. */
const dots = (part: Parameters<Maker>[0], names: Names): Kit | undefined => {
  const [data, clock, select] = [jobOn(part, /^max7219\.data/), jobOn(part, /^max7219\.clock/), jobOn(part, /^max7219\.select/)];
  if (!data || !clock || !select || /digit/.test(part.item.id)) return undefined;
  // On a Pico each pin belongs to one of the two buses. Other chips take any pin.
  const [unit, other] = [clock, data].map((s) => /(?:SCK|TX|MOSI) \(SPI(\d)\)/.exec(s.pin.functions?.join() ?? '')?.[1]);
  if (names.read.desk.board.chip.family === 'rp2040' && (!unit || unit !== other)) return undefined;
  const it = names.made(/Matrix8x8/, 'matrix', [select]);
  return {
    include: ['machine.Pin', 'machine.SPI', 'max7219.Matrix8x8'], object: it, top: `${it.name} = Matrix8x8(SPI(${unit ?? 1}, sck=Pin(${clock.word}), mosi=Pin(${data.word})), Pin(${names.pin(select, 'CS_PIN')}), ${/4in1/.test(part.item.id) ? 4 : 1})`,
    acts: [{ say: ACTS.dot, code: `${it.name}.pixel(2, 3, 1)\n${it.name}.show()` }, { say: ACTS.clear, code: `${it.name}.fill(0)\n${it.name}.show()` }],
  };
};
