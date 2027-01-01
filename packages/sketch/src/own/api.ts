import { charsText } from '../compile.ts';
import { C } from '../core-c.ts';
import { CORE, format, putChars, takes } from '../core.ts';
import { Canvas } from '../devices/device.ts';
import { fromBytes, toBytes } from '../lex.ts';
import { bytesInto, bytesOf } from '../libraries/radio-bytes.ts';
import type { Functions, Library } from '../library.ts';
import { Ref, type Machine } from '../machine.ts';
import { memory } from '../memory.ts';
import { SORTING, SORTS } from '../sorting.ts';
import type { Type } from '../types.ts';
import { EDGE, MODE, type ChipPinState, type Runner } from './run.ts';
import type { ChipWorld } from './world.ts';

// The interface that is documented for custom chips, written from its description:
// https://docs.wokwi.com/chips-api/getting-started and the pages behind it.

const of = (m: Machine): Runner => (m.world as ChipWorld).runner;
/** NO_PIN in the program. */
const NO_PIN = -1;

/** Such a function belongs into chip_init, because the chip gets its form there. */
function setting(m: Machine, name: string): Runner {
  const run = of(m);
  if (!run.starting) m.stop(`${name}(…) yalnız chip_init içinde çağrılır. Oraya taşı ve sonucu sakla.`, `${name}(…) can only be called in chip_init. Move it there and keep what it gives.`);
  return run;
}

/** The fields of a struct that the program gives by its address. */
function fields(m: Machine, config: unknown, name: string): unknown[] {
  const list = config instanceof Ref ? config.at[config.i] : undefined;
  return Array.isArray(list) ? list : m.stop(`${name}(…) ayarların adresini ister: ${name}(&ayar)`, `${name}(…) needs the address of its settings: ${name}(&config)`);
}

function pinOf(m: Machine, n: number, name: string): ChipPinState {
  return of(m).pins[n] ?? m.stop(`${name}(…) var olmayan bir pin aldı (${n}). Pinler chip_init içinde pin_init("AD", …) ile açılır.`, `${name}(…) got a pin that does not exist (${n}). Pins are opened in chip_init with pin_init("NAME", …).`);
}

function thing<T>(m: Machine, list: readonly T[], n: number, make: string): T {
  return list[n] ?? m.stop(`Bu henüz açılmamış. Önce chip_init içinde ${make}(…) çağır ve sonucunu sakla.`, `This was not opened yet. Call ${make}(…) in chip_init first and keep what it gives.`);
}

function setMode(p: ChipPinState, mode: number): void {
  p.mode = mode;
  if (mode === MODE.OUTPUT_LOW || mode === MODE.OUTPUT_HIGH) p.high = mode === MODE.OUTPUT_HIGH;
}

const MODES: ReadonlySet<number> = new Set(Object.values(MODE));
const checkMode = (m: Machine, mode: number): void => {
  if (!MODES.has(mode)) m.stop(`Bu bir pin türü değil (${mode}). INPUT, OUTPUT, INPUT_PULLUP, INPUT_PULLDOWN ya da ANALOG yaz.`, `This is no mode of a pin (${mode}). Write INPUT, OUTPUT, INPUT_PULLUP, INPUT_PULLDOWN or ANALOG.`);
};

function startTimer(m: Machine, n: number, seconds: number, repeat: number): void {
  thing(m, of(m).timers, n, 'timer_init');
  of(m).startTimer(n, seconds, !!repeat);
}

/** A name as the description has it. In the memory of the chip a letter like Ş has two bytes. */
const named = (m: Machine, name: unknown): string => fromBytes(charsText(m, name));

/** An attribute with this name, a new one or the one that is there. */
function attribute(m: Machine, name: string, usual: number, float: boolean): number {
  const { attributes } = of(m);
  const old = attributes.findIndex((a) => a.name === name);
  if (old >= 0) return old;
  of(m).room('attributes', attributes.length);
  return attributes.push({ name, usual, float }) - 1;
}
function attributeValue(m: Machine, n: number): number {
  const { name, usual } = thing(m, of(m).attributes, n, 'attr_init');
  const v = Number(of(m).value(name) ?? usual);
  return Number.isFinite(v) ? v : usual;
}

