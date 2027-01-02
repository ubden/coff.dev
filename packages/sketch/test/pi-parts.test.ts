import { describe, expect, it } from 'vitest';
import { LETTERS } from '../src/devices/text-letters.ts';
import { fails, PI4, prints, Trial } from './pi.ts';

/** What stands on a display with 2 rows of 16 letters. A sign that is no ASCII letter becomes "?". */
const letters = (t: Trial): string[] => {
  const p = t.rig.wiring.picture('l')!;
  const bright = Array.from({ length: p.width * p.height }, (_, i) => p.pixels[i * 4]! + p.pixels[i * 4 + 1]! + p.pixels[i * 4 + 2]!);
  const middle = (Math.min(...bright) + Math.max(...bright)) / 2;
  const dots = Array.from({ length: p.height }, (_, y) => bright.slice(y * p.width, (y + 1) * p.width).map((b) => (b > middle ? '#' : '.')).join(''));
  return [0, 9].map((y) => Array.from({ length: 16 }, (_, x) => {
    const rows = Array.from({ length: 8 }, (_, r) => parseInt(dots[y + r]!.slice(x * 6, x * 6 + 5).replace(/\./g, '0').replace(/#/g, '1'), 2));
    const code = Array.from({ length: 95 }, (_, i) => i + 32).find((c) => rows.every((v, r) => v === LETTERS[c * 8 + r]));
    return code ? String.fromCharCode(code) : '?';
  }).join('').trimEnd());
};
const OLED = { d: 'generic/ssd1306-128x64-i2c' };
const OLED_WIRES = ['u:3V3_1 d:VCC', 'u:GND1 d:GND', 'u:GPIO2 d:SDA', 'u:GPIO3 d:SCL'];
/** Rows of a picture as signs. */
const shown = 'def rows(im):\n    return ["".join("#" if im.getpixel((x, y)) else "." for x in range(im.width)) for y in range(im.height)]\n';

describe('pictures with PIL', () => {
  it('draws shapes with both corners inside', () => {
    expect(prints(`from PIL import Image, ImageDraw
${shown}im = Image.new("1", (8, 6))
d = ImageDraw.Draw(im)
d.rectangle((1, 1, 6, 4), outline=255)
d.line([(0, 0), (7, 0)], fill=255)
d.point((3, 3), fill=255)
print("\\n".join(rows(im)))
im.paste(0, (0, 0, 8, 6))
d.rectangle((2, 2, 4, 3), fill=255)
print(rows(im)[2], im.getbbox(), im.size, im.mode)
print(rows(im.rotate(180))[2], rows(im.transpose(Image.Transpose.FLIP_LEFT_RIGHT))[2], im.resize((16, 12)).getbbox())`)).toEqual(['########', '.######.', '.#....#.', '.#.#..#.', '.######.', '........', '..###... (2, 2, 5, 4) (8, 6) 1', '...###.. ...###.. (4, 4, 10, 8)']);
  });

  it('knows colours, modes and fonts', () => {
    expect(prints(`from PIL import Image, ImageDraw, ImageFont, ImageColor
im = Image.new("RGB", (4, 4), "red")
print(im.getpixel((0, 0)), im.convert("L").getpixel((0, 0)), ImageColor.getrgb("#0f8"))
f = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", 20)
d = ImageDraw.Draw(im)
a, b, c, e = d.textbbox((0, 0), "Hi", font=f)
print(a >= 0, 15 < c < 25, 14 < e < 22, d.textlength("Hi", font=f) > c - a - 3, f.size)
print(ImageFont.load_default().getname())`)).toEqual(['(255, 0, 0) 76 (0, 255, 136)', 'True True True True 20', "('Aileron', 'Regular')"]);
    expect(fails('from PIL import ImageFont\nImageFont.truetype("Arial.ttf", 12)')).toMatchObject({ says: 'OSError: cannot open resource', en: expect.stringContaining('DejaVuSans.ttf') });
    expect(fails('from PIL import Image\nImage.open("cat.png")')).toMatchObject({ says: "FileNotFoundError: [Errno 2] No such file or directory: 'cat.png'", en: expect.stringContaining('ImageDraw') });
    expect(fails('from PIL import Image, ImageDraw\nImageDraw.Draw(Image.new("1", (9, 9))).textsize("a")').en).toContain('textbbox');
  });

  it('puts a picture on the OLED display', () => {
    const t = new Trial({ u: PI4, ...OLED }, OLED_WIRES, `import board, adafruit_ssd1306, time
from PIL import Image, ImageDraw, ImageFont
i2c = board.I2C()
oled = adafruit_ssd1306.SSD1306_I2C(128, 64, i2c)
image = Image.new("1", (oled.width, oled.height))
draw = ImageDraw.Draw(image)
draw.rectangle((0, 0, 127, 63), outline=255)
draw.text((10, 20), "Merhaba", font=ImageFont.load_default(20), fill=255)
oled.image(image)
start = time.time()
oled.show()
print(0.08 < time.time() - start < 0.12, oled.power)`).run(1);
    expect(t.lines).toEqual(['True True']);
    const rows = t.dots('d', 0, 0, 128, 64);
    expect(rows[0]).toBe('#'.repeat(128));
    expect(rows[1]).toBe(`#${'.'.repeat(126)}#`);
    expect(rows.slice(22, 40).join('').split('#').length).toBeGreaterThan(80);
  });

  it('draws without PIL, and says what the picture or the letters need', () => {
    const t = new Trial({ u: PI4, ...OLED }, OLED_WIRES, 'import board, adafruit_ssd1306\no = adafruit_ssd1306.SSD1306_I2C(128, 64, board.I2C())\no.fill(0)\no.pixel(3, 2, 1)\no.hline(0, 5, 4, 1)\no.rect(10, 0, 4, 4, 1)\no.show()').run(0.6);
    expect(t.dots('d', 0, 0, 14, 6)).toEqual(['..........####', '..........#..#', '...#......#..#', '..........####', '..............', '####..........']);
    const start = 'import board, adafruit_ssd1306\nfrom PIL import Image\no = adafruit_ssd1306.SSD1306_I2C(128, 64, board.I2C())\n';
    expect(fails(`${start}o.image(Image.new("RGB", (128, 64)))`, OLED, OLED_WIRES)).toMatchObject({ says: 'ValueError: Image must be in mode 1.', en: expect.stringContaining('convert("1")') });
    expect(fails(`${start}o.image(Image.new("1", (128, 32)))`, OLED, OLED_WIRES).says).toBe('ValueError: Image must be same dimensions as display (128x64).');
    expect(fails(`${start}o.text("Hi", 0, 0, 1)`, OLED, OLED_WIRES).en).toContain('ImageDraw');
    expect(fails('import board, adafruit_ssd1306\nadafruit_ssd1306.SSD1306_I2C(128, 64, board.I2C(), addr=0x3D)', OLED, OLED_WIRES)).toMatchObject({ says: 'ValueError: No I2C device at address: 0x3d', en: expect.stringContaining('0x3c') });
  });
});

describe('thermometers on one wire', () => {
  const DS = { d: 'analog-devices/ds18b20', r: ['generic/resistor', { ohms: 4700 }] as [string, Record<string, number>] };
  const DS_WIRES = ['u:3V3_1 d:VDD', 'u:3V3_1 r:1', 'u:GND1 d:GND', 'u:GPIO4 d:DQ', 'r:2 d:DQ'];

  it('are files of Linux', () => {
    const t = new Trial({ u: PI4, ...DS }, DS_WIRES, `import glob, time
folder = glob.glob('/sys/bus/w1/devices/28*')[0]
start = time.time()
with open(folder + '/w1_slave') as f:
    lines = f.readlines()
print(0.7 < time.time() - start < 0.85, len(folder), lines[0].strip()[-3:], lines[1][lines[1].index('t='):].strip())
print(int(open(folder + '/temperature').read()) / 1000)`).sense('d', { celsius: 21.5 }).run(3);
    expect(t.lines).toEqual(['True 35 YES t=21500', '21.5']);
    expect(t.notes).toEqual([]);
  });

  it('let the other threads go on while they measure, as a DHT does', () => {
    const tick = `import threading, time
seen = []
def tick():
    while True:
        seen.append(1)
        time.sleep(0.05)
threading.Thread(target=tick, daemon=True).start()
`;
    const one = new Trial({ u: PI4, ...DS }, DS_WIRES, `${tick}from w1thermsensor import W1ThermSensor
print(W1ThermSensor().get_temperature(), 13 <= len(seen) <= 18)`).sense('d', { celsius: 21.5 }).run(2);
    expect(one.lines).toEqual(['21.5 True']);
    const dht = new Trial({ u: PI4, d: 'aosong/dht22' }, ['u:3V3_1 d:VDD', 'u:GND1 d:GND', 'u:GPIO4 d:DATA'], `${tick}import board, adafruit_dht
sensor = adafruit_dht.DHT22(board.D4)
print(sensor.temperature, sensor.humidity, 5 <= len(seen) <= 10)`).sense('d', { celsius: 21.5, humidity: 40 }).run(2);
    expect(dht.lines).toEqual(['21.5 40.0 True']);
  });

  it('share one wire, and all of them can be read at once', () => {
    const three = { d: 'analog-devices/ds18b20', e: 'analog-devices/ds18b20', f: 'analog-devices/ds18b20' };
    const wires = Object.keys(three).flatMap((n) => DS_WIRES.filter((w) => w.includes(' d:')).map((w) => w.replaceAll('d:', `${n}:`)));
    const t = new Trial({ u: PI4, ...DS, ...three }, [...DS_WIRES, ...wires.filter((w) => !DS_WIRES.includes(w))], `from w1thermsensor import W1ThermSensor
all = W1ThermSensor.get_available_sensors()
print(len(all), sorted(s.get_temperature() for s in all))`);
    for (const [n, c] of [['d', 20], ['e', 30], ['f', 40]] as const) t.sense(n, { celsius: c });
    t.run(4);
    expect(t.lines).toEqual(['3 [20.0, 30.0, 40.0]']);
  });
  it('are read by w1thermsensor', () => {
    const t = new Trial({ u: PI4, ...DS }, DS_WIRES, `from w1thermsensor import W1ThermSensor, Unit
s = W1ThermSensor()
print(s.get_temperature(), round(s.get_temperature(Unit.DEGREES_F), 1), s.type.name, len(W1ThermSensor.get_available_sensors()))
s.set_resolution(9)
print(s.get_resolution(), s.get_temperature())`).sense('d', { celsius: -10.06 }).run(4);
    expect(t.lines).toEqual(['-10.062 13.9 DS18B20 1', '9 -10.5']);
    expect(t.notes).toEqual(['w1 resolution']);
    const none = fails('from w1thermsensor import W1ThermSensor\nW1ThermSensor()', {}, [], 2);
    expect(none.all).toContain('w1thermsensor.errors.NoSensorFoundError: \nCould not find any sensor\nPlease check cabling and check your /boot/config.txt for\ndtoverlay=w1-gpio');
    const wrong = new Trial({ u: PI4, ...DS }, DS_WIRES.map((w) => w.replace('GPIO4', 'GPIO17')), 'import os\nprint(os.listdir("/sys/bus/w1/devices"))').run(0.1);
    expect(wrong.lines).toEqual(["['w1_bus_master1']"]);
    expect(wrong.board.notes.get('w1 pin')!.text.en).toContain('GPIO17');
  });
});

describe('displays for text with RPLCD', () => {
  const LCD = { l: 'generic/lcd1602-i2c' };
  const LCD_WIRES = ['u:5V_1 l:VCC', 'u:GND1 l:GND', 'u:GPIO2 l:SDA', 'u:GPIO3 l:SCL'];

  it('write over I2C', () => {
    const t = new Trial({ u: PI4, ...LCD }, LCD_WIRES, `from RPLCD.i2c import CharLCD
lcd = CharLCD('PCF8574', 0x27, cols=16, rows=2)
lcd.write_string('Merhaba\\r\\nPi 4')
lcd.cursor_pos = (1, 10)
lcd.write_string(f'{23.456:.1f}')
print(lcd.cursor_pos)`).run(1);
    expect(t.lines).toEqual(['(1, 14)']);
    expect(letters(t)).toEqual(['Merhaba', 'Pi 4      23.5']);
    const more = new Trial({ u: PI4, ...LCD }, LCD_WIRES, `from RPLCD.i2c import CharLCD
lcd = CharLCD(i2c_expander='PCF8574', address=0x27, port=1, cols=16, rows=2, charmap='A00')
lcd.write_string('0123456789abcdef\\nxyz\\nü')
lcd.backlight_enabled = False
lcd.cursor_mode = 'blink'`).run(1);
    expect(letters(more)).toEqual(['012?456789abcdef', 'xyz']);
    expect(more.notes).toEqual([]);
    const start = "from RPLCD.i2c import CharLCD\nlcd = CharLCD('PCF8574', 0x27, cols=16, rows=2)\n";
    expect(fails(`${start}lcd.cursor_pos = (2, 0)`, LCD, LCD_WIRES)).toMatchObject({ says: 'ValueError: Cursor position (2, 0) invalid on a 2x16 LCD.', line: 3 });
    expect(fails(`${start}lcd.write_string(5)`, LCD, LCD_WIRES).en).toContain('str(number)');
    expect(fails("from RPLCD.i2c import CharLCD\nCharLCD('PCF8574', 0x3f)", LCD, LCD_WIRES)).toMatchObject({ says: 'OSError: [Errno 121] Remote I/O error', en: expect.stringContaining('0x27') });
  });

  it('write with single wires', () => {
    const t = new Trial({ u: PI4, l: 'generic/lcd1602-parallel' }, ['u:5V_1 l:VDD', 'u:GND1 l:VSS', 'u:GND1 l:V0', 'u:GND1 l:RW', 'u:5V_1 l:A', 'u:GND1 l:K', 'u:GPIO26 l:RS', 'u:GPIO19 l:E', 'u:GPIO13 l:D4', 'u:GPIO6 l:D5', 'u:GPIO5 l:D6', 'u:GPIO11 l:D7'], `import RPi.GPIO as GPIO
from RPLCD.gpio import CharLCD
lcd = CharLCD(numbering_mode=GPIO.BCM, cols=16, rows=2, pin_rs=26, pin_e=19, pins_data=[13, 6, 5, 11])
lcd.write_string('Hello')
lcd.crlf()
lcd.write_string('world')`).run(1);
    expect(letters(t)).toEqual(['Hello', 'world']);
    expect(fails('from RPLCD.gpio import CharLCD\nCharLCD(pin_rs=26)').says).toContain('Invalid GPIO numbering mode');
  });
});

it('takes the display from the package itself, as old programs do', () => {
  const wires = ['u:5V_1 l:VDD', 'u:GND1 l:VSS', 'u:GND1 l:V0', 'u:GND1 l:RW', 'u:GPIO26 l:RS', 'u:GPIO19 l:E', 'u:GPIO13 l:D4', 'u:GPIO6 l:D5', 'u:GPIO5 l:D6', 'u:GPIO11 l:D7'];
  const t = new Trial({ u: PI4, l: 'generic/lcd1602-parallel' }, wires, `import RPi.GPIO as GPIO
from RPLCD import CharLCD
lcd = CharLCD(cols=16, rows=2, pin_rs=37, pin_e=35, pins_data=[33, 31, 29, 23], numbering_mode=GPIO.BOARD)
lcd.write_string('21' + chr(223) + 'C')
print(lcd.lcd.cols, lcd.lcd.rows)`).run(1);
  expect(letters(t)).toEqual(['21?C', '']);
  expect(t.lines).toEqual(['16 2']);
  // 223 is the degree sign on the glass, so nobody has to be told about ß.
  expect(t.notes).not.toContain('lcd letters');
  expect(fails("from RPLCD import CharLCD\nCharLCD('PCF8574', 0x27)").en).toContain('from RPLCD.i2c import CharLCD');
});

describe('small libraries of Adafruit', () => {
  it('measure a distance', () => {
    const program = `import time, board, adafruit_hcsr04
with adafruit_hcsr04.HCSR04(trigger_pin=board.D5, echo_pin=board.D6) as sonar:
    for _ in range(3):
        try:
            print(round(sonar.distance / 5) * 5)
        except RuntimeError as e:
            print(e)
        time.sleep(0.1)`;
    const parts = { h: 'generic/hc-sr04', a: ['generic/resistor', { ohms: 1000 }], b: ['generic/resistor', { ohms: 2000 }] } as Record<string, string | [string, Record<string, number>]>;
    expect(new Trial({ u: PI4, ...parts }, ['u:5V_1 h:VCC', 'u:GND1 h:GND', 'u:GPIO5 h:Trig', 'h:Echo a:1', 'a:2 u:GPIO6', 'a:2 b:1', 'b:2 u:GND2'], program).sense('h', { centimetres: 60 }).run(1).lines).toEqual(['60', '60', '60']);
    // Without a sensor nothing comes back, and the library gives up after 0.1 s.
    expect(prints(program, { b: 'generic/resistor' }, ['u:GPIO6 b:1', 'b:2 u:GND2'])).toEqual(['Timed out', 'Timed out', 'Timed out']);
  });

  it('turn a servo', () => {
    // 750 to 2250 microseconds of a period of 20 ms, as a number up to 65535.
    expect(prints(`import board, pwmio
from adafruit_motor import servo
pwm = pwmio.PWMOut(board.D17, duty_cycle=2 ** 15, frequency=50)
s = servo.Servo(pwm)
for a in (0, 90, 180):
    s.angle = a
    print(round(s.angle), pwm.duty_cycle)
s.angle = None
print(s.angle, pwm.duty_cycle)
c = servo.ContinuousServo(pwm)
c.throttle = 1
print(c.throttle)
try:
    s.angle = 200
except ValueError as e:
    print(e)`)).toEqual(['0 2457', '90 4914', '180 7372', 'None 0', '1.0', 'Angle out of range']);
  });
});
