import { describe, expect, it } from 'vitest';
import { fails, PI4, PI5, prints, Trial } from './pi.ts';

/** smbus2, spidev, pyserial and the libraries on top of them on a Raspberry Pi. */

const CLIMATE = { b: 'generic/bme280-module' };
const CLIMATE_WIRES = ['u:3V3_1 b:VIN', 'u:GND1 b:GND', 'u:GPIO2 b:SDA', 'u:GPIO3 b:SCL'];
const ADC = { c: 'microchip/mcp3008', p: 'generic/potentiometer' };
const ADC_WIRES = ['u:3V3_1 c:VDD', 'u:3V3_1 c:VREF', 'u:GND1 c:AGND', 'u:GND1 c:DGND', 'u:GPIO11 c:SCLK', 'u:GPIO9 c:DOUT', 'u:GPIO10 c:DIN', 'u:GPIO8 c:CS', 'u:3V3_2 p:3', 'u:GND2 p:1', 'p:2 c:CH0', 'u:3V3_2 c:CH1'];

describe('smbus', () => {
  it('finds a part and reads its registers', () => {
    expect(prints(`from smbus2 import SMBus, i2c_msg
with SMBus(1) as bus:
    found = []
    for a in range(3, 0x78):
        try:
            bus.read_byte(a)
            found.append(hex(a))
        except OSError as e:
            last = e
    print(found, last)
    a = int(found[0], 16)
    print(hex(bus.read_byte_data(a, 0xD0)))
    bus.write_byte_data(a, 0xF2, 1)
    print(bus.read_i2c_block_data(a, 0xD0, 1), hex(bus.read_word_data(a, 0xD0) & 0xFF))
    ask, answer = i2c_msg.write(a, [0xD0]), i2c_msg.read(a, 1)
    bus.i2c_rdwr(ask, answer)
    print(list(answer), ask, len(answer), bytes(answer))
import smbus
b = smbus.SMBus(1)
print(len(b.read_i2c_block_data(a, 0x88)))`, CLIMATE, CLIMATE_WIRES)).toEqual(["['0x76'] [Errno 121] Remote I/O error", '0x60', '[96] 0x60', "[96] \ufffd 1 b'`'".replace('\ufffd', ''), '32']);
  });

  it('says what is wrong with the wires, the address and the bus', () => {
    const read = (address: string, wires = CLIMATE_WIRES, bus = '1') => fails(`from smbus2 import SMBus\nbus = SMBus(${bus})\nbus.read_byte(${address})`, CLIMATE, wires);
    expect(read('0x77')).toMatchObject({ says: 'OSError: [Errno 121] Remote I/O error', line: 3, en: expect.stringContaining('0x76') });
    expect(read('0x76', ['u:3V3_1 b:VIN', 'u:GND1 b:GND', 'u:GPIO2 b:SCL', 'u:GPIO3 b:SDA']).en).toContain('Swap the wires');
    expect(read('0x76', []).en).toContain('GPIO2 (Pin 3)');
    expect(read('0x76', CLIMATE_WIRES, '3')).toMatchObject({ says: "FileNotFoundError: [Errno 2] No such file or directory: '/dev/i2c-3'", en: expect.stringContaining('SMBus(1)') });
    expect(fails('from smbus2 import SMBus\nSMBus(1).read_i2c_block_data(0x76, 0, 40)').says).toBe('ValueError: Desired block length over 32 bytes');
  });
});

describe('spidev', () => {
  it('reads an MCP3008 the way everybody does', () => {
    const t = new Trial({ u: PI4, ...ADC }, ADC_WIRES, `import spidev, time
spi = spidev.SpiDev()
spi.open(0, 0)
spi.max_speed_hz = 1350000
def read(channel):
    r = spi.xfer2([1, (8 + channel) << 4, 0])
    return ((r[1] & 3) << 8) + r[2]
print(read(0), read(1), spi.mode, spi.max_speed_hz, spi.bits_per_word)`).hold('p', { turned: 0.5 }).run(0.2);
    const [half, full, ...rest] = t.lines[0]!.split(' ').map(Number);
    expect(half).toBeCloseTo(512, -1.2);
    expect(full).toBeGreaterThan(1020);
    expect(rest).toEqual([0, 1350000, 8]);
  });
  it('is too fast when nobody says how fast', () => {
    const t = new Trial({ u: PI4, ...ADC }, ADC_WIRES, 'import spidev\nspi = spidev.SpiDev(0, 0)\nprint(spi.xfer2([1, 0x90, 0]), spi.max_speed_hz)').run(0.2);
    expect(t.lines).toEqual(['[0, 0, 0] 125000000']);
    expect(t.notes).toContain('spi speed');
  });
  it('gives back what goes out when a wire joins MOSI and MISO', () => {
    expect(prints('import spidev\nspi = spidev.SpiDev()\nspi.open(0, 1)\nspi.max_speed_hz = 500000\nprint(spi.xfer((1, 2, 255)), spi.readbytes(2))\nspi.close()\ntry:\n    spi.xfer2([1])\nexcept OSError as e:\n    print(e)\nfor bad in ([], "a", [300.5], [0] * 5000):\n    try:\n        spi.xfer2(bad)\n    except (TypeError, OverflowError) as e:\n        print(type(e).__name__, e)', {}, ['u:GPIO10 u:GPIO9']).slice(1)).toEqual(['[Errno 9] Bad file descriptor', 'TypeError Empty argument list.', 'TypeError Non-Int/Long value in arguments.', 'TypeError Non-Int/Long value in arguments.', 'OverflowError Argument list size exceeds 4096 bytes.']);
    expect(fails('import spidev\nspi = spidev.SpiDev()\nspi.open(0, 2)')).toMatchObject({ says: 'FileNotFoundError: [Errno 2] No such file or directory', en: expect.stringContaining('GPIO7 (CE1)') });
  });
});

