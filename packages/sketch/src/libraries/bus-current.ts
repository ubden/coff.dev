import { Ina226, Ina260, Ina3221 } from '../devices/bus-current.ts';
import type { Device } from '../devices/device.ts';
import type { Functions, Library } from '../library.ts';
import type { Machine } from '../machine.ts';
import { BusLink } from './bus-link.ts';
import { until } from './measure-link.ts';
import type { TwoWire } from './wire.ts';

const SETTING = 0;
const CALIBRATION = 5;
const MASK = 6;
const LIMIT = 7;
const MAKER = 0xfe;
const KIND = 0xff;
/** Volts of one step at the resistor and at the bus. */
const SHUNT_STEP = 2.5e-6;
const BUS_STEP = 1.25e-3;

const float = Math.fround;
const comma = (n: number): string => String(+n.toPrecision(3)).replace('.', ',');

/** Tells when no current can flow through the resistor of a meter. */
function look(m: Machine, chip: string, open: boolean, plus: string, minus: string): void {
  if (open) m.world.note(`${chip} open`, `${chip} çipinin ${plus} ve ${minus} uçlarından akım geçmiyor: ölçülecek akım ${plus} ucundan girip ${minus} ucundan çıkmalı.`, `No current can flow through ${plus} and ${minus} of the ${chip}: the current to measure has to go in at ${plus} and out at ${minus}.`);
}
const pinsOf = (d: Device, channel = 0): [string, string] => {
  const { plus, minus } = d.site.item.works!.pins as Record<'plus' | 'minus', string | string[]>;
  return [[plus].flat()[channel]!, [minus].flat()[channel]!];
};

/** What all these chips have in common: a register with settings of three bits each. */
class Meter extends BusLink {
  setting(m: Machine, at: number, value: number): number {
    if (value > 7) return 0;
    const now = this.pair(m, SETTING);
    return Number(!this.lost && !this.putPair(m, SETTING, (now & ~(7 << at)) | (value << at)));
  }
  part3 = (m: Machine, at: number): number => (this.pair(m, SETTING) >> at) & 7;
  /** Sets or clears single bits of a register. */
  flag(m: Machine, place: number, bits: number, on: boolean): number {
    const now = this.pair(m, place);
    return Number(!this.lost && !this.putPair(m, place, on ? now | bits : now & ~bits));
  }
}

/** The INA226 needs to know how large the resistor is before it can count amperes. */
class Watt extends Meter {
  /** Amperes of one step. */
  step = 0;
  shunt = 0;
  most = 0;
  offset = 0;
  scale = 1;
  /** The library did not take the values for the current. */
  private refused = false;
  /** Bytes of the library INA226_WE that the program can look at. */
  flags = 0;
  correction = 1;

  /** Looks at the circuit, once the chip has answered. */
  found(m: Machine): number {
    const d = this.part(m, Ina226);
    if (!d) return 1;
    look(m, 'INA226', d.open(), ...pinsOf(d));
    if (d.loose) m.world.note('ina226 bus', `INA226 gerilimi ${String(d.site.item.works!.pins!.bus)} pininden ölçer ve bu pin boş. Onu çalıştırdığın parçanın artı ucuna bağla.`, `The INA226 measures the voltage at the pin ${String(d.site.item.works!.pins!.bus)}, and nothing is connected there. Connect it to the plus side of the part you supply.`);
    return 1;
  }
  /** Tells the person when the program thinks of another resistor than the one on the board. */
  private compare(m: Machine, shunt: number): void {
    const real = this.part(m, Ina226)?.site.item.works?.ohms;
    if (real && Math.abs(shunt / real - 1) > 0.25) m.world.note('ina226 ohms', `Programa göre ölçüm direnci ${comma(shunt)} ohm, ama bu kartta ${comma(real)} ohm var. Akım bu yüzden yanlış çıkar: programa kartın değerini yaz.`, `The program says that the measuring resistor has ${+shunt.toPrecision(3)} ohm, but this board has ${real} ohm. So the current comes out wrong: write the value of the board into the program.`);
  }
  /** Tells the chip how large a step and the resistor are. */
  calibrate(m: Machine, step: number, shunt: number): number {
    Object.assign(this, { step, shunt });
    this.compare(m, shunt);
    return this.putPair(m, CALIBRATION, Math.min(0x7fff, Math.round(0.00512 / (step * shunt))));
  }
  /** Sets the largest current. Gives the number of a mistake, or 0. */
  range(m: Machine, most: number, shunt: number, round: boolean): number {
    this.compare(m, shunt);
    const mistake = this.fit(m, most, shunt, round);
    this.refused = mistake > 0;
    return mistake;
  }
  /** Finds a step that is large enough for the current, as a round number if the program wants that. */
  private fit(m: Machine, most: number, shunt: number, round: boolean): number {
    if (most * shunt > 0.08192) {
      const real = 0.08192 / shunt;
      m.world.note('ina226 range', `INA226 dirençte en çok 0,0819 V ölçer. ${comma(shunt)} ohm ile bu ${comma(real)} A demektir; setMaxCurrentShunt içine daha küçük bir akım yaz.`, `The INA226 measures 0.0819 V at its resistor at most. With ${+shunt.toPrecision(3)} ohm that is ${+real.toPrecision(3)} A; write a smaller current into setMaxCurrentShunt.`);
      return 0x8000;
    }
    if (most < 0.001) return 0x8001;
    if (shunt < 0.001) return 0x8002;
    let step = most / 32768;
    if (round) {
      // With a very small resistor the number for the chip would get too large, so the step grows first.
      const micro = Math.max(step, 1.5625e-7 / shunt) * 1e6;
      const ten = 10 ** Math.max(0, Math.floor(Math.log10(micro)));
      const nice = ten * [1, 2, 5, 10].find((n) => n * ten >= micro * (1 - 1e-6))!;
      if (nice > 5000) return 0x8003;
      step = nice / 1e6;
    }
    while (Math.round(0.00512 / (step * shunt)) > 0x7fff) step *= 2;
    this.most = step * 32768;
    this.calibrate(m, step, shunt);
    return 0;
  }
  private ready(m: Machine): boolean {
    if (this.refused) m.world.note('ina226 refused', 'INA226 bu değerleri kabul etmedi ve akımı 0 gösterir. setMaxCurrentShunt içine beklediğin en büyük akımı ve kartındaki direnci yaz, örnek: ina.setMaxCurrentShunt(0.8, 0.1);', 'The INA226 did not take these values and shows a current of 0. Write the largest current that you expect and the resistor of your board into setMaxCurrentShunt, for example: ina.setMaxCurrentShunt(0.8, 0.1);');
    else if (!this.step) m.world.note('ina226 calibrate', 'INA226 akımı hesaplayamıyor, çünkü setup içinde setMaxCurrentShunt(…) yok. Örnek: ina.setMaxCurrentShunt(0.8, 0.1);', 'The INA226 cannot work out the current because setMaxCurrentShunt(…) is missing in setup. Example: ina.setMaxCurrentShunt(0.8, 0.1);');
    return this.step > 0;
  }
  bus = (m: Machine): number => this.pair(m, 2) * BUS_STEP * this.scale;
  drop = (m: Machine): number => this.signed(m, 1) * SHUNT_STEP;
  current = (m: Machine): number => (this.ready(m) ? this.signed(m, 4) * this.step - this.offset : 0);
  power = (m: Machine): number => (this.ready(m) ? this.pair(m, 3) * 25 * this.step : 0);
}

