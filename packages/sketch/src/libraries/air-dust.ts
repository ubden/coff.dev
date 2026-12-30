import { dioxideSum } from '../devices/air-dust.ts';
import { type SerialLine, takes } from '../core.ts';
import type { Library } from '../library.ts';
import type { Machine } from '../machine.ts';
import { pointed } from './air-link.ts';
import { pairOf, put, until } from './measure-link.ts';
import { say } from './radio-help.ts';

/** Says so when nobody has started the serial line. */
function started(m: Machine, line: SerialLine | undefined, name: string): line is SerialLine {
  if (line?.baud) return true;
  m.world.note(`line ${name}`, `${name} ile konuşulmuyor, çünkü seri hat başlatılmadı. setup içinde önce hattı 9600 ile başlat.`, `Nobody talks to the ${name} because its serial line was never started. Start the line with 9600 in setup first.`);
  return false;
}

/** The dust sensor as a program sees it. */
class Dust {
  readonly line: SerialLine;
  private box: number[] = [];
  constructor(line: SerialLine) {
    this.line = line;
  }

  order(m: Machine, code: number, value: number): void {
    if (!started(m, this.line, 'PMS5003')) return;
    const bytes = [0x42, 0x4d, code, 0, value];
    const sum = bytes.reduce((all, b) => all + b, 0);
    this.line.write(m, String.fromCharCode(...bytes, sum >> 8, sum & 255));
  }

  /** The 15 numbers of the next whole message after its two start signs, with the sum at the end. Undefined while none is there. */
  look(m: Machine): number[] | undefined {
    takes(m, 12, 1.5);
    if (!started(m, this.line, 'PMS5003')) return undefined;
    this.box.push(...this.line.inbox(m).splice(0));
    for (;;) {
      const from = this.box.findIndex((b, i) => b === 0x42 && (this.box[i + 1] ?? 0x4d) === 0x4d);
      this.box.splice(0, from < 0 ? this.box.length : from);
      if (this.box.length < 32) return undefined;
      const bytes = this.box.slice(0, 32);
      const right = pairOf(bytes, 2) === 28 && bytes.slice(0, 30).reduce((sum, b) => sum + b, 0) === pairOf(bytes, 30);
      this.box.splice(0, right ? 32 : 2);
      if (right) return Array.from({ length: 15 }, (_, i) => pairOf(bytes, 2 + 2 * i));
    }
  }

  /** Fills the struct of the program. `make` says what of the message goes into it. */
  give(m: Machine, to: unknown, make = (words: number[]) => words.slice(1, 7)): number {
    const found = this.look(m);
    if (!found) return 0;
    if (m.time < 30e6) m.world.note('dust early', 'PMS5003 yeni açıldı. Vantilatörü içeriye yeni hava çekene kadar değerler oturmaz: açıldıktan 30 saniye sonrasını kullan.', 'The PMS5003 has just started. Its values are not steady until the fan has brought in new air: use them from 30 seconds after the start.');
    put(to, make(found));
    return 1;
  }
}

/** Its message holds the numbers of grains as well. The library leaves them out, so they are left out here too. */
const PMS: Library = {
  code: 'struct DATA { uint16_t PM_SP_UG_1_0; uint16_t PM_SP_UG_2_5; uint16_t PM_SP_UG_10_0; uint16_t PM_AE_UG_1_0; uint16_t PM_AE_UG_2_5; uint16_t PM_AE_UG_10_0; };',
  constants: { 'PMS::SINGLE_RESPONSE_TIME': 1000, 'PMS::TOTAL_RESPONSE_TIME': 10_000, 'PMS::STEADY_RESPONSE_TIME': 30_000, 'PMS::BAUD_RATE': 9600 },
  classes: {
    PMS: {
      make: { '(Stream stream)': (_m: Machine, line: SerialLine) => new Dust(line) },
      methods: {
        'void sleep()': (m: Machine, d: Dust) => d.order(m, 0xe4, 0),
        'void wakeUp()': (m: Machine, d: Dust) => d.order(m, 0xe4, 1),
        'void activeMode()': (m: Machine, d: Dust) => d.order(m, 0xe1, 1),
        'void passiveMode()': (m: Machine, d: Dust) => d.order(m, 0xe1, 0),
        'void requestRead()': (m: Machine, d: Dust) => d.order(m, 0xe2, 0),
        'bool read(DATA& data)': (m: Machine, d: Dust, to: unknown) => d.give(m, to),
        'bool readUntil(DATA& data, uint16_t timeout = 1000)': (m: Machine, d: Dust, to: unknown, most: number) => until(m, most * 1000, 1000, () => d.give(m, to) || undefined, 0),
      },
    },
  },
};

