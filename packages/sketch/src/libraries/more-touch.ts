import { mode, takes, write } from '../core.ts';
import type { Library } from '../library.ts';
import type { Machine } from '../machine.ts';
import { Link } from './measure-link.ts';
import type { TwoWire } from './wire.ts';

/**
 * ErriezTTP229.h: a field of 16 touch buttons over two wires. The sketch itself has to notice that something changed, with
 * an interrupt on the wire SDO that sets `keyChange`. Of several fingers it only names the one with the highest number.
 */
export const ERRIEZ_TTP229: Library = {
  code: `
class ErriezTTP229 {
public:
  volatile bool keyChange;
  ErriezTTP229() { keyChange = false; _scl = 0; _sdo = 0; }
  void begin(uint8_t sclPin, uint8_t sdoPin) {
    _scl = sclPin;
    _sdo = sdoPin;
    digitalWrite(_scl, HIGH);
    pinMode(_scl, OUTPUT);
    pinMode(_sdo, INPUT_PULLUP);
    keyChange = false;
  }
  uint8_t GetKey16() {
    uint8_t found = 0;
    for (uint8_t field = 1; field <= 16; field++) {
      digitalWrite(_scl, LOW);
      delayMicroseconds(2);
      if (digitalRead(_sdo) == LOW) found = field;
      digitalWrite(_scl, HIGH);
      delayMicroseconds(2);
    }
    // The module needs a pause until it begins again with the first field.
    delay(2);
    return found;
  }
private:
  uint8_t _scl, _sdo;
};
`,
};

const CAP = { MAIN: 0x00, SENINPUTSTATUS: 0x03, MTBLK: 0x2a, STANDBYCFG: 0x41, LEDLINK: 0x72, LEDPOL: 0x73, PRODID: 0xfd, MANUID: 0xfe, REV: 0xff };

class Cap extends Link {
  private readonly reset: number;
  private readonly overSpi: boolean;
  constructor(reset: number, overSpi = false) {
    super(0x29);
    this.reset = reset;
    this.overSpi = overSpi;
  }
  start(m: Machine, address: number, wire?: TwoWire): number {
    if (this.overSpi) {
      m.world.note('cap1188 spi', 'CAP1188 burada yalnız I2C ile konuşur. AD pinini boş bırak, SDA ve SCK kablolarını bağla ve Adafruit_CAP1188 cap; yaz.', 'The CAP1188 only talks over I2C here. Leave AD free, connect SDA and SCK and write Adafruit_CAP1188 cap;');
      return 0;
    }
    if (this.reset >= 0) {
      mode(m, this.reset, 'out');
      for (const level of [0, 1, 0]) {
        write(m, this.reset, level);
        m.time += 100_000;
        // The chip has to see each step.
        m.world.level(this.reset);
      }
    }
    if (!this.begin(m, address, wire)) return 0;
    const [product, maker, kind] = [CAP.PRODID, CAP.MANUID, CAP.REV].map((at) => this.byte(m, at));
    if (product !== 0x50 || maker !== 0x5d || kind !== 0x83) return 0;
    // Any number of fingers, lights that follow the fingers, and quicker looks.
    this.write(m, CAP.MTBLK, 0);
    this.write(m, CAP.LEDLINK, 0xff);
    this.write(m, CAP.STANDBYCFG, 0x30);
    return 1;
  }
  touched(m: Machine): number {
    const seen = this.byte(m, CAP.SENINPUTSTATUS);
    if (seen) this.change(m, CAP.MAIN, 1, 0);
    return seen;
  }
}

/** Adafruit_CAP1188.h: eight touch fields over I2C. */
export const ADAFRUIT_CAP1188: Library = {
  classes: {
    Adafruit_CAP1188: {
      make: {
        '(int8_t resetpin = -1)': (_m: Machine, reset: number) => new Cap(reset),
        '(int8_t cspin, int8_t resetpin, SPIClass* theSPI)': (_m: Machine, _cs: number, reset: number) => new Cap(reset, true),
        '(int8_t clkpin, int8_t misopin, int8_t mosipin, int8_t cspin, int8_t resetpin)': (_m: Machine, _clk: number, _miso: number, _mosi: number, _cs: number, reset: number) => new Cap(reset, true),
      },
      methods: {
        'bool begin(uint8_t i2caddr = 41)': (m: Machine, d: Cap, address: number) => d.start(m, address),
        'bool begin(uint8_t i2caddr, TwoWire* theWire)': (m: Machine, d: Cap, address: number, wire: { at: unknown[]; i: number }) => d.start(m, address, wire.at[wire.i] as TwoWire),
        'uint8_t readRegister(uint8_t reg)': (m: Machine, d: Cap, at: number) => d.byte(m, at),
        'void writeRegister(uint8_t reg, uint8_t value)': (m: Machine, d: Cap, at: number, value: number) => void d.write(m, at, value),
        'uint8_t touched()': (m: Machine, d: Cap) => (takes(m, 4), d.touched(m)),
        'void LEDpolarity(uint8_t x)': (m: Machine, d: Cap, x: number) => void d.write(m, CAP.LEDPOL, x),
      },
    },
  },
  constants: { CAP1188_I2CADDR: 0x29, ...Object.fromEntries(Object.entries(CAP).map(([name, at]) => [`CAP1188_${name}`, at])), CAP1188_MAIN_INT: 0x01, CAP1188_LEDPOL: 0x73 },
  needs: ['Wire.h', 'SPI.h'],
};