/** A text among the settings, byte by byte. */
const stringOf = (m: Machine, n: number): string => toBytes(String(of(m).value(of(m).strings[n - 1] ?? '') ?? ''));

/** Two pins that belong to a bus, and what to say when they do not fit. */
function wirePins(m: Machine, pins: Record<string, number>, may: readonly string[] = []): void {
  for (const [name, n] of Object.entries(pins)) if (!(n === NO_PIN && may.includes(name)) && !of(m).pins[n]) m.stop(`"${name}" için bir pin eksik: pin_init("${name.toUpperCase()}", …) yaz.`, `A pin for "${name}" is missing: write pin_init("${name.toUpperCase()}", …).`);
}

/** Bytes that a program and its chip have at most, all together. */
const MEMORY = 4_000_000;
const used = new WeakMap<Machine, number>();
function ask(m: Machine, bytes: number): Ref {
  const all = (used.get(m) ?? 0) + bytes;
  if (!(bytes >= 0) || all > MEMORY) m.stop('Çip çok fazla bellek istiyor. malloc(…) her seferinde yeni yer açar: onu yalnız chip_init içinde çağır.', 'The chip asks for too much memory. malloc(…) takes new room each time: call it in chip_init only.');
  used.set(m, all);
  return memory(bytes);
}

