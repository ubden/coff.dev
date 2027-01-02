import { fold, type Item, type Text } from '@coff/catalog';
import { headsOf, type OwnLibrary } from '@coff/project';
import { boardOf } from './board.ts';
import type { Chip } from './machine.ts';
import { IDF_DRIVERS } from './library-idf.ts';
import { SCHOOL_MODULES } from './library-school.ts';
import { LIBRARIES } from './rig.ts';

// The built in libraries as people look for them: under the name that the library manager of the Arduino IDE shows, with one line that says what it is for.

export const LIBRARY_KINDS = ['screen', 'light', 'climate', 'air', 'motion', 'distance', 'measure', 'motor', 'input', 'time', 'memory', 'pins', 'radio', 'net', 'core'] as const;
export type LibraryKind = (typeof LIBRARY_KINDS)[number];
type Family = Chip['family'];

export interface BuiltIn {
  name: string;
  kind: LibraryKind;
  /** What a program writes to get it, the usual one first: headers, or modules of Python. */
  heads: readonly string[];
  about: Text;
  /** `linux`: Python 3 on a Raspberry Pi, `microbit`: the MicroPython of the micro:bit. Both have other modules than MicroPython on other boards. */
  language: 'arduino' | 'python' | 'linux' | 'microbit';
  /** Only boards with these chips have it. */
  chips?: readonly Family[];
  /** Of those only some boards, in words. */
  only?: Text;
}

export type Row = [name: string, heads: string, tr: string, en: string, chips?: Family[], only?: Text];
/** Boards whose own chip sits at the USB socket and can be something else there than a serial line. */
const AS_KEYBOARD: Text = { tr: 'Leonardo, Micro, Pro Micro, Pico, MKR, Uno R4', en: 'Leonardo, Micro, Pro Micro, Pico, MKR, Uno R4' };
const USB_ESP: Text = { tr: 'ESP32-S2, ESP32-S3', en: 'ESP32-S2, ESP32-S3' };
const WITH_WIFI: Family[] = ['esp32', 'esp8266', 'rp2040'];
const NOT_ESP32: Family[] = ['avr', 'esp8266', 'rp2040', 'other'];
const NOT_AVR: Family[] = ['esp32', 'esp8266', 'rp2040', 'other'];

