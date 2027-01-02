import type { Library } from '../library.ts';
import { ARDUINO_BLE } from './ble-arduino.ts';
import { ESP32_BLE } from './ble-esp32.ts';
import { NIMBLE } from './ble-nimble.ts';

type Why = ReturnType<NonNullable<Library['lacks']>>;
const NONE: Why = { tr: 'Bu kartta Bluetooth yok. Bluetooth LE için ESP32 taşıyan bir kart, Uno R4 WiFi ya da Nano 33 BLE seç.', en: 'This board has no Bluetooth. For Bluetooth LE choose a board with an ESP32, the Uno R4 WiFi or the Nano 33 BLE.' };
/** Boards with Bluetooth LE that ArduinoBLE does not know. Their makers have libraries of their own. */
const APART = /^(adafruit\/feather-nrf52|bbc\/|dfrobot\/(bluno|romeo-ble)|raspberry-pi\/)/;

/** Why a board cannot use a library for the chips of Espressif. `COFF_HAS_BLE` is the name of a board that has the radio. */
const esp = (macros: Record<string, string>): Why => {
  const board = macros['COFF_HAS_BLE'];
  if (macros['ESP32']) return board ? undefined : { tr: 'Bu karttaki ESP32-S2 çipinde Bluetooth yok, yalnız WiFi var. Bluetooth için ESP32, ESP32-S3 ya da ESP32-C3 taşıyan bir kart seç.', en: 'The chip ESP32-S2 on this board has no Bluetooth, only WiFi. For Bluetooth choose a board with an ESP32, ESP32-S3 or ESP32-C3.' };
  if (!board) return NONE;
  return arduino(macros) ?? { tr: 'Bu kütüphane yalnız ESP32 içindir. Bu kartta Bluetooth LE için <ArduinoBLE.h> kütüphanesini kullan.', en: 'This library is only for the ESP32. For Bluetooth LE on this board use the library <ArduinoBLE.h>.' };
};
/** ArduinoBLE is for the boards of Arduino, and works on an ESP32 too. */
const arduino = (macros: Record<string, string>): Why => {
  const board = macros['COFF_HAS_BLE'];
  if (!board) return macros['ESP32'] ? esp(macros) : NONE;
  if (/^raspberry-pi\/pico/.test(board)) return { tr: 'Bu kartta Bluetooth LE var, ama Arduino kütüphaneleri onu burada kullanamaz. MicroPython ile yaz: import bluetooth ya da import aioble.', en: 'This board has Bluetooth LE, but the Arduino libraries cannot use it here. Write it in MicroPython: import bluetooth or import aioble.' };
  if (APART.test(board)) return { tr: 'Bu kartın Bluetooth\'u kendi üreticisinin kütüphanesiyle çalışır, o da burada henüz yok. ESP32 taşıyan bir kart, Uno R4 WiFi ya da Nano 33 BLE seç.', en: 'The Bluetooth of this board works with a library of its own maker, which is not here yet. Choose a board with an ESP32, the Uno R4 WiFi or the Nano 33 BLE.' };
  return undefined;
};

/** Parts that no name here comes close to. A program without them works as well. */
const without = (tr: string, en: string): Library => ({ lacks: () => ({ tr, en }) });
const HID = without('Bu Bluetooth sınıfları (HID) burada henüz yok. Klavye ve fare için BleKeyboard.h ile BleMouse.h var. Program gerçek kartta çalışır.', 'These Bluetooth classes (HID) are not here yet. For a keyboard and a mouse there are BleKeyboard.h and BleMouse.h. The program works on a real board.');
const EDDYSTONE = without('Eddystone sınıfları burada henüz yok. Burada bir beacon yapmak için BLEBeacon.h kullan.', 'The Eddystone classes are not here yet. To make a beacon here, use BLEBeacon.h.');

const CORE: Library = { ...ESP32_BLE, lacks: esp };
/** All other headers of the same library bring the whole of it. */
const PART: Library = { needs: ['BLEDevice.h'], lacks: esp };

export const BLE: Record<string, Library> = {
  'BLEDevice.h': CORE,
  ...Object.fromEntries(['BLEServer', 'BLEService', 'BLECharacteristic', 'BLEDescriptor', 'BLEUtils', 'BLEUUID', 'BLEAddress', 'BLE2901', 'BLE2902', 'BLE2904', 'BLEAdvertising', 'BLEAdvertisedDevice', 'BLEScan', 'BLEClient', 'BLEBeacon', 'BLERemoteService', 'BLERemoteCharacteristic', 'BLERemoteDescriptor', 'BLESecurity', 'BLEConnInfo', 'BLEValue'].map((name) => [`${name}.h`, PART])),
  'NimBLEDevice.h': { ...NIMBLE, lacks: esp },
  ...Object.fromEntries(['NimBLEServer', 'NimBLEService', 'NimBLECharacteristic', 'NimBLEDescriptor', 'NimBLE2904', 'NimBLEUtils', 'NimBLEScan', 'NimBLEAdvertising', 'NimBLEAdvertisementData', 'NimBLEAdvertisedDevice', 'NimBLEBeacon', 'NimBLEClient', 'NimBLERemoteService', 'NimBLERemoteCharacteristic', 'NimBLERemoteDescriptor', 'NimBLEAddress', 'NimBLEUUID', 'NimBLEAttValue', 'NimBLEConnInfo'].map((name) => [`${name}.h`, { needs: ['NimBLEDevice.h'], lacks: esp }])),
  ...Object.fromEntries(['BLEHIDDevice', 'HIDTypes', 'HIDKeyboardTypes', 'NimBLEHIDDevice', 'BleGamepad'].map((name) => [`${name}.h`, HID])),
  ...Object.fromEntries(['BLEEddystoneURL', 'BLEEddystoneTLM', 'NimBLEEddystoneTLM'].map((name) => [`${name}.h`, EDDYSTONE])),
  'ArduinoBLE.h': { ...ARDUINO_BLE, lacks: arduino },
};