const FUNCTIONS: Functions = {
  // Pins
  'pin_t pin_init(const char* name, uint32_t mode)': (m: Machine, text: unknown, mode: number) => {
    const run = setting(m, 'pin_init');
    checkMode(m, mode);
    const name = named(m, text);
    const pin = run.item.pins.find((p) => p.id === name && p.kind !== 'nc');
    if (!pin) return m.stop(`Çipin "${name}" adında bir pini yok. Açıklamadaki pinler: ${run.item.pins.filter((p) => p.kind !== 'nc').map((p) => p.id).join(', ')}.`, `The chip has no pin "${name}". The pins in its description are: ${run.item.pins.filter((p) => p.kind !== 'nc').map((p) => p.id).join(', ')}.`);
    const old = run.pins.findIndex((p) => p.id === name);
    const state: ChipPinState = { id: name, kind: pin.kind === 'supply' ? 'plus' : pin.kind === 'ground' ? 'minus' : 'signal', mode, high: false, volts: undefined };
    setMode(state, mode);
    const n = old < 0 ? run.pins.push(state) - 1 : ((run.pins[old] = state), old);
    run.show(n);
    return n;
  },
  'uint32_t pin_read(pin_t pin)': (m: Machine, n: number) => Number(of(m).read(pinOf(m, n, 'pin_read'))),
  'void pin_write(pin_t pin, uint32_t value)': (m: Machine, n: number, v: number) => {
    const p = pinOf(m, n, 'pin_write');
    p.high = !!v;
    if (p.mode !== MODE.OUTPUT && p.mode !== MODE.OUTPUT_LOW && p.mode !== MODE.OUTPUT_HIGH) of(m).note(`write ${n}`, `pin_write(…) "${p.id}" pinini değiştirmedi, çünkü o pin çıkış değil. Önce onu OUTPUT yap.`, `pin_write(…) did not change "${p.id}" because that pin is no output. Make it an OUTPUT first.`);
    of(m).show(n);
  },
  'void pin_mode(pin_t pin, uint32_t mode)': (m: Machine, n: number, mode: number) => {
    checkMode(m, mode);
    setMode(pinOf(m, n, 'pin_mode'), mode);
    of(m).show(n);
  },
  'bool pin_watch(pin_t pin, const pin_watch_config_t* config)': (m: Machine, n: number, config: unknown) => {
    const p = pinOf(m, n, 'pin_watch');
    const [user, edge, call] = fields(m, config, 'pin_watch') as [unknown, number, unknown];
    if (p.watch) return 0;
    if (!edge) m.stop('pin_watch hangi değişimi haber versin? ".edge = BOTH" yaz, ya da RISING, FALLING.', 'Which change should pin_watch tell about? Write ".edge = BOTH", or RISING, FALLING.');
    p.watch = { user, edge, call };
    of(m).listen(n);
    return 1;
  },
  'void pin_watch_stop(pin_t pin)': (m: Machine, n: number) => {
    pinOf(m, n, 'pin_watch_stop').watch = undefined;
    of(m).listen(n);
  },
  'float pin_adc_read(pin_t pin)': (m: Machine, n: number) => Math.fround(of(m).measure(pinOf(m, n, 'pin_adc_read'))),
  'float pin_dac_write(pin_t pin, float voltage)': (m: Machine, n: number, volts: number) => {
    const p = pinOf(m, n, 'pin_dac_write');
    p.volts = Number.isFinite(volts) ? Math.max(0, volts) : 0;
    of(m).analog.out.add(p.id);
    if (p.mode !== MODE.ANALOG) of(m).note(`dac ${n}`, `pin_dac_write(…) "${p.id}" pininde gerilim vermiyor, çünkü o pin ANALOG değil. pin_init("${p.id}", ANALOG) yaz.`, `pin_dac_write(…) gives no voltage at "${p.id}" because that pin is not ANALOG. Write pin_init("${p.id}", ANALOG).`);
    of(m).show(n);
    return Math.fround(p.volts);
  },

  // Attributes
  'uint32_t attr_init(const char* name, uint32_t usual)': (m: Machine, name: unknown, usual: number) => (setting(m, 'attr_init'), attribute(m, named(m, name), usual, false)),
  'uint32_t attr_init_float(const char* name, float usual)': (m: Machine, name: unknown, usual: number) => (setting(m, 'attr_init_float'), attribute(m, named(m, name), usual, true)),
  'uint32_t attr_read(uint32_t attr)': (m: Machine, n: number) => Math.trunc(attributeValue(m, n)) >>> 0,
  'float attr_read_float(uint32_t attr)': (m: Machine, n: number) => Math.fround(attributeValue(m, n)),
  'string_t attr_string_init(const char* name)': (m: Machine, name: unknown) => {
    const run = setting(m, 'attr_string_init');
    run.room('attributes', run.strings.length);
    return run.strings.push(named(m, name));
  },
  'uint32_t string_get_length(string_t string)': (m: Machine, n: number) => stringOf(m, n).length,
  'uint32_t string_read(string_t string, char* buffer, uint32_t size)': (m: Machine, n: number, to: unknown, size: number) => {
    if (size < 1) return 0;
    const words = stringOf(m, n).slice(0, size - 1);
    putChars(m, to as Ref, words);
    return words.length;
  },

  // Time
  'timer_t timer_init(const timer_config_t* config)': (m: Machine, config: unknown) => {
    const run = setting(m, 'timer_init');
    run.room('timers', run.timers.length);
    const [user, call] = fields(m, config, 'timer_init');
    return run.timers.push({ user, call, due: Infinity, every: 0 }) - 1;
  },
  'void timer_start(timer_t timer, uint32_t micros, bool repeat)': (m: Machine, n: number, micros: number, repeat: number) => startTimer(m, n, micros / 1e6, repeat),
  'void timer_start_ns(timer_t timer, uint64_t nanos, bool repeat)': (m: Machine, n: number, nanos: number, repeat: number) => startTimer(m, n, nanos / 1e9, repeat),
  'void timer_start_ns_d(timer_t timer, double nanos, bool repeat)': (m: Machine, n: number, nanos: number, repeat: number) => startTimer(m, n, nanos / 1e9, repeat),
  'void timer_stop(timer_t timer)': (m: Machine, n: number) => void (thing(m, of(m).timers, n, 'timer_init').due = Infinity),
  'uint64_t get_sim_nanos()': (m: Machine) => Math.round(of(m).now() * 1e9),
  'double get_sim_nanos_d()': (m: Machine) => of(m).now() * 1e9,

  // Buses
  'i2c_dev_t i2c_init(const i2c_config_t* config)': (m: Machine, config: unknown) => {
    const run = setting(m, 'i2c_init');
    run.room('buses', run.i2c.length);
    const [user, address, scl, sda, connect, read, write, disconnect] = fields(m, config, 'i2c_init') as [unknown, number, number, number, unknown, unknown, unknown, unknown];
    wirePins(m, { scl, sda });
    if (address > 127) m.stop(`I2C adresi 0x01 ile 0x7F arasında olur, bu ise 0x${address.toString(16).toUpperCase()}. Belgelerde bazen iki katı yazılır.`, `An I2C address lies between 0x01 and 0x7F, but this is 0x${address.toString(16).toUpperCase()}. Some documents write it doubled.`);
    if (run.i2c.some((s) => s.sda !== sda || s.scl !== scl)) m.stop('Bir çipin I2C için yalnız bir SDA ve bir SCL pini olabilir. İkinci hattı ayrı bir çip yap.', 'A chip can have only one pin SDA and one pin SCL for I2C. Make a second chip for the other line.');
    run.i2c.push({ user, address, scl, sda, connect, read, write, disconnect });
    for (const n of [scl, sda]) run.listen(n);
    return run.i2c.length - 1;
  },
  'spi_dev_t spi_init(const spi_config_t* config)': (m: Machine, config: unknown) => {
    const run = setting(m, 'spi_init');
    run.room('buses', run.spi.length);
    const [user, sck, mosi, miso, mode, done] = fields(m, config, 'spi_init') as [unknown, number, number, number, number, unknown];
    wirePins(m, { sck, mosi, miso }, ['mosi', 'miso']);
    if (mode > 3) m.stop('SPI için "mode" 0, 1, 2 ya da 3 olur.', 'The "mode" of SPI is 0, 1, 2 or 3.');
    return run.spi.push({ user, sck, mosi, miso, mode, done, busy: undefined }) - 1;
  },
  'void spi_start(spi_dev_t spi, uint8_t* buffer, uint32_t count)': (m: Machine, n: number, buffer: unknown, count: number) => {
    const s = thing(m, of(m).spi, n, 'spi_init');
    if (!(buffer instanceof Ref) || !count) return m.stop('spi_start(…) baytlar için yer ister: spi_start(spi, liste, sizeof(liste))', 'spi_start(…) needs room for the bytes: spi_start(spi, buffer, sizeof(buffer))');
    of(m).startSpi(s, buffer, Math.min(count, buffer.at.length - buffer.i));
  },
  'void spi_stop(spi_dev_t spi)': (m: Machine, n: number) => of(m).stopSpi(thing(m, of(m).spi, n, 'spi_init')),
  'uart_dev_t uart_init(const uart_config_t* config)': (m: Machine, config: unknown) => {
    const run = setting(m, 'uart_init');
    run.room('buses', run.uarts.length);
    const [user, rx, tx, baud, heard, written] = fields(m, config, 'uart_init') as [unknown, number, number, number, unknown, unknown];
    wirePins(m, { rx, tx }, ['rx', 'tx']);
    if (!baud) m.stop('Seri hattın hızı eksik: ".baud_rate = 9600" yaz.', 'The speed of the serial line is missing: write ".baud_rate = 9600".');
    return run.addUart({ user, rx, tx, baud, heard, written });
  },
  'bool uart_write(uart_dev_t uart, any buffer, uint32_t count)': (m: Machine, n: number, buffer: unknown, type: Type, count: number) => Number(of(m).write(thing(m, of(m).uarts, n, 'uart_init'), bytesOf(m, buffer, type, count))),

  // The display
  'buffer_t framebuffer_init(uint32_t* pixel_width, uint32_t* pixel_height)': (m: Machine, w: unknown, h: unknown) => {
    const run = setting(m, 'framebuffer_init');
    const size = run.item.own?.display;
    if (!size) return m.stop('Çipin ekranı yok. Açıklamaya şunu ekle: "display": { "width": 128, "height": 64 }', 'The chip has no display. Add this to its description: "display": { "width": 128, "height": 64 }');
    run.screen ??= new Canvas(...size);
    for (const [i, to] of [w, h].entries()) if (to instanceof Ref) to.at[to.i] = size[i];
    return 1;
  },
  'void buffer_write(buffer_t buffer, uint32_t offset, any data, uint32_t count)': (m: Machine, _n: number, offset: number, data: unknown, type: Type, count: number) => {
    const { screen } = of(m);
    if (!screen) return m.stop('Önce chip_init içinde framebuffer_init(…) çağır.', 'Call framebuffer_init(…) in chip_init first.');
    if (offset + count > screen.pixels.length) return m.stop(`Ekranın dışına yazıldı: ${screen.width} × ${screen.height} noktanın her biri 4 bayt, son yer ${screen.pixels.length - 1}, istenen ${offset + count - 1}.`, `This writes outside of the display: each of the ${screen.width} × ${screen.height} dots has 4 bytes, the last place is ${screen.pixels.length - 1}, and ${offset + count - 1} was asked for.`);
    takes(m, count * 0.05, count * 0.002);
    screen.pixels.set(bytesOf(m, data, type, count), offset);
    screen.version++;
    of(m).version++;
  },
  'void buffer_read(buffer_t buffer, uint32_t offset, any data, uint32_t count)': (m: Machine, _n: number, offset: number, data: unknown, type: Type, count: number) => {
    const { screen } = of(m);
    if (!screen) return m.stop('Önce chip_init içinde framebuffer_init(…) çağır.', 'Call framebuffer_init(…) in chip_init first.');
    takes(m, count * 0.05, count * 0.002);
    bytesInto(m, data, type, Array.from(screen.pixels.subarray(offset, offset + count)));
  },
};