const ARDUINO: Record<LibraryKind, Row[]> = {
  screen: [
    ['LiquidCrystal I2C', 'LiquidCrystal_I2C.h', 'I2C kartlı 16x2 ve 20x4 LCD ekran, yalnız iki veri kablosuyla', 'LCD with 16x2 or 20x4 letters and an I2C board, with only two data wires'],
    ['LiquidCrystal', 'LiquidCrystal.h', 'I2C kartı olmayan 16x2 ve 20x4 LCD ekran', 'LCD with 16x2 or 20x4 letters without an I2C board'],
    ['Adafruit SSD1306', 'Adafruit_SSD1306.h', 'SSD1306 çipli küçük OLED ekran', 'Small OLED display with the SSD1306 chip'],
    ['Adafruit GFX Library', 'Adafruit_GFX.h', 'Ekranlara çizgi, daire, yazı ve küçük resim çizer. Adafruit ekran kütüphaneleri bununla çalışır', 'Draws lines, circles, letters and small pictures. The display libraries of Adafruit work with it'],
    ['Adafruit SH110X', 'Adafruit_SH110X.h', 'SH1106 ve SH1107 çipli OLED ekran', 'OLED display with the SH1106 or SH1107 chip'],
    ['Adafruit SSD1327', 'Adafruit_SSD1327.h', 'Gri tonlu OLED ekran', 'OLED display with shades of gray'],
    ['Adafruit SSD1351 library', 'Adafruit_SSD1351.h', 'Renkli OLED ekran', 'OLED display in color'],
    ['U8g2', 'U8g2lib.h', 'Tek renkli birçok ekran için yazı tipleri ve çizimler', 'Fonts and drawings for many displays with one color'],
    ['Adafruit ST7735 and ST7789 Library', 'Adafruit_ST7735.h Adafruit_ST7789.h Adafruit_ST77xx.h', 'ST7735 ve ST7789 çipli renkli ekran', 'Color display with the ST7735 or ST7789 chip'],
    ['Adafruit ILI9341', 'Adafruit_ILI9341.h', 'ILI9341 çipli, 320x240 noktalı renkli ekran', 'Color display with 320x240 dots and the ILI9341 chip'],
    ['Adafruit GC9A01A', 'Adafruit_GC9A01A.h', 'Yuvarlak renkli ekran', 'Round display in color'],
    ['TFT_eSPI', 'TFT_eSPI.h', 'Renkli ekranlar için hızlı çizim. Ekranın pinlerini ve çipini bağlı olan ekrandan alır', 'Fast drawing on color displays. It takes chip and pins from the display that is connected', NOT_AVR],
    ['LovyanGFX', 'LovyanGFX.hpp LGFX_AUTODETECT.hpp', 'Renkli ekranlar için hızlı çizim, yazı tipleri ve ekranda gezen resimler', 'Fast drawing, fonts and moving pictures on color displays', ['esp32']],
    ['M5GFX', 'M5GFX.h', 'M5Stack kartlarının kendi ekranı', 'The display on the boards of M5Stack', ['esp32']],
    ['GFX Library for Arduino', 'Arduino_GFX_Library.h', 'Birçok renkli ekran için çizim', 'Drawing on many color displays'],
    ['XPT2046_Touchscreen', 'XPT2046_Touchscreen.h', 'Renkli ekranların dokunmatik yüzeyi', 'The touch panel of color displays'],
    ['GxEPD2', 'GxEPD2_BW.h GxEPD2_3C.h', 'E-kağıt ekran, siyah beyaz ya da üç renkli', 'E-paper display in black and white or with three colors'],
    ['Adafruit EPD', 'Adafruit_ThinkInk.h', 'Adafruit e-kağıt ekranlar', 'E-paper displays by Adafruit'],
    ['Adafruit PCD8544 Nokia 5110 LCD library', 'Adafruit_PCD8544.h', 'Nokia 5110 LCD ekran', 'Nokia 5110 LCD'],
  ],
  light: [
    ['Adafruit NeoPixel', 'Adafruit_NeoPixel.h', 'Her LED ayrı renk alan ışık şeridi, halka ve panel (WS2812B)', 'Strips, rings and panels where each LED has its own color (WS2812B)'],
    ['FastLED', 'FastLED.h', 'Işık şeritleri için renkler, paletler ve hazır geçişler', 'Colors, palettes and smooth changes for LED strips'],
    ['led_strip', 'led_strip.h', "ESP-IDF ile WS2812 ve SK6812 ışık şeritleri", 'Strips of WS2812 and SK6812 lights with ESP-IDF', ['esp32']],
    ['Adafruit DotStar', 'Adafruit_DotStar.h', 'Saat kablosu olan ışık şeridi (APA102)', 'LED strips with a clock wire (APA102)'],
    ['TM1637', 'TM1637Display.h', 'TM1637 çipli dört haneli gösterge', 'Display with four digits and the TM1637 chip'],
    ['TM1638plus', 'TM1638plus.h', 'Sekiz hane, sekiz LED ve sekiz düğmeli TM1638 kartı', 'TM1638 board with eight digits, eight LEDs and eight buttons'],
    ['TM1638', 'TM1638.h', 'TM1638 kartı için başka bir kütüphane', 'Another library for the TM1638 board'],
    ['SevSeg', 'SevSeg.h', 'Pinlere doğrudan bağlı, bir ile sekiz haneli rakam göstergesi', 'Number displays with one to eight digits that hang right on the pins'],
    ['LedControl', 'LedControl.h', 'MAX7219 çipli 8x8 LED matris ve rakam göstergesi', 'LED matrix with 8x8 dots and digits with the MAX7219 chip'],
    ['MD_MAX72XX', 'MD_MAX72xx.h', 'Yan yana dizilmiş 8x8 LED matrisler', 'Several 8x8 LED matrices in a row'],
    ['MD_Parola', 'MD_Parola.h', 'LED matris üzerinde kayan yazı', 'Text that moves over an LED matrix'],
    ['Adafruit LED Backpack Library', 'Adafruit_LEDBackpack.h', 'HT16K33 çipli rakam, harf ve matris göstergeleri', 'Digits, letters and matrices with the HT16K33 chip'],
    ['Adafruit microbit Library', 'Adafruit_Microbit.h', 'BBC micro:bit üstündeki 5x5 ışık alanı: resim ve kayan yazı', 'The 5x5 lights on the BBC micro:bit: pictures and text that runs', ['microbit']],
    ['Arduino_LED_Matrix', 'Arduino_LED_Matrix.h', 'UNO R4 WiFi kartının üstündeki 12x8 LED matris', 'The 12x8 LED matrix on the UNO R4 WiFi', ['other']],
    ['ArduinoGraphics', 'ArduinoGraphics.h TextAnimation.h', 'UNO R4 WiFi matrisinde çizim ve kayan yazı', 'Drawings and running text on the matrix of the UNO R4 WiFi', ['other']],
  ],
  climate: [
    ['DHT sensor library', 'DHT.h DHT_U.h', 'DHT11 ve DHT22 sıcaklık ve nem sensörü', 'Temperature and humidity with a DHT11 or DHT22'],
    ['DHT sensor library for ESPx', 'DHTesp.h', 'ESP kartlarında DHT11 ve DHT22', 'DHT11 and DHT22 on boards with an ESP chip', ['esp32', 'esp8266']],
    ['DallasTemperature', 'DallasTemperature.h', 'DS18B20 sıcaklık sensörü, aynı kabloda birden çoğu olabilir', 'DS18B20 temperature sensor, several of them on one wire'],
    ['ds18b20', 'ds18b20.h', 'ESP-IDF ile DS18B20 sıcaklık sensörü', 'The thermometer DS18B20 with ESP-IDF', ['esp32']],
    ['onewire_bus', 'onewire_bus.h onewire_device.h', 'ESP-IDF ile tek telde birden çok sensör', 'Several sensors on one wire with ESP-IDF', ['esp32']],
    ['OneWire', 'OneWire.h', 'Tek kablolu hat. DallasTemperature bununla çalışır', 'The bus with one wire. DallasTemperature works with it'],
    ['Adafruit BME280 Library', 'Adafruit_BME280.h', 'Sıcaklık, nem ve hava basıncı', 'Temperature, humidity and air pressure'],
    ['Adafruit BMP280 Library', 'Adafruit_BMP280.h', 'Sıcaklık ve hava basıncı', 'Temperature and air pressure'],
    ['Adafruit BMP3XX Library', 'Adafruit_BMP3XX.h', 'BMP388 ve BMP390 ile sıcaklık ve hava basıncı', 'Temperature and air pressure with a BMP388 or BMP390'],
    ['Adafruit DPS310', 'Adafruit_DPS310.h', 'Sıcaklık ve hava basıncı', 'Temperature and air pressure'],
    ['Adafruit LPS2X', 'Adafruit_LPS2X.h', 'LPS22 ve LPS25 ile sıcaklık ve hava basıncı', 'Temperature and air pressure with an LPS22 or LPS25'],
    ['Adafruit AHTX0', 'Adafruit_AHTX0.h', 'AHT10 ve AHT20 ile sıcaklık ve nem', 'Temperature and humidity with an AHT10 or AHT20'],
    ['Adafruit SHT31 Library', 'Adafruit_SHT31.h', 'SHT31 ile sıcaklık ve nem', 'Temperature and humidity with an SHT31'],
    ['Adafruit SHT4x Library', 'Adafruit_SHT4x.h', 'SHT40, SHT41 ve SHT45 ile sıcaklık ve nem', 'Temperature and humidity with an SHT40, SHT41 or SHT45'],
    ['Adafruit Si7021 Library', 'Adafruit_Si7021.h', 'Si7021 ile sıcaklık ve nem', 'Temperature and humidity with an Si7021'],
    ['Adafruit HTU21DF Library', 'Adafruit_HTU21DF.h', 'HTU21D ile sıcaklık ve nem', 'Temperature and humidity with an HTU21D'],
    ['SparkFun HTU21D', 'SparkFunHTU21D.h', 'HTU21D için başka bir kütüphane', 'Another library for the HTU21D'],
    ['ClosedCube HDC1080', 'ClosedCube_HDC1080.h', 'HDC1080 ile sıcaklık ve nem', 'Temperature and humidity with an HDC1080'],
    ['MAX6675 library', 'max6675.h', 'Termokupl ile yüksek sıcaklık, 1024 dereceye kadar', 'High temperatures with a thermocouple, up to 1024 degrees'],
    ['Adafruit MAX31855 library', 'Adafruit_MAX31855.h', 'MAX31855 ve termokupl ile yüksek sıcaklık', 'High temperatures with a MAX31855 and a thermocouple'],
    ['Adafruit MAX31856 library', 'Adafruit_MAX31856.h', 'MAX31856 ve farklı termokupl türleriyle sıcaklık', 'Temperature with a MAX31856 and several kinds of thermocouples'],
    ['Adafruit MAX31865 library', 'Adafruit_MAX31865.h', 'PT100 ve PT1000 ile hassas sıcaklık', 'Exact temperatures with a PT100 or PT1000'],
    ['Adafruit MLX90614 Library', 'Adafruit_MLX90614.h', 'Dokunmadan sıcaklık ölçer', 'Temperature without touching'],
    ['SparkFun MLX90614', 'SparkFunMLX90614.h', 'MLX90614 için başka bir kütüphane', 'Another library for the MLX90614'],
    ['Adafruit AMG88xx Library', 'Adafruit_AMG88xx.h', '8x8 noktalı ısı kamerası', 'Heat camera with 8x8 dots'],
    ['Temperature_LM75_Derived', 'Temperature_LM75_Derived.h', 'LM75 ve benzeri sıcaklık sensörleri', 'LM75 and temperature sensors like it'],
    ['SparkFun TMP102', 'SparkFunTMP102.h', 'TMP102 sıcaklık sensörü', 'TMP102 temperature sensor'],
    ['Adafruit TMP117', 'Adafruit_TMP117.h', 'Çok hassas TMP117 sıcaklık sensörü', 'TMP117, a very exact temperature sensor'],
    ['SparkFun TMP117', 'SparkFun_TMP117.h', 'TMP117 için başka bir kütüphane', 'Another library for the TMP117'],
    ['Adafruit MCP9808 Library', 'Adafruit_MCP9808.h', 'MCP9808 sıcaklık sensörü', 'MCP9808 temperature sensor'],
    ['Adafruit Unified Sensor', 'Adafruit_Sensor.h', 'Adafruit sensör kütüphanelerinin ortak parçası: ölçümler ve birimleri', 'What the sensor libraries of Adafruit share: readings and their units'],
  ],
  air: [
    ['Adafruit BME680 Library', 'Adafruit_BME680.h', 'Sıcaklık, nem, basınç ve havadaki gazlar', 'Temperature, humidity, pressure and gases in the air'],
    ['Sensirion I2C SCD4x', 'SensirionI2cScd4x.h SensirionI2CScd4x.h SensirionCore.h', 'Havadaki karbondioksit (SCD40 ve SCD41)', 'Carbon dioxide in the air (SCD40 and SCD41)'],
    ['SparkFun SCD4x', 'SparkFun_SCD4x_Arduino_Library.h', 'SCD40 ve SCD41 için başka bir kütüphane', 'Another library for the SCD40 and SCD41'],
    ['MH-Z19', 'MHZ19.h', 'MH-Z19 karbondioksit sensörü, seri hattan', 'MH-Z19 sensor for carbon dioxide on a serial line'],
    ['Adafruit SGP30 Sensor', 'Adafruit_SGP30.h', 'Hava kalitesi: gazlar ve karbondioksit tahmini', 'Air quality: gases and an estimate of carbon dioxide'],
    ['Adafruit SGP40 Sensor', 'Adafruit_SGP40.h', 'Hava kalitesi: havadaki gazlar', 'Air quality: gases in the air'],
    ['Adafruit CCS811 Library', 'Adafruit_CCS811.h', 'Hava kalitesi: gazlar ve karbondioksit tahmini', 'Air quality: gases and an estimate of carbon dioxide'],
    ['SparkFun CCS811', 'SparkFunCCS811.h', 'CCS811 için başka bir kütüphane', 'Another library for the CCS811'],
    ['ENS160 (ScioSense)', 'ScioSense_ENS160.h', 'ENS160 hava kalitesi sensörü', 'ENS160 sensor for air quality'],
    ['DFRobot_ENS160', 'DFRobot_ENS160.h', 'ENS160 için başka bir kütüphane', 'Another library for the ENS160'],
    ['SparkFun ENS160', 'SparkFun_ENS160.h', 'ENS160 için başka bir kütüphane', 'Another library for the ENS160'],
    ['PMS Library', 'PMS.h', 'PMS5003 ve benzerleriyle havadaki toz', 'Dust in the air with a PMS5003 or one like it'],
    ['Adafruit PM25 AQI Sensor', 'Adafruit_PM25AQI.h', 'Havadaki toz, Adafruit kütüphanesiyle', 'Dust in the air with the library by Adafruit'],
  ],
  motion: [
    ['Adafruit MPU6050', 'Adafruit_MPU6050.h', 'İvme ve dönme hızı', 'Acceleration and speed of rotation'],
    ['MPU6050', 'MPU6050.h I2Cdev.h MPU6050_6Axis_MotionApps20.h MPU6050_6Axis_MotionApps612.h helper_3dmath.h', 'MPU6050 ham değerleri ve çipin kendi hesapladığı açılar', 'Raw values of the MPU6050 and angles that the chip works out itself'],
    ['MPU6050_light', 'MPU6050_light.h', 'MPU6050 ile eğim açıları, kısa bir programla', 'Angles with an MPU6050 and a short program'],
    ['MPU9250_asukiaaa', 'MPU9250_asukiaaa.h', 'İvme, dönme hızı ve pusula (MPU9250)', 'Acceleration, rotation and compass (MPU9250)'],
    ['MPU9250', 'MPU9250.h', 'MPU9250 için başka bir kütüphane', 'Another library for the MPU9250'],
    ['Adafruit BNO055', 'Adafruit_BNO055.h utility/imumaths.h', 'Yönü ve eğimi kendi hesaplayan sensör', 'Sensor that works out heading and tilt itself'],
    ['Adafruit ADXL345', 'Adafruit_ADXL345_U.h', 'ADXL345 ivme sensörü', 'ADXL345 acceleration sensor'],
    ['SparkFun ADXL345', 'SparkFun_ADXL345.h', 'ADXL345 ile dokunma, düşme ve hareketsizlik', 'Taps, falls and rest with an ADXL345'],
    ['Adafruit LIS3DH', 'Adafruit_LIS3DH.h', 'LIS3DH ivme sensörü', 'LIS3DH acceleration sensor'],
    ['SparkFun LIS3DH', 'SparkFunLIS3DH.h', 'LIS3DH için başka bir kütüphane', 'Another library for the LIS3DH'],
    ['STM32duino LSM303AGR', 'LSM303AGR_ACC_Sensor.h LSM303AGR_MAG_Sensor.h', 'LSM303AGR ile ivme ve pusula. BBC micro:bit üstünde bu çip var, ona Wire1 ile ulaşılır', 'Acceleration and compass with an LSM303AGR. The BBC micro:bit has this chip, and Wire1 leads to it'],
    ['Adafruit LSM6DS', 'Adafruit_LSM6DSOX.h Adafruit_LSM6DS3TRC.h Adafruit_LSM6DS3.h Adafruit_LSM6DS33.h Adafruit_LSM6DS.h', 'LSM6DS ailesiyle ivme ve dönme hızı', 'Acceleration and rotation with the LSM6DS family'],
    ['SparkFun LSM6DS3', 'SparkFunLSM6DS3.h', 'LSM6DS3 ile ivme ve dönme hızı', 'Acceleration and rotation with an LSM6DS3'],
    ['Seeed Arduino LSM6DS3', 'LSM6DS3.h', 'XIAO nRF52840 Sense\'in ve Seeed modüllerinin hareket sensörü', 'The motion sensor of the XIAO nRF52840 Sense and of modules by Seeed'],
    ['SparkFun LSM6DSO', 'SparkFunLSM6DSO.h', 'LSM6DSO ile ivme ve dönme hızı', 'Acceleration and rotation with an LSM6DSO'],
    ['DFRobot_BMI160', 'DFRobot_BMI160.h', 'BMI160 ile ivme ve dönme hızı', 'Acceleration and rotation with a BMI160'],
    ['BMI160Gen', 'BMI160Gen.h', 'BMI160 için başka bir kütüphane', 'Another library for the BMI160'],
    ['QMC5883LCompass', 'QMC5883LCompass.h', 'QMC5883L çipli pusula', 'Compass with the QMC5883L chip'],
    ['Adafruit HMC5883 Unified', 'Adafruit_HMC5883_U.h', 'HMC5883L çipli pusula', 'Compass with the HMC5883L chip'],
    ['DFRobot_QMC5883', 'DFRobot_QMC5883.h', 'QMC5883 ve HMC5883 çipli pusula', 'Compass with the QMC5883 or HMC5883 chip'],
    ['AS5600', 'AS5600.h', 'Mıknatısla dönme açısı', 'Angle of rotation with a magnet'],
  ],
  distance: [
    ['NewPing', 'NewPing.h', 'HC-SR04 ile uzaklık, ölçümlerin ortancasıyla', 'Distance with an HC-SR04, also as the median of several'],
    ['HCSR04', 'HCSR04.h', 'HC-SR04 ile santimetre olarak uzaklık', 'Distance in centimeters with an HC-SR04'],
    ['Ultrasonic', 'Ultrasonic.h', 'HC-SR04 ve tek sinyal pinli benzerleri', 'HC-SR04 and those like it with one signal pin'],
    ['VL53L0X', 'VL53L0X.h', 'Lazerle uzaklık, iki metreye kadar', 'Distance by laser, up to two meters'],
    ['Adafruit VL53L0X', 'Adafruit_VL53L0X.h', 'VL53L0X için başka bir kütüphane', 'Another library for the VL53L0X'],
    ['VL53L1X', 'VL53L1X.h', 'Lazerle uzaklık, dört metreye kadar', 'Distance by laser, up to four meters'],
    ['Adafruit VL53L1X', 'Adafruit_VL53L1X.h', 'VL53L1X için başka bir kütüphane', 'Another library for the VL53L1X'],
    ['SparkFun VL53L1X', 'SparkFun_VL53L1X.h', 'VL53L1X için başka bir kütüphane', 'Another library for the VL53L1X'],
    ['VL6180X', 'VL6180X.h', 'Çok yakın uzaklık ve ortam ışığı', 'Very short distances and the light around'],
    ['Adafruit VL6180X', 'Adafruit_VL6180X.h', 'VL6180X için başka bir kütüphane', 'Another library for the VL6180X'],
    ['TFLI2C', 'TFLI2C.h', 'TF-Luna lazerli uzaklık sensörü', 'TF-Luna laser distance sensor'],
    ['Adafruit MPR121', 'Adafruit_MPR121.h', 'On iki dokunma noktası', 'Twelve spots that feel a touch'],
    ['Adafruit CAP1188 Library', 'Adafruit_CAP1188.h', 'Sekiz dokunma noktası, aynı anda birkaç parmak', 'Eight spots that feel a touch, several fingers at once'],
    ['Erriez TTP229 Touch Keypad', 'ErriezTTP229.h', 'TTP229 çipli, 16 alanlı dokunmatik tuş takımı', 'Touch keypad with 16 fields and the TTP229 chip'],
    ['RevEng PAJ7620', 'RevEng_PAJ7620.h', 'El hareketleri: sağa, sola, yukarı, aşağı', 'Movements of the hand: left, right, up, down'],
    ['Gesture PAJ7620', 'Gesture.h paj7620.h', 'PAJ7620 el hareketi sensörü için başka bir kütüphane', 'Another library for the PAJ7620 gesture sensor'],
    ['DFRobot_PAJ7620U2', 'DFRobot_PAJ7620U2.h', 'PAJ7620 el hareketi sensörü için başka bir kütüphane', 'Another library for the PAJ7620 gesture sensor'],
  ],
  measure: [
    ['BH1750', 'BH1750.h', 'Lüks olarak ışık', 'Light in lux'],
    ['Adafruit VEML7700 Library', 'Adafruit_VEML7700.h', 'VEML7700 ile lüks olarak ışık', 'Light in lux with a VEML7700'],
    ['SparkFun VEML7700', 'SparkFun_VEML7700_Arduino_Library.h', 'VEML7700 için başka bir kütüphane', 'Another library for the VEML7700'],
    ['Adafruit TSL2561', 'Adafruit_TSL2561_U.h', 'TSL2561 ile ışık', 'Light with a TSL2561'],
    ['SparkFun TSL2561', 'SparkFunTSL2561.h', 'TSL2561 için başka bir kütüphane', 'Another library for the TSL2561'],
    ['Adafruit TSL2591 Library', 'Adafruit_TSL2591.h', 'Çok az ve çok fazla ışık', 'Very little and very much light'],
    ['Adafruit LTR390 Library', 'Adafruit_LTR390.h', 'Güneşin UV ışını', 'UV light of the sun'],
    ['Adafruit AS7341', 'Adafruit_AS7341.h', 'Işığın sekiz rengi ayrı ayrı', 'Eight colors of light, each on its own'],
    ['DFRobot_AS7341', 'DFRobot_AS7341.h', 'AS7341 için başka bir kütüphane', 'Another library for the AS7341'],
    ['Adafruit TCS34725', 'Adafruit_TCS34725.h', 'Bir şeyin rengi', 'The color of a thing'],
    ['Adafruit APDS9960 Library', 'Adafruit_APDS9960.h', 'Renk, yakınlık ve el hareketi', 'Color, nearness and movements of the hand'],
    ['SparkFun APDS9960 RGB and Gesture Sensor', 'SparkFun_APDS9960.h', 'APDS9960 ile el hareketi, renk ve yakınlık için başka bir kütüphane', 'Another library for the APDS9960: movements of the hand, color and nearness'],
    ['Arduino_APDS9960', 'Arduino_APDS9960.h', "Arduino'nun APDS9960 kütüphanesi: el hareketi, renk ve yakınlık", "Arduino's own library for the APDS9960: movements of the hand, color and nearness"],
    ['Adafruit ADS1X15', 'Adafruit_ADS1X15.h', 'Hassas voltaj ölçümü, dört giriş (ADS1015 ve ADS1115)', 'Exact voltages on four inputs (ADS1015 and ADS1115)'],
    ['Adafruit MCP3008', 'Adafruit_MCP3008.h', 'Sekiz analog giriş daha', 'Eight more analog inputs'],
    ['Mcp320x', 'Mcp320x.h', 'MCP3202, MCP3204 ve MCP3208 ile analog giriş', 'Analog inputs with an MCP3202, MCP3204 or MCP3208'],
    ['MCP_ADC', 'MCP_ADC.h', 'MCP3000 ve MCP3200 ailesiyle analog giriş', 'Analog inputs with the MCP3000 and MCP3200 family'],
    ['Adafruit PCF8591', 'Adafruit_PCF8591.h', 'Dört analog giriş ve bir analog çıkış', 'Four analog inputs and one analog output'],
    ['Adafruit INA219', 'Adafruit_INA219.h', 'Akım, voltaj ve güç', 'Current, voltage and power'],
    ['INA226', 'INA226.h', 'INA226 ile akım, voltaj ve güç', 'Current, voltage and power with an INA226'],
    ['INA226_WE', 'INA226_WE.h', 'INA226 için başka bir kütüphane', 'Another library for the INA226'],
    ['Adafruit INA260 Library', 'Adafruit_INA260.h', 'INA260 ile akım, voltaj ve güç', 'Current, voltage and power with an INA260'],
    ['Adafruit INA3221 Library', 'Adafruit_INA3221.h', 'Üç hattın akımı ve voltajı', 'Current and voltage of three lines'],
    ['INA3221', 'INA3221.h', 'INA3221 için başka bir kütüphane', 'Another library for the INA3221'],
    ['HX711', 'HX711.h', 'Yük hücresiyle ağırlık', 'Weight with a load cell'],
    ['SparkFun MAX3010x', 'MAX30105.h heartRate.h spo2_algorithm.h', 'Parmaktan nabız ve kandaki oksijen', 'Pulse and oxygen in the blood from a finger'],
  ],
  motor: [
    ['Servo', 'Servo.h', 'Servo motorlar', 'Servo motors', NOT_ESP32],
    ['ESP32Servo', 'ESP32Servo.h', 'ESP32 kartlarında servo motorlar', 'Servo motors on boards with an ESP32', ['esp32']],
    ['Stepper', 'Stepper.h', 'Adım motoru, basit', 'Stepper motors, the simple way'],
    ['AccelStepper', 'AccelStepper.h MultiStepper.h', 'Yavaş başlayıp yavaş duran adım motorları, program beklemeden', 'Stepper motors that start and stop gently while the program goes on'],
    ['Adafruit PWM Servo Driver Library', 'Adafruit_PWMServoDriver.h', 'PCA9685 ile on altı servo ya da LED', 'Sixteen servos or LEDs with a PCA9685'],
  ],
  input: [
    ['esp_camera', 'esp_camera.h img_converters.h', 'ESP32-CAM ve benzeri kartların kamerası', 'The camera of the ESP32-CAM and boards like it', ['esp32']],
    ['Bounce2', 'Bounce2.h', 'Bir basışı bir kez sayan düğme', 'Buttons that count one press only once'],
    ['ezButton', 'ezButton.h', 'Basışları sayan düğme', 'Buttons that count how often they were pressed'],
    ['OneButton', 'OneButton.h', 'Tek düğmede tek, çift ve uzun basış', 'One, two and long presses on one button'],
    ['Encoder', 'Encoder.h', 'Döner kodlayıcı', 'Rotary encoder'],
    ['Keypad', 'Keypad.h', '4x3 ve 4x4 tuş takımı', 'Keypads with 4x3 or 4x4 keys'],
    ['IRremote', 'IRremote.hpp IRremote.h', 'Kızılötesi kumanda alır ve gönderir', 'Receives and sends the signals of infrared remotes'],
    ['MFRC522', 'MFRC522.h', 'RFID kart ve anahtarlık okur', 'Reads RFID cards and tags'],
  ],
  time: [
    ['RTClib', 'RTClib.h', 'Pilli saat çipleri: DS1307, DS3231, PCF8523', 'Clock chips with a battery: DS1307, DS3231, PCF8523'],
    ['Rtc_Pcf8563', 'Rtc_Pcf8563.h', 'PCF8563 saat çipi', 'PCF8563 clock chip'],
    ['Time', 'TimeLib.h', 'Saat ve tarihi programın içinde tutar', 'Keeps time and date inside of the program'],
    ['Ticker', 'Ticker.h', 'Bir fonksiyonu düzenli aralıklarla çağırır', 'Calls a function again and again after some time'],
    ['TimerOne', 'TimerOne.h', 'Zamanlayıcı ile düzenli iş ve hassas PWM', 'Regular work and exact PWM with a timer'],
    ['MsTimer2', 'MsTimer2.h', 'Milisaniyelerle düzenli iş', 'Regular work counted in milliseconds'],
  ],
  memory: [
    ['EEPROM', 'EEPROM.h', 'Elektrik kesilince silinmeyen küçük bellek', 'A small memory that stays without power'],
    ['avr/eeprom.h', 'avr/eeprom.h', 'Aynı bellek, çipin kendi komutlarıyla', 'The same memory with the commands of the chip', ['avr']],
    ['NVS', 'nvs_flash.h nvs.h', "ESP-IDF ile ayarları adlarıyla saklar", 'Keeps settings by their names with ESP-IDF', ['esp32']],
    ['esp_vfs', 'esp_vfs.h sys/stat.h dirent.h', "ESP-IDF'de dosyalar: fopen, fprintf, stat ve klasörler", 'Files in ESP-IDF: fopen, fprintf, stat and folders', ['esp32']],
    ['esp_vfs_fat', 'esp_vfs_fat.h sdmmc_cmd.h wear_levelling.h', 'ESP-IDF ile hafıza kartındaki ve ESP32 içindeki dosyalar, bilgisayarların okuduğu biçimde', 'Files on a memory card and inside of an ESP32 with ESP-IDF, in the way that computers read', ['esp32']],
    ['esp_spiffs', 'esp_spiffs.h', 'ESP-IDF ile ESP32 içindeki dosyalar, eski yol', 'Files inside of an ESP32 with ESP-IDF, the older way', ['esp32']],
    ['esp_partition', 'esp_partition.h', 'ESP-IDF ile çipin belleğindeki bölümler ve içlerindeki baytlar', 'The parts of the flash and the bytes in them with ESP-IDF', ['esp32']],
    ['esp_littlefs', 'esp_littlefs.h', 'ESP-IDF ile ESP32 içindeki dosyalar ve klasörler', 'Files and folders inside of an ESP32 with ESP-IDF', ['esp32']],
    ['Preferences', 'Preferences.h', 'ESP32 üzerinde ayarları adlarıyla saklar', 'Keeps settings by their names on an ESP32', ['esp32']],
    ['SD_MMC', 'SD_MMC.h', 'ESP32 için hafıza kartı, SPI kullanmadan', 'Memory card for an ESP32, without SPI', ['esp32']],
    ['STM32duino STM32SD', 'STM32SD.h', 'STM32 kartlarında hafıza kartı, SPI kullanmadan: kart üstündeki yuvalar bununla açılır', 'Memory card on boards with an STM32, without SPI: the slots on these boards open with it', ['other'], { tr: 'STM32F4, F7 ve L4 kartları', en: 'boards with an STM32F4, F7 or L4' }],
    ['SD', 'SD.h', 'Hafıza kartındaki dosyalar', 'Files on a memory card'],
    ['LittleFS', 'LittleFS.h FS.h', 'Kartın kendi içindeki dosyalar', 'Files inside of the board', WITH_WIFI],
    ['SPIFFS', 'SPIFFS.h', 'ESP32 içindeki dosyalar, eski yol', 'Files inside of an ESP32, the older way', ['esp32']],
    ['SparkFun External EEPROM', 'SparkFun_External_EEPROM.h', '24LC256 ve benzeri bellek çipleri', '24LC256 and memory chips like it'],
    ['Adafruit FRAM I2C', 'Adafruit_FRAM_I2C.h Adafruit_EEPROM_I2C.h', 'Yazdıkça yıpranmayan bellek çipi, sıradan bellek çipleri de', 'Memory chip that does not wear out from writing, and ordinary memory chips'],
    ['Adafruit FRAM SPI', 'Adafruit_FRAM_SPI.h', 'Yazdıkça yıpranmayan bellek çipi, SPI ile', 'Memory chip that does not wear out from writing, over SPI'],
    ['SPIMemory', 'SPIMemory.h', 'W25Q ve benzeri flash bellek çipleri', 'W25Q and flash chips like it'],
    ['SparkFun SPI SerialFlash', 'SparkFun_SPI_SerialFlash.h', 'Flash bellek çipleri için başka bir kütüphane', 'Another library for flash chips'],
  ],
  pins: [
    ['Wire', 'Wire.h', 'I2C hattı: iki kabloda birçok parça', 'The I2C bus: many parts on two wires'],
    ['SPI', 'SPI.h', 'Hızlı SPI hattı', 'The fast SPI bus'],
    ['Keyboard', 'Keyboard.h', 'Kart bilgisayara klavye gibi yazar', 'The board writes on the computer as a keyboard', ['avr', 'rp2040', 'other'], AS_KEYBOARD],
    ['Mouse', 'Mouse.h', 'Kart fare okunu hareket ettirir ve tıklar', 'The board moves the pointer and clicks', ['avr', 'rp2040', 'other'], AS_KEYBOARD],
    ['HID-Project', 'HID-Project.h', 'Klavye, fare ve ses tuşları', 'Keyboard, mouse and keys for sound', ['avr'], { tr: 'Leonardo, Micro, Pro Micro', en: 'Leonardo, Micro, Pro Micro' }],
    ['USBHID', 'USB.h USBHIDKeyboard.h USBHIDMouse.h USBHIDConsumerControl.h', 'Kart kabloyla klavye, fare ve ses tuşu olur', 'The board is a keyboard, a mouse and keys for sound over its cable', ['esp32'], USB_ESP],
    ['ESP32 BLE Keyboard', 'BleKeyboard.h', 'ESP32 Bluetooth ile klavye olur', 'An ESP32 is a keyboard over Bluetooth', ['esp32']],
    ['ESP32 BLE Mouse', 'BleMouse.h', 'ESP32 Bluetooth ile fare olur', 'An ESP32 is a mouse over Bluetooth', ['esp32']],
    ['SPISlave', 'SPISlave.h', 'Pico\'yu SPI hattında dinleyen kart yapar', 'Lets a Pico listen on the SPI bus', ['rp2040']],
    ['SerialPIO', 'SerialPIO.h', 'Pico üzerinde istediğin pinde seri hat', 'A serial line on any pin of a Pico', ['rp2040']],
    ['SoftwareSerial', 'SoftwareSerial.h', 'Sıradan pinlerde seri hat', 'A serial line on ordinary pins'],
    ['Adafruit MCP23017 Arduino Library', 'Adafruit_MCP23X17.h Adafruit_MCP23X08.h Adafruit_MCP23017.h Adafruit_MCP23008.h', 'On altı ya da sekiz pin daha', 'Sixteen or eight more pins'],
    ['PCF8574', 'PCF8574.h', 'Sekiz pin daha', 'Eight more pins'],
    ['Adafruit PCF8574', 'Adafruit_PCF8574.h', 'PCF8574 için başka bir kütüphane', 'Another library for the PCF8574'],
    ['TCA9548A', 'TCA9548A.h', 'Aynı adresli parçalar için sekiz I2C hattı', 'Eight I2C buses for parts with the same address'],
    ['TCA9548', 'TCA9548.h', 'TCA9548A için başka bir kütüphane', 'Another library for the TCA9548A'],
    ['SparkFun I2C Mux', 'SparkFun_I2C_Mux_Arduino_Library.h', 'TCA9548A için başka bir kütüphane', 'Another library for the TCA9548A'],
    ['Adafruit MCP4725', 'Adafruit_MCP4725.h', 'Gerçek analog çıkış', 'A real analog output'],
    ['Adafruit MCP4728', 'Adafruit_MCP4728.h', 'Dört gerçek analog çıkış', 'Four real analog outputs'],
    ['X9C10X', 'X9C10X.h', 'Programla ayarlanan potansiyometre', 'A potentiometer that the program sets'],
    ['MD_AD9833', 'MD_AD9833.h', 'Sinüs, üçgen ve kare dalga üretir', 'Makes sine, triangle and square waves'],
  ],
  radio: [
    ['ESP32 BLE Arduino', 'BLEDevice.h BLEServer.h BLEUtils.h BLEScan.h BLEClient.h BLEAdvertising.h BLEAdvertisedDevice.h BLEBeacon.h BLEService.h BLECharacteristic.h BLEDescriptor.h BLEUUID.h BLEAddress.h BLE2901.h BLE2902.h BLE2904.h BLERemoteService.h BLERemoteCharacteristic.h BLERemoteDescriptor.h BLESecurity.h BLEConnInfo.h BLEValue.h', 'ESP32 ile Bluetooth LE: telefonla ve öteki kartlarla konuşur', 'Bluetooth LE with an ESP32, to a phone and to other boards', ['esp32']],
    ['NimBLE-Arduino', 'NimBLEDevice.h NimBLEServer.h NimBLEUtils.h NimBLEScan.h NimBLEClient.h NimBLEAdvertising.h NimBLEAdvertisementData.h NimBLEAdvertisedDevice.h NimBLEBeacon.h NimBLEService.h NimBLECharacteristic.h NimBLEDescriptor.h NimBLE2904.h NimBLERemoteService.h NimBLERemoteCharacteristic.h NimBLERemoteDescriptor.h NimBLEAddress.h NimBLEUUID.h NimBLEAttValue.h NimBLEConnInfo.h', 'ESP32 ile Bluetooth LE, daha az bellekle', 'Bluetooth LE with an ESP32 that takes less memory', ['esp32']],
    ['ArduinoBLE', 'ArduinoBLE.h', 'Uno R4 WiFi, Nano 33 BLE ve ESP32 ile Bluetooth LE', 'Bluetooth LE with the Uno R4 WiFi, Nano 33 BLE and ESP32', ['esp32', 'other']],
    ['BluetoothSerial', 'BluetoothSerial.h', 'ESP32 ile telefon arasında Bluetooth seri hattı', 'A Bluetooth serial line between an ESP32 and a phone', ['esp32']],
    ['ESP-NOW', 'esp_now.h esp_err.h', 'ESP32 kartları arasında internetsiz haberleşme', 'Messages between ESP32 boards without internet', ['esp32']],
    ['ESP-NOW (ESP8266)', 'espnow.h', 'ESP8266 kartları arasında internetsiz haberleşme', 'Messages between ESP8266 boards without internet', ['esp8266']],
    ['RF24', 'RF24.h nRF24L01.h RF24_config.h printf.h', 'nRF24L01 radyo modülü', 'nRF24L01 radio module'],
    ['LoRa', 'LoRa.h', 'Uzun menzilli LoRa radyosu', 'LoRa radio for long distances'],
    ['TinyGPSPlus', 'TinyGPSPlus.h TinyGPS++.h', 'GPS modülünden konum, hız ve saat', 'Place, speed and time from a GPS module'],
    ['TinyGPS', 'TinyGPS.h', 'GPS için eski ve küçük kütüphane', 'The older and smaller library for GPS'],
    ['DFRobotDFPlayerMini', 'DFRobotDFPlayerMini.h', 'Hafıza kartından ses çalan DFPlayer Mini', 'DFPlayer Mini, plays sound from a memory card'],
    ['ESP_I2S', 'ESP_I2S.h', 'I2S ile sayısal ses: yükselteç ve mikrofon', 'Digital sound over I2S: amplifiers and microphones', ['esp32']],
    ['driver/i2s', 'driver/i2s.h', 'I2S için eski sürücü; internetteki örneklerin çoğu bunu kullanır', 'The older driver for I2S, which most examples on the web use', ['esp32']],
    ['I2S', 'I2S.h', "Pico'da I2S ile sayısal ses", 'Digital sound over I2S on a Pico', ['rp2040']],
    ['PDM', 'PDM.h', 'Nano 33 BLE Sense, Nano RP2040 Connect ve XIAO nRF52840 Sense kartlarındaki mikrofon', 'The microphone on the Nano 33 BLE Sense, the Nano RP2040 Connect and the XIAO nRF52840 Sense', ['rp2040', 'other']],
  ],
  net: [
    ['WiFi', 'WiFi.h WiFiClient.h WiFiClientSecure.h WiFiUdp.h IPAddress.h', 'ESP32 ve Pico W ile WiFi', 'WiFi with an ESP32 or Pico W', ['esp32', 'rp2040']],
    ['ESP8266WiFi', 'ESP8266WiFi.h WiFiEventHandler.h', 'ESP8266 ile WiFi', 'WiFi with an ESP8266', ['esp8266']],
    ['WiFiS3', 'WiFiS3.h WiFiSSLClient.h', 'UNO R4 WiFi ile WiFi', 'WiFi with the UNO R4 WiFi', ['other']],
    ['WiFiNINA', 'WiFiNINA.h', 'NINA modüllü Arduino kartlarıyla WiFi', 'WiFi with Arduino boards that have a NINA module', ['rp2040', 'other']],
    ['WiFiMulti', 'WiFiMulti.h', 'Birkaç ağdan en güçlüsüne bağlanır', 'Joins the strongest of several networks', ['esp32', 'rp2040']],
    ['ESP8266WiFiMulti', 'ESP8266WiFiMulti.h', 'ESP8266 ile birkaç ağdan en güçlüsüne bağlanır', 'Joins the strongest of several networks with an ESP8266', ['esp8266']],
    ['WebServer', 'WebServer.h uri/UriBraces.h', 'Karttan açılan web sayfası', 'A web page that comes from the board', ['esp32', 'rp2040']],
    ['ESP8266WebServer', 'ESP8266WebServer.h', 'ESP8266 kartından açılan web sayfası', 'A web page that comes from an ESP8266', ['esp8266']],
    ['ESPAsyncWebServer', 'ESPAsyncWebServer.h AsyncTCP.h ESPAsyncTCP.h', 'Program beklemeden çalışan web sunucusu', 'A web server that never makes the program wait', WITH_WIFI],
    ['esp_http_server', 'esp_http_server.h', "ESP32'nin kendi web sunucusu: sayfa, canlı kamera yayını, WebSocket", 'The web server of the ESP32 itself: pages, live pictures of a camera, WebSockets', ['esp32']],
    ['WebSockets', 'WebSocketsServer.h', 'Sayfayla kart arasında açık kalan hat', 'A line between page and board that stays open', WITH_WIFI],
    ['esp_wifi', 'esp_wifi.h esp_wifi_types.h esp_event.h esp_netif.h protocol_examples_common.h', 'ESP-IDF ile WiFi: bir ağa katılır ya da kendi ağını kurar', 'WiFi with ESP-IDF: joins a network or makes one of its own', ['esp32']],
    ['esp_http_client', 'esp_http_client.h', 'ESP-IDF ile internetten veri alır ve gönderir', 'Gets and sends data on the internet with ESP-IDF', ['esp32']],
    ['ESP-MQTT', 'mqtt_client.h', 'ESP-IDF ile MQTT iletileri', 'MQTT messages with ESP-IDF', ['esp32']],
    ['lwIP', 'lwip/sockets.h sys/socket.h netinet/in.h netinet/tcp.h arpa/inet.h lwip/inet.h sys/select.h lwip/netdb.h netdb.h', 'Soketler: TCP ve UDP ile iki program arasında doğrudan bir hat', 'Sockets: a line straight between two programs, with TCP and UDP', ['esp32']],
    ['ESP-TLS', 'esp_tls.h esp_crt_bundle.h', 'ESP-IDF ile https bağlantısı ve bilinen sertifikalar', 'Connections with https and the well known certificates, with ESP-IDF', ['esp32']],
    ['esp_netif_sntp', 'esp_netif_sntp.h esp_sntp.h lwip/apps/sntp.h', 'ESP-IDF ile internetten saat', 'The time from the internet with ESP-IDF', ['esp32']],
    ['mdns', 'mdns.h', 'ESP-IDF ile karta ağda bir ad verir: kartim.local', 'Gives the board a name in the network with ESP-IDF: myboard.local', ['esp32']],
    ['esp_ping', 'ping/ping_sock.h', 'Ağdaki bir cihazın cevap verip vermediğine bakar', 'Looks whether something in the network answers', ['esp32']],
    ['cJSON', 'cJSON.h', 'ESP-IDF ile JSON metni okur ve yazar', 'Reads and writes JSON with ESP-IDF', ['esp32']],
    ['Mbed TLS', 'mbedtls/base64.h mbedtls/sha256.h mbedtls/sha1.h mbedtls/md5.h mbedtls/md.h mbedtls/error.h', 'SHA-256, MD5 ve Base64: bir metnin parmak izi ya da harflere çevrilmiş baytlar', 'SHA-256, MD5 and Base64: the fingerprint of a text, or bytes turned into letters', ['esp32']],
    ['esp_crc', 'esp_crc.h esp_rom_crc.h esp_rom_md5.h', 'Bir iletinin yolda bozulup bozulmadığını gösteren sayılar', 'Numbers that show whether a message was damaged on its way', ['esp32']],
    ['base64', 'base64.h', 'Arduino programında baytları harflere çevirir', 'Turns bytes into letters in an Arduino sketch', ['esp32']],
    ['HTTPClient', 'HTTPClient.h', 'İnternetten veri alır ve gönderir', 'Gets and sends data on the internet', ['esp32', 'rp2040']],
    ['ESP8266HTTPClient', 'ESP8266HTTPClient.h', 'ESP8266 ile internetten veri alır ve gönderir', 'Gets and sends data on the internet with an ESP8266', ['esp8266']],
    ['PubSubClient', 'PubSubClient.h', 'MQTT ile ileti gönderir ve alır', 'Sends and gets messages with MQTT'],
    ['ArduinoJson', 'ArduinoJson.h', 'JSON metni okur ve yazar', 'Reads and writes JSON'],
    ['Arduino_JSON', 'Arduino_JSON.h', 'JSON için Arduino kütüphanesi', 'JSON with the library by Arduino'],
    ['NTPClient', 'NTPClient.h', 'İnternetten saat', 'The time from the internet'],
    ['time.h', 'time.h', 'Saat, tarih ve yaz saati, C dilinin kendi komutlarıyla', 'Time, date and summer time with the commands of C'],
    ['ESPmDNS', 'ESPmDNS.h', 'Karta ağda bir ad verir: kartim.local', 'Gives the board a name in the network: myboard.local', ['esp32']],
    ['ESP8266mDNS', 'ESP8266mDNS.h', 'ESP8266 kartına ağda bir ad verir', 'Gives an ESP8266 a name in the network', ['esp8266']],
    ['LEAmDNS', 'LEAmDNS.h', 'Pico W kartına ağda bir ad verir', 'Gives a Pico W a name in the network', ['rp2040']],
    ['DNSServer', 'DNSServer.h', 'Kartın kendi ağında her adres karta gelir', 'In the network of the board every address leads to it', NOT_AVR],
    ['WiFiManager', 'WiFiManager.h', 'Ağ adını ve şifreyi telefondan sorar', 'Asks for network and password on the phone', ['esp32', 'esp8266']],
    ['ArduinoOTA', 'ArduinoOTA.h', 'Programı kablosuz yükleme', 'Loads programs without a cable', NOT_AVR],
  ],
  core: [
    ['Pico SDK', 'pico/stdlib.h hardware/pio.h hardware/pio_instructions.h hardware/pwm.h hardware/adc.h hardware/gpio.h hardware/irq.h hardware/timer.h hardware/clocks.h hardware/watchdog.h hardware/sync.h pico/multicore.h pico/time.h pico/sync.h pico/mutex.h pico/sem.h pico/critical_section.h pico/util/queue.h pico/rand.h', 'Pico çipinin kendi komutları: PIO, PWM, ikinci çekirdek', 'The commands of the Pico chip itself: PIO, PWM, the second core', ['rp2040']],
    ['M5Unified', 'M5Unified.h M5Unified.hpp', 'M5Stack kartlarının ekranı, düğmeleri, hoparlörü, hareket çipi ve saati', 'Display, keys, speaker, motion chip and clock of the boards of M5Stack', ['esp32']],
    ['Adafruit Circuit Playground', 'Adafruit_CircuitPlayground.h Adafruit_Circuit_Playground.h', 'Circuit Playground kartlarının düğmeleri, ışıkları, sensörleri ve hoparlörü', 'Buttons, lights, sensors and speaker of the Circuit Playground boards', ['other'], { tr: 'Circuit Playground Express ve Bluefruit', en: 'Circuit Playground Express and Bluefruit' }],
    ['M5Stack', 'M5Stack.h', 'M5Stack Core için eski kütüphane. Yeni programda M5Unified kullan', 'The older library for the M5Stack Core. Use M5Unified in a new program', ['esp32']],
    ['M5StickCPlus2', 'M5StickCPlus2.h', 'M5Unified, StickC Plus2 için başka adlarla', 'M5Unified with other names, for the StickC Plus2', ['esp32']],
    ['M5AtomS3', 'M5AtomS3.h', 'M5Unified, AtomS3 ve AtomS3 Lite için başka adlarla', 'M5Unified with other names, for the AtomS3 and AtomS3 Lite', ['esp32']],
    ['C++', 'vector map string array algorithm functional memory queue deque list set unordered_map unordered_set stack forward_list optional numeric iterator utility limits atomic initializer_list', 'C++ dilinin listeleri, sözlükleri ve hazır işlemleri', 'Lists, maps and ready functions of the C++ language', NOT_AVR],
    ['FreeRTOS', 'freertos/FreeRTOS.h freertos/task.h freertos/queue.h freertos/semphr.h freertos/timers.h freertos/event_groups.h freertos/stream_buffer.h freertos/message_buffer.h', 'ESP32 üzerinde aynı anda çalışan görevler', 'Tasks that run at the same time on an ESP32', ['esp32']],
    ['FreeRTOS (AVR)', 'Arduino_FreeRTOS.h task.h queue.h semphr.h timers.h event_groups.h', 'Uno ve Mega üzerinde aynı anda çalışan görevler', 'Tasks that run at the same time on an Uno or Mega', ['avr']],
    ['LowPower', 'LowPower.h', 'Uno ve benzerlerini uyutur, pil uzun gider', 'Lets an Uno sleep, so that a battery lasts', ['avr']],
    ['avr/sleep.h', 'avr/sleep.h avr/power.h avr/interrupt.h', 'Uyku ve kesmeler, çipin kendi komutlarıyla', 'Sleep and interrupts with the commands of the chip', ['avr']],
    ['avr/wdt.h', 'avr/wdt.h', 'Program takılınca kartı yeniden başlatır', 'Starts the board again when the program hangs', ['avr']],
    ['esp_sleep.h', 'esp_sleep.h driver/rtc_io.h', 'ESP32 için hafif ve derin uyku', 'Light and deep sleep for an ESP32', ['esp32']],
    ['PSRAM', 'esp32-hal-psram.h', "ESP32'nin ek belleğinden (PSRAM) yer ayırır", 'Takes room in the extra memory (PSRAM) of an ESP32', ['esp32']],
    ['esp_task_wdt.h', 'esp_task_wdt.h', 'Program takılınca ESP32 kartını yeniden başlatır', 'Starts an ESP32 again when the program hangs', ['esp32']],
    ['ESP-IDF', 'esp_log.h esp_check.h esp_timer.h esp_mac.h esp_chip_info.h esp_idf_version.h esp_random.h esp_rom_sys.h esp_heap_caps.h esp_psram.h esp_flash.h esp_cpu.h esp_intr_alloc.h esp_pm.h', "ESP32 yapımcısının araçları: app_main() ile başlayan programlar, kayıt satırları, zamanlayıcılar", 'The kit of the maker of the ESP32: programs that begin with app_main(), log lines, timers', ['esp32']],
    ['esp_adc', 'esp_adc/adc_oneshot.h esp_adc/adc_cali.h esp_adc/adc_cali_scheme.h esp_adc_cal.h', "ESP-IDF ile analog ölçüm, milivolt olarak", 'Analog inputs with ESP-IDF, in millivolts', ['esp32']],
    ['util/atomic.h', 'util/atomic.h util/delay.h', 'Kesmelerin bölmemesi gereken satırlar', 'Lines that no interrupt may cut', ['avr']],
    ['CoffLink', 'CoffLink.h', 'Gerçek kartın pinlerini çizimde canlı gösterir', 'Shows the pins of a real board live in the drawing'],
    ['CoffLinkWiFi', 'CoffLinkWiFi.h', 'Gerçek kartın pinlerini WiFi üzerinden çizimde canlı gösterir', 'Shows the pins of a real board live in the drawing, over WiFi', ['esp32', 'esp8266', 'rp2040']],
  ],
};