describe('serial', () => {
  it('sends and hears itself over a wire', () => {
    const t = new Trial({ u: PI4 }, ['u:GPIO14 u:GPIO15'], `import serial, time
ser = serial.Serial('/dev/serial0', 9600, timeout=1)
print(ser.name, ser.is_open, ser.write(b'hello\\nyou\\n'))
print(ser.readline(), ser.read(2), ser.read_until(b'u'), ser.in_waiting)
ser.flush()
time.sleep(0.01)
print(ser.in_waiting, ser.read(ser.in_waiting))
start = time.monotonic()
print(ser.read(3), round(time.monotonic() - start, 1))
ser.close()
print(ser)`).run(2);
    expect(t.lines.slice(0, -1)).toEqual(['/dev/serial0 True 10', "b'hello\\n' b'yo' b'u' 0", "1 b'\\n'", "b'' 1.0"]);
    expect(t.lines.at(-1)).toContain("open=False>(port='/dev/serial0', baudrate=9600, bytesize=8, parity='N', stopbits=1, timeout=1,");
  });
  it('talks to another board', () => {
    const t = new Trial({ u: PI4, v: PI5 }, ['u:GPIO14 v:GPIO15', 'u:GPIO15 v:GPIO14', 'u:GND1 v:GND1'], 'import serial\ns = serial.Serial("/dev/ttyS0", 115200, timeout=2)\nimport time\ntime.sleep(0.2)\ns.write("ping\\n".encode())\nprint(s.readline().decode().strip())', { v: 'import serial\ns = serial.Serial("/dev/ttyAMA0", 115200, timeout=1)\nwhile True:\n    line = s.readline()\n    if line:\n        s.write(line.upper())' }).run(1.5);
    expect(t.lines).toEqual(['PING']);
  });
  it('knows which line has the pins', () => {
    expect(fails('import serial\nserial.Serial("/dev/ttyUSB0", 9600)')).toMatchObject({ says: "serial.serialutil.SerialException: [Errno 2] could not open port /dev/ttyUSB0: [Errno 2] No such file or directory: '/dev/ttyUSB0'", en: expect.stringContaining('/dev/serial0') });
    expect(fails('import serial\ns = serial.Serial("/dev/serial0", timeout=0.1)\ns.write("hi")')).toMatchObject({ says: "TypeError: unicode strings are not supported, please encode to bytes: 'hi'", en: expect.stringContaining('encode()') });
    expect(fails('import serial\nserial.Serial("/dev/ttyAMA0", timeout=0)').notes).toContain('serial bluetooth');
    const five = new Trial({ u: PI5 }, [], 'import serial\nserial.Serial("/dev/serial0", timeout=0)').run(0.2);
    expect(five.notes).toContain('serial debug');
    expect(prints('from serial.tools import list_ports\nprint([p.device for p in list_ports.comports()])')).toEqual(["['/dev/ttyS0']"]);
  });
});

