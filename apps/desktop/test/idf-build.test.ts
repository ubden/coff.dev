import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ESP_CHIPS } from '@coff/board-link';
import type { Item } from '@coff/catalog';
import type { Placed } from '@coff/project';
import { PlayedEsp } from '../../../packages/board-link/test/played-esp.ts';
import { readList, targetOf } from '../src/board/idf-build.ts';
import { Loading } from '../src/board/loading.ts';
import type { Around } from '../src/board/places.ts';
import { deskBoards } from '../src/board/program.ts';

// What `idf.py build` leaves behind, and how it gets onto a pretended board.

const le32 = (n: number) => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, n >>> 24];
const words = (text: string, room: number) => [...new TextEncoder().encode(text.padEnd(room, '\0'))];
/** A program with the head of an ESP32-S3. `about`: it says its name, as the program of a project does. */
function image(size: number, about?: string, chip = 9): Uint8Array {
  const out = Uint8Array.from({ length: size }, (_, i) => (i * 31 + (i >> 8)) & 255);
  out.set([0xe9, 2, 2, 0x1f, ...le32(0x40080000), 0xee, 0, 0, 0, chip, 0, 0, 0, 0, 99, 1, 0, 0, 0, 0, 1]);
  out.fill(0, 0x20, 0x120);
  if (about) out.set([...le32(0xabcd5432), ...Array<number>(12).fill(0), ...words('1', 32), ...words(about, 32), ...words('12:30:00', 16), ...words('Jan  1 2027', 16), ...words('v5.5', 32)], 0x20);
  return out;
}
const part = (type: number, subtype: number, at: number, size: number, label: string) => [0xaa, 0x50, type, subtype, ...le32(at), ...le32(size), ...words(label, 16), 0, 0, 0, 0];
const TABLE = Uint8Array.from({ length: 0xc00 }, (_, i) => [...part(1, 2, 0x9000, 0x6000, 'nvs'), ...part(1, 1, 0xf000, 0x1000, 'phy_init'), ...part(0, 0, 0x10000, 0x100000, 'factory')][i] ?? 255);
const LIST = {
  write_flash_args: ['--flash_mode', 'dio', '--flash_size', '2MB', '--flash_freq', '80m'],
  flash_settings: { flash_mode: 'dio', flash_size: '2MB', flash_freq: '80m' },
  flash_files: { '0x0': 'bootloader/bootloader.bin', '0x10000': 'lamp.bin', '0x8000': 'partition_table/partition-table.bin' },
  bootloader: { offset: '0x0', file: 'bootloader/bootloader.bin', encrypted: 'false' },
  app: { offset: '0x10000', file: 'lamp.bin', encrypted: 'false' },
  extra_esptool_args: { after: 'hard_reset', before: 'default_reset', stub: true, chip: 'esp32s3' },
};
const file = (path: string, data: Uint8Array | string) => {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
  return { name: path.split('/').at(-1)!, webkitRelativePath: path, size: bytes.length, arrayBuffer: async () => bytes.slice().buffer as ArrayBuffer };
};
const [LOADER, APP] = [image(0x3000), image(0x9000, 'lamp')];
const build = (folder = 'build', list: unknown = LIST) => [
  file(`${folder}/CMakeCache.txt`, 'x'),
  file(`${folder}/bootloader/bootloader.bin`, LOADER),
  file(`${folder}/flasher_args.json`, JSON.stringify(list)),
  file(`${folder}/lamp.bin`, APP),
  file(`${folder}/partition_table/partition-table.bin`, TABLE),
];
const around = (): Around => ({ free: async () => undefined, pace: 0.1 });
const loading = () => {
  const l = new Loading(around());
  l.setTarget({ id: 'espressif/esp32-s3-devkitc-1', name: 'S3', chip: 'ESP32-S3', speaks: true }, 'file');
  return l;
};

