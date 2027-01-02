import { ARCHIVES, zip, type ListedLibrary } from '@coff/project';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { libraryIn } from '../src/code/cm-findings.ts';
import { comesWith, fetchLibrary, fetchList, keptList, ShopError } from '../src/library-shop.ts';

/** A list and archives as the public servers give them. */
const sum = (data: Uint8Array | string): string => createHash('sha256').update(data).digest('hex');
const places = new Map<string, Uint8Array | string>();
const asked: string[] = [];
const go = () => new AbortController().signal;

const archive = async (name: string, files: Record<string, string>) => zip(new Map(Object.entries(files).map(([n, text]) => [`${name}/${n}`, new TextEncoder().encode(text)])));
const KNOB = { 'library.properties': 'name=Magic Knob\nversion=1.2.0\nsentence=Reads a knob.\narchitectures=*\ndepends=Magic Base', 'src/MagicKnob.h': '#include <MagicBase.h>\nclass Knob {};', 'README.md': 'x' };
const BASE = { 'library.properties': 'name=Magic Base\nversion=2.0.1', 'src/MagicBase.h': '#define BASE 1' };

beforeEach(async () => {
  places.clear();
  asked.length = 0;
  const entry = async (name: string, version: string, files: Record<string, string>, more = {}) => {
    const data = await archive(name.replace(' ', '_'), files);
    const at = `github.com/maker/${name.replace(' ', '_')}-${version}.zip`;
    places.set(ARCHIVES + at, data);
    return { name, version, author: 'A. Maker', sentence: 'x', architectures: ['*'], url: ARCHIVES + at, size: data.length, checksum: `SHA-256:${sum(data)}`, ...more };
  };
  const libraries = [await entry('Magic Knob', '1.2.0', KNOB, { dependencies: [{ name: 'Magic Base', version: '>=2.0.0' }, { name: 'Servo' }, { name: 'Lost' }] }), await entry('Magic Base', '2.0.1', BASE)];
  places.set(`${ARCHIVES}library_index.json.gz`, gzipSync(JSON.stringify({ libraries })));
  vi.stubGlobal('fetch', async (url: string, options: RequestInit) => {
    asked.push(url);
    expect(options).toMatchObject({ credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer' });
    if (options.signal?.aborted) throw new DOMException('stopped', 'AbortError');
    const found = places.get(url);
    return found === undefined ? new Response('', { status: 404 }) : new Response(found as BodyInit);
  });
});
afterEach(() => vi.unstubAllGlobals());

const trouble = (p: Promise<unknown>) => p.then(() => 'none', (e: unknown) => (e instanceof ShopError ? e.why : String(e)));

describe('The list of Arduino', () => {
  it('comes once and stays', async () => {
    const list = await fetchList('arduino', () => undefined, go());
    expect(list.all.map((l) => l.name)).toEqual(['Magic Knob', 'Magic Base']);
    expect(await keptList('arduino')).toBe(list);
    expect(asked).toEqual([`${ARCHIVES}library_index.json.gz`]);
  });

  it('brings a library with what it needs, and leaves out what is there', async () => {
    const { all } = await fetchList('arduino', () => undefined, go());
    const { libraries, lost } = await fetchLibrary('arduino', all, all[0]!, all[0]!.versions[0]!, (name) => name === 'Servo', go());
    expect(libraries.map((l) => [l.name, l.files.map((f) => f.name)])).toEqual([['Magic Knob', ['library.properties', 'src/MagicKnob.h']], ['Magic Base', ['library.properties', 'src/MagicBase.h']]]);
    expect(lost).toEqual(['Lost']);
  });

  it('says what went wrong, and opens nothing that is not on the list', async () => {
    const { all } = await fetchList('arduino', () => undefined, go());
    const get = (l: ListedLibrary = all[1]!) => trouble(fetchLibrary('arduino', all, l, l.versions[0]!, () => false, go()));
    const at = ARCHIVES + all[1]!.versions[0]!.at;
    places.set(at, await archive('Magic_Base', { ...BASE, 'src/MagicBase.h': 'something else' }));
    expect(await get()).toBe('changed');
    places.delete(at);
    expect(await get()).toBe('gone');
    const text = new TextEncoder().encode('no archive');
    places.set(at, text);
    expect(await get({ ...all[1]!, versions: [{ ...all[1]!.versions[0]!, sum: sum(text) }] })).toBe('broken');
    expect(await get({ ...all[1]!, versions: [{ ...all[1]!.versions[0]!, at: '../../secret.zip' }] })).toBe('broken');
    places.set(`${ARCHIVES}library_index.json.gz`, gzipSync('{"libraries": []}'));
    expect(await trouble(fetchList('arduino', () => undefined, go()))).toBe('broken');
    vi.stubGlobal('fetch', async () => Promise.reject(new TypeError('failed')));
    expect(await trouble(fetchList('arduino', () => undefined, go()))).toBe('offline');
  });
});

it('brings a module of MicroPython with those that it needs', async () => {
  const pi = 'https://micropython.org/pi/v2/';
  const file = (text: string) => (places.set(`${pi}file/${sum(text).slice(0, 2)}/${sum(text).slice(0, 8)}`, text), sum(text).slice(0, 8));
  const [blink, tools] = ['import tools.wait\n\ndef go(): return tools.wait.LONG\n', 'LONG = 7\n'];
  places.set(`${pi}index.json`, JSON.stringify({ packages: [{ name: 'blinker', description: 'Blinks', versions: { py: ['0.2.0'] } }] }));
  places.set(`${pi}package/py/blinker/0.2.0.json`, JSON.stringify({ hashes: [['blinker/__init__.py', file(blink)]], deps: [['tools.wait', 'latest'], ['time', 'latest']] }));
  places.set(`${pi}package/py/tools.wait/latest.json`, JSON.stringify({ hashes: [['tools/wait.py', file(tools)]] }));
  const { all } = await fetchList('python', () => undefined, go());
  const { libraries } = await fetchLibrary('python', all, all[0]!, all[0]!.versions[0]!, (n) => n === 'time', go());
  expect(libraries).toEqual([
    { name: 'blinker', language: 'python', files: [{ name: 'blinker/__init__.py', text: blink }] },
    { name: 'tools.wait', language: 'python', files: [{ name: 'tools/wait.py', text: tools }] },
  ]);
  places.set(`${pi}file/${sum(blink).slice(0, 2)}/${sum(blink).slice(0, 8)}`, 'import os');
  expect(await trouble(fetchLibrary('python', all, all[0]!, all[0]!.versions[0]!, () => true, go()))).toBe('changed');
});

it('knows what is built in', () => {
  const ready = (name: string, heads?: string[]) => comesWith({ name, ...(heads && { heads }) }, 'arduino');
  expect([ready('Servo'), ready('Adafruit NeoPixel'), ready('DHT sensor library', ['DHT.h'])]).toEqual([true, true, true]);
  expect([ready('Magic Knob'), ready('Magic Servo', ['Servo.h', 'MagicServo.h'])]).toEqual([false, false]);
  expect(comesWith({ name: 'umqtt.simple' }, 'python')).toBe(true);
});

it('reads the missing library out of a message', () => {
  expect(libraryIn('The library "Keypad_I2C.h" is not here yet. If you have its files, add it to the project as a library.')).toBe('Keypad_I2C.h');
  expect(libraryIn('There is no file "Motor.h". Check the name')).toBe('Motor.h');
  expect(libraryIn('The module mfrc522 does not come with Coff. On')).toBe('mfrc522');
  expect(libraryIn('"Servos.h" was not found. Did you mean "Servo.h"?')).toBe('Servos.h');
  expect(libraryIn('No module called blinker.core is known. If it is')).toBe('blinker');
  expect(libraryIn('"ledPn" is unknown.')).toBeUndefined();
});