describe('the libraries of CircuitPython', () => {
  it('work with pins and pulses', () => {
    const t = new Trial({ u: PI4, k: 'generic/push-button-6mm' }, ['u:GPIO17 k:1', 'k:3 u:GND1'], `import board, digitalio, pwmio, time
led = digitalio.DigitalInOut(board.D27)
led.direction = digitalio.Direction.OUTPUT
key = digitalio.DigitalInOut(board.D17)
key.switch_to_input(pull=digitalio.Pull.UP)
print(led.value, key.value, led.direction, key.pull, board.D4, board.board_id)
pwm = pwmio.PWMOut(board.D18, frequency=1000, duty_cycle=32768)
while True:
    led.value = not key.value
    time.sleep(0.01)`).run(0.2);
    expect(t.lines).toEqual(['False True digitalio.Direction.OUTPUT digitalio.Pull.UP 4 RASPBERRY_PI_4B']);
    expect(t.hand('GPIO18')).toMatchObject({ duty: 0.5 });
    expect(t.hand('GPIO27')).toBe('low');
    expect(t.press('k').run(0.1).hand('GPIO27')).toBe('high');
    expect(fails('import board, digitalio\nk = digitalio.DigitalInOut(board.D17)\nk.value = True')).toMatchObject({ says: 'AttributeError: Not an output', en: expect.stringContaining('Direction.OUTPUT') });
    expect(fails('import board\nboard.A0').en).toContain('MCP3008');
    expect(fails('import analogio').en).toContain('MCP3008');
  });

  it('adafruit_dht measures, and says what fails', () => {
    const wires = ['u:3V3_1 d:VDD', 'u:GND1 d:GND', 'u:GPIO4 d:DATA'];
    const t = new Trial({ u: PI4, d: 'aosong/dht22' }, wires, 'import adafruit_dht, board, time\ndht = adafruit_dht.DHT22(board.D4)\nwhile True:\n    print(dht.temperature, dht.humidity)\n    time.sleep(2.5)').sense('d', { celsius: 23.5, humidity: 48 }).run(0.6);
    expect(t.lines).toEqual(['23.5 48.0']);
    t.sense('d', { celsius: -4.2, humidity: 90 }).run(3);
    expect(t.lines[1]).toBe('-4.2 90.0');
    const wrong = fails('import adafruit_dht, board\nprint(adafruit_dht.DHT22(board.D17).temperature)', { d: 'aosong/dht22' }, wires);
    expect(wrong).toMatchObject({ says: 'RuntimeError: DHT sensor not found, check wiring', en: expect.stringContaining('board.D4') });
  });

  it('adafruit_bme280 reads the weather', () => {
    const t = new Trial({ u: PI4, ...CLIMATE }, CLIMATE_WIRES, `import board
from adafruit_bme280 import basic as adafruit_bme280
i2c = board.I2C()
print([hex(a) for a in i2c.scan()])
b = adafruit_bme280.Adafruit_BME280_I2C(i2c, address=0x76)
b.sea_level_pressure = 1013.25
print("%0.1f %0.1f %0.1f %0.0f" % (b.temperature, b.relative_humidity, b.pressure, b.altitude))`).sense('b', { celsius: 24.3, humidity: 41, hectopascal: 1000 }).run(1);
    expect(t.lines).toEqual(["['0x76']", '24.3 41.0 1000.0 111']);
    expect(fails('import board\nfrom adafruit_bme280 import basic\nbasic.Adafruit_BME280_I2C(board.I2C())', CLIMATE, CLIMATE_WIRES)).toMatchObject({ says: 'ValueError: No I2C device at address: 0x77', line: 3, en: expect.stringContaining('0x76') });
  });

  it('adafruit_mcp3xxx reads volts', () => {
    const t = new Trial({ u: PI4, ...ADC }, ADC_WIRES.map((w) => w.replace('GPIO8', 'GPIO5')), `import busio, digitalio, board
import adafruit_mcp3xxx.mcp3008 as MCP
from adafruit_mcp3xxx.analog_in import AnalogIn
spi = busio.SPI(clock=board.SCK, MISO=board.MISO, MOSI=board.MOSI)
cs = digitalio.DigitalInOut(board.D5)
mcp = MCP.MCP3008(spi, cs)
chan = AnalogIn(mcp, MCP.P0)
print(chan.value, chan.voltage)`).hold('p', { turned: 0.5 }).run(0.3);
    const [value, volts] = t.lines[0]!.split(' ').map(Number);
    expect(value).toBeCloseTo(32768, -3);
    expect(volts).toBeCloseTo(1.65, 1);
  });

  const VOLTS = { a: 'generic/ads1115-module', p: 'generic/potentiometer' };
  const VOLTS_WIRES = ['u:3V3_1 a:VDD', 'u:GND1 a:GND', 'u:GPIO2 a:SDA', 'u:GPIO3 a:SCL', 'u:3V3_2 p:3', 'u:GND2 p:1', 'p:2 a:A0'];

  it('adafruit_ads1x15 reads volts, with the new names and the old ones', () => {
    const half = (source: string) => {
      const t = new Trial({ u: PI4, ...VOLTS }, VOLTS_WIRES, source).hold('p', { turned: 0.5 }).run(0.5);
      return t.lines[0]!.split(' ').map(Number);
    };
    const now = half(`import board
from adafruit_ads1x15 import ADS1115, AnalogIn, ads1x15
ads = ADS1115(board.I2C())
chan = AnalogIn(ads, ads1x15.Pin.A0)
print(chan.value, chan.voltage, chan.convert_to_voltage(16384))`);
    expect(now[0]).toBeCloseTo(13200, -3);
    expect(now[1]).toBeCloseTo(1.65, 1);
    expect(now[2]).toBeCloseTo(2.048, 3);
    const before = half(`import board, busio
import adafruit_ads1x15.ads1115 as ADS
from adafruit_ads1x15.analog_in import AnalogIn
ads = ADS.ADS1115(busio.I2C(board.SCL, board.SDA), gain=2)
ads.data_rate = 860
ads.mode = 0
chan = AnalogIn(ads, ADS.P0)
chan.value
print(chan.value, chan.voltage, ads.gain)`);
    expect(before[1]).toBeCloseTo(1.65, 1);
    expect(before[2]).toBe(2);
    expect(fails(`import board
from adafruit_ads1x15 import ADS1115
ADS1115(board.I2C(), gain=3)`, VOLTS, VOLTS_WIRES)).toMatchObject({ says: expect.stringContaining('ValueError: Gain must be one of') });
  });

  it('adafruit_tca9548a gives two sensors with the same address a bus each', () => {
    const t = new Trial({ u: PI4, t: 'generic/tca9548a-module', a: 'generic/bme280-module', b: 'generic/bme280-module' }, ['u:3V3_1 t:VIN', 'u:GND1 t:GND', 'u:GPIO2 t:SDA', 'u:GPIO3 t:SCL', ...['a', 'b'].flatMap((c, i) => [`u:3V3_2 ${c}:VIN`, `u:GND2 ${c}:GND`, `t:SD${i} ${c}:SDA`, `t:SC${i} ${c}:SCL`])], `import board, adafruit_tca9548a
from adafruit_bme280 import basic
tca = adafruit_tca9548a.TCA9548A(board.I2C())
both = [basic.Adafruit_BME280_I2C(tca[n], 0x76) for n in range(2)]
print([round(s.temperature) for s in both], len(tca))
tca[2].try_lock()
print(tca[2].scan())
tca[2].unlock()`).sense('a', { celsius: 12 }).sense('b', { celsius: 31 }).run(1);
    expect(t.lines).toEqual(['[12, 31] 8', '[]']);
  });

  it('blinkt lights its eight dots and goes dark when the program ends', () => {
    const on = (more: string) => {
      const t = new Trial({ u: PI4, k: 'pimoroni/blinkt' }, ['u:5V_1 k:5V', 'u:GND1 k:GND', 'u:GPIO23 k:DAT', 'u:GPIO24 k:CLK'], `import blinkt
blinkt.set_pixel(0, 255, 0, 0, 1.0)
blinkt.set_pixel(7, 0, 0, 255)
blinkt.show()
print(blinkt.get_pixel(0), blinkt.get_pixel(7))
${more}`).run(1);
      expect(t.lines).toEqual(['(255, 0, 0, 1.0) (0, 0, 255, 0.226)']);
      return [0, 1, 7].map((i) => (({ level, color = 0 }) => (level ? color.toString(16).padStart(6, '0') : ''))(t.light('k', String(i))!));
    };
    expect(on('blinkt.set_clear_on_exit(False)')).toEqual(['ff0000', '', '0000ff']);
    expect(on('')).toEqual(['', '', '']);
  });

  it('neopixel lights a ring, and says that it needs root', () => {
    const t = new Trial({ u: PI4, r: 'adafruit/neopixel-ring-12' }, ['u:5V_1 r:PWR', 'u:GND1 r:GND', 'u:GPIO18 r:IN'], 'import board, neopixel\npixels = neopixel.NeoPixel(board.D18, 12, brightness=0.5, auto_write=False)\npixels[0] = (255, 0, 0)\npixels[1] = 0x00FF00\npixels[2:4] = [(0, 0, 200)] * 2\npixels.show()\nprint(pixels[0], len(pixels))').run(0.2);
    expect(t.lines).toEqual(['[255, 0, 0] 12']);
    expect(t.notes).toContain('neopixel root');
    expect([0, 1, 3, 4].map((i) => (({ level, color = 0 }) => (level ? color.toString(16).padStart(6, '0') : ''))(t.light('r', String(i))!))).toEqual(['ff0000', '00ff00', '0000ff', '']);
    expect(fails('import board, neopixel\nneopixel.NeoPixel(board.D17, 8)')).toMatchObject({ says: 'RuntimeError: ws2811_init failed with code -11 (Selected GPIO not possible)', en: expect.stringContaining('GPIO18') });
  });
});