const PYTHON: Partial<Record<LibraryKind, Row[]>> = {
  screen: [
    ['ssd1306', 'ssd1306', 'SSD1306 çipli küçük OLED ekran', 'Small OLED display with the SSD1306 chip'],
    ['sh1106', 'sh1106', 'SH1106 çipli OLED ekran', 'OLED display with the SH1106 chip'],
    ['i2c_lcd', 'machine_i2c_lcd pico_i2c_lcd esp32_i2c_lcd esp8266_i2c_lcd i2c_lcd lcd_api', 'I2C kartlı 16x2 ve 20x4 LCD ekran', 'LCD with 16x2 or 20x4 letters and an I2C board'],
    ['gpio_lcd', 'gpio_lcd esp32_gpio_lcd esp8266_gpio_lcd', 'I2C kartı olmayan LCD ekran', 'LCD without an I2C board'],
    ['framebuf', 'framebuf', 'Ekrana gidecek resmi bellekte çizer', 'Draws a picture in the memory before it goes to a display'],
  ],
  light: [
    ['neopixel', 'neopixel', 'Her LED ayrı renk alan ışık şeridi ve halka (WS2812B)', 'Strips and rings where each LED has its own color (WS2812B)'],
    ['tm1637', 'tm1637', 'TM1637 çipli dört haneli gösterge', 'Display with four digits and the TM1637 chip'],
    ['max7219', 'max7219', 'MAX7219 çipli 8x8 LED matris', 'LED matrix with 8x8 dots and the MAX7219 chip'],
  ],
  climate: [
    ['dht', 'dht', 'DHT11 ve DHT22 sıcaklık ve nem sensörü', 'Temperature and humidity with a DHT11 or DHT22'],
    ['ds18x20', 'ds18x20 onewire', 'DS18B20 sıcaklık sensörü ve tek kablolu hattı', 'DS18B20 temperature sensor and its bus with one wire'],
    ['bme280', 'bme280 bme280_float BME280', 'Sıcaklık, nem ve hava basıncı', 'Temperature, humidity and air pressure'],
    ['bmp280', 'bmp280', 'Sıcaklık ve hava basıncı', 'Temperature and air pressure'],
  ],
  motion: [
    ['mpu6050', 'mpu6050 MPU6050', 'MPU6050 ile ivme ve dönme hızı', 'Acceleration and rotation with an MPU6050'],
    ['imu', 'imu', 'MPU6050 için başka bir modül', 'Another module for the MPU6050'],
  ],
  distance: [['hcsr04', 'hcsr04', 'HC-SR04 ile uzaklık', 'Distance with an HC-SR04']],
  motor: [['servo', 'servo', 'Servo motorlar', 'Servo motors']],
  input: [['rotary', 'rotary_irq_rp2 rotary_irq_esp rotary', 'Döner kodlayıcı', 'Rotary encoder']],
  time: [
    ['time', 'time utime', 'Bekleme ve süre ölçme', 'Waiting and measuring time'],
    ['ds1307', 'ds1307', 'DS1307 saat çipi', 'DS1307 clock chip'],
    ['ds3231', 'ds3231', 'DS3231 saat çipi', 'DS3231 clock chip'],
    ['urtc', 'urtc', 'DS1307 ve DS3231 saat çipleri için başka bir modül', 'Another module for the clock chips DS1307 and DS3231'],
  ],
  memory: [
    ['os', 'os uos vfs', 'Karttaki dosyalar ve klasörler', 'Files and folders on the board'],
    ['sdcard', 'sdcard', 'Hafıza kartındaki dosyalar', 'Files on a memory card'],
  ],
  pins: [
    ['machine', 'machine umachine', 'Kartın pinleri, analog giriş, PWM, I2C, SPI ve seri hat', 'Pins of the board, analog inputs, PWM, I2C, SPI and serial lines'],
    ['usb.device', 'usb.device.keyboard usb.device.mouse usb.device usb', 'Kart bilgisayara klavye ya da fare olur', 'The board is a keyboard or a mouse for the computer', ['rp2040', 'esp32'], { tr: 'Pico, ESP32-S2, ESP32-S3', en: 'Pico, ESP32-S2, ESP32-S3' }],
    ['rp2', 'rp2 _rp2', 'Raspberry Pi Pico çipine özel işler', 'What only the chip of the Raspberry Pi Pico can do', ['rp2040']],
    ['picozero', 'picozero', 'Pico için kısa ve kolay komutlar: LED, düğme, buzzer', 'Short and easy commands for a Pico: LED, button, buzzer', ['rp2040']],
  ],
  radio: [
    ['aioble', 'aioble', 'Bluetooth LE: telefonla ve öteki kartlarla konuşur', 'Bluetooth LE, to a phone and to other boards', ['esp32', 'rp2040']],
    ['espnow', 'espnow aioespnow', 'ESP32 ve ESP8266 kartları modemsiz, birbiriyle konuşur', 'ESP32 and ESP8266 boards talk to each other without a router', ['esp32', 'esp8266']],
    ['bluetooth', 'bluetooth ubluetooth', 'Bluetooth LE, en alt düzeydeki komutlarla', 'Bluetooth LE with its innermost commands', ['esp32', 'rp2040']],
  ],
  net: [
    ['network', 'network', 'WiFi ağına bağlanır ya da ağ kurar', 'Joins a WiFi network or makes one'],
    ['requests', 'requests urequests', 'İnternetten veri alır ve gönderir', 'Gets and sends data on the internet'],
    ['umqtt', 'umqtt.simple umqtt.robust umqttsimple', 'MQTT ile ileti gönderir ve alır', 'Sends and gets messages with MQTT'],
    ['socket', 'socket usocket', 'Web sayfası veren küçük sunucular için', 'For small servers that give out a web page'],
    ['ntptime', 'ntptime', 'İnternetten saat', 'The time from the internet'],
    ['json', 'json ujson', 'JSON metni okur ve yazar', 'Reads and writes JSON'],
  ],
  core: [
    ['asyncio', 'asyncio uasyncio', 'Aynı anda yürüyen işler', 'Several jobs side by side'],
    ['_thread', '_thread', 'İkinci çekirdekte ya da yan yana çalışan işler', 'Work on the second core or side by side', ['esp32', 'rp2040']],
    ['random', 'random urandom', 'Rastgele sayılar', 'Random numbers'],
    ['math', 'math', 'Kök, sinüs ve benzeri işlemler', 'Roots, sines and the like'],
    ['struct', 'struct ustruct', 'Sayılar ile baytlar arasında çevirme', 'Turns numbers into bytes and back'],
    ['hashlib', 'hashlib uhashlib', 'Verinin parmak izi: SHA-256, SHA-1', 'Fingerprint of data: SHA-256, SHA-1'],
    ['cryptolib', 'cryptolib ucryptolib', 'AES ile şifreler ve şifreyi çözer', 'Encrypts and decrypts with AES', ['esp32', 'rp2040']],
    ['re', 're ure', 'Metinde kalıp arama', 'Finds patterns in text'],
    ['collections', 'collections ucollections heapq uheapq array uarray', 'Sıralar ve sıkı listeler', 'Queues and compact lists'],
    ['sys', 'sys gc micropython errno uerrno io uio select uselect binascii ubinascii', 'Dilin ve belleğin ayarları', 'Settings of the language and its memory'],
    ['esp32', 'esp32', 'ESP32 çipine özel işler', 'What only the ESP32 chip can do', ['esp32']],
    ['esp', 'esp', 'ESP çiplerinin belleği ve ayarları', 'Memory and settings of ESP chips', ['esp32', 'esp8266']],
  ],
};

