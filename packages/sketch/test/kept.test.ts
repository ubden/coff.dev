import type { Item } from '@coff/catalog';
import { Bench, readProject, writeProject, type CardFile, type Project } from '@coff/project';
import { describe, expect, it } from 'vitest';
import { build as desk, load } from '../../project/test/desk.ts';
import type { Ds3231 } from '../src/devices/tools-clock.ts';
import { keepStored, storedIn } from '../src/devices/store-files.ts';
import { emptyIn, fillIn, keepsWhat, savedBy } from '../src/devices/store-kept.ts';
import { build, Rig, type Language } from '../src/index.ts';

const UNO = 'arduino/uno-r3';
const ESP = 'espressif/esp32-devkitc-v4';
const PICO = 'raspberry-pi/pico';
const once = (head: string, body: string): string => `${head}\nvoid setup() {\nSerial.begin(115200);\n${body}\n}\nvoid loop() {}`;
const NOON = Date.UTC(2027, 0, 2, 12) / 1000;

/** A desk that is opened, runs for a while and is closed again, with everything that lasts going through the text of the project. */
class Days {
  project: Project;
  private readonly items: Map<string, Item>;
  constructor(parts: Parameters<typeof desk>[0], wires: string[], keeps: string[] = ['u']) {
    const made = desk(parts, wires);
    this.items = made.items;
    this.project = { ...made.project, items: made.project.items.map((p) => (keeps.includes(p.uid) ? { ...p, keeps: true } : p)) };
  }
  day(source: string, language?: Language, { clock = NOON, seconds = 0.5, then }: { clock?: number; seconds?: number; then?: (rig: Rig) => void } = {}): string {
    this.project = readProject(writeProject(this.project));
    const bench = new Bench(this.project, this.items);
    const rig = new Rig(bench, undefined, () => clock + bench.time);
    const { program, problem } = build(source, load(this.project.items.find((p) => p.uid === 'u')!.item), language);
    if (problem) throw new Error(`${problem.line}: ${problem.text.en}`);
    rig.load('u', program);
    rig.run(seconds);
    const [board] = rig.controllers;
    if (board!.problem) throw new Error(`${board!.problem.line}: ${board!.problem.text.en}`);
    then?.(rig);
    this.project = {
      ...this.project,
      items: this.project.items.map((p) => {
        const saved = p.keeps && savedBy(rig, p.uid);
        if (!saved) return p;
        const { kept: _, stored: _old, ...rest } = p;
        return { ...rest, ...(saved.kept && { kept: saved.kept }), ...(saved.stored && { stored: saved.stored }) };
      }),
    };
    return board!.text;
  }
  kept(uid = 'u'): CardFile[] | undefined {
    return this.project.items.find((p) => p.uid === uid)!.kept;
  }
}

