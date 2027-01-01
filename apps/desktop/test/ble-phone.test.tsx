import type { Item } from '@coff/catalog';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { build as desk } from '../../../packages/project/test/desk.ts';
import { isNumber, orElse, sayValue, serviceName, valueName } from '../src/ble-names.ts';
import { PhoneBle } from '../src/parts/PhoneBle.tsx';
import { Run } from '../src/run.ts';

// The real one looks into the window as soon as it is loaded.
vi.mock('../src/store.ts', () => ({ useApp: (select: (s: { lang: string }) => unknown) => select({ lang: 'en' }), useText: () => (t: { en: string }) => t.en }));

const UART = `#include <BLEDevice.h>
#include <BLE2902.h>
void setup() {
  BLEDevice::init("Box");
  BLEServer *server = BLEDevice::createServer();
  BLEService *line = server->createService("6E400001-B5A3-F393-E0A9-E50E24DCCA9E");
  BLECharacteristic *tx = line->createCharacteristic("6E400003-B5A3-F393-E0A9-E50E24DCCA9E", BLECharacteristic::PROPERTY_NOTIFY);
  tx->addDescriptor(new BLE2902());
  line->createCharacteristic("6E400002-B5A3-F393-E0A9-E50E24DCCA9E", BLECharacteristic::PROPERTY_WRITE);
  line->start();
  BLEDevice::getAdvertising()->addServiceUUID("180F");
  BLEDevice::startAdvertising();
}
void loop() { delay(10); }`;

describe('names of Bluetooth', () => {
  it('says a value with its unit', () => {
    expect([sayValue('2a19', [87], true), sayValue('2a19', [87], false), sayValue('2a6e', [0x2a, 0x09], true), sayValue('2a6e', [0x9c, 0xff], false), sayValue('2a6f', [0x88, 0x13], false), sayValue('2a37', [0, 72], false), sayValue('2a37', [1, 0x2c, 1], true)]).toEqual(['%87', '87%', '23,46 °C', '-1.00 °C', '50.00 %', '72 beats a minute', '300 atış/dakika']);
    // A name that nobody knows: words, else a number, else nothing.
    expect([sayValue('abcd', [72, 105], false), sayValue('abcd', [1], false), sayValue('abcd', [1, 2, 3, 4, 5], false)]).toEqual(['Hi', '1', undefined]);
    expect([valueName('00002a19-0000-1000-8000-00805f9b34fb')?.en, serviceName('180d')?.en, valueName('abcd')]).toEqual(['Battery level', 'Heart rate', undefined]);
    expect([isNumber('2a19', undefined), isNumber('abcd', undefined), isNumber('abcd', [0]), isNumber('abcd', [65])]).toEqual([true, false, true, false]);
    // One byte is a number that may stand for a sign, two may be words or a number.
    expect([sayValue('abcd', [49], false), orElse('abcd', [49]), orElse('abcd', [72, 105])]).toEqual(['49', '"1"', '26952']);
    expect([orElse('abcd', [1]), orElse('2a00', [49]), orElse('abcd', [72, 101, 108, 108, 111])]).toEqual([undefined, undefined, undefined]);
  });
});

describe('the phone with Bluetooth LE in the panel', () => {
  let next: ((at: number) => void) | undefined;
  let clock = 0;
  beforeEach(() => {
    clock = performance.now();
    vi.stubGlobal('requestAnimationFrame', (f: (at: number) => void) => ((next = f), 1));
    vi.stubGlobal('cancelAnimationFrame', () => (next = undefined));
  });
  afterEach(() => vi.unstubAllGlobals());
  const started = (source: string, seconds: number): Run => {
    const { project, items } = desk({ esp: 'espressif/esp32-devkitc-v4' }, []);
    const run = new Run({ ...project, items: project.items.map((p) => ({ ...p, code: source })) }, items as Map<string, Item>, new Map(), () => undefined);
    for (let i = 0; i < 3000 && next && run.time < seconds; i++) {
      const f = next;
      next = undefined;
      f((clock += 16));
    }
    expect(run.time).toBeGreaterThanOrEqual(seconds);
    return run;
  };
  const shown = (run: Run, uid?: string) => renderToStaticMarkup(<PhoneBle run={run} {...(uid ? { uid } : {})} />);

  it('is there only for a board with its Bluetooth on', () => {
    expect(shown(started('void setup() {} void loop() { delay(10); }', 0.2))).toBe('');
    const run = started(UART, 0.5);
    expect([shown(run) !== '', shown(run, 'esp') !== '', shown(run, 'led')]).toEqual([true, true, '']);
    expect(shown(run)).toContain('The phone hears no device');
    expect(shown(run)).toContain('Distance of the phone<output>50 cm</output>');
  });
});
