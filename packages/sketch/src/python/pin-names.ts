/** Names that MicroPython gives to the pins of a board, as in `Pin("D5")`. They stand in the file pins.csv of each board (ports/esp32/boards and ports/rp2/boards). */
const NAMED: Record<string, string> = {
  'arduino/nano-esp32': 'D0=44 D1=43 D2=5 D3=6 D4=7 D5=8 D6=9 D7=10 D8=17 D9=18 D10=21 D11=38 D12=47 D13=48 D17=1 D18=2 D19=3 D20=4 D21=11 D22=12 D23=13 D24=14 LEDR=46 LEDG=0 LEDB=45 LED_RED=46 LED_GREEN=0 LED_BLUE=45 A0=1 A1=2 A2=3 A3=4 A4=11 A5=12 A6=13 A7=14 LED_BUILTIN=48 TX=43 RX=44 RTS=45 CTS=6 DTR=1 DSR=7 SS=21 MOSI=38 MISO=47 SCK=48 SDA=11 SCL=12',
  'm5stack/atoms3-lite': 'G1=1 G2=2 G5=5 G6=6 G7=7 G8=8 G38=38 G39=39 LED_RGB=35 LED_IR=4 BUTTON=41',
  'seeed/xiao-esp32c3': 'D0=2 D1=3 D2=4 D3=5 D4=6 D5=7 D6=21 D7=20 D8=8 D9=9 D10=10 A0=2 A1=3 A2=4 BOOT=9',
  'seeed/xiao-esp32c5': 'D0=1 D1=0 D2=25 D3=7 D4=23 D5=24 D6=11 D7=12 D8=8 D9=9 D10=10 A0=1 LED=27 BOOT=28',
  'seeed/xiao-esp32c6': 'D0=0 D1=1 D2=2 D3=21 D4=22 D5=23 D6=16 D7=17 D8=19 D9=20 D10=18 A0=0 A1=1 A2=2 LED=15 MTDO=7 MTDI=5 MTCK=6 MTMS=4 BOOT=9 RF_SEL=14 RF_POWER=3',
  'seeed/xiao-esp32s3': 'D0=1 D1=2 D2=3 D3=4 D4=5 D5=6 D6=43 D7=44 D8=7 D9=8 D10=9 D11=38 D12=39 D13=40 D14=41 D15=42 D16=10 D17=13 D18=12 D19=11 A0=1 A1=2 A2=3 A3=4 LED=21 BOOT=0',
  'unexpected-maker/feathers3': 'AMB_LIGHT=4 I2C_SCL=9 I2C_SDA=8 I2C_SCL2=15 I2C_SDA2=16 LDO2_PWR=39 LED_BLUE=13 SPI_MOSI=35 SPI_SCK=36 SPI_MISO=37 RGB_DATA=40 UART0_TX=43 UART0_RX=44 VBAT_SENSE=2 VBUS_SENSE=34',
  'unexpected-maker/pros3': 'I2C_SCL=9 I2C_SDA=8 VBAT_SENSE=10 LDO2_PWR=17 RGB_DATA=18 VBUS_SENSE=33 SPI_SS=34 SPI_MOSI=35 SPI_SCK=36 SPI_MISO=37 UART0_TX=43 UART0_RX=44',
  'unexpected-maker/tinys3': 'I2C_SCL=9 I2C_SDA=8 RGB_DATA=18 RGB_PWR=19 SPI_SS=34 SPI_MOSI=35 SPI_SCK=36 SPI_MISO=37 UART0_TX=43 UART0_RX=44 VBAT_SENSE=10 VBUS_SENSE=33',
  'adafruit/feather-rp2040': 'LED=13',
  'adafruit/feather-rp2350': 'LED=7 NEOPIXEL=21',
  'adafruit/itsybitsy-rp2040': 'LED=11',
  'arduino/nano-rp2040-connect': 'TX=0 RX=1 D2=25 D3=15 D4=16 D5=17 D6=18 D7=19 D8=20 D9=21 D10=5 D11=7 D12=4 D13=6 D14=26 D15=27 D16=28 D17=29 LED=6 LED_BUILTIN=6 A0=26 A1=27 A2=28 A3=29 SDA=12 SCL=13',
  'cytron/motion-2350-pro': 'ADC0=26 ADC1=27 ADC2=28 ADC3=29 M1A=8 M1B=9 M2A=10 M2B=11 M3A=12 M3B=13 M4A=14 M4B=15 BTN1=20 BTN2=21 LED=23 LED_RGB=23 RGB_LED=23 NEOPIXEL=23 USBA_DN=24 USBA_UP=25',
  'pimoroni/pico-lipo': 'BOOT=23 VBUS_SENSE=24 LED=25 BAT_SENSE=29',
  'pimoroni/tiny-2040': 'LED_RED=18 LED_GREEN=19 LED_BLUE=20 BOOT=23 LED=19',
  'seeed/xiao-rp2040': 'D0=26 D1=27 D2=28 D3=29 D4=6 D5=7 D6=0 D7=1 D8=2 D9=4 D10=3 A0=26 A1=27 A2=28 A3=29 NEOPIXEL_POWER=11 NEOPIXEL=12 NEO_PWR=11 LED_R=17 LED_G=16 LED_B=25 LED=25 SDA=6 SCL=7 D12=18 D13=21 D14=20 D15=19 D16=22 D17=23 D19=5 D20=13 D21=14 D22=15 D23=16 D24=17 D25=10 D26=9 D27=8 SDA1=20 SCL1=21 RGB_EN=11 BAT_EN=24',
  'seeed/xiao-rp2350': 'D0=26 D1=27 D2=28 D3=5 D4=6 D5=7 D6=0 D7=1 D8=2 D9=4 D10=3 D11=21 D12=20 D13=17 D14=16 D15=11 D16=12 D17=10 D18=9 LED=25 NEOPIXEL_POWER=23 NEOPIXEL=22 BAT_ADC_EN=19 BAT_ADC=29',
  'sparkfun/pro-micro-rp2350': 'LED=25 LED_RGB=25 RGB_LED=25 NEOPIXEL=25',
  'sparkfun/thing-plus-rp2040': 'LED=25',
  'waveshare/rp2040-zero': 'NEOPIXEL=16',
};

/** The pins of a board by these names. Undefined where MicroPython has no names for it. */
export const pinNames = (id: string): ReadonlyMap<string, number> | undefined => {
  const words = NAMED[id]?.split(' ').map((w) => w.split('='));
  return words && new Map(words.map(([name, n]) => [name!, Number(n)]));
};
/** Every name that stands in one of the lists. */
export const allPinNames: readonly string[] = [...new Set(Object.values(NAMED).flatMap((list) => list.split(' ').map((w) => w.split('=')[0]!)))];
