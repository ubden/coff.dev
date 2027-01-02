import { describe, expect, it } from 'vitest';
import { ARCHIVES, compareVersions, fitsVersion, gather, IndexReader, isArchive, readModuleFiles, readModules, searchListed } from '../src/library-index.ts';

const entry = (name: string, version: string, more: Record<string, unknown> = {}) => ({
  name, version, author: 'A. Maker <a@example.com>', sentence: `Reads a "${name}" {well}.`, paragraph: 'Quotes \\" and } braces', architectures: ['*'],
  url: `${ARCHIVES}github.com/maker/${name.replaceAll(' ', '_')}-${version}.zip`, size: 1234, checksum: `SHA-256:${'ab'.repeat(32)}`, ...more,
});
const read = (entries: unknown[], piece = 7) => {
  const text = JSON.stringify({ libraries: entries }, undefined, 2);
  const r = new IndexReader();
  for (let i = 0; i < text.length; i += piece) r.push(text.slice(i, i + piece));
  return r.end();
};

describe('The list of Arduino libraries', () => {
  it('is read in pieces of any size, each library once with its newest versions', () => {
    const all = [...Array.from({ length: 12 }, (_, i) => entry('Knob', `1.${i}.0`, i === 11 ? { sentence: 'Reads a <b>knob</b>.', providesIncludes: ['Knob.h'], architectures: ['avr', 'esp32'], license: 'MIT', dependencies: [{ name: 'Wheel', version: '>=2.0.0' }] } : {})), entry('Wheel', '2.0.0')];
    for (const piece of [1, 7, 4096]) {
      const [knob, wheel] = read(all, piece);
      expect(knob).toMatchObject({ name: 'Knob', about: 'Reads a knob .', author: 'A. Maker', licence: 'MIT', chips: ['avr', 'esp32'], heads: ['Knob.h'] });
      expect(knob!.versions.map((v) => v.version)).toEqual(['1.11.0', '1.10.0', '1.9.0', '1.8.0', '1.7.0', '1.6.0', '1.5.0', '1.4.0']);
      expect(knob!.versions[0]).toEqual({ version: '1.11.0', at: 'github.com/maker/Knob-1.11.0.zip', size: 1234, sum: 'ab'.repeat(32), needs: [['Wheel', '>=2.0.0']] });
      expect(wheel).toMatchObject({ name: 'Wheel', about: 'Reads a "Wheel" {well}.' });
      expect(wheel).not.toHaveProperty('chips');
    }
  });

  it('leaves out what lies elsewhere or cannot be checked', () => {
    const bad = ['https://example.com/libraries/a.zip', `${ARCHIVES}../a.zip`, `${ARCHIVES}a/%2e%2e/b.zip`, `${ARCHIVES}a.exe`, 'http://downloads.arduino.cc/libraries/a.zip'];
    expect(bad.map(isArchive)).toEqual(bad.map(() => false));
    expect(read([...bad.map((url, i) => entry(`Bad ${i}`, '1.0.0', { url })), entry('No sum', '1.0.0', { checksum: 'MD5:12' }), entry('Good', '1.0.0')]).map((l) => l.name)).toEqual(['Good']);
  });

  it('says when it is broken', () => {
    const r = new IndexReader();
    r.push('{"libraries": [{"name": "Kn');
    expect(() => r.end()).toThrow();
    expect(() => new IndexReader().end()).toThrow();
    expect(() => new IndexReader().push(`{"libraries": [{"name": "${'x'.repeat(500_000)}`)).toThrow();
    expect(() => new IndexReader().push('{"libraries": [{"name": }]}')).toThrow();
  });
});