/** The same value in three units, as the libraries of this family have it. */
function units(name: string, letter: string, args: string, value: (m: Machine, d: never, ...rest: number[]) => number): Functions {
  return Object.fromEntries(
    [
      ['', 1],
      [`_m${letter}`, 1e3],
      [`_u${letter}`, 1e6],
    ].map(([end, times]) => [`float ${name}${end}(${args})`, (m: Machine, d: never, ...rest: number[]) => float(value(m, d, ...rest) * (times as number))]),
  );
}
/** Pairs of functions that write and read three bits of the settings. */
const settings = (kind: string, names: Record<string, [at: number, first: number]>): Functions =>
  Object.fromEntries(
    Object.entries(names).flatMap(([name, [at, first]]) => [
      [`${kind} set${name}(uint16_t value = ${first})`, (m: Machine, d: Meter, value: number) => (kind === 'int' ? Number(!d.setting(m, at, value)) : d.setting(m, at, value))],
      [`uint16_t get${name}()`, (m: Machine, d: Meter) => d.part3(m, at)],
    ]),
  );
/** Short names for the ways to measure: once or all the time, the resistor or the bus or both. */
const modes = (kind: string): Functions =>
  Object.fromEntries(
    Object.entries({ shutDown: 0, setModeShuntTrigger: 1, setModeBusTrigger: 2, setModeShuntBusTrigger: 3, setModeShuntContinuous: 5, setModeBusContinuous: 6, setModeShuntBusContinuous: 7 }).map(([name, mode]) => [`${kind} ${name}()`, (m: Machine, d: Meter) => (kind === 'int' ? Number(!d.setting(m, 0, mode)) : d.setting(m, 0, mode))]),
  );
const IDS: Functions = {
  'uint16_t getManufacturerID()': (m: Machine, d: BusLink) => d.pair(m, MAKER),
  'uint16_t getDieID()': (m: Machine, d: BusLink) => d.pair(m, KIND),
};
const COMMON: Functions = {
  'bool isConnected()': (m: Machine, d: BusLink) => Number(d.here(m)),
  'uint8_t getAddress()': (_m: Machine, d: BusLink) => d.address,
  'uint16_t getRegister(uint8_t place)': (m: Machine, d: BusLink, place: number) => d.pair(m, place),
  'int getLastError()': (_m: Machine, d: BusLink) => (d.lost ? -1 : 0),
};