describe('the folder that ESP-IDF builds', () => {
  it.each([['build', 'build'], ['the project around it', 'lamp/build']])('goes onto the board, from %s', async (_, folder) => {
    const l = loading();
    const board = new PlayedEsp({ chip: 'ESP32-S3' });
    l.setPlace({ key: 'COM4', name: 'COM4', usb: undefined, cable: () => board });
    await l.pickBuild(build(folder));
    expect(l.trouble?.text.en).toBeUndefined();
    expect(l.picked?.names).toEqual(['bootloader/bootloader.bin', 'lamp.bin', 'partition_table/partition-table.bin']);
    expect(l.picked?.says.map((s) => s.en)).toContain('called lamp 1');
    expect(await l.write(), l.trouble?.text.en).toBe(true);
    for (const [at, data] of [[0, LOADER], [0x8000, TABLE], [0x10000, APP]] as const) expect(board.flash.subarray(at, at + data.length)).toEqual(data);
  });

  it('says what is missing and keeps nothing of it', async () => {
    const said = async (files: ReturnType<typeof build>) => {
      const l = loading();
      await l.pickBuild(files);
      expect(l.picked).toBeUndefined();
      return `${l.trouble?.text.en} ${l.trouble?.todo?.en ?? ''}`;
    };
    expect(await said([file('src/main.c', 'int x;')])).toMatch(/no "flasher_args\.json" in this folder.*Choose the folder build/s);
    expect(await said(build().filter((f) => f.name !== 'lamp.bin'))).toContain('missing in the folder: lamp.bin');
    expect(await said(build('build', { ...LIST, app: { ...LIST.app, encrypted: 'true' } }))).toContain('idf.py flash');
  });

  it('does not take a list that leads out of the folder or has no sense', () => {
    for (const files of [{ '0x0': '../secret.bin' }, { '0x0': 'C:/x.bin' }, { here: 'a.bin' }, { '0x0': 5 }, {}, [], null, Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`0x${i}000`, `${i}.bin`]))]) expect(() => readList(JSON.stringify({ flash_files: files }))).toThrow(/flasher_args\.json/);
    for (const text of ['', 'null', '[]', '{']) expect(() => readList(text)).toThrow(/flasher_args\.json/);
    expect(readList(JSON.stringify(LIST))).toHaveLength(3);
  });

  it('refuses a build for another chip', async () => {
    const l = loading();
    l.setPlace({ key: 'COM4', name: 'COM4', usb: undefined, cable: () => new PlayedEsp({ chip: 'ESP32-S3' }) });
    await l.pickBuild([...build().filter((f) => f.name !== 'lamp.bin'), file('build/lamp.bin', image(0x9000, 'lamp', 5))]);
    expect(await l.write()).toBe(false);
    expect(l.trouble?.kind).toBe('chip');
  });
});

describe('a program for ESP-IDF on the desk', () => {
  const ids = ['espressif/esp32-c3-devkitm-1', 'arduino/uno-r3'];
  const items = new Map(ids.map((id) => [id, JSON.parse(readFileSync(resolve(import.meta.dirname, '../../../boards', id, 'board.json'), 'utf8')) as Item]));
  const desk = (...placed: Partial<Placed>[]) => deskBoards({ format: 1, name: '', wires: [], items: placed.map((p, i) => ({ uid: `b${i}`, item: ids[0]!, at: [0, 0], rot: 0, ...p })) }, items);

  it('has a folder of its own', () => {
    const app = 'void app_main(void) {}\n';
    const list = desk({ code: app }, { code: app, name: 'Lamba' }, { code: '', files: [{ name: 'main/a.c', text: app }] }, { code: 'void setup() {}\nvoid loop() {}\n' }, { item: ids[1]!, code: app });
    expect(list.map((b) => b.idf)).toEqual(['esp32-c3-devkitm-1', 'Lamba', 'esp32-c3-devkitm-1-2', undefined, undefined]);
  });
  it('tells the chip as the tools want it', () => {
    expect(ESP_CHIPS.filter((c) => c.name !== 'ESP8266').map((c) => targetOf(c.name))).toEqual(expect.arrayContaining(['esp32', 'esp32s2', 'esp32s3', 'esp32c3', 'esp32c6', 'esp32h2']));
  });
});
