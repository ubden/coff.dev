import type { Library } from '../library.ts';
import type { Machine } from '../machine.ts';
import { Link } from './measure-link.ts';

/** The program starts the wires itself, so nothing is said about a missing first step. */
class Luna extends Link {
  override begun = true;

  /** One byte of the sensor, -1 without an answer. */
  get(m: Machine, at: number, address: number): number {
    this.address = address;
    const byte = this.byte(m, at);
    return this.lost ? this.none(m) : byte;
  }
  put(m: Machine, at: number, address: number, value: number): number {
    this.address = address;
    return this.write(m, at, value) ? this.none(m) : 1;
  }
  private none(m: Machine): -1 {
    m.world.note('luna', "TF-Luna I2C'den cevap vermiyor. 5 numaralı teli GND'ye bağlı mı? Bağlı değilse sensör seri hattı kullanır ve I2C'yi dinlemez.", 'The TF-Luna does not answer over I2C. Is its wire number 5 connected to GND? If not, the sensor uses the serial line and does not listen to I2C.');
    return -1;
  }
}

/** TFLI2C.h by Bud Ryerson. */
export const TFLI2C: Library = {
  classes: {
    _MotionLuna: {
      make: { '()': () => new Luna(0x10) },
      methods: {
        'int get(uint8_t at, uint8_t address)': (m: Machine, d: Luna, at: number, address: number) => d.get(m, at, address),
        'int put(uint8_t at, uint8_t address, uint8_t value)': (m: Machine, d: Luna, at: number, address: number, value: number) => d.put(m, at, address, value),
      },
    },
  },
  code: `
class TFLI2C {
public:
  TFLI2C() { _state = 0; }
  bool getData(int16_t &dist, int16_t &flux, int16_t &temp, uint8_t addr) {
    _state = 0;
    for (uint8_t i = 0; i < 6; i++) { if (!readReg(i, addr)) return false; _data[i] = _reply; }
    dist = _data[0] + (_data[1] << 8);
    flux = _data[2] + (_data[3] << 8);
    // The library makes whole degrees Fahrenheit of it.
    temp = (uint8_t)((int16_t)(_data[4] + (_data[5] << 8)) / 100 * 9 / 5) + 32;
    if (flux == -1) _state = 11;
    else if (flux < 100) _state = 10;
    return _state == 0;
  }
  bool getData(int16_t &dist, uint8_t addr) { int16_t flux, temp; return getData(dist, flux, temp, addr); }
  bool readReg(uint8_t nmbr, uint8_t addr) { int v = _way.get(nmbr, addr); if (v < 0) { _state = 8; return false; } _reply = v; return true; }
  bool writeReg(uint8_t nmbr, uint8_t addr, uint8_t data) { if (_way.put(nmbr, addr, data) < 0) { _state = 8; return false; } return true; }
  bool Get_Firmware_Version(uint8_t ver[], uint8_t adr) { return _many(0x0A, ver, 3, adr); }
  bool Get_Prod_Code(uint8_t cod[], uint8_t adr) { return _many(0x10, cod, 14, adr); }
  bool Get_Frame_Rate(uint16_t &frm, uint8_t adr) { return _two(0x26, frm, adr); }
  bool Get_Time(uint16_t &tim, uint8_t adr) { return _two(0x06, tim, adr); }
  bool Set_Frame_Rate(uint16_t &frm, uint8_t adr) { return writeReg(0x26, adr, frm & 255) && writeReg(0x27, adr, frm >> 8); }
  bool Set_I2C_Addr(uint8_t adrNew, uint8_t adr) { return writeReg(0x22, adr, adrNew); }
  bool Set_Enable(uint8_t adr) { return writeReg(0x25, adr, 1); }
  bool Set_Disable(uint8_t adr) { return writeReg(0x25, adr, 0); }
  bool Soft_Reset(uint8_t adr) { return writeReg(0x21, adr, 2); }
  bool Hard_Reset(uint8_t adr) { return writeReg(0x29, adr, 1); }
  bool Save_Settings(uint8_t adr) { return writeReg(0x20, adr, 1); }
  bool Set_Cont_Mode(uint8_t adr) { return writeReg(0x23, adr, 0); }
  bool Set_Trig_Mode(uint8_t adr) { return writeReg(0x23, adr, 1); }
  bool Set_Trigger(uint8_t adr) { return writeReg(0x24, adr, 1); }
  void printStatus() {
    Serial.print("Status: ");
    switch (_state) {
      case 0: Serial.print("READY"); break;
      case 8: Serial.print("I2C-WRITE"); break;
      case 10: Serial.print("Signal weak"); break;
      case 11: Serial.print("Signal strong"); break;
      default: Serial.print("OTHER");
    }
  }
  void printDataArray() {
    printStatus();
    Serial.print(" Data:");
    for (uint8_t i = 0; i < 6; i++) { Serial.print(_data[i] < 16 ? " 0" : " "); Serial.print(_data[i], HEX); }
    Serial.println();
  }
private:
  _MotionLuna _way;
  uint8_t _state;
  uint8_t _reply;
  uint8_t _data[6];
  bool _many(uint8_t at, uint8_t *to, uint8_t count, uint8_t adr) { for (uint8_t i = 0; i < count; i++) { if (!readReg(at + i, adr)) return false; to[i] = _reply; } return true; }
  bool _two(uint8_t at, uint16_t &to, uint8_t adr) { if (!readReg(at, adr)) return false; to = _reply; if (!readReg(at + 1, adr)) return false; to += _reply << 8; return true; }
};`,
  constants: { TFL_DEF_ADR: 0x10, TFL_DEF_ADDR: 0x10, TFL_DEF_FPS: 100, FPS_1: 1, FPS_2: 2, FPS_3: 3, FPS_4: 4, FPS_5: 5, FPS_6: 6, FPS_7: 7, FPS_8: 8, FPS_9: 9, FPS_10: 10, FPS_35: 35, FPS_50: 50, FPS_100: 100, FPS_125: 125, FPS_250: 250, TFL_READY: 0, TFL_WEAK: 10, TFL_STRONG: 11 },
  needs: ['Wire.h'],
};