/** Belongs to the header INA226.h of Rob Tillaart. The program itself has to start the wires. */
export const INA226: Library = {
  classes: {
    INA226: {
      make: { '(uint8_t address)': (_m: Machine, address: number) => new Watt('INA226', address), '(uint8_t address, TwoWire wire)': (_m: Machine, address: number, wire: TwoWire) => new Watt('INA226', address, 'begin();', wire) },
      methods: {
        'bool begin()': (m: Machine, d: Watt) => (d.meet(m) ? d.found(m) : 0),
        ...COMMON,
        ...IDS,
        ...units('getBusVoltage', 'V', '', (m, d: Watt) => d.bus(m)),
        ...units('getShuntVoltage', 'V', '', (m, d: Watt) => d.drop(m)),
        ...units('getCurrent', 'A', '', (m, d: Watt) => d.current(m)),
        ...units('getPower', 'W', '', (m, d: Watt) => d.power(m)),
        'bool isConversionReady()': (m: Machine, d: Watt) => (d.pair(m, MASK) >> 3) & 1,
        'bool waitConversionReady(uint32_t timeout = 600)': (m: Machine, d: Watt, timeout: number) => until(m, timeout * 1000, 1000, () => (d.pair(m, MASK) & 8 ? 1 : undefined), 0),
        'bool reset()': (m: Machine, d: Watt) => {
          Object.assign(d, { step: 0, most: 0, shunt: 0 });
          return Number(!d.putPair(m, SETTING, 0x8000));
        },
        ...settings('bool', { Average: [9, 0], BusVoltageConversionTime: [6, 4], ShuntVoltageConversionTime: [3, 4], Mode: [0, 7] }),
        ...modes('bool'),
        'int setMaxCurrentShunt(float most = 20, float ohms = 0.002, bool round = true)': (m: Machine, d: Watt, most: number, ohms: number, round: number) => d.range(m, most, ohms, !!round),
        'int configure(float ohms = 0.1, float step = 0.1, float zero = 0, uint16_t scale = 10000)': (m: Machine, d: Watt, ohms: number, step: number, zero: number, scale: number) => {
          if (ohms < 0.001) return 0x8002;
          if (step <= 0) return 0x8001;
          Object.assign(d, { offset: zero / 1000, scale: scale / 10_000, most: Math.min((step / 1000) * 32768, 0.08192 / ohms) });
          d.calibrate(m, step / 1000, ohms);
          return 0;
        },
        'bool isCalibrated()': (_m: Machine, d: Watt) => Number(d.step > 0),
        ...units('getCurrentLSB', 'A', '', (_m, d: Watt) => d.step),
        'float getShunt()': (_m: Machine, d: Watt) => float(d.shunt),
        'float getMaxCurrent()': (_m: Machine, d: Watt) => float(d.most),
        'bool setAlertRegister(uint16_t mask)': (m: Machine, d: Watt, mask: number) => Number(!d.putPair(m, MASK, mask & 0xfc00)),
        'uint16_t getAlertRegister()': (m: Machine, d: Watt) => d.pair(m, MASK),
        'uint16_t getAlertFlag()': (m: Machine, d: Watt) => d.pair(m, MASK) & 0x1f,
        'bool setAlertLatchEnable(bool on = false)': (m: Machine, d: Watt, on: number) => d.flag(m, MASK, 1, !!on),
        'bool getAlertLatchEnable()': (m: Machine, d: Watt) => d.pair(m, MASK) & 1,
        'bool setAlertPolarity(bool on = false)': (m: Machine, d: Watt, on: number) => d.flag(m, MASK, 2, !!on),
        'bool getAlertPolarity()': (m: Machine, d: Watt) => (d.pair(m, MASK) >> 1) & 1,
        'bool setAlertLimit(uint16_t limit)': (m: Machine, d: Watt, limit: number) => Number(!d.putPair(m, LIMIT, limit)),
        'uint16_t getAlertLimit()': (m: Machine, d: Watt) => d.pair(m, LIMIT),
      },
    },
  },
  code: `const char INA226_LIB_VERSION[] = "0.6.6";
enum ina226_average_enum { INA226_1_SAMPLE, INA226_4_SAMPLES, INA226_16_SAMPLES, INA226_64_SAMPLES, INA226_128_SAMPLES, INA226_256_SAMPLES, INA226_512_SAMPLES, INA226_1024_SAMPLES };
enum ina226_timing_enum { INA226_140_us, INA226_204_us, INA226_332_us, INA226_588_us, INA226_1100_us, INA226_2100_us, INA226_4200_us, INA226_8300_us };
enum ina226_alert_pin_polarity_enum { INA226_ACTIVE_LOW, INA226_ACTIVE_HIGH };
enum ina226_alert_latch_enum { INA226_LATCH_TRANSPARENT, INA226_LATCH_ENABLED };`,
  constants: {
    INA226_SHUNT_OVER_VOLTAGE: 0x8000,
    INA226_SHUNT_UNDER_VOLTAGE: 0x4000,
    INA226_BUS_OVER_VOLTAGE: 0x2000,
    INA226_BUS_UNDER_VOLTAGE: 0x1000,
    INA226_POWER_OVER_LIMIT: 0x0800,
    INA226_CONVERSION_READY: 0x0400,
    INA226_ALERT_FUNCTION_FLAG: 0x10,
    INA226_CONVERSION_READY_FLAG: 8,
    INA226_MATH_OVERFLOW_FLAG: 4,
    INA226_ALERT_POLARITY_FLAG: 2,
    INA226_ALERT_LATCH_ENABLE_FLAG: 1,
    INA226_ERR_NONE: 0,
    INA226_ERR_SHUNTVOLTAGE_HIGH: 0x8000,
    INA226_ERR_MAXCURRENT_LOW: 0x8001,
    INA226_ERR_SHUNT_LOW: 0x8002,
    INA226_ERR_NORMALIZE_FAILED: 0x8003,
    INA226_MINIMAL_SHUNT_OHM: ['float', 0.001],
    INA226_MAX_WAIT_MS: 600,
    INA226_MAX_SHUNT_VOLTAGE: ['float', 0.08192],
  },
  needs: ['Wire.h'],
};