describe('what a program saves', () => {
  it('stays in the EEPROM of an Uno', () => {
    const d = new Days({ u: UNO }, []);
    const COUNT = once('#include <EEPROM.h>', 'byte n = EEPROM.read(3); if (n == 255) n = 0; EEPROM.write(3, n + 1); Serial.print(n + 1);');
    expect([d.day(COUNT), d.day(COUNT), d.day(COUNT)]).toEqual(['1', '2', '3']);
    expect(d.kept()!.map((f) => f.name)).toEqual(['eeprom/atmega328p']);
  });

  it('goes without the switch', () => {
    const d = new Days({ u: UNO }, [], []);
    const COUNT = once('#include <EEPROM.h>', 'byte n = EEPROM.read(3); EEPROM.write(3, 7); Serial.print(n);');
    expect([d.day(COUNT), d.day(COUNT), d.kept()]).toEqual(['255', '255', undefined]);
  });

  it('stays in the values and the files of an ESP32, so that people can read it', () => {
    const d = new Days({ u: ESP }, []);
    const SAVE = once(
      '#include <Preferences.h>\n#include <LittleFS.h>\nPreferences p;',
      'p.begin("game"); Serial.print(p.getInt("best", 0)); Serial.print(p.getString("who", "nobody")); p.putInt("best", 42); p.putString("who", "Zoë"); p.end();\nSerial.print(LittleFS.begin(false)); LittleFS.begin(true); File f = LittleFS.open("/log/day.txt", "a", true); f.print("çay "); f.close(); f = LittleFS.open("/log/day.txt"); Serial.print(f.size()); f.close();',
    );
    expect(d.day(SAVE)).toBe('0nobody05');
    expect(d.kept()!.map((f) => f.name)).toEqual(['values.json', 'littlefs/log/day.txt']);
    expect(d.kept()![1]!.text).toBe('çay ');
    expect(JSON.parse(d.kept()![0]!.text!).game.best.value).toBe(42);
    expect(d.day(SAVE)).toBe('42Zoë110');
    // A program that does not look at them leaves them there.
    d.day('void setup() {}\nvoid loop() {}');
    expect(d.day(SAVE)).toBe('42Zoë115');
  });

  it('stays in the files of MicroPython, without those of the project', () => {
    const d = new Days({ u: PICO }, []);
    d.project = { ...d.project, items: d.project.items.map((p) => ({ ...p, files: [{ name: 'lib/tones.py', text: 'A = 440' }] })) };
    const LOG = "import os\ntry:\n  os.mkdir('data')\nexcept OSError:\n  pass\nwith open('data/log.csv', 'a') as f:\n  f.write('1,2\\n')\nprint(len(open('data/log.csv').read()))";
    expect([d.day(LOG, 'python'), d.day(LOG, 'python')].map((s) => s.split('\n')[0]!.trim())).toEqual(['4', '8']);
    expect(d.kept()!.map((f) => f.name)).toEqual(['python/data/log.csv']);
  });

  it('stays in memory chips', () => {
    const d = new Days({ u: UNO, m: 'microchip/24lc256', f: 'adafruit/fram-i2c-breakout' }, ['u:5V m:VCC', 'u:GND1 m:VSS', 'u:GND1 m:A0', 'u:GND1 m:A1', 'u:GND1 m:A2', 'u:SDA m:SDA', 'u:SCL m:SCL'], ['m', 'f']);
    d.day(once('', ''), undefined, {
      then: (rig) => {
        storedIn(rig.wiring.part('m')!)!.cells![20000] = 42;
        storedIn(rig.wiring.part('f')!)!.cells![5] = 43;
      },
    });
    // Only the pieces that hold something are in the project.
    expect([d.kept('m')!.map((f) => f.name), d.kept('f')!.map((f) => f.name)]).toEqual([['memory/004000'], ['memory/000000']]);
    d.day(once('', ''), undefined, { then: (rig) => expect([storedIn(rig.wiring.part('m')!)!.cells![20000], storedIn(rig.wiring.part('m')!)!.cells![0], storedIn(rig.wiring.part('f')!)!.cells![5]]).toEqual([42, 255, 43]) });
  });

  it.each([
    ['generic/ds3231-zs-042', 'RTC_DS3231'],
    ['generic/tiny-rtc-ds1307', 'RTC_DS1307'],
    ['generic/pcf8563-module', 'RTC_PCF8563'],
  ])('lets the clock %s go on while the project is closed', (id, kind) => {
    const pins = load(id).pins;
    const at = (...names: string[]) => pins.find((p) => names.includes(p.id))!.id;
    const d = new Days({ u: UNO, c: id }, [`u:5V c:${at('VCC', 'VIN')}`, `u:GND1 c:${at('GND')}`, `u:SDA c:${at('SDA')}`, `u:SCL c:${at('SCL')}`], ['c']);
    const LOST = { RTC_DS3231: 'lostPower()', RTC_DS1307: '!isrunning()', RTC_PCF8563: 'lostPower()' }[kind]!.replace(/(\w+\(\))/, 'rtc.$1').replace('rtc.!', '!rtc.');
    const TIME = once(`#include <RTClib.h>\n${kind} rtc;`, `rtc.begin(); bool lost = ${LOST}; if (lost) rtc.adjust(DateTime(2030, 5, 1, 10, 0, 0)); DateTime t = rtc.now(); Serial.print(lost); Serial.print(" "); Serial.print(t.day()); Serial.print(" "); Serial.print(t.hour()); Serial.print(":"); Serial.print(t.minute());`);
    expect(d.day(TIME)).toBe('1 1 10:0');
    // A day and two hours later.
    expect(d.day(TIME, undefined, { clock: NOON + 26 * 3600 })).toBe('0 2 12:0');
  });

  it('stays on a memory card', () => {
    const d = new Days({ u: UNO, s: 'generic/microsd-module' }, ['u:5V s:VCC', 'u:GND1 s:GND', 'u:D13 s:SCK', 'u:D11 s:MOSI', 'u:D12 s:MISO', 'u:D10 s:CS'], ['s']);
    const LOG = once('#include <SPI.h>\n#include <SD.h>\nFile f;', 'SD.begin(10); f = SD.open("log.txt", FILE_WRITE); f.print("day "); f.close(); f = SD.open("log.txt"); Serial.print(f.size()); f.close();');
    expect([d.day(LOG), d.day(LOG), d.day(LOG)]).toEqual(['4', '8', '12']);
    expect(d.project.items[1]!.stored).toEqual([{ name: 'log.txt', text: 'day day day ' }]);
  });

  it('stays in the board and on the card in its slot', () => {
    const d = new Days({ u: 'olimex/esp32-evb' }, []);
    const both = once('#include "SD_MMC.h"\n#include <Preferences.h>\nPreferences p;', 'SD_MMC.begin(); File f = SD_MMC.open("/log.txt", FILE_APPEND); f.print("day "); f.close(); f = SD_MMC.open("/log.txt"); p.begin("own"); p.putInt("n", p.getInt("n") + 1); Serial.printf("%d %d", (int)f.size(), p.getInt("n")); f.close();');
    expect([d.day(both), d.day(both), d.day(both)]).toEqual(['4 1', '8 2', '12 3']);
    const { kept, stored } = d.project.items[0]!;
    expect(stored).toEqual([{ name: 'log.txt', text: 'day day day ' }]);
    expect(kept!.map((f) => f.name)).toEqual(['values.json']);
    d.day(both, undefined, {
      then: (rig) => {
        const saved = savedBy(rig, 'u')!;
        emptyIn(rig, 'u');
        expect(savedBy(rig, 'u')).toEqual({ stored: [], over: 0 });
        fillIn(rig, 'u', saved);
        expect(savedBy(rig, 'u')).toEqual(saved);
      },
    });
    // Without the switch the card is as the person left it.
    const off = new Days({ u: 'olimex/esp32-evb' }, [], []);
    expect([off.day(both), off.day(both)]).toEqual(['4 1', '4 1']);
  });

  it('can be thrown away', () => {
    const d = new Days({ u: UNO, c: 'generic/ds3231-zs-042' }, ['u:5V c:VCC', 'u:GND1 c:GND', 'u:SDA c:SDA', 'u:SCL c:SCL'], ['u', 'c']);
    d.day(once('#include <EEPROM.h>\n#include <RTClib.h>\nRTC_DS3231 rtc;', 'EEPROM.write(0, 1); rtc.begin(); rtc.adjust(DateTime(2030, 5, 1, 10, 0, 0));'), undefined, {
      then: (rig) => {
        expect([savedBy(rig, 'u')!.kept!.length, savedBy(rig, 'c')!.kept!.length]).toEqual([1, 1]);
        emptyIn(rig, 'u');
        emptyIn(rig, 'c');
      },
    });
    expect(d.kept()).toBeUndefined();
    expect(d.day(once('#include <EEPROM.h>\n#include <RTClib.h>\nRTC_DS3231 rtc;', 'rtc.begin(); Serial.print(EEPROM.read(0)); Serial.print(rtc.lostPower());'))).toBe('2551');
  });

  it('comes back when somebody thinks better of it', () => {
    const d = new Days({ u: UNO, c: 'generic/ds3231-zs-042', s: 'generic/microsd-module' }, ['u:5V c:VCC', 'u:GND1 c:GND', 'u:SDA c:SDA', 'u:SCL c:SCL', 'u:5V s:VCC', 'u:GND1 s:GND', 'u:D13 s:SCK', 'u:D11 s:MOSI', 'u:D12 s:MISO', 'u:D10 s:CS'], ['u', 'c', 's']);
    d.day(once('#include <EEPROM.h>\n#include <RTClib.h>\n#include <SD.h>\nRTC_DS3231 rtc;', 'if (EEPROM.read(0) == 255) EEPROM.write(0, 7); rtc.begin(); if (rtc.lostPower()) rtc.adjust(DateTime(2030, 5, 1, 10, 0, 0)); SD.begin(10); if (!SD.exists("a.txt")) { File f = SD.open("a.txt", FILE_WRITE); f.print("mine"); f.close(); }'), undefined, {
      then: (rig) => {
        for (const uid of ['u', 'c', 's']) {
          const saved = savedBy(rig, uid)!;
          const { kept, stored } = saved;
          const lot = (stored ?? kept)!;
          expect(lot).toHaveLength(1);
          emptyIn(rig, uid);
          // A clock begins to count anew at once.
          expect(savedBy(rig, uid)![stored ? 'stored' : 'kept'] ?? []).not.toEqual(lot);
          fillIn(rig, uid, saved);
          expect(savedBy(rig, uid)![stored ? 'stored' : 'kept']).toEqual(lot);
        }
      },
    });
  });

  it('counts only where the switch is on', () => {
    const d = new Days({ u: UNO, m: 'microchip/24lc256' }, ['u:5V m:VCC', 'u:GND1 m:VSS'], []);
    d.project = { ...d.project, items: d.project.items.map((p) => (p.uid === 'm' ? { ...p, kept: [{ name: 'memory/000000', text: 'A' }] } : p)) };
    d.day(once('', ''), undefined, { then: (rig) => expect(storedIn(rig.wiring.part('m')!)!.cells![0]).toBe(255) });
  });

  it('says how much does not fit', () => {
    const d = new Days({ u: PICO }, []);
    let over = 0;
    d.day("for i in range(5):\n  with open('f%d' % i, 'w') as f:\n    f.write('x' * 100000)", 'python', { seconds: 20, then: (rig) => (over = savedBy(rig, 'u')!.over) });
    expect([over, d.kept()!.length]).toEqual([1, 4]);
  });

  it('goes on with everything after the power was off, also with what the project has no room for', () => {
    const made = desk({ u: PICO }, []);
    const project = { ...made.project, items: made.project.items.map((p) => ({ ...p, keeps: true as const })) };
    const rig = (now: Project) => {
      const all = new Rig(new Bench(now, made.items), undefined, () => NOON);
      return { all, run: (source: string, seconds: number) => (all.load('u', build(source, load(PICO), 'python').program), all.run(seconds), all.controllers[0]!.text) };
    };
    const one = rig(project);
    one.run("for i in range(5):\n  with open('f%d' % i, 'w') as f:\n    f.write('x' * 100000)", 20);
    const saved = savedBy(one.all, 'u')!;
    expect(saved.over).toBe(1);
    const two = rig({ ...project, items: project.items.map((p) => ({ ...p, kept: saved.kept! })) });
    keepStored(one.all, two.all);
    expect(two.run("import os\nprint(len([n for n in os.listdir() if n[0] == 'f']))", 1)).toMatch(/^5\s/);
  });

  it('comes from a file that somebody else wrote, and harms nothing when that is broken', () => {
    const d = new Days({ u: ESP, c: 'generic/ds3231-zs-042' }, ['u:5V c:VCC', 'u:GND1 c:GND', 'u:GPIO21 c:SDA', 'u:GPIO22 c:SCL'], ['u', 'c']);
    const kept: CardFile[] = [
      { name: 'values.json', text: '{"a": 3, "b": {"c": {"type": "I32", "text": "x", "value": "9"}, "d": {"type": "U8", "text": "5", "value": 5}}, "__proto__": {"e": 1}}' },
      { name: 'eeprom/other', text: 'abc' },
      { name: 'flash/zz', text: 'abc' },
    ];
    d.project = { ...d.project, items: d.project.items.map((p) => (p.uid === 'u' ? { ...p, kept } : { ...p, kept: [{ name: 'clock.json', text: '{"seconds": "no", "memory": 3}' }, { name: 'memory/ffffff', text: 'x' }, { name: 'memory/nix', text: 'x' }] })) };
    expect(d.day(once('#include <Preferences.h>\nPreferences p;', 'p.begin("b"); Serial.print(p.getInt("c", -1)); Serial.print(p.getUChar("d", 0));'))).toBe('-15');
  });
});

describe('the switch', () => {
  it('stands where something lasts', () => {
    expect([UNO, 'generic/microsd-module', 'microchip/24lc256', 'generic/ds3231-zs-042', 'generic/led-5mm', 'generic/w25q64-module', 'raspberry-pi/4-model-b'].map((id) => keepsWhat(load(id)))).toEqual(['board', 'card', 'memory', 'clock', undefined, 'memory', 'board']);
  });
  it('is not a thing of the day before', () => {
    const d = new Days({ u: UNO, c: 'generic/ds3231-zs-042' }, [], ['c']);
    d.day(once('', ''), undefined, { then: (rig) => expect((rig.wiring.part('c') as unknown as Ds3231).save?.()).toBeUndefined() });
  });
});