/** Where the seven steps of an air quality index begin and end. */
const STEPS = [0, 50, 100, 150, 200, 300, 400, 500];
/** The amounts in µg/m³ at which those steps end, for dust below 2.5 and below 10 thousandths of a millimetre. */
const [US_FINE, US_COARSE, CHINA] = [
  [12, 35.4, 55.4, 150.4, 250.4, 350.4, 500.4],
  [55, 155, 255, 355, 425, 505, 605],
  [35, 75, 115, 150, 250, 350, 500],
];
/** The index of an amount: a straight line inside each step. `gap` is how far apart one step ends and the next begins. */
function airIndex(dust: number, ends: readonly number[], gap = 0, below = false): number {
  const step = ends.findIndex((end) => (below ? dust < end : dust <= end));
  // The library says 99999 above the last step, and that does not fit into 16 bits.
  if (step < 0) return 99999 & 0xffff;
  const from = step ? ends[step - 1]! + gap : 0;
  const low = step ? STEPS[step]! + 1 : 0;
  return Math.round(low + ((dust - from) / (ends[step]! - from)) * (STEPS[step + 1]! - low));
}

/** The same sensor in the library of Adafruit. It has a relative that talks over two wires, this one does not. */
class AdaDust {
  line: Dust | undefined;
  /** A second `begin` gives false, like in the real library. */
  begin(line: SerialLine): number {
    if (this.line) return 0;
    this.line = new Dust(line);
    return 1;
  }
  read(m: Machine, to: unknown): number {
    if (!this.line) {
      m.world.note('dust begin', 'PMS5003 okunamıyor, çünkü setup içinde ….begin_UART(…); yok.', 'The PMS5003 cannot be read because ….begin_UART(…); is missing in setup.');
      return 0;
    }
    return this.line.give(m, to, (words) => [...words, airIndex(words[5]!, US_FINE, 0.1), airIndex(words[6]!, US_COARSE, 0, true), airIndex(words[5]!, CHINA), airIndex(words[6]!, CHINA)]);
  }
}

const PM25: Library = {
  code: `typedef struct PMSAQIdata { uint16_t framelen; uint16_t pm10_standard, pm25_standard, pm100_standard; uint16_t pm10_env, pm25_env, pm100_env; uint16_t particles_03um, particles_05um, particles_10um, particles_25um, particles_50um, particles_100um; uint16_t unused; uint16_t checksum; uint16_t aqi_pm25_us, aqi_pm100_us, aqi_pm25_china, aqi_pm100_china; } PM25_AQI_Data;`,
  classes: {
    Adafruit_PM25AQI: {
      make: { '()': () => new AdaDust() },
      methods: {
        'bool begin_UART(Stream* theStream)': (_m: Machine, d: AdaDust, line: unknown) => d.begin(pointed<SerialLine>(line)!),
        ...Object.fromEntries(['bool begin_I2C()', 'bool begin_I2C(TwoWire* theWire)'].map((name) => [name, (m: Machine) => {
          m.world.note('dust wires', 'PMS5003 iki telle (I2C) konuşmaz, seri hatla konuşur. begin_I2C yerine hattı başlat ve begin_UART(&hat) yaz.', 'The PMS5003 does not talk over two wires (I2C) but over a serial line. Start the line and write begin_UART(&line) instead of begin_I2C.');
          return 0;
        }])),
        'bool read(PM25_AQI_Data* data)': (m: Machine, d: AdaDust, to: unknown) => d.read(m, to),
      },
    },
  },
  needs: ['Wire.h'],
};

