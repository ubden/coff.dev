import type { Library } from '../library.ts';
import { ESP_HEADERS } from '../esp-rmt.ts';
import { PICO_HEADERS } from '../pico/index.ts';
import { AIR } from './air.ts';
import { BLE } from './ble.ts';
import { BUS } from './bus.ts';
import { CAMERA } from './camera.ts';
import { PLAYGROUND } from './circuit-playground.ts';
import { CLIMATE } from './climate.ts';
import { FONT_HEADERS } from './gfx-fonts.ts';
import { GFX } from './gfx.ts';
import { GLOW } from './glow.ts';
import { HEAT } from './heat.ts';
import { LIGHTS } from './lights.ts';
import { LINK, LINK_WIFI } from './link.ts';
import { MEASURE } from './measure.ts';
import { MICROBIT } from './microbit.ts';
import { MORE } from './more.ts';
import { MOTION } from './motion.ts';
import { NET } from './net.ts';
import { SSD1306 } from './oled.ts';
import { PANELS } from './panels.ts';
import { RADIO } from './radio.ts';
import { ESP32_SERVO, SERVO } from './servo.ts';
import { SPI } from './spi.ts';
import { ESP_SPI_SLAVE, PICO_SPI_SLAVE } from './spi-slave.ts';
import { STD } from './std.ts';
import { STORE } from './store.ts';
import { TALK } from './talk.ts';
import { TEXT } from './text.ts';
import { CANVASES } from './tft-canvas.ts';
import { TFT } from './tft.ts';
import { TOOLS } from './tools.ts';
import { USB_KEYS } from './usb-keys.ts';
import { WIRE } from './wire.ts';

/** Every library a program can include, by the name of its header. */
export const HEADERS: Record<string, Library> = {
  'Wire.h': WIRE,
  'SPI.h': SPI,
  'SPISlave.h': PICO_SPI_SLAVE,
  'driver/spi_slave.h': ESP_SPI_SLAVE,
  'CoffLink.h': LINK,
  'CoffLinkWiFi.h': LINK_WIFI,
  'Servo.h': SERVO,
  'ESP32Servo.h': ESP32_SERVO,
  'Adafruit_GFX.h': { ...GFX, classes: CANVASES },
  'Adafruit_SSD1306.h': SSD1306,
  ...FONT_HEADERS,
  ...LIGHTS,
  ...TEXT,
  ...TFT,
  ...CLIMATE,
  ...MEASURE,
  ...TOOLS,
  ...STORE,
  ...TALK,
  ...RADIO,
  ...BLE,
  ...NET,
  ...AIR,
  ...HEAT,
  ...MOTION,
  ...MICROBIT,
  ...MORE,
  ...GLOW,
  ...PANELS,
  ...CAMERA,
  ...BUS,
  ...STD,
  ...ESP_HEADERS,
  ...PICO_HEADERS,
  ...USB_KEYS,
  ...PLAYGROUND,
};
