import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { checkMicrobit, checkUf2, espPort, fitsPort, readable, readDrive, readUf2, vanishes, wayOf, writeHex, writeUf2 } from '../src/index.ts';

const RP2040 = 0xe48bff56;
const RP2350 = 0xe48bff59;
const data = Uint8Array.from({ length: 1000 }, (_, i) => i & 255);

describe('a .uf2 file', () => {
  it('says its chip, its size and where it goes', () => {
    expect(readUf2(writeUf2(data, RP2040))).toEqual({ chips: ['RP2040'], bytes: 1024, blocks: 4, from: 0x10000000 });
    expect(() => checkUf2(writeUf2(data, RP2040), 'RP2040')).not.toThrow();
    expect(() => checkUf2(writeUf2(data, RP2040), 'RP2350')).toThrow(/RP2040.*RP2350/);
    expect(vanishes(readUf2(writeUf2(data, RP2040, 0x20000000)), 'RP2040')).toBe(true);
    expect(vanishes(readUf2(writeUf2(data, RP2040)), 'RP2040')).toBe(false);
  });
  it('takes the extra block that the tools put in front for a Pico 2', () => {
    const extra = writeUf2(new Uint8Array(256).fill(0xef), 0xe48bff57, 0x10ffff00);
    new DataView(extra.buffer).setUint32(24, 2, true);
    const all = new Uint8Array([...extra, ...writeUf2(data, RP2350)]);
    expect(readUf2(all)).toMatchObject({ chips: ['RP2350'], from: 0x10000000 });
  });
  it('sees what is damaged or missing', () => {
    const good = writeUf2(data, RP2040);
    const bad = good.slice();
    bad[512] = 0;
    expect(() => readUf2(bad)).toThrow(/Block 2/);
    expect(() => readUf2(good.slice(0, 1024))).toThrow(/2 blocks/);
    expect(() => readUf2(good.slice(0, 1000))).toThrow(/end/);
    expect(() => readUf2(new Uint8Array([...good, ...good.slice(0, 512)]))).toThrow(/mixed up/);
    expect(() => readUf2(data)).toThrow(/not a \.uf2/);
  });
});

describe('a drive', () => {
  it('says which board it is', () => {
    expect(readDrive('UF2 Bootloader v3.0\r\nModel: Raspberry Pi RP2\r\nBoard-ID: RPI-RP2\r\n')).toEqual({ takes: '.uf2', name: 'Raspberry Pi RP2', chip: 'RP2040', loader: 'v3.0' });
    expect(readDrive('UF2 Bootloader v1.0\nModel: Raspberry Pi RP2350\nBoard-ID: RP2350\n')?.chip).toBe('RP2350');
    expect(readDrive('UF2 Bootloader v1.0\nModel: Something\nBoard-ID: Toaster-1\n')?.chip).toBe('');
    const microbit = (id: string) => `# DAPLink Firmware - see https://mbed.com/daplink\r\nUnique ID: ${id}360254384e45001440000000000000000097969901\r\nHIC ID: 97969901\r\nInterface Version: 0257\r\n`;
    expect(readDrive(microbit('9904'))).toEqual({ takes: '.hex', name: 'micro:bit V2', chip: 'nRF52833', loader: '0257' });
    expect(readDrive(microbit('9900'))?.name).toBe('micro:bit V1');
    expect(readDrive(microbit('0240'))).toBeUndefined();
    expect(readDrive('my holiday pictures')).toBeUndefined();
  });
  it('looks at a program for the micro:bit', () => {
    const arm = new Uint8Array(600);
    arm.set([0, 4, 0, 0x20]);
    expect(checkMicrobit(writeHex([{ at: 0, data: arm }])).versions).toEqual([]);
    expect(() => checkMicrobit(writeHex([{ at: 0, data }]))).toThrow(/does not begin/);
    const avr = Uint8Array.from({ length: 120 }, (_, i) => (i < 104 ? [0x0c, 0x94, 1, 0][i % 4]! : 1));
    expect(() => checkMicrobit(writeHex([{ at: 0, data: avr }]))).toThrow(/ATmega328P/);
    const row = (bytes: number[]) => `:${[...bytes, -bytes.reduce((a, b) => a + b, 0) & 255].map((b) => b.toString(16).toUpperCase().padStart(2, '0')).join('')}\n`;
    const both = row([2, 0, 0, 4, 0, 0]) + row([4, 0, 0, 10, 0x99, 0x00, 0xc0, 0xde]) + row([2, 0, 0, 0, 1, 2]) + row([0, 0, 0, 11]) + row([4, 0, 0, 10, 0x99, 0x03, 0xc0, 0xde]) + row([2, 0, 0, 13, 1, 2]) + row([0, 0, 0, 1]);
    expect(checkMicrobit(both)).toEqual({ versions: ['V1', 'V2'], bytes: 4 });
    expect(() => checkMicrobit(both.replace(':0200000001', ':0200000002'))).toThrow(/line 3/);
  });
});

