import type { Text } from '@coff/catalog';
import { elsewhereAtSchool } from './microbit/known.ts';

/**
 * Names of the hardware modules that exist on another board, in another library or in Arduino, and what to write instead.
 * The key is the class, or the module, and the name that was asked for. `not`: families that do have it.
 */
interface Other {
  tr: string;
  en: string;
  not?: readonly string[];
}
const ESP = ['esp32', 'esp8266'];
const same = (tr: string, en = tr): Other => ({ tr: `Burada şöyle yazılır: ${tr}`, en: `Here it is written like this: ${en}` });
const only = (tr: string, en: string): Other => ({ tr, en });

const DISPLAY: Record<string, Other> = {
  display: same('oled.show()'),
  clear: same('oled.fill(0)'),
  print: same('oled.text("Merhaba", 0, 0)', 'oled.text("Hello", 0, 0)'),
  println: same('oled.text("Merhaba", 0, 0)', 'oled.text("Hello", 0, 0)'),
  setCursor: only('Yeri metinle birlikte verilir: oled.text("Merhaba", 0, 16)', 'The place is given together with the text: oled.text("Hello", 0, 16)'),
  update: same('oled.show()'),
};
const LCD: Record<string, Other> = {
  print: same('lcd.putstr("Merhaba")', 'lcd.putstr("Hello")'),
  write: same('lcd.putstr("Merhaba")', 'lcd.putstr("Hello")'),
  message: same('lcd.putstr("Merhaba")', 'lcd.putstr("Hello")'),
  setCursor: only('Önce sütun, sonra satır yazılır: lcd.move_to(0, 1)', 'First the column, then the row: lcd.move_to(0, 1)'),
  set_cursor: only('Önce sütun, sonra satır yazılır: lcd.move_to(0, 1)', 'First the column, then the row: lcd.move_to(0, 1)'),
};
const HANDS_ON = only('Coff\'ta I2C bütün mesajlarla çalışır: readfrom, writeto, readfrom_mem ve writeto_mem.', 'I2C works with whole messages in Coff: readfrom, writeto, readfrom_mem and writeto_mem.');
const BY_HAND = { start: HANDS_ON, stop: HANDS_ON, readinto: HANDS_ON, write: HANDS_ON };