/** What setAlertType means by its limit: millivolts at the resistor, volts, milliwatts or milliamperes. */
function alarm(m: Machine, d: Watt, type: number, limit: number): void {
  const current = type >= 0xfffe;
  const bit = type === 0xfffe ? 0x8000 : type === 0xffff ? 0x4000 : type;
  const count = current ? (limit * 1e-3 * d.shunt) / SHUNT_STEP : bit & 0xc000 ? (limit * 1e-3) / SHUNT_STEP : bit & 0x3000 ? limit / BUS_STEP : (limit * 1e-3) / (25 * d.step);
  d.putPair(m, LIMIT, Math.round(count) & 0xffff);
  d.putPair(m, MASK, (d.pair(m, MASK) & 0x07ff) | bit);
}
const watch = (m: Machine, d: Watt): void => void (d.flags = d.pair(m, MASK));
const untilReady = (m: Machine, d: Watt): unknown => until(m, 9e6, 500, () => (watch(m, d), d.flags & 8 ? 1 : undefined), 0);
/** Belongs to the header INA226_WE.h of Wolfgang Ewald. The program itself has to start the wires. */
export const INA226_WE: Library = {
  classes: {
    INA226_WE: {
      make: {
        '(int address = 0x40)': (_m: Machine, address: number) => new Watt('INA226', address, 'init();'),
        '(TwoWire wire, int address = 0x40)': (_m: Machine, wire: TwoWire, address: number) => new Watt('INA226', address, 'init();', wire),
      },
      methods: {
        'bool init()': (m: Machine, d: Watt) => {
          if (!d.meet(m)) return 0;
          d.putPair(m, SETTING, 0x8000);
          // Without a call to setResistorRange it counts on 0.1 ohm and 0.8 A.
          d.step = 25e-6;
          d.shunt = 0.1;
          d.putPair(m, CALIBRATION, 2048);
          return d.found(m);
        },
        'void reset_INA226()': (m: Machine, d: Watt) => void d.putPair(m, SETTING, 0x8000),
        'void setCorrectionFactor(float factor)': (m: Machine, d: Watt, factor: number) => {
          d.correction = factor;
          d.putPair(m, CALIBRATION, Math.round((0.00512 / (d.step * d.shunt)) * factor));
        },
        'void setAverage(int averages)': (m: Machine, d: Watt, averages: number) => void d.setting(m, 9, averages >> 9),
        'void setConversionTime(int time)': (m: Machine, d: Watt, time: number) => void (d.setting(m, 3, time), d.setting(m, 6, time)),
        'void setConversionTime(int shunt, int bus)': (m: Machine, d: Watt, shunt: number, bus: number) => void (d.setting(m, 3, shunt), d.setting(m, 6, bus)),
        'void setMeasureMode(int mode)': (m: Machine, d: Watt, mode: number) => void d.setting(m, 0, mode),
        'void setResistorRange(float ohms, float range = -1)': (m: Machine, d: Watt, ohms: number, range: number) => void d.calibrate(m, (range > 0 ? range : 0.08192 / ohms) / 32768, ohms),
        'float getShuntVoltage_mV()': (m: Machine, d: Watt) => float(d.drop(m) * 1000),
        'float getShuntVoltage_V()': (m: Machine, d: Watt) => float(d.drop(m)),
        'float getBusVoltage_V()': (m: Machine, d: Watt) => float(d.bus(m)),
        'float getCurrent_mA()': (m: Machine, d: Watt) => float(d.current(m) * 1000),
        'float getCurrent_A()': (m: Machine, d: Watt) => float(d.current(m)),
        'float getBusPower()': (m: Machine, d: Watt) => float(d.power(m) * 1000),
        'void startSingleMeasurement()': (m: Machine, d: Watt) => {
          d.pair(m, MASK);
          d.setting(m, 0, 3);
          return untilReady(m, d);
        },
        'void startSingleMeasurementNoWait()': (m: Machine, d: Watt) => void (d.pair(m, MASK), d.setting(m, 0, 3)),
        'bool isBusy()': (m: Machine, d: Watt) => (watch(m, d), Number(!(d.flags & 8))),
        'void waitUntilConversionCompleted()': untilReady,
        'void powerDown()': (m: Machine, d: Watt) => void d.setting(m, 0, 0),
        'void powerUp()': (m: Machine, d: Watt) => void d.setting(m, 0, 7),
        'void setAlertPinActiveHigh()': (m: Machine, d: Watt) => void d.flag(m, MASK, 2, true),
        'void enableAlertLatch()': (m: Machine, d: Watt) => void d.flag(m, MASK, 1, true),
        'void enableConvReadyAlert()': (m: Machine, d: Watt) => void d.flag(m, MASK, 0x0400, true),
        'void setAlertType(int type, float limit)': alarm,
        'void readAndClearFlags()': watch,
        'uint8_t getI2cErrorCode()': (_m: Machine, d: Watt) => (d.lost ? 2 : 0),
        'void writeRegister(uint8_t place, uint16_t value)': (m: Machine, d: Watt, place: number, value: number) => void d.putPair(m, place, value),
        'uint16_t readRegister(uint8_t place)': (m: Machine, d: Watt, place: number) => d.pair(m, place),
      },
      fields: { 'bool overflow': (d: Watt) => (d.flags >> 2) & 1, 'bool convAlert': (d: Watt) => (d.flags >> 3) & 1, 'bool limitAlert': (d: Watt) => (d.flags >> 4) & 1 },
    },
  },
  code: `enum INA226_AVERAGES { INA226_AVERAGE_1 = 0x0000, INA226_AVERAGE_4 = 0x0200, INA226_AVERAGE_16 = 0x0400, INA226_AVERAGE_64 = 0x0600, INA226_AVERAGE_128 = 0x0800, INA226_AVERAGE_256 = 0x0A00, INA226_AVERAGE_512 = 0x0C00, INA226_AVERAGE_1024 = 0x0E00 };
enum INA226_CONV_TIME { INA226_CONV_TIME_140, INA226_CONV_TIME_204, INA226_CONV_TIME_332, INA226_CONV_TIME_588, INA226_CONV_TIME_1100, INA226_CONV_TIME_2116, INA226_CONV_TIME_4156, INA226_CONV_TIME_8244 };
enum INA226_MEASURE_MODE { INA226_POWER_DOWN, INA226_TRIGGERED_CURRENT_ONLY, INA226_TRIGGERERD_BUS_ONLY, INA226_TRIGGERED, INA226_POWER_DOWN_2, INA226_CONTINUOUS_CURRENT_ONLY, INA226_CONTINUOUS_BUS_ONLY, INA226_CONTINUOUS };
enum INA226_ALERT_TYPE { INA226_SHUNT_OVER = 0x8000, INA226_SHUNT_UNDER = 0x4000, INA226_BUS_OVER = 0x2000, INA226_BUS_UNDER = 0x1000, INA226_POWER_OVER = 0x0800, INA226_CURRENT_OVER = 0xFFFE, INA226_CURRENT_UNDER = 0xFFFF };`,
  needs: ['Wire.h'],
};