/** What `errorCode` says after each question. */
const [OK, TIMEOUT, MATCH, CRC, FILTER] = [1, 2, 3, 4, 5];
/** Microseconds that the library waits for an answer. */
const PATIENCE = 5e5;

/** The carbon dioxide sensor as a program sees it. */
class Dioxide {
  line: SerialLine | undefined;
  errorCode = 0;
  /** `setFilter`: values of the first minute are left out (`hides`) or only get the error code 5. */
  filters = false;
  hides = true;
  /** `printCommunication`: every message is printed as well, in one of the two ways of writing numbers. */
  prints: 'dec' | 'hex' | undefined;
  /** The last answer to each question. */
  private readonly last = new Map<number, number[]>();

  private print(m: Machine, sent: boolean, bytes: readonly number[]): void {
    if (!this.prints) return;
    const text = this.prints === 'dec' ? `DEC: ${bytes.join(' ')}` : bytes.map((b) => `0x${b < 16 ? '0' : ''}${b.toString(16).toUpperCase()}`).join(' ');
    say(m, `${sent ? 'Sent << ' : 'Received >> '}${text}  \r\n`);
  }

  /** Sends a question and gives the number out of the 9 bytes that come back, or 0. */
  ask(m: Machine, code: number, read: (bytes: number[]) => unknown, ...values: number[]): unknown {
    takes(m, 40, 3);
    const { line } = this;
    if (!started(m, line, 'MH-Z19')) return ((this.errorCode = TIMEOUT), 0);
    // An old answer that nobody has read would be taken for the new one.
    line.inbox(m).splice(0);
    this.tell(m, code, ...values);
    const end = m.time + PATIENCE;
    return until(
      m,
      Infinity,
      1000,
      () => {
        const box = line.inbox(m);
        if (box.length < 9) return m.time < end ? undefined : ((this.errorCode = TIMEOUT), 0);
        const found = box.splice(0, 9);
        this.print(m, false, found);
        this.errorCode = dioxideSum(found) !== found[8] ? CRC : found[0] !== 0xff || found[1] !== code ? MATCH : OK;
        if (this.errorCode !== OK) return 0;
        this.last.set(code, found);
        return read(found) ?? 0;
      },
      0,
    );
  }
  /** The same, or the last answer when the program does not want a new one. */
  get(m: Machine, code: number, fresh: number, read: (bytes: number[]) => number): unknown {
    const old = this.last.get(code);
    return fresh || !old ? this.ask(m, code, read) : read(old);
  }

  dioxide(m: Machine, open: number, fresh: number): unknown {
    const at = open ? 4 : 2;
    return this.get(m, open ? 0x85 : 0x86, fresh, (b) => {
      const early = m.time < 60e6;
      if (early) m.world.note('dioxide early', 'MH-Z19 açıldıktan sonra ısınır: C modeli bir dakika, B modeli üç dakika. Bu sürede hep aynı sayıyı söyler, gerçek değer sonra gelir. Burada bir dakika yeter.', 'The MH-Z19 warms up after the start: model C for one minute, model B for three. It tells the same number all that time, the real value comes later. Here one minute is enough.');
      const found = pairOf(b, at);
      if (!this.filters || !early) return found;
      this.errorCode = FILTER;
      return this.hides ? 0 : found;
    });
  }
  /** Sends an order that the sensor does not answer. */
  tell(m: Machine, code: number, ...values: number[]): void {
    if (!started(m, this.line, 'MH-Z19')) return;
    const bytes = [0xff, 1, code, ...values, ...new Array<number>(5 - values.length).fill(0)];
    bytes.push(dioxideSum(bytes));
    this.print(m, true, bytes);
    this.line.write(m, String.fromCharCode(...bytes));
  }
}