describe('the boards of the catalogue', () => {
  const root = new URL('../../../boards/', import.meta.url);
  const boards = readdirSync(root, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .flatMap((brand) => readdirSync(new URL(`${brand.name}/`, root)).map((n) => JSON.parse(readFileSync(new URL(`${brand.name}/${n}/board.json`, root), 'utf8')) as { id: string; chip?: string }));
  const way = (id: string) => wayOf(id, boards.find((b) => b.id === id)!.chip!);
  it('have a way for their programs, or none', () => {
    expect(boards.length).toBeGreaterThan(100);
    expect(way('arduino/uno-r3')).toMatchObject({ kind: 'avr', board: { chip: 'ATmega328P', room: 32256 } });
    expect(way('espressif/esp32-s3-devkitc-1')).toEqual({ kind: 'esp', chip: 'ESP32-S3' });
    expect(way('ai-thinker/esp32-cam')).toEqual({ kind: 'esp', chip: 'ESP32' });
    expect(way('wemos/d1-mini')).toEqual({ kind: 'esp', chip: 'ESP8266' });
    expect(way('raspberry-pi/pico-2-w')).toMatchObject({ kind: 'drive', chip: 'RP2350' });
    expect(way('bbc/microbit-v2')).toMatchObject({ kind: 'drive', takes: '.hex' });
    for (const id of ['arduino/uno-r4-wifi', 'arduino/nano-every', 'digistump/digispark', 'dfrobot/firebeetle-2-esp32-c5', 'generic/blue-pill-f103c8']) expect(way(id).kind, id).toBe('none');
    // Every chip with this name is one that the loader knows.
    for (const { id, chip } of boards) if (/^ATmega(328P|2560|32U4)/.test(chip ?? '')) expect(wayOf(id, chip!).kind, id).toBe('avr');
    for (const { id, chip } of boards) if (/^ESP/.test(chip ?? '') && !/C5|C61/.test(chip!)) expect(wayOf(id, chip!).kind, id).toBe('esp');
  });
  it('fit the port, do not fit, or the port does not say', () => {
    const fits = (vid: number, pid: number, id: string) => fitsPort({ vid, pid }, id, boards.find((b) => b.id === id)!.chip!);
    expect(fits(0x2341, 0x43, 'arduino/uno-r3')).toBe(true);
    expect(fits(0x2341, 0x43, 'dfrobot/dfrduino-uno-r3')).toBe(true);
    expect(fits(0x2341, 0x42, 'arduino/uno-r3')).toBe(false);
    expect(fits(0x1a86, 0x7523, 'arduino/uno-r3')).toBeUndefined();
    expect(fits(0x303a, 0x1001, 'espressif/esp32-c3-devkitm-1')).toBe(true);
    expect(fits(0x303a, 0x1001, 'arduino/uno-r3')).toBe(false);
    expect(fits(0x2e8a, 5, 'raspberry-pi/pico')).toBe(true);
    expect(fits(0x2e8a, 5, 'arduino/uno-r3')).toBe(false);
    expect(espPort({ vid: 0x303a, pid: 0x1001 })).toBe('chip');
    expect(espPort({ vid: 0x10c4, pid: 0xea60 })).toBe('bridge');
    expect(espPort(undefined)).toBe('unknown');
  });
  it('shows what can be read in a program', () => {
    const image = new Uint8Array([1, 2, 3, ...new TextEncoder().encode('Temperature: '), 0, 9, ...new TextEncoder().encode('abcdefg'), 200, ...new TextEncoder().encode('ok\n'), 0]);
    expect(readable(image)).toEqual(['Temperature:']);
  });
});
