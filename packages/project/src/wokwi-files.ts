import type { Text } from '@coff/catalog';

// Readers for the small text files next to a diagram.json: wokwi.toml, libraries.txt and scenarios in YAML. Each reads the
// part of its format that such files use, never runs anything, and gives plain values back.

/** A line that cannot be read. */
export class Unreadable extends Error {
  readonly line: number;
  readonly text: Text;
  constructor(line: number, text: Text) {
    super(`line ${line}: ${text.en}`);
    this.line = line;
    this.text = text;
  }
}

const LONGEST = 200_000;
const MOST_LINES = 5000;
const DEEPEST = 12;

// ---- TOML ----

/** Tables by their name, those with several entries as a list: `mcu` for `[[mcu]]`. */
export type Tables = Record<string, Record<string, unknown>[]>;

/** Reads tables, texts, numbers and yes or no. Everything else in the file is stepped over. */
export function readToml(text: string): Tables {
  const tables = Object.create(null) as Tables;
  let here: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
  tables[''] = [here];
  for (const raw of text.slice(0, LONGEST).split(/\r?\n/).slice(0, MOST_LINES)) {
    const line = raw.trim();
    const table = /^\[(\[)?\s*([\w.\- "']+?)\s*\]?\]\s*(?:#.*)?$/.exec(line);
    if (table) {
      const name = table[2]!.replace(/["'\s]/g, '');
      here = Object.create(null) as Record<string, unknown>;
      (tables[name] ??= []).push(here);
      continue;
    }
    const pair = /^([\w-]+)\s*=\s*(.+)$/.exec(line);
    if (!pair) continue;
    const value = tomlValue(pair[2]!);
    if (value !== undefined) here[pair[1]!] = value;
  }
  return tables;
}

function tomlValue(text: string): unknown {
  const words = /^"((?:[^"\\]|\\.)*)"|^'([^']*)'/.exec(text);
  if (words) return words[2] ?? words[1]!.replace(/\\(.)/g, (_, c: string) => ({ n: '\n', t: '\t' })[c] ?? c);
  const plain = text.replace(/\s*#.*$/, '').trim();
  if (plain === 'true' || plain === 'false') return plain === 'true';
  const number = Number(plain.replaceAll('_', ''));
  return plain && Number.isFinite(number) ? number : undefined;
}

// ---- YAML ----

interface Row {
  line: number;
  indent: number;
  text: string;
}

/** Reads lists, pairs, texts and numbers, by lines or in brackets. Throws `Unreadable` with the line. */
export function readYaml(text: string): unknown {
  if (text.length > LONGEST) throw new Unreadable(1, { tr: 'dosya çok uzun', en: 'the file is too long' });
  const rows: Row[] = [];
  text.replace(/^\uFEFF/, '').split(/\r?\n/).slice(0, MOST_LINES).forEach((raw, i) => {
    const line = withoutNote(raw);
    if (!line.trim() || /^(---|\.\.\.)\s*$/.test(line)) return;
    if (/^\s*\t/.test(line)) throw new Unreadable(i + 1, { tr: 'satır başında sekme yerine boşluk olmalı', en: 'lines have to start with spaces, not with tabs' });
    rows.push({ line: i + 1, indent: line.length - line.trimStart().length, text: line.trim() });
  });
  let at = 0;

  const block = (indent: number, depth: number): unknown => {
    if (depth > DEEPEST) throw new Unreadable(rows[at]?.line ?? 1, { tr: 'çok fazla iç içe', en: 'too many levels' });
    const first = rows[at]!;
    if (/^-(\s|$)/.test(first.text)) {
      const list: unknown[] = [];
      while (at < rows.length && rows[at]!.indent === indent && /^-(\s|$)/.test(rows[at]!.text)) {
        const row = rows[at]!;
        const rest = row.text.slice(1).trimStart();
        if (!rest) {
          at++;
          list.push(at < rows.length && rows[at]!.indent > indent ? block(rows[at]!.indent, depth + 1) : null);
        } else if (keyOf(rest)) {
          // `- key: value` begins pairs that stand as far to the right as this key.
          const inner = indent + (row.text.length - rest.length);
          rows[at] = { ...row, indent: inner, text: rest };
          list.push(block(inner, depth + 1));
        } else {
          at++;
          list.push(scalar(rest, row.line));
        }
      }
      return list;
    }
    if (!keyOf(first.text)) {
      at++;
      return scalar(first.text, first.line);
    }
    const all = Object.create(null) as Record<string, unknown>;
    while (at < rows.length && rows[at]!.indent === indent) {
      const row = rows[at]!;
      const pair = keyOf(row.text);
      if (!pair) throw new Unreadable(row.line, { tr: 'burada "ad: değer" olmalı', en: 'here has to be "name: value"' });
      const [key, rest] = pair;
      at++;
      if (rest === '|' || rest === '>' || rest === '|-' || rest === '>-') {
        const lines: string[] = [];
        const own = rows[at]?.indent ?? 0;
        while (at < rows.length && rows[at]!.indent > indent) lines.push(' '.repeat(Math.max(0, rows[at]!.indent - own)) + rows[at++]!.text);
        all[key] = lines.join(rest[0] === '|' ? '\n' : ' ') + (rest[1] || !lines.length ? '' : '\n');
      } else if (rest) all[key] = scalar(rest, row.line);
      else {
        const next = rows[at];
        // A list may stand right below its name.
        const deeper = next && (next.indent > indent || (next.indent === indent && /^-(\s|$)/.test(next.text)));
        all[key] = deeper ? block(next.indent, depth + 1) : null;
      }
    }
    if (at < rows.length && rows[at]!.indent > indent) throw new Unreadable(rows[at]!.line, { tr: 'bu satır fazla içeride', en: 'this line stands too far to the right' });
    return all;
  };
  if (!rows.length) return null;
  const value = block(rows[0]!.indent, 0);
  if (at < rows.length) throw new Unreadable(rows[at]!.line, { tr: 'bu satır yukarıdakilerle aynı hizada değil', en: 'this line is not in line with those above' });
  return value;
}

/** Cuts off what stands behind a `#`, unless this is part of a text. */
function withoutNote(line: string): string {
  let quote = '';
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!;
    if (quote) {
      if (c === '\\' && quote === '"') i++;
      else if (c === quote) quote = '';
    } else if ((c === '"' || c === "'") && (i === 0 || /[\s:[{,-]/.test(line[i - 1]!))) quote = c;
    else if (c === '#' && (i === 0 || /\s/.test(line[i - 1]!))) return line.slice(0, i).trimEnd();
  }
  return line.trimEnd();
}

const keyOf = (text: string): [string, string] | undefined => {
  const m = /^(?:"([^"]*)"|'([^']*)'|([^\s"'[\]{},#&*!|>%@`-][^:]*|-[^\s:][^:]*))\s*:(?:\s+(.*))?$/.exec(text);
  return m ? [(m[1] ?? m[2] ?? m[3]!).trim(), m[4] ?? ''] : undefined;
};

function scalar(text: string, line: number): unknown {
  let at = 0;
  const bad = (): never => {
    throw new Unreadable(line, { tr: `"${text.slice(0, 40)}" okunamıyor`, en: `cannot read "${text.slice(0, 40)}"` });
  };
  const skip = () => void (at += /^\s*/.exec(text.slice(at))![0].length);
  const value = (ends: RegExp | undefined, depth: number): unknown => {
    skip();
    const c = text[at];
    if (depth > DEEPEST || c === undefined || c === '&' || c === '*' || c === '!') return bad();
    if (c === '[' || c === '{') {
      const list: unknown[] = [];
      const all = Object.create(null) as Record<string, unknown>;
      const close = c === '[' ? ']' : '}';
      at++;
      for (skip(); text[at] !== close; skip()) {
        if (c === '[') list.push(value(/[,\]]/, depth + 1));
        else {
          const key = String(value(/:/, depth + 1));
          skip();
          if (text[at++] !== ':') bad();
          all[key] = value(/[,}]/, depth + 1);
        }
        skip();
        if (text[at] === ',') at++;
        else if (text[at] !== close) bad();
      }
      at++;
      return c === '[' ? list : all;
    }
    if (c === '"' || c === "'") {
      const m = (c === '"' ? /^"((?:[^"\\]|\\.)*)"/ : /^'((?:[^']|'')*)'/).exec(text.slice(at));
      if (!m) return bad();
      at += m[0].length;
      return c === "'" ? m[1]!.replaceAll("''", "'") : m[1]!.replace(/\\(x[0-9a-fA-F]{2}|u[0-9a-fA-F]{4}|.)/g, (_, e: string) => (e.length > 1 ? String.fromCharCode(parseInt(e.slice(1), 16)) : ({ n: '\n', r: '\r', t: '\t', 0: '\0' })[e] ?? e));
    }
    const rest = text.slice(at);
    const end = ends ? rest.search(ends) : -1;
    const word = (end < 0 ? rest : rest.slice(0, end)).trim();
    at += end < 0 ? rest.length : end;
    if (word === 'true' || word === 'false') return word === 'true';
    if (word === '' || word === 'null' || word === '~') return null;
    const number = Number(word);
    return Number.isFinite(number) ? number : word;
  };
  const all = value(undefined, 0);
  skip();
  return at < text.length ? bad() : all;
}

