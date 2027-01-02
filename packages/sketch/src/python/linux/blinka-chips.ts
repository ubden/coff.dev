import { computer, data } from '../native.ts';
import { lineAt } from './pins.ts';
import type { Runner } from '../runner.ts';
import type { Value } from '../value.ts';

/**
 * Libraries for one chip each. What they take, give and refuse comes from https://docs.circuitpython.org/projects/ads1x15,
 * https://docs.circuitpython.org/projects/tca9548a and https://github.com/pimoroni/blinkt, the registers from the data sheets.
 */

// ---- ADS1015 and ADS1115

/** SBAS444E, table 8: the settings are parts of one register with 16 bits. */
computer('adafruit_ads1x15.ads1x15', {}, `
from adafruit_bus_device.i2c_device import I2CDevice
from time import sleep as _sleep
class Pin:
    A0, A1, A2, A3 = range(4)
class Mode:
    CONTINUOUS = 0x0000
    SINGLE = 0x0100
class Comp_Mode:
    TRADITIONAL = 0x0000
    WINDOW = 0x0010
class Comp_Polarity:
    ACTIVE_LOW = 0x0000
    ACTIVE_HIGH = 0x0008
class Comp_Latch:
    NONLATCHING = 0x0000
    LATCHING = 0x0004
_GAINS = [2 / 3, 1, 2, 4, 8, 16]
_QUEUES = {0: 3, 1: 0, 2: 1, 4: 2}
class ADS1x15:
    def __init__(self, i2c, gain=1, data_rate=None, mode=Mode.SINGLE, comparator_queue_length=0, comparator_low_threshold=-32768, comparator_high_threshold=32767, comparator_mode=Comp_Mode.TRADITIONAL, comparator_polarity=Comp_Polarity.ACTIVE_LOW, comparator_latch=Comp_Latch.NONLATCHING, address=0x48):
        self._last = None
        self._settings = {}
        self.i2c_device = I2CDevice(i2c, address)
        self._quiet = True
        self.gain = gain
        self.data_rate = self._usual if data_rate is None else data_rate
        self.mode = mode
        self.comparator_queue_length = comparator_queue_length
        self.comparator_low_threshold = comparator_low_threshold
        self.comparator_high_threshold = comparator_high_threshold
        self.comparator_mode = comparator_mode
        self.comparator_polarity = comparator_polarity
        self.comparator_latch = comparator_latch
        self._quiet = False
    def _keep(self, name, value, known, words):
        if value not in known:
            raise ValueError(words)
        self._settings[name] = value
        if not self._quiet and name.startswith('comparator'):
            self._configure(self._last)
    @property
    def gains(self):
        return list(_GAINS)
    @property
    def gain(self):
        return self._settings['gain']
    @gain.setter
    def gain(self, value):
        self._keep('gain', value, _GAINS, f'Gain must be one of: {_GAINS}')
    @property
    def rates(self):
        return list(self._rates)
    @property
    def data_rate(self):
        return self._settings['data_rate']
    @data_rate.setter
    def data_rate(self, value):
        self._keep('data_rate', value, self._rates, f'Data rate must be one of: {self.rates}')
    @property
    def mode(self):
        return self._settings['mode']
    @mode.setter
    def mode(self, value):
        self._last = None
        self._keep('mode', value, (Mode.CONTINUOUS, Mode.SINGLE), 'Unsupported mode.')
    @property
    def comparator_queue_lengths(self):
        return sorted(_QUEUES)
    @property
    def comparator_queue_length(self):
        return self._settings['comparator_queue']
    @comparator_queue_length.setter
    def comparator_queue_length(self, value):
        self._keep('comparator_queue', value, _QUEUES, f'Comparator Queue must be one of: {sorted(_QUEUES)}')
    @property
    def comparator_mode(self):
        return self._settings['comparator_mode']
    @comparator_mode.setter
    def comparator_mode(self, value):
        self._keep('comparator_mode', value, (Comp_Mode.TRADITIONAL, Comp_Mode.WINDOW), 'Unsupported mode.')
    @property
    def comparator_polarity(self):
        return self._settings['comparator_polarity']
    @comparator_polarity.setter
    def comparator_polarity(self, value):
        self._keep('comparator_polarity', value, (Comp_Polarity.ACTIVE_LOW, Comp_Polarity.ACTIVE_HIGH), 'Unsupported mode.')
    @property
    def comparator_latch(self):
        return self._settings['comparator_latch']
    @comparator_latch.setter
    def comparator_latch(self, value):
        self._keep('comparator_latch', value, (Comp_Latch.NONLATCHING, Comp_Latch.LATCHING), 'Unsupported mode.')
    @property
    def comparator_low_threshold(self):
        return self._low
    @comparator_low_threshold.setter
    def comparator_low_threshold(self, value):
        self._low = self._limit(2, value)
    @property
    def comparator_high_threshold(self):
        return self._high
    @comparator_high_threshold.setter
    def comparator_high_threshold(self, value):
        self._high = self._limit(3, value)
    def _limit(self, register, value):
        if not -32768 <= value <= 32767:
            raise ValueError('Comparator Threshold value must be between -32768 and 32767')
        self._write(register, value & 0xffff)
        return value
    def _write(self, register, value):
        with self.i2c_device as i2c:
            i2c.write(bytes([register, value >> 8, value & 0xff]))
    def _read(self, register):
        back = bytearray(2)
        with self.i2c_device as i2c:
            i2c.write_then_readinto(bytes([register]), back)
        return back[0] << 8 | back[1]
    def _configure(self, pin):
        s = self._settings
        value = s['mode'] | _GAINS.index(s['gain']) << 9 | self._rates.index(s['data_rate']) << 5
        value |= s['comparator_mode'] | s['comparator_polarity'] | s['comparator_latch'] | _QUEUES[s['comparator_queue']]
        if pin is not None:
            value |= 0x8000 | pin << 12
        self._write(1, value)
    def read(self, pin):
        if self.mode == Mode.CONTINUOUS and self._last == pin:
            return self.get_last_result(True)
        self._last = pin
        self._configure(pin)
        if self.mode == Mode.SINGLE:
            while not self._read(1) & 0x8000:
                pass
        else:
            _sleep(2 / self.data_rate)
        return self.get_last_result(False)
    def get_last_result(self, fast=False):
        value = self._read(0)
        value &= self._mask
        return value - 65536 if value & 0x8000 else value
`);
computer('adafruit_ads1x15.ads1115', {}, `
from adafruit_ads1x15.ads1x15 import ADS1x15
P0, P1, P2, P3 = range(4)
class ADS1115(ADS1x15):
    bits = 16
    _mask = 0xffff
    _rates = (8, 16, 32, 64, 128, 250, 475, 860)
    _usual = 128
`);
computer('adafruit_ads1x15.ads1015', {}, `
from adafruit_ads1x15.ads1x15 import ADS1x15
P0, P1, P2, P3 = range(4)
class ADS1015(ADS1x15):
    bits = 12
    _mask = 0xfff0
    _rates = (128, 250, 490, 920, 1600, 2400, 3300)
    _usual = 1600
`);
computer('adafruit_ads1x15.analog_in', {}, `
_BETWEEN = {(0, 1): 0, (0, 3): 1, (1, 3): 2, (2, 3): 3}
_VOLTS = {2 / 3: 6.144, 1: 4.096, 2: 2.048, 4: 1.024, 8: 0.512, 16: 0.256}
class AnalogIn:
    def __init__(self, ads, positive_pin, negative_pin=None):
        self._ads = ads
        self._pin_setting = positive_pin
        self._negative_pin = negative_pin
        self.is_differential = negative_pin is not None
        if self.is_differential:
            if (positive_pin, negative_pin) not in _BETWEEN:
                raise ValueError(f'Differential channels must be one of: {list(_BETWEEN)}')
            self._pin_setting = _BETWEEN[(positive_pin, negative_pin)]
    @property
    def value(self):
        return self._ads.read(self._pin_setting if self.is_differential else self._pin_setting + 4)
    @property
    def voltage(self):
        return self.convert_to_voltage(self.value)
    def _step(self):
        return _VOLTS[self._ads.gain] / (1 << (self._ads.bits - 1))
    def convert_to_value(self, volts):
        return int(volts / self._step()) << (16 - self._ads.bits)
    def convert_to_voltage(self, value_int):
        return (value_int >> (16 - self._ads.bits)) * self._step()
`);
computer('adafruit_ads1x15', {}, `
from adafruit_ads1x15 import ads1x15, ads1015, ads1115, analog_in
from adafruit_ads1x15.ads1015 import ADS1015
from adafruit_ads1x15.ads1115 import ADS1115
from adafruit_ads1x15.analog_in import AnalogIn
`);