/** Starts a chip and looks whether it is the right one. The three meters all like to sit at 0x40. */
function right(m: Machine, d: BusLink, kind: number, address: number, wire?: TwoWire): boolean {
  if (!d.begin(m, address, wire)) return false;
  if (d.pair(m, MAKER) === 0x5449 && d.pair(m, KIND) === kind) return true;
  m.world.note(`other than ${d.chip}`, `0x${address.toString(16)} adresinde bir çip var, ama ${d.chip} değil. Kartındaki çipin kitaplığını kullan.`, `There is a chip at the address 0x${address.toString(16)}, but it is not an ${d.chip}. Use the library for the chip on your board.`);
  return false;
}

const MILLI = 1.25;
/** Belongs to the header Adafruit_INA260.h. */
export const INA260: Library = {
  classes: {
    Adafruit_INA260: {
      make: { '()': () => new Meter('INA260', 0x40) },
      methods: {
        'bool begin(uint8_t address = 0x40)': (m: Machine, d: Meter, address: number) => begin260(m, d, address),
        'bool begin(uint8_t address, TwoWire wire)': (m: Machine, d: Meter, address: number, wire: TwoWire) => begin260(m, d, address, wire),
        'void close()': () => undefined,
        'void reset()': (m: Machine, d: Meter) => void d.putPair(m, SETTING, 0x8000),
        'float readCurrent()': (m: Machine, d: Meter) => float(d.signed(m, 1) * MILLI),
        'float readBusVoltage()': (m: Machine, d: Meter) => float(d.pair(m, 2) * MILLI),
        'float readPower()': (m: Machine, d: Meter) => float(d.pair(m, 3) * 10),
        'void setMode(int mode)': (m: Machine, d: Meter, mode: number) => void d.setting(m, 0, mode),
        'int getMode()': (m: Machine, d: Meter) => d.part3(m, 0),
        'bool conversionReady()': (m: Machine, d: Meter) => (d.pair(m, MASK) >> 3) & 1,
        'bool alertFunctionFlag()': (m: Machine, d: Meter) => (d.pair(m, MASK) >> 4) & 1,
        // The limit is in the unit of what is watched: milliamperes, millivolts or milliwatts.
        'float getAlertLimit()': (m: Machine, d: Meter) => float(d.signed(m, LIMIT) * (d.pair(m, MASK) & 0x0800 ? 10 : MILLI)),
        'void setAlertLimit(float limit)': (m: Machine, d: Meter, limit: number) => void d.putPair(m, LIMIT, Math.round(limit / (d.pair(m, MASK) & 0x0800 ? 10 : MILLI)) & 0xffff),
        'int getAlertLatch()': (m: Machine, d: Meter) => d.pair(m, MASK) & 1,
        'void setAlertLatch(int latch)': (m: Machine, d: Meter, latch: number) => void d.flag(m, MASK, 1, !!latch),
        'int getAlertPolarity()': (m: Machine, d: Meter) => (d.pair(m, MASK) >> 1) & 1,
        'void setAlertPolarity(int polarity)': (m: Machine, d: Meter, polarity: number) => void d.flag(m, MASK, 2, !!polarity),
        'int getAlertType()': (m: Machine, d: Meter) => d.pair(m, MASK) >> 10,
        'void setAlertType(int type)': (m: Machine, d: Meter, type: number) => void d.putPair(m, MASK, (d.pair(m, MASK) & 3) | (type << 10)),
        'int getCurrentConversionTime()': (m: Machine, d: Meter) => d.part3(m, 3),
        'void setCurrentConversionTime(int time)': (m: Machine, d: Meter, time: number) => void d.setting(m, 3, time),
        'int getVoltageConversionTime()': (m: Machine, d: Meter) => d.part3(m, 6),
        'void setVoltageConversionTime(int time)': (m: Machine, d: Meter, time: number) => void d.setting(m, 6, time),
        'int getAveragingCount()': (m: Machine, d: Meter) => d.part3(m, 9),
        'void setAveragingCount(int count)': (m: Machine, d: Meter, count: number) => void d.setting(m, 9, count),
      },
    },
  },
  code: `enum INA260_MeasurementMode { INA260_MODE_SHUTDOWN = 0, INA260_MODE_TRIGGERED = 3, INA260_MODE_CONTINUOUS = 7 };
enum INA260_ConversionTime { INA260_TIME_140_us, INA260_TIME_204_us, INA260_TIME_332_us, INA260_TIME_588_us, INA260_TIME_1_1_ms, INA260_TIME_2_116_ms, INA260_TIME_4_156_ms, INA260_TIME_8_244_ms };
enum INA260_AveragingCount { INA260_COUNT_1, INA260_COUNT_4, INA260_COUNT_16, INA260_COUNT_64, INA260_COUNT_128, INA260_COUNT_256, INA260_COUNT_512, INA260_COUNT_1024 };
enum INA260_AlertType { INA260_ALERT_NONE = 0, INA260_ALERT_CONVERSION_READY = 1, INA260_ALERT_OVERPOWER = 2, INA260_ALERT_UNDERVOLTAGE = 4, INA260_ALERT_OVERVOLTAGE = 8, INA260_ALERT_UNDERCURRENT = 16, INA260_ALERT_OVERCURRENT = 32 };
enum INA260_AlertPolarity { INA260_ALERT_POLARITY_NORMAL, INA260_ALERT_POLARITY_INVERTED };
enum INA260_AlertLatch { INA260_ALERT_LATCH_TRANSPARENT, INA260_ALERT_LATCH_ENABLED };`,
  constants: { INA260_I2CADDR_DEFAULT: 0x40 },
  needs: ['Wire.h'],
};
function begin260(m: Machine, d: Meter, address: number, wire?: TwoWire): number {
  if (!right(m, d, 0x2270, address, wire)) return 0;
  const part = d.part(m, Ina260);
  if (part) look(m, 'INA260', part.open(), ...pinsOf(part));
  return 1;
}