/** Python 3 of a Raspberry Pi. */
const LINUX: Partial<Record<LibraryKind, Row[]>> = {
  screen: [
    ['Adafruit SSD1306', 'adafruit_ssd1306 adafruit_framebuf', 'SSD1306 çipli küçük OLED ekran', 'Small OLED display with the SSD1306 chip'],
    ['RPLCD', 'RPLCD.i2c RPLCD RPLCD.gpio RPLCD.lcd', '16x2 ve 20x4 LCD ekran, I2C kartıyla ya da onsuz', 'LCD with 16x2 or 20x4 letters, with an I2C board or without'],
    ['Pillow', 'PIL PIL.Image PIL.ImageDraw PIL.ImageFont PIL.ImageColor PIL.ImageOps PIL.ImageChops', 'Ekran için resim ve yazı çizer', 'Draws pictures and text for a display'],
  ],
  light: [
    ['Adafruit NeoPixel', 'neopixel', 'Her LED ayrı renk alan ışık şeridi ve halka (WS2812B)', 'Strips and rings where each LED has its own color (WS2812B)'],
    ['Blinkt', 'blinkt', 'Pimoroni Blinkt: yan yana sekiz renkli ışık', 'Pimoroni Blinkt: eight colored lights in a row'],
    ['colorzero', 'colorzero colorsys', 'Renkleri adıyla kullanır ve karıştırır', 'Names colors and mixes them'],
  ],
  climate: [
    ['Adafruit DHT', 'adafruit_dht', 'DHT11 ve DHT22 sıcaklık ve nem sensörü', 'Temperature and humidity with a DHT11 or DHT22'],
    ['Adafruit BME280', 'adafruit_bme280 adafruit_bme280.basic adafruit_bme280.advanced', 'Sıcaklık, nem ve hava basıncı', 'Temperature, humidity and air pressure'],
    ['Adafruit BMP280', 'adafruit_bmp280', 'Sıcaklık ve hava basıncı', 'Temperature and air pressure'],
    ['w1thermsensor', 'w1thermsensor w1thermsensor.core w1thermsensor.sensors w1thermsensor.units w1thermsensor.errors', 'DS18B20 sıcaklık sensörü', 'DS18B20 temperature sensor'],
  ],
  distance: [['Adafruit HC-SR04', 'adafruit_hcsr04', 'HC-SR04 ile uzaklık', 'Distance with an HC-SR04']],
  measure: [['Adafruit ADS1x15', 'adafruit_ads1x15 adafruit_ads1x15.ads1x15 adafruit_ads1x15.ads1115 adafruit_ads1x15.ads1015 adafruit_ads1x15.analog_in', "ADS1115 ile ince gerilim ölçümü, I2C'den", 'Fine measurements of voltage with an ADS1115, over I2C'], ['Adafruit MCP3xxx', 'adafruit_mcp3xxx adafruit_mcp3xxx.mcp3008 adafruit_mcp3xxx.mcp3004 adafruit_mcp3xxx.mcp3002 adafruit_mcp3xxx.mcp3xxx adafruit_mcp3xxx.analog_in', 'MCP3008 ile analog giriş; Raspberry Pi kartlarında analog pin yoktur', 'Analog inputs with an MCP3008, because a Raspberry Pi has no analog pin']],
  motor: [['Adafruit Motor', 'adafruit_motor adafruit_motor.servo', 'Servo motorlar', 'Servo motors']],
  time: [
    ['time', 'time', 'Bekleme ve süre ölçme', 'Waiting and measuring time'],
    ['datetime', 'datetime calendar', 'Tarih ve saat', 'Date and time'],
    ['sched', 'sched timeit', 'İşleri belirli bir zamanda başlatır', 'Starts work at a certain time'],
  ],
  memory: [
    ['os', 'os os.path posixpath pathlib glob fnmatch shutil', 'Dosyalar ve klasörler', 'Files and folders'],
    ['csv', 'csv', 'Hesap tablolarının açtığı dosyalar', 'Files that a spreadsheet opens'],
    ['json', 'json', 'JSON metni okur ve yazar', 'Reads and writes JSON'],
  ],
  pins: [
    ['gpiozero', 'gpiozero gpiozero.tools gpiozero.tones gpiozero.exc gpiozero.pins gpiozero.pins.lgpio gpiozero.pins.rpigpio gpiozero.pins.native gpiozero.pins.pigpio gpiozero.pins.mock', 'Kısa ve kolay komutlar: LED, düğme, sensör, motor', 'Short and easy commands: LED, button, sensor, motor'],
    ['RPi.GPIO', 'RPi.GPIO RPi', 'Pinleri tek tek açar, kapatır ve okur', 'Switches and reads single pins'],
    ['smbus2', 'smbus2 smbus', 'I2C hattındaki çiplerle konuşur', 'Talks to chips on the I2C bus'],
    ['Adafruit TCA9548A', 'adafruit_tca9548a', 'Aynı adresli I2C parçalarını ayrı hatlara ayırır', 'Gives I2C parts with the same address a bus each'],
    ['spidev', 'spidev', 'SPI hattındaki çiplerle konuşur', 'Talks to chips on the SPI bus'],
    ['pySerial', 'serial serial.serialutil serial.tools serial.tools.list_ports', 'Seri hat', 'Serial line'],
    ['Adafruit Blinka', 'board busio digitalio analogio pwmio microcontroller adafruit_bus_device adafruit_bus_device.i2c_device adafruit_bus_device.spi_device', 'CircuitPython komutlarıyla pinler, I2C ve SPI', 'Pins, I2C and SPI with the commands of CircuitPython'],
  ],
  net: [
    ['Flask', 'flask jinja2 markupsafe', 'Küçük web sayfaları verir', 'Gives out small web pages'],
    ['requests', 'requests requests.exceptions', 'İnternetten veri alır ve gönderir', 'Gets and sends data on the internet'],
    ['urllib', 'urllib urllib.request urllib.parse urllib.error', 'İnternetten veri alır, kurulum istemez', 'Gets data from the internet without installing anything'],
    ['http.server', 'http.server http socketserver html', 'Python ile gelen web sunucusu', 'The web server that comes with Python'],
    ['socket', 'socket', 'Ağ bağlantılarını doğrudan kurar', 'Makes connections on the network itself'],
  ],
  core: [
    ['threading', 'threading queue _thread', 'Yan yana çalışan işler', 'Work side by side'],
    ['asyncio', 'asyncio', 'Aynı anda yürüyen işler', 'Several jobs side by side'],
    ['random', 'random secrets', 'Rastgele sayılar', 'Random numbers'],
    ['math', 'math statistics', 'Kök, sinüs, ortalama ve benzeri işlemler', 'Roots, sines, means and the like'],
    ['struct', 'struct array binascii base64 zlib hashlib uuid', 'Sayılar ve metinler ile baytlar arasında çevirme', 'Turns numbers and texts into bytes and back'],
    ['re', 're string textwrap', 'Metinde kalıp arama ve metin düzenleme', 'Finds patterns in text and lays it out'],
    ['collections', 'collections collections.abc itertools functools operator heapq bisect copy', 'Sayaçlar, sıralar ve listelerle kısa yollar', 'Counters, queues and short ways with lists'],
    ['dataclasses', 'dataclasses enum typing types abc contextlib inspect __future__', 'Kendi sınıflarını kısa yazar', 'Writes classes of your own in a short way'],
    ['logging', 'logging logging.handlers warnings traceback pprint', 'Programın ne yaptığını kaydeder', 'Keeps a record of what the program does'],
    ['sys', 'sys signal atexit argparse platform getpass readline errno io gc', 'Programın başlaması, bitmesi ve ayarları', 'How a program starts, ends and is set'],
    ['subprocess', 'subprocess', 'Başka programları başlatır; burada çalışmaz, çünkü arkasında Linux yok', 'Starts other programs; it does not work here, because there is no Linux behind it'],
  ],
};