/** Left out: the raw light values and the accuracy, because no document says how the sensor counts them. */
const MHZ19: Library = {
  constants: { RESULT_NULL: 0, RESULT_OK: OK, RESULT_TIMEOUT: TIMEOUT, RESULT_MATCH: MATCH, RESULT_CRC: CRC, RESULT_FILTER: FILTER },
  classes: {
    MHZ19: {
      make: { '()': () => new Dioxide() },
      fields: { 'byte errorCode': (d: unknown) => (d as Dioxide).errorCode },
      methods: {
        'void begin(Stream stream)': (m: Machine, d: Dioxide, line: SerialLine) => {
          d.line = line;
          return d.ask(m, 0xa0, () => 0);
        },
        'int getCO2(bool isunLimited = true, bool force = true)': (m: Machine, d: Dioxide, open: number, fresh: number) => d.dioxide(m, open, fresh),
        'float getTemperature(bool force = true)': (m: Machine, d: Dioxide, fresh: number) => d.get(m, 0x86, fresh, (b) => b[4]! - 40),
        'int getRange()': (m: Machine, d: Dioxide) => d.ask(m, 0x9b, (b) => pairOf(b, 4)),
        'void setRange(int range = 2000)': (m: Machine, d: Dioxide, range: number) => d.ask(m, 0x99, () => 0, 0, 0, 0, (range >> 8) & 255, range & 255),
        'bool getABC()': (m: Machine, d: Dioxide) => d.ask(m, 0x7d, (b) => b[7]!),
        'void autoCalibration(bool isON = true, byte ABCPeriod = 24)': (m: Machine, d: Dioxide, on: number) => d.ask(m, 0x79, () => 0, on ? 0xa0 : 0),
        'int getBackgroundCO2()': (m: Machine, d: Dioxide) => d.ask(m, 0x9c, (b) => pairOf(b, 4)),
        'byte getTempAdjustment()': (m: Machine, d: Dioxide) => d.ask(m, 0xa3, (b) => b[3]!),
        'void setFilter(bool isON = true, bool isCleared = true)': (_m: Machine, d: Dioxide, on: number, hides: number) => void Object.assign(d, { filters: !!on, hides: !!hides }),
        'void printCommunication(bool isDec = true, bool isPrintComm = true)': (_m: Machine, d: Dioxide, dec: number, on: number) => void (d.prints = on ? (dec ? 'dec' : 'hex') : undefined),
        'void verify()': (m: Machine, d: Dioxide) => d.ask(m, 0x85, () => 0),
        'void recoveryReset()': (m: Machine, d: Dioxide) => d.ask(m, 0x78, () => 0),
        'void zeroSpan(int span = 2000)': (m: Machine, d: Dioxide, span: number) => {
          m.world.note('dioxide span', `Bu komut gerçek sensöre "şu an havada ${span} ppm karbondioksit var" der. Havada tam bu kadar olduğunu bilmiyorsan zeroSpan satırını sil, yoksa sonraki değerler yanlış olur.`, `On a real sensor this command says "there are ${span} ppm of carbon dioxide in the air right now". Remove the line with zeroSpan unless you know that this is true, or the later values are wrong.`);
          d.tell(m, 0x88, (span >> 8) & 255, span & 255);
        },
        'void getVersion(char* rVersion)': (m: Machine, d: Dioxide, to: { at: unknown[]; i: number }) => d.ask(m, 0xa0, (b) => void b.slice(2, 6).forEach((letter, i) => (to.at[to.i + i] = letter))),
        ...Object.fromEntries(
          ['void calibrate()', 'void calibrateZero()'].map((name) => [
            name,
            (m: Machine, d: Dioxide) => {
              m.world.note('dioxide zero', 'Bu komut gerçek sensöre "şu an havada 400 ppm karbondioksit var" der. Önce sensörü en az 20 dakika açık havada çalıştır, yoksa sonraki bütün değerler yanlış olur.', 'On a real sensor this command says "there are 400 ppm of carbon dioxide in the air right now". Let the sensor run outdoors for at least 20 minutes first, or every later value is wrong.');
              d.tell(m, 0x87);
            },
          ]),
        ),
      },
    },
  },
};

export const DUST_LIBRARIES: Record<string, Library> = { 'PMS.h': PMS, 'Adafruit_PM25AQI.h': PM25, 'MHZ19.h': MHZ19 };