/** Volts of one step of the INA3221. The numbers stand three bits further to the front. */
const SMALL = 40e-6 / 8;
const BIG = 8e-3 / 8;
/** Three channels, which both libraries count from 0. */
class Three extends Meter {
  readonly ohms: number[];
  constructor(ohms: number, address: number, wire?: TwoWire) {
    super('INA3221', address, 'begin();', wire);
    this.ohms = [ohms, ohms, ohms];
  }
  /** Whether there is such a channel. Counting from 1 is what everybody does first. */
  private has(m: Machine, channel: number): boolean {
    if (channel > 2) m.world.note('ina3221 channel', 'INA3221 kitaplığı kanalları 0, 1 ve 2 diye sayar: kartın 3. kanalı programda 2 olur.', 'The library for the INA3221 counts its channels 0, 1 and 2: channel 3 of the board is 2 in the program.');
    return channel < 3;
  }
  private tell(m: Machine, channel: number): void {
    const part = this.part(m, Ina3221);
    if (part) look(m, 'INA3221', part.open(channel), ...pinsOf(part, channel));
  }
  drop = (m: Machine, channel: number): number => (this.has(m, channel) ? this.signed(m, 2 * channel + 1) * SMALL : NaN);
  bus = (m: Machine, channel: number): number => (this.has(m, channel) ? this.signed(m, 2 * channel + 2) * BIG : NaN);
  current(m: Machine, channel: number): number {
    const volts = this.drop(m, channel);
    if (channel < 3) this.tell(m, channel);
    return volts / this.ohms[channel]!;
  }
  /** The limits of a channel. `place`: 7 for the critical one, 8 for the warning. Volts at the resistor. */
  limit = (m: Machine, place: number, channel: number, volts: number): number => Number(this.has(m, channel) && !this.putPair(m, place + 2 * channel, Math.round(volts / 40e-6) * 8));
  limitOf = (m: Machine, place: number, channel: number): number => (this.has(m, channel) ? this.signed(m, place + 2 * channel) * SMALL : NaN);
  enable = (m: Machine, channel: number, on: boolean): number => (this.has(m, channel) ? this.flag(m, SETTING, 0x4000 >> channel, on) : 0);
  enabled = (m: Machine, channel: number): number => (this.has(m, channel) ? (this.pair(m, SETTING) >> (14 - channel)) & 1 : 0);
}
const FLAGS = 0x0f;
const PLACES = { Critical: 7, Warning: 8 };