// ---- libraries.txt ----

export interface Named {
  name: string;
  version?: string;
  /** Kept on the server of the other tool and not part of its files. */
  custom?: boolean;
}

export const readNames = (text: string): Named[] =>
  text.slice(0, LONGEST).split(/\r?\n/).flatMap((raw): Named[] => {
    const line = raw.replace(/#.*$/, '').trim();
    const [name = '', version] = line.split('@').map((w) => w.trim());
    if (!name || name.length > 100) return [];
    return [{ name, ...(version && (/^wokwi:/.test(version) ? { custom: true } : { version })) }];
  }).slice(0, 100);

/** What a library is called in the list of the Arduino IDE, where its header has quite another name. */
const HEADERS: Record<string, string> = {
  'Adafruit ADXL345': 'Adafruit_ADXL345_U.h', 'Adafruit EPD': 'Adafruit_ThinkInk.h', 'Adafruit HMC5883 Unified': 'Adafruit_HMC5883_U.h',
  'Adafruit LED Backpack Library': 'Adafruit_LEDBackpack.h', 'Adafruit MCP23017 Arduino Library': 'Adafruit_MCP23X17.h', 'Adafruit PCD8544 Nokia 5110 LCD library': 'Adafruit_PCD8544.h',
  'Adafruit PM25 AQI Sensor': 'Adafruit_PM25AQI.h', 'Adafruit ST7735 and ST7789 Library': 'Adafruit_ST7789.h', 'Adafruit TSL2561': 'Adafruit_TSL2561_U.h', 'Adafruit Unified Sensor': 'Adafruit_Sensor.h',
  'Async TCP': 'AsyncTCP.h', 'BSEC Software Library': 'bsec.h', BSEC2: 'bsec2.h', 'DHT sensor library': 'DHT.h', 'DHT sensor library for ESPx': 'DHTesp.h', 'ESP Async WebServer': 'ESPAsyncWebServer.h',
  'GFX Library for Arduino': 'Arduino_GFX_Library.h', GxEPD2: 'GxEPD2_BW.h', HX711_ADC: '', 'HX711 Arduino Library': 'HX711.h', 'Low-Power': 'LowPower.h', 'PMS Library': 'PMS.h', 'RevEng PAJ7620': 'RevEng_PAJ7620.h',
  'Sensirion I2C SCD4x': 'SensirionI2cScd4x.h', 'SparkFun Ambient Light Sensor Arduino Library': 'SparkFun_VEML7700_Arduino_Library.h', 'SparkFun CCS811 Arduino Library': 'SparkFunCCS811.h',
  'SparkFun High Precision Temperature Sensor TMP117 Qwiic': 'SparkFun_TMP117.h', 'SparkFun HTU21D Humidity and Temperature Sensor Breakout': 'SparkFunHTU21D.h', 'SparkFun LSM6DS3 Breakout': 'SparkFunLSM6DS3.h',
  'SparkFun MAX3010x Pulse and Proximity Sensor Library': 'MAX30105.h', 'SparkFun TMP102 Breakout': 'SparkFunTMP102.h', 'SparkFun VL53L1X 4m Laser Distance Sensor': 'SparkFun_VL53L1X.h',
  Time: 'TimeLib.h', TM1637: 'TM1637Display.h', U8g2: 'U8g2lib.h', WebSockets: 'WebSocketsServer.h',
};
/** Libraries that others bring along. A program does not write them at its top. */
const SILENT = new Set(['Adafruit BusIO']);
/** What to take for a library that is not built in. */
const INSTEAD: Record<string, Text> = {
  SdFat: { tr: 'SD kütüphanesi aynı işi yapar.', en: 'The SD library does the same.' },
  'Adafruit FT6206 Library': { tr: 'Dokunmatik ekran için XPT2046_Touchscreen ya da TFT_eSPI kullan.', en: 'For a display that feels fingers take XPT2046_Touchscreen or TFT_eSPI.' },
  HX711_ADC: { tr: 'HX711 kütüphanesi aynı çipi okur.', en: 'The HX711 library reads the same chip.' },
  IRremoteESP8266: { tr: 'IRremote kütüphanesi ESP32 kartlarında da çalışır.', en: 'The IRremote library works on ESP32 boards too.' },
  SevSeg: { tr: 'Rakamları kendi kodunla yak ya da TM1637 ekranı kullan.', en: 'Light the digits with code of your own, or take a TM1637 display.' },
};

/** `built`: comes with Coff.dev. `own`: its files are in the project. `silent`: nothing has to be done. */
export interface LibraryState extends Named {
  state: 'built' | 'own' | 'missing' | 'silent';
  header?: string;
  instead?: Text;
}

const plain = (name: string): string => name.toLowerCase().replace(/\.h(pp)?$/, '').replace(/[^a-z0-9]+/g, '').replace(/(arduino)?library$/, '');

/** Says for each library whether it is there. `headers`: names that a program can include here, `own`: libraries in the project. */
export function whichLibraries(names: readonly Named[], headers: readonly string[], own: readonly string[] = []): LibraryState[] {
  const known = new Map(headers.map((h) => [plain(h), h]));
  const mine = new Set(own.map(plain));
  const table = new Map(Object.entries(HEADERS).map(([n, h]) => [plain(n), h]));
  return names.map((n): LibraryState => {
    const key = plain(n.name);
    if (mine.has(key)) return { ...n, state: 'own' };
    if (SILENT.has(n.name)) return { ...n, state: 'silent' };
    const header = known.get(key) ?? headers.find((h) => h === table.get(key));
    if (header) return { ...n, state: 'built', header };
    const instead = Object.hasOwn(INSTEAD, n.name) ? INSTEAD[n.name] : undefined;
    return { ...n, state: 'missing', ...(instead && { instead }) };
  });
}

/** Headers whose library has another name than the header itself, and those that a board brings along (empty). */
const NAMES: Record<string, string> = {
  ...Object.fromEntries(Object.entries(HEADERS).filter(([, h]) => h).map(([n, h]) => [h, n])),
  'Adafruit_GFX.h': 'Adafruit GFX Library', 'Adafruit_BME280.h': 'Adafruit BME280 Library', 'Adafruit_BMP280.h': 'Adafruit BMP280 Library', 'Adafruit_MPU6050.h': 'Adafruit MPU6050', 'Adafruit_NeoPixel.h': 'Adafruit NeoPixel', 'Adafruit_SSD1306.h': 'Adafruit SSD1306',
  'Adafruit_ST7735.h': 'Adafruit ST7735 and ST7789 Library', 'Adafruit_ILI9341.h': 'Adafruit ILI9341', 'LiquidCrystal_I2C.h': 'LiquidCrystal I2C', 'Adafruit_PWMServoDriver.h': 'Adafruit PWM Servo Driver Library', 'Adafruit_ADS1X15.h': 'Adafruit ADS1X15', 'Adafruit_INA219.h': 'Adafruit INA219',
  'Adafruit_MCP3008.h': 'Adafruit MCP3008', 'Adafruit_SHT31.h': 'Adafruit SHT31 Library', 'Adafruit_AHTX0.h': 'Adafruit AHTX0', 'HX711.h': 'HX711', 'TinyGPS++.h': 'TinyGPSPlus', 'MD_MAX72xx.h': 'MD_MAX72XX',
};
const SAME = ['Servo', 'ESP32Servo', 'Stepper', 'AccelStepper', 'LiquidCrystal', 'FastLED', 'OneWire', 'DallasTemperature', 'BH1750', 'MPU6050', 'MPU6050_light', 'LedControl', 'TFT_eSPI', 'NewPing', 'VL53L0X', 'VL53L1X', 'RTClib', 'Keypad', 'Encoder', 'Bounce2', 'ezButton', 'OneButton', 'MFRC522', 'IRremote', 'TimerOne', 'MsTimer2', 'PCF8574', 'RF24', 'LoRa', 'NTPClient', 'WiFiManager', 'AsyncTCP', 'ESPAsyncWebServer', 'PubSubClient', 'ArduinoJson', 'Arduino_JSON', 'MD_Parola', 'TM1638plus', 'AS5600'];

/** The libraries for a libraries.txt that these programs ask for. Those that a board brings along are not in it. */
export function libraryNames(texts: readonly string[]): string[] {
  const out = new Set<string>();
  for (const text of texts)
    for (const [, header] of text.matchAll(/^[ \t]*#[ \t]*include[ \t]*[<"]([^>"\n]+)[>"]/gm)) {
      const name = Object.hasOwn(NAMES, header!) ? NAMES[header!]! : SAME.find((n) => `${n}.h` === header);
      if (name) out.add(name);
    }
  return [...out].sort((a, b) => a.localeCompare(b));
}