const read = (table: Partial<Record<LibraryKind, Row[]>>, language: BuiltIn['language']): BuiltIn[] =>
  LIBRARY_KINDS.flatMap((kind) => (table[kind] ?? []).map(([name, heads, tr, en, chips, only]): BuiltIn => ({ name, kind, heads: heads.split(' '), about: { tr, en }, language, ...(chips && { chips }), ...(only && { only }) })));

export const BUILT_IN: readonly BuiltIn[] = [...read(ARDUINO, 'arduino'), ...read(IDF_DRIVERS, 'arduino'), ...read(PYTHON, 'python'), ...read(LINUX, 'linux').map((l) => ({ ...l, chips: ['linux'] as const })), ...read(SCHOOL_MODULES, 'microbit').map((l) => ({ ...l, chips: ['microbit'] as const }))];

/** Under which language the libraries for programs of this board stand. */
export const shelfOf = (item: Item, language: 'arduino' | 'python'): BuiltIn['language'] => {
  const family = language === 'python' ? boardOf(item, language)?.chip.family : undefined;
  return family === 'linux' || family === 'microbit' ? family : language;
};

/** Those that have all of these words in their name, their headers or what they are for. */
export const searchBuiltIn = (words: string, from: readonly BuiltIn[] = BUILT_IN): BuiltIn[] => {
  const wanted = fold(words).split(/\s+/).filter(Boolean);
  return from.filter((l) => wanted.every((w) => fold([l.name, ...l.heads, l.about.tr, l.about.en].join(' ')).includes(w)));
};