it('knows which version is newer and which one a library asks for', () => {
  expect(['1.10.0', '1.9', '2.0.0-beta', 'v2.0.0', '1.9.1'].sort(compareVersions)).toEqual(['1.9', '1.9.1', '1.10.0', '2.0.0-beta', 'v2.0.0']);
  const fits = (wanted: string, ...versions: string[]) => versions.map((v) => fitsVersion(v, wanted));
  expect(fits('>=1.2.0', '1.1.9', '1.2.0', '3.0.0')).toEqual([false, true, true]);
  expect(fits('^1.2.0', '1.1.0', '1.9.0', '2.0.0')).toEqual([false, true, false]);
  expect(fits('^0.3.1', '0.3.2', '0.4.0')).toEqual([true, false]);
  expect(fits('~1.2.0', '1.2.9', '1.3.0')).toEqual([true, false]);
  expect(fits('(>=1.0.0 && <2.0.0) || =3.0.0', '1.5.0', '2.5.0', '3.0.0')).toEqual([true, false, true]);
  expect(fits('!(=1.0.0)', '1.0.0', '1.0.1')).toEqual([false, true]);
  expect(fits('1.0.0', '1.0.0', '1.0.1')).toEqual([true, false]);
  // Nobody is kept from a library by a word that we do not understand.
  expect([...fits('', '1.0.0'), ...fits('the newest', '1.0.0'), ...fits('(>=1.0.0', '0.1.0')]).toEqual([true, true, true]);
});

describe('A library by its name', () => {
  const all = read([
    entry('Servo', '1.2.1', { sentence: 'Turns servo motors.' }),
    entry('ServoEasing', '3.2.1', { sentence: 'Soft movements.', dependencies: [{ name: 'Servo' }] }),
    entry('DHT sensor library', '1.4.6', { sentence: 'For temperature and humidity.', providesIncludes: ['DHT.h'], dependencies: [{ name: 'Adafruit Unified Sensor', version: '>=1.1.0' }, { name: 'Nobody knows me' }] }),
    entry('Adafruit Unified Sensor', '1.1.14', { dependencies: [{ name: 'DHT sensor library' }] }),
    entry('Adafruit Unified Sensor', '1.0.0'),
    entry('Arms', '1.0.0', { sentence: 'Moves a servo and a gripper.' }),
  ]);

  it('is found by its name, its header and what it is for', () => {
    const names = (w: string) => searchListed(all, w).map((l) => l.name);
    expect(names('servo')).toEqual(['Servo', 'ServoEasing', 'Arms']);
    expect(names('#include <DHT.h>')[0]).toBe('DHT sensor library');
    expect(names('SERVO_EASING')).toEqual(['ServoEasing']);
    expect(names('humidity temperature')).toEqual(['DHT sensor library']);
    expect([...names('  '), ...names('.h'), ...names('zebra')]).toEqual([]);
  });

  it('comes with what it needs, each once', () => {
    const dht = all.find((l) => l.name.startsWith('DHT'))!;
    const { all: got, lost } = gather(all, dht, dht.versions[0]!, () => false);
    expect(got.map(({ library, version }) => `${library.name} ${version.version}`)).toEqual(['DHT sensor library 1.4.6', 'Adafruit Unified Sensor 1.1.14']);
    expect(lost).toEqual(['Nobody knows me']);
    expect(gather(all, dht, dht.versions[0]!, () => true)).toMatchObject({ all: [{ library: dht }], lost: [] });
  });
});

describe('The list of MicroPython', () => {
  it('names the modules and their files', () => {
    const text = JSON.stringify({ v: 2, packages: [{ name: 'umqtt.simple', version: '1.8.1', description: 'Lightweight MQTT', author: '', license: 'MIT', versions: { 6: ['1.8.1'], py: ['1.3.4', '1.10.0', '1.8.1'] } }, { name: '../x', versions: { py: ['1'] } }, { name: 'native', versions: { 6: ['1.0'] } }] });
    expect(readModules(text)).toEqual([{ name: 'umqtt.simple', about: 'Lightweight MQTT', author: '', licence: 'MIT', versions: [{ version: '1.10.0' }, { version: '1.8.1' }, { version: '1.3.4' }] }]);
    expect(readModuleFiles('{"v":1,"hashes":[["ssl.py","89a6e5ef"],["umqtt/simple.py","c1ec9946"],["bad","../x"]],"deps":[["ssl","latest"],["abc","0.1.0"]],"version":"1.8.1"}')).toEqual({ files: [['ssl.py', '89a6e5ef'], ['umqtt/simple.py', 'c1ec9946']], needs: [['ssl'], ['abc', '0.1.0']] });
    expect(() => readModules('{}')).toThrow();
    expect(() => readModuleFiles('{}')).toThrow();
  });
});