const HEADER: Library = {
  functions: FUNCTIONS,
  constants: { LOW: 0, HIGH: 1, ...MODE, ...EDGE, NO_PIN: ['int32_t', NO_PIN], STRING_NULL: 0 },
  code: `
typedef int32_t pin_t;
typedef uint32_t timer_t;
typedef uint32_t i2c_dev_t;
typedef uint32_t spi_dev_t;
typedef uint32_t uart_dev_t;
typedef uint32_t buffer_t;
typedef uint32_t string_t;
struct pin_watch_config_t { void* user_data; uint32_t edge; void (*pin_change)(void* user_data, pin_t pin, uint32_t value); };
struct timer_config_t { void* user_data; void (*callback)(void* user_data); uint32_t reserved[8]; };
struct i2c_config_t { void* user_data; uint32_t address; pin_t scl; pin_t sda; bool (*connect)(void* user_data, uint32_t address, bool read); uint8_t (*read)(void* user_data); bool (*write)(void* user_data, uint8_t data); void (*disconnect)(void* user_data); uint32_t reserved[8]; };
struct spi_config_t { void* user_data; pin_t sck; pin_t mosi; pin_t miso; uint32_t mode; void (*done)(void* user_data, uint8_t* buffer, uint32_t count); uint32_t reserved[8]; };
struct uart_config_t { void* user_data; pin_t rx; pin_t tx; uint32_t baud_rate; void (*rx_data)(void* user_data, uint8_t byte); void (*write_done)(void* user_data); uint32_t reserved[8]; };
`,
};

