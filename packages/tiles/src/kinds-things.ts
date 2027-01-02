import { able } from './classes.ts';
import type { Kind } from './types.ts';

/** The line that makes the object of a library: `Servo arm;` is a servo motor called arm. A new one comes in with its part, these are for reading a program. */

/** What the classes are, by what they can do, so that a library that comes later is known at once. The first row that holds a class counts. */
const THINGS: readonly (readonly [id: string, tr: string, en: string, classes: readonly string[]])[] = [
  ['servo', 'servo motor', 'servo motor', ['Servo', ...able('setPWM')]],
  ['motor', 'adım motoru', 'stepper motor', ['Stepper', 'AccelStepper']],
  ['letters', 'yazı ekranı', 'letter display', able('createChar')],
  ['lights', 'renkli ışıklar', 'colour lights', able('setPixelColor')],
  ['digits', 'rakam göstergesi', 'digit display', ['TM1637Display', 'TM1638plus', 'TM1638', 'Adafruit_7segment', 'Adafruit_AlphaNum4']],
  ['grid', 'ışık tablosu', 'light matrix', ['LedControl', 'MD_MAX72XX', 'MD_Parola', ...able('writeDisplay')]],
  ['screen', 'ekran', 'display', [...able('drawPixel'), ...able('drawStr')]],
  ['clock', 'saat', 'clock', able('now', 'adjust')],
  ['moment', 'an', 'moment', ['DateTime']],
  ['scale', 'tartı', 'scale', ['HX711']],
  ['keys', 'tuş takımı', 'keypad', ['Keypad', ...able('update', 'fell')]],
  ['knob', 'dönen düğme', 'turning knob', ['Encoder']],
  ['cards', 'kart okuyucu', 'card reader', able('PCD_Init')],
  ['remote', 'kumanda alıcısı', 'remote control receiver', ['IRrecv']],
  ['player', 'müzik çalar', 'music player', able('play', 'volume')],
  ['place', 'konum okuyucu', 'place finder', ['TinyGPSPlus', 'TinyGPS']],
  ['one-wire', 'tek kablolu hat', 'line with one wire', ['OneWire']],
  ['web-server', 'web sunucusu', 'web server', [...able('handleClient'), 'AsyncWebServer', 'WiFiServer']],
  ['page', 'sayfa okuyucu', 'page reader', ['HTTPClient']],
  ['broker', 'haber bağlantısı', 'message connection', ['PubSubClient']],
  ['box', 'saklama kutusu', 'box to keep things in', ['Preferences']],
  ['line', 'hat', 'line', ['HardwareSerial', 'SoftwareSerial', 'TwoWire', 'SPIClass', ...able('connect', 'stop', 'connected'), 'WiFiUDP']],
  ['radio', 'telsiz', 'radio', ['RF24', 'LoRaClass', 'RH_ASK']],
  ['result', 'ölçüm sonucu', 'result of a measurement', ['sensors_event_t']],
  ['file', 'dosya', 'file', ['File']],
  ['sensor', 'sensör', 'sensor', [...new Set(['readTemperature', 'getTemperature', 'readTempC', 'readTemperatureC', 'getTempCByIndex', 'readCelsius', 'readThermocoupleTemperature', 'readObjectTempC', 'performReading', 'readLightLevel', 'readLux', 'getLux', 'getFullLuminosity', 'readProximity', 'readRange', 'readRangeSingleMillimeters', 'getBusVoltage_V', 'getBusVoltage', 'readADC_SingleEnded', 'readAngle', 'getAzimuth', 'getEvent', 'getCO2', 'geteCO2', 'getTVOC', 'getIR', 'touched', 'getRawData', 'measureRaw', 'getAcceleration', 'getAccX'].flatMap((m) => able(m)))]],
];

const taken = new Set<string>();
export const MAKING: readonly Kind[] = THINGS.flatMap(([id, tr, en, classes]): Kind[] => {
  const own = classes.filter((c) => !taken.has(c));
  for (const c of own) taken.add(c);
  const type = { is: 'choice', of: own.map((c) => ({ code: c, say: { tr: c, en: c } })) } as const;
  const name = { is: 'new', first: { tr: 'parca', en: 'part' } } as const;
  return [
    { id: `new-${id}`, group: 'parts', shape: 'line', say: { tr: `{name} adında ${tr} ({type})`, en: `${en} called {name} ({type})` }, blanks: { type, name }, code: { arduino: '$type $name;' }, offer: 'never' },
    { id: `new-${id}-with`, group: 'parts', shape: 'line', say: { tr: `{name} adında ${tr} ({type}), ayarı {with}`, en: `${en} called {name} ({type}), made with {with}` }, blanks: { type, name, with: { is: 'values' } }, code: { arduino: '$type $name($$with);' }, offer: 'never' },
  ];
});
