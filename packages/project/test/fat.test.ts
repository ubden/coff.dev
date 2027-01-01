import { describe, expect, it } from 'vitest';
import { readImage, writeImage, type Loose } from '../src/index.ts';

const text = (s: string) => new TextEncoder().encode(s);
const bytes = (n: number, seed = 1) => Uint8Array.from({ length: n }, (_, i) => (i * 31 + seed * 7 + (i >> 8)) & 255);
const FILES: Loose[] = [
  { name: 'DATA.CSV', data: text('a,b\r\n1,2\r\n') },
  { name: 'temperature log.csv', data: text('long name') },
  { name: 'temperature low.csv', data: text('same beginning') },
  { name: 'Ödev ışığı.txt', data: text('çğş') },
  { name: 'empty.txt', data: new Uint8Array(0) },
  { name: 'pictures/holiday/sea.bmp', data: bytes(100_000) },
  { name: 'pictures/a.bin', data: bytes(512, 3) },
  { name: 'pictures/b.bin', data: bytes(513, 4) },
];
const sorted = (files: readonly Loose[]) => [...files].sort((a, b) => (a.name < b.name ? -1 : 1));

describe('the image of a card', () => {
  it.each(['FAT16', 'FAT32'] as const)('is written as %s and read again', async (kind) => {
    const image = writeImage(FILES, kind, new Date(2027, 0, 2, 3, 4, 6));
    expect(image.length).toBe((kind === 'FAT16' ? 8 : 64) * 1024 * 1024);
    const back = await readImage(new Blob([image]));
    expect(back.kind).toBe(kind);
    expect(back.over).toBe(0);
    expect(sorted(back.files)).toEqual(sorted(FILES));
  });

  it('has the bytes that the format asks for', () => {
    const image = writeImage([{ name: 'A.TXT', data: text('hi') }, { name: 'b long name.txt', data: text('yo') }], 'FAT16', new Date(2027, 0, 2, 3, 4, 6));
    const view = new DataView(image.buffer);
    expect([...image.slice(0, 3)]).toEqual([0xeb, 0x3c, 0x90]);
    expect([view.getUint16(11, true), view.getUint8(13), view.getUint16(14, true), view.getUint8(16), view.getUint16(17, true), view.getUint16(19, true), view.getUint8(21), view.getUint16(510, true)]).toEqual([512, 1, 1, 2, 512, 16384, 0xf8, 0xaa55]);
    const table = view.getUint16(22, true);
    // 16,384 sectors less the first ones leave 16,223 blocks, two bytes each.
    expect(table).toBe(64);
    // Both copies of the list of blocks are alike: one block for each file.
    for (const copy of [0, 1]) expect([0, 1, 2, 3, 4].map((n) => view.getUint16((1 + copy * table) * 512 + n * 2, true))).toEqual([0xfff8, 0xffff, 0xffff, 0xffff, 0]);
    const top = (1 + 2 * table) * 512;
    const name = (i: number) => String.fromCharCode(...image.slice(top + i * 32, top + i * 32 + 11));
    expect(name(0)).toBe('COFFCARD   ');
    expect(name(1)).toBe('A       TXT');
    expect(view.getUint16(top + 32 + 26, true)).toBe(2);
    expect(view.getUint32(top + 32 + 28, true)).toBe(2);
    // 2 January 2027, 3:04:06.
    expect([view.getUint16(top + 32 + 22, true), view.getUint16(top + 32 + 24, true)]).toEqual([(3 << 11) | (4 << 5) | 3, (47 << 9) | (1 << 5) | 2]);
    // The long name stands before the short one, its last part first.
    expect([image[top + 64], image[top + 64 + 11], image[top + 96], image[top + 96 + 11]]).toEqual([0x42, 0x0f, 1, 0x0f]);
    expect(name(4)).toBe('BLONGN~1TXT');
  });

  it('gives short names that a program with short names only can open', async () => {
    const names = ['log.txt', 'temper~1.csv', 'temperature.csv', 'Two words.txt', 'web/index.html', 'web/style.css'];
    const image = writeImage(names.map((name) => ({ name, data: text(name) })), 'FAT16');
    const short: string[] = [];
    const top = (1 + 2 * new DataView(image.buffer).getUint16(22, true)) * 512;
    for (let at = top; image[at]; at += 32) if (image[at + 11] !== 0x0f) short.push(String.fromCharCode(...image.slice(at, at + 11)));
    expect(short).toEqual(['COFFCARD   ', 'LOG     TXT', 'TEMPER~1CSV', 'TEMPER~2CSV', 'TWOWOR~1TXT', 'WEB        ']);
    // The long names keep their small letters.
    expect((await readImage(new Blob([image]))).files.map((f) => f.name)).toEqual(names);
  });

  it('is found behind a list of partitions, in FAT12 and with names in small letters', async () => {
    const inside = writeImage([{ name: 'A.TXT', data: text('hi') }], 'FAT16');
    // Windows marks `a.txt` in small letters with two bits.
    inside[(1 + 2 * new DataView(inside.buffer).getUint16(22, true)) * 512 + 32 + 12] = 0x18;
    const card = new Uint8Array(2048 * 512 + inside.length);
    card.set(inside, 2048 * 512);
    const view = new DataView(card.buffer);
    card[446 + 4] = 6;
    view.setUint32(446 + 8, 2048, true);
    view.setUint16(510, 0xaa55, true);
    expect((await readImage(new Blob([card]))).files).toEqual([{ name: 'a.txt', data: text('hi') }]);

    // A floppy disk of 720 KB, by hand: one file of three blocks at 2, 3 and 5.
    const floppy = new Uint8Array(1440 * 512);
    const f = new DataView(floppy.buffer);
    for (const [at, v] of [[11, 512], [14, 1], [17, 112], [19, 1440], [22, 3], [510, 0xaa55]] as const) f.setUint16(at, v, true);
    floppy[13] = 2;
    floppy[16] = 2;
    floppy.set([0xf9, 0xff, 0xff, 0x03, 0x50, 0x00, 0xff, 0xff, 0xff], 512);
    const root = 7 * 512;
    floppy.set(text('THREE   BIN'), root);
    f.setUint16(root + 26, 2, true);
    f.setUint32(root + 28, 3000, true);
    const data = root + 112 * 32;
    const whole = bytes(3000);
    floppy.set(whole.subarray(0, 1024), data);
    floppy.set(whole.subarray(1024, 2048), data + 1024);
    floppy.set(whole.subarray(2048), data + 3 * 1024);
    expect(await readImage(new Blob([floppy]))).toMatchObject({ kind: 'FAT12', files: [{ name: 'THREE.BIN', data: whole }] });
  });

  it('is refused when it is none, and a loop does not hold it up', async () => {
    await expect(readImage(new Blob([new Uint8Array(100)]))).rejects.toThrow('structure');
    await expect(readImage(new Blob([new Uint8Array(4096)]))).rejects.toThrow('structure');
    await expect(readImage(new Blob([writeImage(FILES).slice(0, 100_000)]))).rejects.toThrow('structure');
    const loop = writeImage([{ name: 'a/b.txt', data: text('x') }], 'FAT16');
    const view = new DataView(loop.buffer);
    // The folder goes on in itself, for ever.
    view.setUint16(512 + 4, 2, true);
    expect((await readImage(new Blob([loop]))).files.length).toBeLessThanOrEqual(1000);
    // A folder full of folders, and each of them is that same folder: read eight deep that would be 100 million million files.
    const deep = writeImage(Array.from({ length: 60 }, (_, i) => ({ name: `d/f${i}/x.txt`, data: text('x') })), 'FAT16');
    const d = new DataView(deep.buffer);
    const first = (1 + 2 * d.getUint16(22, true) + 32) * 512;
    for (let at = first; deep[at]; at += 32) if (deep[at + 11] === 0x10) d.setUint16(at + 26, 2, true);
    expect((await readImage(new Blob([deep]))).files).toEqual([]);
    const greedy = writeImage([{ name: 'A.TXT', data: text('x') }], 'FAT16');
    const top = (1 + 2 * new DataView(greedy.buffer).getUint16(22, true)) * 512;
    new DataView(greedy.buffer).setUint32(top + 32 + 28, 0xffffffff, true);
    expect(await readImage(new Blob([greedy]))).toMatchObject({ files: [], over: 1 });
    expect(() => writeImage([{ name: 'a', data: new Uint8Array(9_000_000) }], 'FAT16', new Date(), 8 * 1024 * 1024)).toThrow('too big');
  });
});