/** Belongs to the header Adafruit_INA3221.h. */
export const ADAFRUIT_INA3221: Library = {
  classes: {
    Adafruit_INA3221: {
      make: { '()': () => new Three(0.05, 0x40) },
      methods: {
        'bool begin(uint8_t address = 0x40)': (m: Machine, d: Three, address: number) => Number(right(m, d, 0x3220, address)),
        'bool begin(uint8_t address, TwoWire wire)': (m: Machine, d: Three, address: number, wire: TwoWire) => Number(right(m, d, 0x3220, address, wire)),
        ...IDS,
        'float getShuntVoltage(uint8_t channel)': (m: Machine, d: Three, channel: number) => float(d.drop(m, channel)),
        'float getBusVoltage(uint8_t channel)': (m: Machine, d: Three, channel: number) => float(d.bus(m, channel)),
        'void setShuntResistance(uint8_t channel, float ohms)': (_m: Machine, d: Three, channel: number, ohms: number) => void (d.ohms[channel] = ohms),
        'float getShuntResistance(uint8_t channel)': (_m: Machine, d: Three, channel: number) => float(d.ohms[channel] ?? NaN),
        'float getCurrentAmps(uint8_t channel)': (m: Machine, d: Three, channel: number) => float(d.current(m, channel)),
        'bool reset()': (m: Machine, d: Three) => Number(!d.putPair(m, SETTING, 0x8000)),
        'bool enableChannel(uint8_t channel)': (m: Machine, d: Three, channel: number) => d.enable(m, channel, true),
        'bool isChannelEnabled(uint8_t channel)': (m: Machine, d: Three, channel: number) => d.enabled(m, channel),
        ...settings('bool', { AveragingMode: [9, 0], BusVoltageConvTime: [6, 4], ShuntVoltageConvTime: [3, 4], Mode: [0, 7] }),
        ...Object.fromEntries(
          Object.entries(PLACES).flatMap(([name, place]) => [
            [`bool set${name}AlertThreshold(uint8_t channel, float amps)`, (m: Machine, d: Three, channel: number, amps: number) => d.limit(m, place, channel, amps * d.ohms[channel]!)],
            [`float get${name}AlertThreshold(uint8_t channel)`, (m: Machine, d: Three, channel: number) => float(d.limitOf(m, place, channel) / d.ohms[channel]!)],
          ]),
        ),
        'bool setPowerValidLimits(float low, float high)': (m: Machine, d: Three, low: number, high: number) => Number(!d.putPair(m, 0x10, Math.round(high / BIG)) && !d.putPair(m, 0x11, Math.round(low / BIG))),
        'uint16_t getFlags()': (m: Machine, d: Three) => d.pair(m, FLAGS),
        'bool setSummationChannels(bool a, bool b, bool c)': (m: Machine, d: Three, a: number, b: number, c: number) => Number(!d.putPair(m, FLAGS, (d.pair(m, FLAGS) & 0x0c00) | (a << 14) | (b << 13) | (c << 12))),
      },
    },
  },
  code: `enum ina3221_avgmode { INA3221_AVG_1_SAMPLE, INA3221_AVG_4_SAMPLES, INA3221_AVG_16_SAMPLES, INA3221_AVG_64_SAMPLES, INA3221_AVG_128_SAMPLES, INA3221_AVG_256_SAMPLES, INA3221_AVG_512_SAMPLES, INA3221_AVG_1024_SAMPLES };
enum ina3221_convtime { INA3221_CONVTIME_140US, INA3221_CONVTIME_204US, INA3221_CONVTIME_332US, INA3221_CONVTIME_588US, INA3221_CONVTIME_1MS, INA3221_CONVTIME_2MS, INA3221_CONVTIME_4MS, INA3221_CONVTIME_8MS };
enum ina3221_mode { INA3221_MODE_POWER_DOWN, INA3221_MODE_SHUNT_TRIG, INA3221_MODE_BUS_TRIG, INA3221_MODE_SHUNT_BUS_TRIG, INA3221_MODE_POWER_DOWN2, INA3221_MODE_SHUNT_CONT, INA3221_MODE_BUS_CONT, INA3221_MODE_SHUNT_BUS_CONT };`,
  constants: { INA3221_DEFAULT_ADDRESS: 0x40, INA3221_CONV_READY: 1, INA3221_TIMECONT_ALERT: 2, INA3221_POWER_VALID: 4, INA3221_WARN_CH3: 8, INA3221_WARN_CH2: 16, INA3221_WARN_CH1: 32, INA3221_SUMMATION: 64, INA3221_CRITICAL_CH3: 128, INA3221_CRITICAL_CH2: 256, INA3221_CRITICAL_CH1: 512 },
  needs: ['Wire.h'],
};