const TABLE: Record<string, Record<string, Other>> = {
  PWM: {
    duty: { ...only('Pico\'da duty yoktur, duty_u16 vardır ve 0 ile 65535 arasında bir sayı alır: pwm.duty_u16(32768). 0 ile 1023 arasındaki bir sayı 64 ile çarpılır.', 'The Pico has no duty but duty_u16, which takes a number from 0 to 65535: pwm.duty_u16(32768). Multiply a number from 0 to 1023 by 64.'), not: ESP },
    write: same('pwm.duty_u16(32768)'),
  },
  ADC: {
    read: { ...only('Pico\'da read yoktur, read_u16 vardır ve 0 ile 65535 arasında bir sayı verir: adc.read_u16()', 'The Pico has no read but read_u16, which gives a number from 0 to 65535: adc.read_u16()'), not: ESP },
    atten: { ...only('atten yalnız ESP32\'de vardır. Bu satırı sil: buradaki girişin ölçtüğü en yüksek gerilim değişmez.', 'Only the ESP32 has atten. Take this line out: the highest voltage that the input here measures is always the same.'), not: ['esp32'] },
    width: { ...only('width yalnız ESP32\'de vardır. Bu satırı sil.', 'Only the ESP32 has width. Take this line out.'), not: ['esp32'] },
    ATTN_11DB: { ...only('ADC.ATTN_11DB yalnız ESP32\'de vardır. Bu satırı sil.', 'Only the ESP32 has ADC.ATTN_11DB. Take this line out.'), not: ['esp32'] },
    WIDTH_12BIT: { ...only('ADC.WIDTH_12BIT yalnız ESP32\'de vardır. Bu satırı sil.', 'Only the ESP32 has ADC.WIDTH_12BIT. Take this line out.'), not: ['esp32'] },
    read_uv: { ...only('read_uv yalnız ESP32\'de vardır. Pico\'da volt şöyle bulunur: adc.read_u16() * 3.3 / 65535', 'Only the ESP32 has read_uv. On a Pico this gives the volts: adc.read_u16() * 3.3 / 65535'), not: ['esp32'] },
  },
  Pin: {
    high: { ...only('high() yalnız Pico\'da vardır. Bu kartta on() ya da value(1) yazılır.', 'Only the Pico has high(). On this board write on() or value(1).'), not: ['rp2040'] },
    low: { ...only('low() yalnız Pico\'da vardır. Bu kartta off() ya da value(0) yazılır.', 'Only the Pico has low(). On this board write off() or value(0).'), not: ['rp2040'] },
    PULL_DOWN: { ...only('Bu çipin pinlerinde GND\'ye giden direnç yok. Düğmeyi pin ile GND arasına bağla ve Pin.PULL_UP yaz.', 'The pins of this chip have no resistor to GND. Connect the button between the pin and GND and write Pin.PULL_UP.'), not: ['rp2040', 'esp32'] },
    OUTPUT: same('Pin.OUT'),
    INPUT: same('Pin.IN'),
    INPUT_PULLUP: same('Pin(14, Pin.IN, Pin.PULL_UP)'),
    write: same('pin.value(1)'),
    read: same('pin.value()'),
  },
  I2C: BY_HAND,
  SoftI2C: BY_HAND,
  UART: {
    irq: only('UART.irq Coff\'ta yok. Döngünün içinde uart.any() ile gelen bir şey var mı diye bakılır.', 'Coff has no UART.irq. Look with uart.any() inside the loop whether something has arrived.'),
    available: same('uart.any()'),
    print: same('uart.write("...")'),
    println: same('uart.write("...\\n")'),
  },
  NeoPixel: {
    show: same('np.write()'),
    clear: same('np.fill((0, 0, 0))'),
    setPixelColor: same('np[0] = (255, 0, 0)'),
    set_pixel: same('np[0] = (255, 0, 0)'),
    brightness: only('Parlaklık için ayrı bir ayar yok. Renklerin sayılarını küçült: (30, 0, 0)', 'There is no setting for the brightness. Take smaller numbers for the colours: (30, 0, 0)'),
  },
  SSD1306_I2C: DISPLAY,
  SSD1306_SPI: DISPLAY,
  SH1106_I2C: DISPLAY,
  I2cLcd: LCD,
  GpioLcd: LCD,
  DHT11: { read: only('Önce measure() ölçer, sonra temperature() ve humidity() sonucu verir.', 'First measure() measures, then temperature() and humidity() give the result.') },
  DHT22: { read: only('Önce measure() ölçer, sonra temperature() ve humidity() sonucu verir.', 'First measure() measures, then temperature() and humidity() give the result.') },
  time: {
    delay: same('time.sleep_ms(500)'),
    wait: same('time.sleep(1)'),
    delayMicroseconds: same('time.sleep_us(10)'),
    millis: same('time.ticks_ms()'),
    micros: same('time.ticks_us()'),
  },
  machine: {
    TouchPad: { ...only('Dokunmayı duyan pinler yalnız ESP32\'nin bazı çeşitlerinde vardır.', 'Only some kinds of the ESP32 have pins that feel a touch.') },
    DAC: { ...only('DAC yalnız ESP32 ve ESP32-S2 çiplerinde vardır. Burada PWM kullanılır.', 'Only the ESP32 and the ESP32-S2 have a DAC. Use PWM here.') },
    mem32: only('Coff çipin iç belleğine doğrudan yazmaz. Pin, PWM ve ADC gibi sınıflar kullanılır.', 'Coff does not write into the inside of the chip directly. Use classes such as Pin, PWM and ADC.'),
    LED: { ...same('Pin("LED", Pin.OUT)'), not: ESP },
    SoftUART: only('SoftUART yoktur. UART herhangi bir pinde yapılamıyorsa kartın öbür UART numarası denenir.', 'There is no SoftUART. If the pins do not fit, try the other UART number of the board.'),
  },
};
TABLE['machine']!['mem8'] = TABLE['machine']!['mem16'] = TABLE['machine']!['mem32']!;

/** `of`: the name of the class or the module. */
export function elsewhere(of: string, name: string, family: string): Text | undefined {
  if (family === 'microbit') return elsewhereAtSchool(of, name);
  const list = Object.hasOwn(TABLE, of) ? TABLE[of]! : undefined;
  const o = list && Object.hasOwn(list, name) ? list[name]! : undefined;
  return o && !o.not?.includes(family) ? { tr: o.tr, en: o.en } : undefined;
}