const CHIPS: Record<Family, Text> = { avr: { tr: 'Arduino Uno, Nano ve Mega', en: 'Arduino Uno, Nano and Mega' }, esp32: { tr: 'ESP32', en: 'ESP32' }, esp8266: { tr: 'ESP8266', en: 'ESP8266' }, rp2040: { tr: 'Raspberry Pi Pico', en: 'Raspberry Pi Pico' }, linux: { tr: 'Raspberry Pi', en: 'Raspberry Pi' }, microbit: { tr: 'BBC micro:bit', en: 'BBC micro:bit' }, other: { tr: 'öteki ARM kartlar', en: 'other ARM boards' } };
/** The boards that have it, in words. Undefined: all of them. */
export const boardsWith = ({ chips, only }: Pick<BuiltIn, 'chips' | 'only'>): Text | undefined => only ?? (chips &&  { tr: chips.map((c) => CHIPS[c].tr).join(', '), en: chips.map((c) => CHIPS[c].en).join(', ') });

/** Names that a program may write too, but that nobody looks for as a library: pieces of the language, fonts, second names, drivers that only come with others, and headers whose message says what to take instead. */
export const PIECES = /^((sys\/(types|param|cdefs|time|errno|unistd|fcntl|dirent|lock)|errno|unistd|fcntl|stdarg|memory|malloc|stdnoreturn|stdalign|iso646|assert|stdatomic|locale|strings|ff|protocol_examples_utils|addr_from_stdin|onewire_(types|cmd|crc|bus_impl_(rmt|uart))|ds18b20_types|sd_protocol_types|esp_(tls_crypto|vfs_dev|freertos_hooks|event_base|interface|tls_errors|netif_(types|ip_addr|defaults)|wifi_(types_generic|default|netif|ap_get_sta_list)))\.h$|lwip\/(err|sys|opt|init|tcpip|netif|def|dns|ip4?_addr)\.h$|(hal|rom|esp32|esp_private)\/|(sdkconfig|esp_(attr|types|bit_defs|efuse|compiler|macros|rom_gpio|spi_flash|assert)|spi_flash_mmap)\.h$|freertos\/(portmacro|FreeRTOSConfig|idf_additions|portable)\.h$|Fonts\/|c(math|stdint|string|stdio|stdlib|ctype|limits|stddef|float|inttypes)$|(Arduino|avr\/pgmspace|avr\/io|math|string|stdio|stdlib|stdint|stdbool|limits|float|stddef|inttypes|ctype|esp_system|StreamString|fb_gfx|sensor|bsec2?)\.h$|soc\/|Network|(util|compat)\/twi\.h$|driver\/|esp32-hal|(Nim)?BLEHIDDevice\.h$|HID(Keyboard)?Types\.h$|Ble(Keyboard|Mouse|Gamepad)\.h$|(Nim)?BLEEddystone|pico(\/(types|stdio))?\.h$|hardware\/(structs|regs|dma|i2c|spi|uart|flash|rtc|interp)|RP2040Support\.h$|Bootsel\.h$)/;

/** The library behind a header or a module. */
export const builtIn = (head: string, language: BuiltIn['language'] = 'arduino'): BuiltIn | undefined => BUILT_IN.find((l) => l.language === language && l.heads.includes(head));

/** Headers and modules of a library of the person that are built in as well. Programs then get the built in ones. `python`: which Python the board has. */
export const covered = (library: OwnLibrary, python: BuiltIn['language'] = 'python'): string[] => headsOf(library).filter((h) => (library.language === 'python' ? builtIn(h, python) !== undefined : Object.hasOwn(LIBRARIES, h)));