/** What the language C brings along, out of the core for boards. */
const FROM_CORE = new Set(['strlen', 'strcmp', 'strncmp', 'strcasecmp', 'strcpy', 'strncpy', 'strcat', 'strncat', 'strchr', 'strstr', 'atoi', 'atol', 'atof', 'memset', 'memcpy', 'toupper', 'tolower', 'isnan', 'isinf', 'abs']);
const nameIn = (text: string): string => /(\w+)\(/.exec(text)![1]!;
const base = (): Library => ({
  homes: SORTS,
  functions: {
    ...C,
    ...Object.fromEntries(Object.entries(CORE.functions!).filter(([text]) => FROM_CORE.has(nameIn(text)))),
    'int printf(text pattern, ...)': (m: Machine, pattern: string, ...values: unknown[]) => {
      const words = format(m, pattern, values);
      of(m).print(words);
      return words.length;
    },
    'int fprintf(uint8_t where, text pattern, ...)': (m: Machine, _where: number, pattern: string, ...values: unknown[]) => {
      const words = format(m, pattern, values);
      of(m).print(words);
      return words.length;
    },
    // The log has every letter at once.
    'int fflush(uint8_t where)': () => 0,
    'void assert(bool holds)': (m: Machine, holds: number) => void (holds || m.stop('Buradaki assert(…) tutmadı: beklenen şey doğru değil.', 'This assert(…) does not hold: what was expected is not true.')),
    'int puts(text words)': (m: Machine, words: string) => (of(m).print(`${words}\n`), words.length + 1),
    'int putchar(int letter)': (m: Machine, c: number) => (of(m).print(String.fromCharCode(c & 255)), c),
    'void* malloc(size_t bytes)': ask,
    'void* calloc(size_t count, size_t bytes)': (m: Machine, count: number, bytes: number) => ask(m, count * bytes),
    'void* realloc(any old, size_t bytes)': (m: Machine, old: unknown, type: Type, bytes: number) => {
      const next = ask(m, bytes);
      if (old instanceof Ref) bytesInto(m, next, { k: 'ptr', to: { k: 'num', name: 'uint8_t', size: 1, signed: false } }, bytesOf(m, old, type, bytes));
      return next;
    },
  },
  constants: { ...Object.fromEntries(Object.entries(CORE.constants!).filter(([name]) => /_(MIN|MAX|BIT|EPSILON)$|^(M_PI|NAN|INFINITY)$/.test(name))), stdout: ['uint8_t', 1], stderr: ['uint8_t', 2] },
});

let made: Record<string, Library> | undefined;
/** Headers for the program of a chip. Made late, because the core for boards also knows such chips. */
export const chipLibraries = (): Record<string, Library> => (made ??= {
  '': base(),
  'wokwi-api.h': HEADER,
  ...Object.fromEntries(['stdio.h', 'stdlib.h', 'stdint.h', 'stdbool.h', 'stddef.h', 'string.h', 'math.h', 'limits.h', 'float.h', 'inttypes.h', 'ctype.h', 'assert.h', 'time.h'].map((name) => [name, {}])),
  'stdlib.h': SORTING,
});

const BOARD = { tr: 'Bu bir kartın işlevi. Çipin programında onun yerine', en: 'This belongs to the program of a board. In the program of a chip write' };
const instead = (what: string) => ({ tr: `${BOARD.tr} ${what} yaz.`, en: `${BOARD.en} ${what} instead.` });
const FAR = { tr: 'Çipler burada kartın belleğine bakamaz. Veriyi bir pin, I2C, SPI ya da seri hat üzerinden al.', en: 'Chips cannot look into the memory of the board here. Get the data over a pin, I2C, SPI or a serial line.' };
/** What to say about names that a chip does not have. */
export const CHIP_HINTS = {
  digitalWrite: instead('pin_write(pin, HIGH)'),
  digitalRead: instead('pin_read(pin)'),
  analogRead: instead('pin_adc_read(pin)'),
  analogWrite: instead('pin_dac_write(pin, 2.5)'),
  pinMode: instead('pin_init("OUT", OUTPUT)'),
  attachInterrupt: instead('pin_watch(pin, &config)'),
  delay: instead('timer_start(timer, 1000, false)'),
  delayMicroseconds: instead('timer_start(timer, 10, false)'),
  millis: instead('get_sim_nanos() / 1000000'),
  micros: instead('get_sim_nanos() / 1000'),
  Serial: instead('printf("…\\n")'),
  Wire: instead('i2c_init(&config)'),
  SPI: instead('spi_init(&config)'),
  _symbol_resolve: FAR,
  _mcu_read_memory: FAR,
  _mcu_read_pc: FAR,
  _mcu_read_sp: FAR,
  _mcu_monitor_sp: FAR,
};
