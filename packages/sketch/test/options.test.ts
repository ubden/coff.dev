import type { Item } from '@coff/catalog';
import type { Options, ProgramFile } from '@coff/project';
import { Bench } from '@coff/project';
import { readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { build as desk, load as itemOf } from '../../project/test/desk.ts';
import { build, choose, chosen, optionsOf, readPartitions, Rig } from '../src/index.ts';

const MB = 1024 * 1024;
/** Runs a program on a board with these options. */
function run(board: string, source: string, options?: Options, { files, seconds = 0.5 }: { files?: ProgramFile[]; seconds?: number } = {}) {
  const { project, items } = desk({ u: board }, []);
  const built = build(source, items.get(board)!, 'arduino', { options, files });
  if (built.problem) throw new Error(built.problem.text.en);
  const rig = new Rig(new Bench(project, items), new Map([['u', built.program]]));
  rig.run(seconds);
  const one = rig.controllers[0]!;
  if (one.problem) throw new Error(one.problem.text.en);
  return { text: one.text.trimEnd(), notes: [...one.notes.values()].map((n) => n.text.en).join('\n') };
}
const says = (...lines: string[]) => `void setup() { Serial.begin(115200); ${lines.join(' ')} } void loop() {}`;
const print = (...what: string[]) => says(...what.map((w) => `Serial.println(${w});`));

const boards = new URL('../../../boards/', import.meta.url);
const everyBoard = (): Item[] => readdirSync(boards).flatMap((brand) => (brand.includes('.') ? [] : readdirSync(new URL(`${brand}/`, boards)).map((name) => itemOf(`${brand}/${name}`))));

const DEVKIT = 'espressif/esp32-devkitc-v4';
const S3 = 'espressif/esp32-s3-devkitc-1';

describe('what can be set', () => {
  const ids = (board: string) => optionsOf(itemOf(board)).map((o) => o.id).join(' ');
  it('is what the core of each board offers and what makes a difference here', () => {
    expect(ids(DEVKIT)).toBe('cpu flash partitions psram core');
    expect(ids(S3)).toBe('cpu flash partitions psram cdc core');
    expect(ids('seeed/xiao-esp32c3')).toBe('cpu flash partitions cdc');
    expect(ids('nodemcu/devkit-v1')).toBe('cpu files');
    expect(ids('raspberry-pi/pico')).toBe('cpu files');
    expect(ids('generic/blue-pill-f103c8')).toBe('usb rtlib');
    expect(ids('stmicroelectronics/nucleo-f103rb')).toBe('rtlib');
    expect(ids('pjrc/teensy-4-1')).toBe('cpu');
    // The core of these has no options for the program, only for how it is uploaded.
    for (const board of ['arduino/uno-r3', 'arduino/uno-r4-wifi', 'arduino/nano-33-ble']) expect(ids(board)).toBe('');
    expect(optionsOf(itemOf(DEVKIT), 'python')).toEqual([]);
  });

  it('keeps only what is not as usual', () => {
    const cpu = optionsOf(itemOf(DEVKIT))[0]!;
    expect(chosen(cpu, undefined)).toBe('240');
    expect(chosen(cpu, { cpu: '80' })).toBe('80');
    expect(chosen(cpu, { cpu: 'fast' })).toBe('240');
    expect(choose(cpu, { flash: '2' }, '80')).toEqual({ flash: '2', cpu: '80' });
    expect(choose(cpu, { cpu: '80' }, '240')).toBeUndefined();
  });

  it('says every option in both languages', () => {
    for (const board of [DEVKIT, S3, 'nodemcu/devkit-v1', 'raspberry-pi/pico-2', 'generic/blue-pill-f103c8'])
      for (const o of optionsOf(itemOf(board))) {
        expect(o.choices.map((c) => c.value)).toContain(o.usual);
        for (const t of [o.label, o.hint, ...o.choices.map((c) => c.label)]) expect(t.tr && t.en).toBeTruthy();
      }
  });
});

describe('the speed of the processor', () => {
  const COUNT = says('unsigned long t = micros(); volatile long n = 0; for (long i = 0; i < 20000; i++) n += i; t = micros() - t;', 'Serial.println(getCpuFrequencyMhz()); Serial.println(F_CPU); Serial.println(t);');
  it('changes what the program says and how fast it calculates', () => {
    const [usual, slow] = [undefined, { cpu: '80' }].map((o) => run(DEVKIT, COUNT, o).text.split(/\r?\n/).map(Number)) as [number[], number[]];
    expect(usual.slice(0, 2)).toEqual([240, 240_000_000]);
    expect(slow.slice(0, 2)).toEqual([80, 80_000_000]);
    expect(slow[2]! / usual[2]!).toBeCloseTo(3, 1);
  });
  it('can be changed by the program too, but only to what the chip knows', () => {
    const { text, notes } = run(DEVKIT, print('setCpuFrequencyMhz(80)', 'getCpuFrequencyMhz()', 'setCpuFrequencyMhz(100)', 'getCpuFrequencyMhz()'));
    expect(text.split(/\r?\n/)).toEqual(['1', '80', '0', '80']);
    expect(notes).toContain('cannot run at 100 MHz');
  });
  it('leaves the radio off below 80 MHz', () => {
    const { text, notes } = run(DEVKIT, `#include <WiFi.h>\n${says('WiFi.begin("Home", "12345678"); delay(4000); Serial.println(WiFi.status() == WL_CONNECTED);')}`, { cpu: '40' }, { seconds: 5 });
    expect(text).toBe('0');
    expect(notes).toContain('at least 80 MHz');
  });
  it('is the clock of a Pico', () => {
    expect(run('raspberry-pi/pico', `#include <hardware/clocks.h>\n${print('F_CPU', 'clock_get_hz(clk_sys)')}`, { cpu: '125' }).text.split(/\r?\n/)).toEqual(['125000000', '125000000']);
  });
  it('is asked in the same way on an ESP8266', () => {
    expect(run('nodemcu/devkit-v1', print('ESP.getCpuFreqMHz()', 'F_CPU'), { cpu: '160' }).text.split(/\r?\n/)).toEqual(['160', '160000000']);
  });
});

describe('the flash and its parts', () => {
  const ROOM = `#include <LittleFS.h>\n${says('Serial.println(LittleFS.begin(true)); Serial.println(LittleFS.totalBytes()); Serial.println(ESP.getFlashChipSize()); Serial.println(ESP.getFreeSketchSpace());')}`;
  const lines = (options?: Options, files?: ProgramFile[]) => run(DEVKIT, ROOM, options, files ? { files } : {});
  it('is as it was when nothing is set', () => expect(lines().text.split(/\r?\n/)).toEqual(['1', String(0x160000), String(4 * MB), String(0x140000)]));
  it('gives the files what the table says', () => {
    expect(lines({ partitions: 'no_ota' }).text.split(/\r?\n/).slice(0, 2)).toEqual(['1', String(0x1e0000)]);
    expect(lines({ partitions: 'huge_app' }).text.split(/\r?\n/)).toEqual(['1', String(0xe0000), String(4 * MB), '0']);
  });
  it('has the size of SPIFFS that its library tells', () => {
    const spiffs = `#include <SPIFFS.h>\n${says('SPIFFS.begin(true); Serial.println(SPIFFS.totalBytes());')}`;
    expect(run(DEVKIT, spiffs).text).toBe('1318001');
  });
  it('says so when the table has no room for files', () => {
    const { text, notes } = lines({ partitions: 'no_fs' });
    expect(text.split(/\r?\n/).slice(0, 2)).toEqual(['0', '0']);
    expect(notes).toContain('no area for files');
  });
  it('does not start with more flash than there is, or with a table that is too large', () => {
    expect(() => lines({ flash: '16' })).toThrow('has 4 MB');
    expect(() => lines({ partitions: 'default_8MB' })).toThrow('needs 8 MB');
    expect(() => lines({ partitions: 'default', flash: '2' })).toThrow('set to 2 MB');
    expect(run(S3, ROOM, { flash: '16', partitions: 'default_16MB' }).text.split(/\r?\n/).slice(0, 3)).toEqual(['1', String(0x360000), String(16 * MB)]);
  });
  it('begins with the table that the core gives this board', () => {
    const area = (board: string, options?: Options) => run(board, ROOM, options).text.split(/\r?\n/).slice(0, 3);
    expect(area('seeed/xiao-esp32s3')).toEqual(['1', String(0x180000), String(8 * MB)]);
    expect(area('unexpected-maker/feathers3')).toEqual(['1', String(0x360000), String(16 * MB)]);
    expect(area('ai-thinker/esp32-cam')).toEqual(['1', String(0xe0000), String(4 * MB)]);
    // The flash is as large as it is, whatever is set.
    expect(area(S3)).toEqual(['1', String(0x160000), String(16 * MB)]);
    // These come with an area for FAT, and LittleFS finds no place of its own.
    for (const board of ['arduino/nano-esp32', 'adafruit/feather-esp32-s3', 'wemos/s3']) {
      expect([board, ...area(board)].slice(0, 3)).toEqual([board, '0', '0']);
      expect(run(board, ROOM).notes).toContain('no area for files');
      expect(area(board, { partitions: 'huge_app' })[0]).toBe('1');
    }
  });
  it('has a table for every board that fits into its flash', () => {
    for (const { id, chip = '' } of everyBoard()) {
      if (!/^ESP32/.test(chip)) continue;
      const [flash, table] = ['flash', 'partitions'].map((o) => optionsOf(itemOf(id)).find((x) => x.id === o)!);
      if (!table) continue;
      expect([id, table.choices.some((c) => c.value === table.usual), flash!.choices.some((c) => c.value === flash!.usual)]).toEqual([id, true, true]);
      expect(run(id, print('1')).text, id).toMatch(/^1?$/);
    }
  });
  it('takes an own table', () => {
    const text = '# Name, Type, SubType, Offset, Size\nnvs, data, nvs, 0x9000, 0x5000,\notadata, data, ota, 0xe000, 0x2000,\napp0, app, ota_0, 0x10000, 1M,\nspiffs, data, spiffs, , 2M,\n';
    expect(lines({ partitions: 'huge_app' }, [{ name: 'partitions.csv', text }]).text.split(/\r?\n/).slice(0, 2)).toEqual(['1', String(2 * MB)]);
    // Without an area called spiffs the library finds nothing, as long as it does not get the name.
    const other = [{ name: 'partitions.csv', text: text.replace('spiffs, data', 'box, data') }];
    expect(lines(undefined, other).text.startsWith('0')).toBe(true);
    expect(run(DEVKIT, ROOM.replace('begin(true)', 'begin(true, "/littlefs", 10, "box")'), undefined, { files: other }).text.startsWith('1')).toBe(true);
  });
  it('keeps no values without a part for them', () => {
    const table = 'app0, app, factory, 0x10000, 1M,';
    const { text, notes } = run(DEVKIT, `#include <Preferences.h>\nPreferences p;\n${says('Serial.println(p.begin("game"));')}`, undefined, { files: [{ name: 'partitions.csv', text: table }] });
    expect(text).toBe('0');
    expect(notes).toContain('no nvs area');
  });
  it('splits the flash of a Pico and of an ESP8266', () => {
    const files = `#include <LittleFS.h>\n${says('Serial.println(LittleFS.begin()); FSInfo i; LittleFS.info(i); Serial.println((long)i.totalBytes);')}`;
    expect(run('raspberry-pi/pico', files, { files: '256' })).toEqual({ text: `1\n${256 * 1024}`, notes: '' });
    expect(run('raspberry-pi/pico', files, { files: '0' }).notes).toContain('No room is kept for files');
    expect(run('raspberry-pi/pico', files).notes).toContain('Flash Size');
    expect(run('nodemcu/devkit-v1', files, { files: '1024' }).text).toBe('1\n1024000');
    expect(run('nodemcu/devkit-v1', files).text).toBe('1\n2072576');
  });
});

describe('partitions.csv', () => {
  const wrong = (text: string, flash = 4 * MB) => {
    try {
      readPartitions(text, flash);
    } catch (e) {
      return (e as { message: string }).message;
    }
    return '';
  };
  const APP = 'app0, app, factory, 0x10000, 1M,\n';
  it('reads names, kinds, places and sizes as the tool of Espressif does', () => {
    expect(readPartitions(`\n# one\nnvs,data,nvs,,20K\n${APP}files, 1, 0x82, , 0x1000, encrypted`, 4 * MB)).toEqual([
      { name: 'nvs', type: 'data', sub: 'nvs', at: 0x9000, size: 0x5000 },
      { name: 'app0', type: 'app', sub: 'factory', at: 0x10000, size: MB },
      { name: 'files', type: 'data', sub: 'spiffs', at: 0x110000, size: 0x1000 },
    ]);
  });
  it('says which line is wrong and why', () => {
    expect(wrong('app0, app, factory')).toContain('partitions.csv:1:1 This line needs five things');
    expect(wrong(`${APP}a-name-with-17-ab, data, nvs, , 4K,`)).toContain('partitions.csv:2:1 A name has 1 to 15 letters');
    expect(wrong(`${APP}app0, data, nvs, , 4K,`)).toContain('there twice');
    expect(wrong(`${APP}x, music, nvs, , 4K,`)).toContain('no type "music"');
    expect(wrong(`${APP}x, data, songs, , 4K,`)).toContain('no subtype "songs"');
    expect(wrong(`${APP}x, data, nvs, , much,`)).toContain('"much" is no size');
    expect(wrong(`${APP}x, data, nvs, , 5000,`)).toContain('multiple of 4 KB');
    expect(wrong(`${APP}x, app, test, 0x111000, 4K,`)).toContain('steps of 0x10000');
    expect(wrong(`${APP}x, data, nvs, 0x8000, 4K,`)).toContain('first 36 KB');
    expect(wrong(`${APP}x, data, nvs, 0x20000, 4K,`)).toContain('use the same place');
    expect(wrong(`${APP}x, data, spiffs, , 4M,`)).toContain('does not fit');
    expect(wrong('nvs, data, nvs, , 20K,')).toContain('always uploads to 0x10000');
    expect(wrong('app0, app, ota_0, 0x10000, 1M,')).toContain('otadata');
  });
});

describe('the extra memory', () => {
  const ASK = says('Serial.println(psramFound()); Serial.println(ESP.getPsramSize()); byte* a = (byte*)ps_malloc(1000000); Serial.println(a != NULL); Serial.println(ESP.getPsramSize() - ESP.getFreePsram() > 999999); free(a); Serial.println(ESP.getPsramSize() - ESP.getFreePsram());');
  const list = (board: string, options?: Options) => run(board, ASK, options).text.split(/\r?\n/);
  it('is off until it is switched on', () => {
    expect(list(S3)).toEqual(['0', '0', '0', '0', '0']);
    expect(run(S3, ASK).notes).toContain('switched off');
  });
  it('is found when the board has one', () => {
    const [found, size, got, taken, back] = list(S3, { psram: 'opi' });
    expect([found, got, taken, back]).toEqual(['1', '1', '1', '0']);
    expect(Number(size) / MB).toBeCloseTo(8, 1);
    expect(list('wemos/d32-pro', { psram: 'on' })[0]).toBe('1');
  });
  it('is not found with the wrong kind, or on a board without it', () => {
    expect(list(S3, { psram: 'qspi' })[0]).toBe('0');
    expect(run(DEVKIT, ASK, { psram: 'on' }).notes).toContain('did not find');
    expect(run(DEVKIT, '#ifdef BOARD_HAS_PSRAM\nint n = 1;\n#else\nint n = 0;\n#endif\n' + print('n'), { psram: 'on' }).text).toBe('1');
  });
  it('is on from the start where the core of the board switches it on', () => {
    for (const board of ['ai-thinker/esp32-cam', 'arduino/nano-esp32', 'adafruit/feather-esp32-s3', 'unexpected-maker/tinys3', 'wemos/s3', 'wemos/s3-mini', 'deneyap/deneyap-kart-1a']) expect([board, list(board)[0]]).toEqual([board, '1']);
    // Nobody can choose where the core offers no choice.
    expect(optionsOf(itemOf('arduino/nano-esp32')).map((o) => o.id)).not.toContain('psram');
    expect(list('unexpected-maker/tinys3', { psram: 'off' })[0]).toBe('0');
  });
  it('helps malloc with what is too large for the memory inside', () => {
    const big = print('malloc(500000) != NULL');
    expect([run(S3, big).text, run(S3, big, { psram: 'opi' }).text]).toEqual(['0', '1']);
  });
});

describe('the line to the computer', () => {
  const TALK = 'void setup() { Serial.begin(115200); Serial0.begin(115200); Serial.println("usb"); Serial0.println("pins"); } void loop() {}';
  it('goes to the USB port of the chip or to the pins', () => {
    // A board with two sockets: the program is heard at the one that it talks to.
    expect(run(S3, TALK, { cdc: 'on' }).text).toBe('usb');
    expect(() => run(S3, TALK)).toThrow('Serial0');
    const alone = run('seeed/xiao-esp32c3', says('Serial.println("hello");'), { cdc: 'off' });
    expect(alone.text).toBe('');
    expect(alone.notes).toContain('pins TX and RX');
    expect(run('seeed/xiao-esp32c3', says('Serial.println("hello");')).text).toBe('hello');
  });
  it('is heard on Serial0 where the socket leads to a USB chip', () => {
    const { text, notes } = run('heltec/wifi-lora-32-v3', TALK, { cdc: 'on' });
    expect(text).toBe('pins');
    expect(notes).toContain('Write Serial0');
  });
});

describe('the other choices', () => {
  it('puts loop() on the other core', () => {
    expect(run(DEVKIT, print('xPortGetCoreID()')).text).toBe('1');
    expect(run(DEVKIT, print('xPortGetCoreID()'), { core: '0' }).text).toBe('0');
  });
  it('prints numbers with a point only with the larger library on an STM32', () => {
    const line = says('Serial.printf("t=%.1f.", 21.5f);');
    expect(run('generic/blue-pill-f103c8', line)).toMatchObject({ text: 't=.', notes: expect.stringContaining('Newlib Nano') });
    expect(run('generic/blue-pill-f103c8', line, { rtlib: 'nanofp' })).toEqual({ text: 't=21.5.', notes: '' });
  });
  it('frees the pins of Serial when it goes over USB on an STM32', () => {
    const line = says('Serial.println("hi");');
    expect(run('generic/blue-pill-f103c8', line, { usb: 'cdc' }).text).toBe('hi');
  });
});