// ---- TCA9548A

/** One bus that becomes eight: a byte to the chip says which of them are joined with the Raspberry Pi. */
computer('adafruit_tca9548a', {}, `
class TCA9548A_Channel:
    def __init__(self, tca, channel):
        self.tca = tca
        self.channel_switch = bytes([1 << channel])
    def _open(self, mask):
        self.tca.i2c.writeto(self.tca.address, mask)
    def _check(self, address):
        if address == self.tca.address:
            raise ValueError('Device address must be different than TCA9548A address.')
    def try_lock(self):
        while not self.tca.i2c.try_lock():
            pass
        self._open(self.channel_switch)
        return True
    def unlock(self):
        self._open(b'\\x00')
        return self.tca.i2c.unlock()
    def readfrom_into(self, address, buffer, **kwargs):
        self._check(address)
        return self.tca.i2c.readfrom_into(address, buffer, **kwargs)
    def writeto(self, address, buffer, **kwargs):
        self._check(address)
        return self.tca.i2c.writeto(address, buffer, **kwargs)
    def writeto_then_readfrom(self, address, buffer_out, buffer_in, **kwargs):
        self._check(address)
        return self.tca.i2c.writeto_then_readfrom(address, buffer_out, buffer_in, **kwargs)
    def scan(self):
        return [a for a in self.tca.i2c.scan() if a != self.tca.address]
    def probe(self, address):
        return address in self.scan()
class TCA9548A:
    _ways = 8
    def __init__(self, i2c, address=0x70):
        self.i2c = i2c
        self.address = address
        self.channels = [None] * self._ways
    def __len__(self):
        return self._ways
    def __getitem__(self, key):
        if not 0 <= key < self._ways:
            raise IndexError(f'Channel must be an integer in the range: 0-{self._ways - 1}.')
        if self.channels[key] is None:
            self.channels[key] = TCA9548A_Channel(self, key)
        return self.channels[key]
class PCA9546A(TCA9548A):
    _ways = 4
`);