const CHANNEL = 'uint8_t channel';
/** Belongs to the header INA3221.h of Rob Tillaart. Its orders give 0 when all went well. */
export const INA3221: Library = {
  classes: {
    INA3221: {
      make: { '(uint8_t address)': (_m: Machine, address: number) => new Three(0.1, address), '(uint8_t address, TwoWire wire)': (_m: Machine, address: number, wire: TwoWire) => new Three(0.1, address, wire) },
      methods: {
        'bool begin()': (m: Machine, d: Three) => Number(d.meet(m)),
        ...COMMON,
        ...IDS,
        'uint16_t putRegister(uint8_t place, uint16_t value)': (m: Machine, d: Three, place: number, value: number) => d.putPair(m, place, value),
        ...units('getBusVoltage', 'V', CHANNEL, (m, d: Three, channel) => d.bus(m, channel!)),
        ...units('getShuntVoltage', 'V', CHANNEL, (m, d: Three, channel) => d.drop(m, channel!)),
        ...units('getCurrent', 'A', CHANNEL, (m, d: Three, channel) => d.current(m, channel!)),
        ...units('getPower', 'W', CHANNEL, (m, d: Three, channel) => d.current(m, channel!) * d.bus(m, channel!)),
        'int setShuntR(uint8_t channel, float ohms)': (_m: Machine, d: Three, channel: number, ohms: number) => ((d.ohms[channel] = ohms), 0),
        'float getShuntR(uint8_t channel)': (_m: Machine, d: Three, channel: number) => float(d.ohms[channel] ?? NaN),
        ...Object.fromEntries(
          Object.entries(PLACES).flatMap(([name, place]) => [
            [`int set${name}Alert(uint8_t channel, uint32_t microvolts)`, (m: Machine, d: Three, channel: number, microvolts: number) => Number(!d.limit(m, place, channel, microvolts * 1e-6))],
            [`uint32_t get${name}Alert(uint8_t channel)`, (m: Machine, d: Three, channel: number) => Math.round(d.limitOf(m, place, channel) * 1e6)],
            [`int set${name}Current(uint8_t channel, float milliamps)`, (m: Machine, d: Three, channel: number, milliamps: number) => Number(!d.limit(m, place, channel, milliamps * 1e-3 * d.ohms[channel]!))],
            [`float get${name}Current(uint8_t channel)`, (m: Machine, d: Three, channel: number) => float((d.limitOf(m, place, channel) / d.ohms[channel]!) * 1000)],
          ]),
        ),
        // The sum has one bit more than the single numbers.
        'int32_t getShuntVoltageSum()': (m: Machine, d: Three) => d.signed(m, 0x0d) * 20,
        'int setShuntVoltageSumLimit(int32_t microvolts)': (m: Machine, d: Three, microvolts: number) => d.putPair(m, 0x0e, Math.round(microvolts / 40) * 2),
        'int32_t getShuntVoltageSumLimit()': (m: Machine, d: Three) => d.signed(m, 0x0e) * 20,
        'int setConfiguration(uint16_t setting = 0x7127)': (m: Machine, d: Three, setting: number) => d.putPair(m, SETTING, setting),
        'uint16_t getConfiguration()': (m: Machine, d: Three) => d.pair(m, SETTING),
        'int reset()': (m: Machine, d: Three) => d.putPair(m, SETTING, 0x8000),
        'int enableChannel(uint8_t channel)': (m: Machine, d: Three, channel: number) => Number(!d.enable(m, channel, true)),
        'int disableChannel(uint8_t channel)': (m: Machine, d: Three, channel: number) => Number(!d.enable(m, channel, false)),
        'bool getEnableChannel(uint8_t channel)': (m: Machine, d: Three, channel: number) => d.enabled(m, channel),
        ...settings('int', { Average: [9, 0], BusVoltageConversionTime: [6, 4], ShuntVoltageConversionTime: [3, 4], Mode: [0, 7] }),
        ...modes('int'),
        'int setMaskEnable(uint16_t mask)': (m: Machine, d: Three, mask: number) => d.putPair(m, FLAGS, mask),
        'uint16_t getMaskEnable()': (m: Machine, d: Three) => d.pair(m, FLAGS),
        'int setPowerUpperLimit(int16_t millivolts)': (m: Machine, d: Three, millivolts: number) => d.putPair(m, 0x10, millivolts & 0xfff8),
        'int16_t getPowerUpperLimit()': (m: Machine, d: Three) => d.signed(m, 0x10),
        'int setPowerLowerLimit(int16_t millivolts)': (m: Machine, d: Three, millivolts: number) => d.putPair(m, 0x11, millivolts & 0xfff8),
        'int16_t getPowerLowerLimit()': (m: Machine, d: Three) => d.signed(m, 0x11),
      },
    },
  },
  code: 'const char INA3221_LIB_VERSION[] = "0.4.2";',
  needs: ['Wire.h'],
};