// ---- Blinkt

computer('blinkt', {
  __version__: '0.1.2',
  /** Every bit stands on the wire for data while the clock goes up and down. */
  '_send(message)': (m: Runner, message: Value) => {
    const [dat, clk] = [lineAt(m, 23), lineAt(m, 24)];
    for (const line of [dat, clk]) if (line.way !== 'out') line.output(m, 0);
    for (const byte of data(message))
      for (let bit = 7; bit >= 0; bit--) {
        dat.set(m, ((byte >> bit) & 1) as 0 | 1);
        clk.set(m, 1);
        m.took(0.5);
        clk.set(m, 0);
        m.took(0.5);
      }
  },
}, `
import atexit as _atexit
DAT, CLK = 23, 24
NUM_PIXELS = 8
BRIGHTNESS = 7
_pixels = [[0, 0, 0, BRIGHTNESS] for _ in range(NUM_PIXELS)]
_ready = False
_clear_on_exit = True
def _exit():
    if _clear_on_exit:
        clear()
        show()
def _share(brightness):
    return int(31.0 * brightness) & 0b11111
def set_brightness(brightness):
    if brightness < 0 or brightness > 1:
        raise ValueError('Brightness should be between 0.0 and 1.0')
    for x in range(NUM_PIXELS):
        _pixels[x][3] = _share(brightness)
def clear():
    for x in range(NUM_PIXELS):
        _pixels[x][0:3] = [0, 0, 0]
def show():
    global _ready
    if not _ready:
        _atexit.register(_exit)
        _ready = True
    out = bytearray(4)
    for r, g, b, brightness in _pixels:
        out += bytes([0b11100000 | brightness, b, g, r])
    _send(out + bytes(5))
def set_all(r, g, b, brightness=None):
    for x in range(NUM_PIXELS):
        set_pixel(x, r, g, b, brightness)
def get_pixel(x):
    r, g, b, brightness = _pixels[x]
    return r, g, b, round(brightness / 31.0, 3)
def set_pixel(x, r, g, b, brightness=None):
    brightness = _pixels[x][3] if brightness is None else _share(brightness)
    _pixels[x] = [int(r) & 0xff, int(g) & 0xff, int(b) & 0xff, brightness]
def set_clear_on_exit(value=True):
    global _clear_on_exit
    _clear_on_exit = value
`);
