import type { Item } from '@coff/catalog';
import { describe, expect, it } from 'vitest';
import { Bench, type CardFile, type Project } from '@coff/project';
import { load } from '../../project/test/desk.ts';
import type { Memory24lc256 } from '../src/devices/store-eeprom.ts';
import { flashOf, keepStored, storedIn, type Files } from '../src/devices/store-files.ts';
import { build, Rig } from '../src/index.ts';
import { Trial } from './show.ts';

const UNO = 'arduino/uno-r3';
const ESP = 'espressif/esp32-devkitc-v4';
const PICO = 'raspberry-pi/pico';
const NODE = 'nodemcu/devkit-v1';
const CARD = 'generic/microsd-module';
const MEMORY = 'microchip/24lc256';
const MCP = 'microchip/mcp23017';
const PCF = 'texas-instruments/pcf8574n';
const BUTTON = 'generic/push-button-6mm';
const LED = 'generic/led-5mm';
const ohms = (value: number): [string, { ohms: number }] => ['generic/resistor', { ohms: value }];
/** A program that only has a `setup`. */
const once = (head: string, body: string): string => `${head}\nvoid setup() {\nSerial.begin(115200);\n${body}\n}\nvoid loop() {}`;

/** Pulls the wire of the supply out, or puts it back. Everything else stays as it is. */
function power(t: Trial, on: boolean, full: Project): void {
  const Table = t.rig.bench.constructor as typeof Bench;
  t.rig.move(new Table({ ...full, wires: on ? full.wires : full.wires.filter((w) => !w.from.includes('5V')) }, t.rig.bench.items, new Map(), t.rig.bench));
}
const upload = (t: Trial, source: string, board = UNO): void => {
  const built = build(source, load(board) as Item);
  if (built.problem) throw new Error(built.problem.text.en);
  t.rig.load('u', built.program);
};

describe('SD.h', () => {
  const wires = ['u:5V s:VCC', 'u:GND1 s:GND', 'u:D13 s:SCK', 'u:D11 s:MOSI', 'u:D12 s:MISO', 'u:D10 s:CS'];
  const HEAD = '#include <SPI.h>\n#include <SD.h>\nFile f;';
  const card = (body: string, on = wires): Trial => new Trial({ u: UNO, s: CARD }, on, once(HEAD, body));
  const filesOf = (t: Trial): Files => storedIn(t.rig.wiring.device('s')!)!.files!;
  const textOf = (files: Files, path: string): string => new TextDecoder().decode(files.read(path));
  const DHT = ['u:5V d:VDD', 'u:GND2 d:GND', 'u:D2 d:DATA'];
  const LOGGER = `
#include <SPI.h>
#include <SD.h>
#include <DHT.h>
const int chipSelect = 10;
DHT dht(2, DHT22);
void setup() {
  Serial.begin(9600);
  dht.begin();
  if (!SD.begin(chipSelect)) { Serial.println("Card failed, or not present"); while (1); }
  if (!SD.exists("datalog.csv")) {
    File head = SD.open("datalog.csv", FILE_WRITE);
    head.println("time,temperature,humidity");
    head.close();
  }
}
void loop() {
  delay(2000);
  File dataFile = SD.open("datalog.csv", FILE_WRITE);
  if (dataFile) {
    dataFile.print(millis() / 1000); dataFile.print(','); dataFile.print(dht.readTemperature(), 1); dataFile.print(','); dataFile.println(dht.readHumidity(), 1);
    dataFile.close();
    Serial.println("saved");
  } else Serial.println("error opening datalog.csv");
}`;

  it('writes down what a DHT22 measures, with the first line only once', () => {
    const t = new Trial({ u: UNO, s: CARD, d: 'aosong/dht22' }, [...wires, ...DHT], LOGGER).sense('d', { celsius: 23.4, humidity: 45.6 }).run(4.9);
    expect(textOf(filesOf(t), '/datalog.csv')).toBe('time,temperature,humidity\r\n2,23.4,45.6\r\n4,23.4,45.6\r\n');
    t.board.reset();
    t.sense('d', { celsius: 25 }).run(2.9);
    expect(textOf(filesOf(t), '/datalog.csv')).toBe('time,temperature,humidity\r\n2,23.4,45.6\r\n4,23.4,45.6\r\n2,25.0,45.6\r\n');
    expect(filesOf(t).list()).toEqual([{ path: '/datalog.csv', size: 66 }]);
    expect(t.notes).toEqual([]);
  });

  it('keeps the files while the power is off and for a new program', () => {
    const t = card('SD.begin(10); f = SD.open("a.txt", FILE_WRITE); f.print("kept"); f.close();').run(0.5);
    const { project } = t.rig.bench;
    power(t, false, project);
    expect(t.run(0.5).rig.wiring.device('s')).toBeUndefined();
    power(t, true, project);
    upload(t, once(HEAD, 'SD.begin(10); f = SD.open("A.TXT"); while (f.available()) Serial.write(f.read());'));
    expect(t.run(0.5).text).toBe('kept');
  });

  it('lists folders the way of the tutorials', () => {
    const t = new Trial({ u: UNO, s: CARD }, wires, `
#include <SPI.h>
#include <SD.h>
File root;
void printDirectory(File dir, int numTabs) {
  while (true) {
    File entry = dir.openNextFile();
    if (!entry) break;
    for (uint8_t i = 0; i < numTabs; i++) Serial.print('\\t');
    Serial.print(entry.name());
    if (entry.isDirectory()) { Serial.println("/"); printDirectory(entry, numTabs + 1); }
    else { Serial.print("\\t\\t"); Serial.println(entry.size(), DEC); }
    entry.close();
  }
}
void setup() {
  Serial.begin(9600);
  SD.begin(10);
  SD.mkdir("logs/2026");
  File f = SD.open("logs/2026/a.txt", FILE_WRITE); f.print("12345"); f.close();
  f = SD.open("b.txt", FILE_WRITE); f.close();
  root = SD.open("/"); printDirectory(root, 0);
  root.rewindDirectory(); Serial.println(root.openNextFile().name());
  Serial.print(SD.rmdir("logs")); Serial.print(SD.rmdir("logs/2026")); Serial.print(SD.remove("logs/2026/a.txt")); Serial.print(SD.rmdir("logs/2026")); Serial.println(SD.exists("logs/2026"));
}
void loop() {}`).run(1);
    expect(t.text.split('\n')).toEqual(['LOGS/', '\t2026/', '\t\tA.TXT\t\t5', 'B.TXT\t\t0', 'LOGS', '00110']);
  });

  it('prints like Serial and reads in every way', () => {
    const lines = 'S.println("text"); S.println(String("a String")); S.println(PI, 4); S.println(-42); S.println(255, HEX); S.println(5, BIN); S.println(\'c\'); S.print(1.5); S.write(\'x\'); S.println();';
    const t = card(`SD.begin(10); f = SD.open("a.txt", FILE_WRITE); ${lines.replaceAll('S.', 'f.')} f.close(); f = SD.open("a.txt"); while (f.available()) Serial.write(f.read()); f.close(); Serial.println("--"); ${lines.replaceAll('S.', 'Serial.')}`).run(1);
    const [stored, printed] = `${t.text}\n`.split('--\n');
    expect(stored).toBe(printed);
    const read = card(`
      SD.begin(10); f = SD.open("n.txt", FILE_WRITE); f.println("12;3.5"); f.println("second"); f.print("end"); f.close();
      f = SD.open("n.txt"); Serial.println(f.size()); Serial.println(f.parseInt()); Serial.println(f.parseFloat()); Serial.println(f.peek()); f.readStringUntil('\\n');
      Serial.println(f.readStringUntil('\\r')); f.seek(8); char part[10]; int n = f.readBytes(part, 6); part[n] = 0; Serial.println(part); Serial.println(f.position());
      f.seek(f.size() - 3); unsigned long since = millis(); Serial.println(f.readString()); Serial.println((millis() - since) / 1000); Serial.println(f.read()); f.close(); Serial.println(f ? "open" : "closed");`).run(3);
    // At the end of a file readString of the small boards waits a second for more.
    expect(read.text.split('\n')).toEqual(['19', '12', '3.50', '13', 'second', 'second', '14', 'end', '1', '-1', 'closed']);
  });

  it('knows only short names on the small boards, and says so', () => {
    const t = card('SD.begin(10); f = SD.open("temperature.csv", FILE_WRITE); Serial.println(f ? "open" : "not open");');
    expect(t.run(0.5).text).toBe('not open');
    expect(t.notes[0]).toContain('"temperature.csv" is too long for the SD library');
    filesOf(t).write('/My long name.text', new Uint8Array(3));
    upload(t, once(HEAD, 'SD.begin(10); f = SD.open("/"); Serial.println(f.openNextFile().name()); Serial.println(SD.open("MYLONG~1.TEX").size());'));
    expect(t.run(0.5).text).toBe('MYLONG~1.TEX\n3');
  });

  it('loses what nobody closed, and says so after the reset', () => {
    const t = card('SD.begin(10); f = SD.open("a.txt", FILE_WRITE); f.println("lost"); Serial.println(f.size());').run(0.5);
    expect(filesOf(t).list()).toEqual([{ path: '/a.txt', size: 0 }]);
    expect(t.notes).toEqual([]);
    t.board.reset();
    t.run(0.5);
    expect(t.notes).toEqual(['/a.txt was not closed before the program started again, so what was written last is lost. Write close(); or flush(); after writing.']);
    const saved = card('SD.begin(10); f = SD.open("a.txt", FILE_WRITE); f.print("safe"); f.flush(); f.print("lost");').run(0.5);
    expect(filesOf(saved).list()).toEqual([{ path: '/a.txt', size: 4 }]);
  });

  it('explains why there is no card', () => {
    const body = 'if (!SD.begin(10)) Serial.println("initialization failed!");';
    const failed = (on: string[]): string[] => {
      const t = card(body, on).run(0.5);
      expect(t.text).toBe('initialization failed!');
      return t.notes;
    };
    expect(failed(wires.slice(1))).toEqual(['microSD card module does not answer because it has no power. Look at its wires to plus and GND.']);
    expect(failed([...wires.slice(0, 5), 'u:D4 s:CS'])).toEqual(['microSD card module does not answer: its CS is connected to D4, but the program uses pin D10.']);
    expect(failed(wires.filter((w) => !w.includes('MISO')))).toEqual(['The SD card does not answer: its MISO belongs to pin 12.']);
    expect(failed([])).toEqual(['No SD card was found. The card module belongs to these pins: CS 10, SCK 13, MOSI 11, MISO 12.']);
    const none = card('f = SD.open("a.txt", FILE_WRITE); f.println("x");').run(0.5);
    expect(none.notes[0]).toBe('The program cannot reach any files because SD.begin(CS pin); is missing.');
    const closed = card('SD.begin(10); f = SD.open("a.txt", FILE_WRITE); f.close(); f = SD.open("a.txt"); f.println("x");').run(0.5);
    expect(closed.notes).toEqual(['/a.txt was opened only for reading, so nothing is written. Open it with FILE_WRITE.']);
  });

  it('runs the program CardInfo', () => {
    const t = new Trial({ u: UNO, s: CARD }, [...wires.slice(0, 5), 'u:D4 s:CS'], once('#include <SPI.h>\n#include <SD.h>\nSd2Card card; SdVolume volume; SdFile root;', `
      SD.begin(4); SD.mkdir("logs"); File f = SD.open("logs/a.txt", FILE_WRITE); f.print("hello"); f.close();
      if (!card.init(SPI_HALF_SPEED, 4)) while (1);
      Serial.println(card.type() == SD_CARD_TYPE_SDHC); if (!volume.init(card)) while (1);
      Serial.println(volume.fatType(), DEC); uint32_t size = volume.blocksPerCluster(); size *= volume.clusterCount(); Serial.println(size / 2048);
      root.openRoot(volume); root.ls(LS_R | LS_DATE | LS_SIZE);`)).run(1);
    expect(t.text.split('\n')).toEqual(['1', '32', '7629', 'LOGS/         2000-01-01 01:00:00', '  A.TXT         2000-01-01 01:00:00 5']);
  });

  it('works on an ESP32 with functions that take any place for files', () => {
    const on = ['u:5V s:VCC', 'u:GND1 s:GND', 'u:GPIO18 s:SCK', 'u:GPIO23 s:MOSI', 'u:GPIO19 s:MISO', 'u:GPIO5 s:CS'];
    const source = `
#include "FS.h"
#include "SD.h"
#include "SPI.h"
void listDir(fs::FS &fs, const char * dirname, uint8_t levels) {
  File root = fs.open(dirname);
  if (!root || !root.isDirectory()) { Serial.println("Not a directory"); return; }
  File file = root.openNextFile();
  while (file) {
    if (file.isDirectory()) { Serial.print("  DIR : "); Serial.println(file.name()); if (levels) listDir(fs, file.path(), levels - 1); }
    else { Serial.print("  FILE: "); Serial.print(file.name()); Serial.print("  SIZE: "); Serial.println(file.size()); }
    file = root.openNextFile();
  }
}
void writeFile(fs::FS &fs, const char * path, const char * message) {
  File file = fs.open(path, FILE_WRITE);
  if (!file) { Serial.println("Failed to open file for writing"); return; }
  Serial.println(file.print(message) ? "File written" : "Write failed");
  file.close();
}
void appendFile(fs::FS &fs, const char * path, const char * message) { File file = fs.open(path, FILE_APPEND); file.print(message); }
void setup() {
  Serial.begin(115200);
  if (!SD.begin(5)) { Serial.println("Card Mount Failed"); return; }
  if (SD.cardType() == CARD_SDHC) Serial.println("SDHC");
  Serial.printf("SD Card Size: %lluMB\\n", SD.cardSize() / (1024 * 1024));
  SD.mkdir("/my folder");
  writeFile(SD, "/hello.txt", "gone"); writeFile(SD, "/hello.txt", "Hello "); appendFile(SD, "/hello.txt", "World!"); writeFile(SD, "/my folder/a long name.csv", "1;2");
  writeFile(SD, "hello.txt", "no");
  File file = SD.open("/HELLO.TXT"); Serial.println(file.readString());
  Serial.println(SD.rename("/hello.txt", "/bye.txt")); listDir(SD, "/", 1);
}
void loop() {}`;
    const t = new Trial({ u: ESP, s: CARD }, on, source).run(1);
    // Nobody closed the file in appendFile, but the variable is gone, and that closes it.
    expect(t.text.split('\n')).toEqual(['SDHC', 'SD Card Size: 7629MB', 'File written', 'File written', 'File written', 'Failed to open file for writing', 'Hello World!', '1', '  DIR : my folder', '  FILE: a long name.csv  SIZE: 3', '  FILE: bye.txt  SIZE: 12']);
    expect(t.notes).toEqual(['On this board a path starts with "/": write "/hello.txt".']);
    const weak = new Trial({ u: ESP, s: CARD }, ['u:3V3 s:VCC', ...on.slice(1)], source).run(0.2);
    expect(weak.text).toBe('Card Mount Failed');
  });
});

describe('files in the flash of a board', () => {
  const CONFIG = `
#include <LittleFS.h>
String ssid = "none";
int level = 0;
void setup() {
  Serial.begin(115200);
  if (!LittleFS.begin(true)) { Serial.println("LittleFS Mount Failed"); return; }
  File f = LittleFS.open("/config.txt", "r");
  if (!f) Serial.println("no config");
  while (f.available()) {
    String line = f.readStringUntil('\\n');
    int eq = line.indexOf('=');
    if (line.startsWith("ssid")) ssid = line.substring(eq + 1);
    if (line.startsWith("level")) level = line.substring(eq + 1).toInt();
  }
  f.close();
  Serial.printf("%s %d, %u of %u\\n", ssid.c_str(), level, LittleFS.usedBytes(), LittleFS.totalBytes());
  f = LittleFS.open("/config.txt", FILE_WRITE);
  f.printf("ssid=%s\\nlevel=%d\\n", "home", level + 1);
  f.close();
}
void loop() {}`;

  it('keeps a config file on an ESP32', () => {
    const t = new Trial({ u: ESP }, [], CONFIG).run(0.5);
    expect(t.text.split('\n')).toEqual(['no config', 'none 0, 8192 of 1441792']);
    upload(t, CONFIG, ESP);
    expect(t.run(0.5).text).toBe('home 1, 12288 of 1441792');
    expect(storedIn(t.board)!.files!.list()).toEqual([{ path: '/config.txt', size: 18 }]);
    expect(t.notes).toEqual([]);
  });

  it('wants to be formatted the first time on an ESP32', () => {
    const t = new Trial({ u: ESP }, [], once('#include "SPIFFS.h"', 'if (!SPIFFS.begin()) Serial.println("An Error has occurred while mounting SPIFFS");')).run(0.2);
    expect(t.text).toBe('An Error has occurred while mounting SPIFFS');
    expect(t.notes).toEqual(['The area for files on the board is not ready yet. Write SPIFFS.begin(true); and it is prepared the first time.']);
  });

  it('knows no folders in SPIFFS and different letters for the same name', () => {
    const t = new Trial({ u: ESP }, [], once('#include <SPIFFS.h>', `
      SPIFFS.begin(true); Serial.println(SPIFFS.mkdir("/data")); File f = SPIFFS.open("/data/a.txt", "w"); f.print("12"); f.close();
      f = SPIFFS.open("/"); File g = f.openNextFile(); Serial.println(g.path()); Serial.println(g.name()); Serial.println(SPIFFS.open("/Data/a.txt") ? 1 : 0); Serial.println(SPIFFS.totalBytes());`)).run(0.2);
    expect(t.text.split('\n')).toEqual(['0', '/data/a.txt', 'a.txt', '0', '1318001']);
    expect(t.notes).toEqual(['SPIFFS knows no folders, "/" is only a letter in the name of a file. Use LittleFS for folders.', '"/Data/a.txt" was not found, but there is "/data/a.txt". Capital and small letters are different here.']);
  });

  it('has its own way through a folder on an ESP8266, and works on a Pico', () => {
    const node = new Trial({ u: NODE }, [], once('#include <FS.h>\n#include <LittleFS.h>', `
      Serial.println(); LittleFS.begin(); File f = LittleFS.open("/a.txt", "a"); f.print("hello"); f.close(); f = LittleFS.open("/b.txt", "w"); f.println(1.5, 3); f.close();
      Dir dir = LittleFS.openDir("/"); while (dir.next()) { Serial.print(dir.fileName()); File g = dir.openFile("r"); Serial.print(' '); Serial.println(g.size()); }
      FSInfo info; LittleFS.info(info); Serial.println(info.totalBytes);`)).run(0.5);
    expect(node.text.trim().split('\n')).toEqual(['a.txt 5', 'b.txt 7', '2072576']);
    const pico = new Trial({ u: PICO }, [], once('#include <LittleFS.h>', 'LittleFS.begin(); File f = LittleFS.open("/a.txt", "w"); f.print("hello"); f.close(); f = LittleFS.open("/a.txt", "r"); Serial.println(f.readString());')).run(0.5);
    expect(pico.text).toBe('hello');
    expect(pico.notes[0]).toContain('Tools > Flash Size');
  });

  it('names the other header on boards without such a library', () => {
    const header = (name: string, board: string) => build(once(`#include <${name}>`, ''), load(board) as Item).problem?.text.en;
    expect(header('LittleFS.h', UNO)).toBe('This board has no library "LittleFS.h". Write "EEPROM.h" instead.');
    expect(header('Preferences.h', PICO)).toBe('This board has no library "Preferences.h". Write "EEPROM.h" instead.');
    expect(header('SPIFFS.h', NODE)).toBe('This board has no library "SPIFFS.h". Write "FS.h" instead.');
  });

  it('goes along to a new desk after the power was off', () => {
    const t = new Trial({ u: ESP }, [], CONFIG).run(0.5);
    const next = new Rig(t.rig.bench);
    keepStored(t.rig, next);
    next.load('u', build(CONFIG, load(ESP) as Item).program!);
    next.run(0.5);
    expect(next.controllers[0]!.text).toContain('home 1');
    const wires = ['u:5V s:VCC', 'u:GND1 s:GND', 'u:D13 s:SCK', 'u:D11 s:MOSI', 'u:D12 s:MISO', 'u:D10 s:CS', 'u:5V m:VCC', 'u:GND1 m:VSS'];
    const old = new Trial({ u: UNO, s: CARD, m: MEMORY }, wires, once('#include <SD.h>', 'SD.begin(10); File f = SD.open("a.txt", FILE_WRITE); f.print("kept"); f.close();')).run(0.5);
    storedIn(old.rig.wiring.device('m')!)!.cells![7] = 42;
    const later = new Rig(old.rig.bench);
    keepStored(old.rig, later);
    expect(storedIn(later.wiring.device('s')!)!.files!.list()).toEqual([{ path: '/a.txt', size: 4 }]);
    expect(storedIn(later.wiring.device('m')!)!.cells![7]).toBe(42);
  });

  it('keeps the EEPROM of an Uno, the files of MicroPython and the picture on e-paper', () => {
    const after = (t: Trial, source: string, language: 'arduino' | 'python' = 'arduino'): Rig => {
      const next = new Rig(t.rig.bench);
      keepStored(t.rig, next);
      const board = t.rig.bench.project.items.find((i) => i.uid === 'u')!.item;
      next.load('u', build(source, load(board) as Item, language).program!);
      next.run(0.5);
      return next;
    };
    const uno = new Trial({ u: UNO }, [], once('#include <EEPROM.h>', 'EEPROM.write(3, 77);')).run(0.1);
    expect(after(uno, once('#include <EEPROM.h>', 'Serial.println(EEPROM.read(3));')).controllers[0]!.text).toContain('77');
    const pico = new Rig(new Trial({ u: PICO }, [], once('', '')).rig.bench);
    pico.load('u', build("f = open('a.txt', 'w')\nf.write('kept')\nf.close()", load(PICO) as Item, 'python').program!);
    pico.run(0.5);
    expect(after({ rig: pico } as Trial, "print(open('a.txt').read())", 'python').controllers[0]!.text).toContain('kept');
    const paper = new Trial({ u: UNO, d: 'waveshare/epaper-154-module' }, ['u:5V d:VCC', 'u:GND1 d:GND', 'u:D10 d:CS', 'u:D9 d:DC', 'u:D8 d:RST', 'u:D7 d:BUSY', 'u:D11 d:DIN', 'u:D13 d:CLK'], once('#include <GxEPD2_BW.h>\nGxEPD2_BW<GxEPD2_154_D67, 25> display(GxEPD2_154_D67(10, 9, 8, 7));', 'display.init(); display.setFullWindow(); display.firstPage(); do { display.fillScreen(GxEPD_WHITE); display.fillRect(20, 20, 60, 40, GxEPD_BLACK); } while (display.nextPage());')).run(3);
    const dots = (r: Rig): string => String(r.wiring.remains('d')!.pixels);
    const seen = dots(paper.rig);
    expect(new Set(seen.split(',')).size).toBeGreaterThan(1);
    expect(dots(after(paper, 'void setup() {} void loop() {}'))).toBe(seen);
    expect(dots(new Rig(paper.rig.bench))).not.toBe(seen);
  });
});

describe('Preferences', () => {
  const prefs = (body: string): Trial => new Trial({ u: ESP }, [], once('#include <Preferences.h>\nPreferences prefs;\nstruct Set { uint8_t hour; float limit; char name[6]; };', body));

  it('keeps a high score', () => {
    const t = prefs('prefs.begin("game", false); int best = prefs.getInt("best", 0); Serial.println(best); int score = best + 30; if (score > best) prefs.putInt("best", score); prefs.end();').run(0.2);
    expect(t.text).toBe('0');
    t.board.reset();
    expect(t.run(0.2).text).toMatch(/30$/);
    expect(storedIn(t.board)!.values).toEqual([{ name: 'game / best', value: '60' }]);
    expect(t.notes).toEqual([]);
  });

  it('stores long bytes again when only the last ones are new', () => {
    const t = prefs(`
      byte list[20]; for (int i = 0; i < 20; i++) list[i] = i;
      prefs.begin("long"); prefs.putBytes("list", list, 20);
      list[19] = 200; Serial.println(prefs.putBytes("list", list, 20));
      byte back[20]; prefs.getBytes("list", back, 20); Serial.println(back[19]);`).run(0.2);
    expect(t.text.split('\n')).toEqual(['20', '200']);
    expect(t.notes).toEqual([]);
  });

  it('knows every kind of value', () => {
    const t = prefs(`
      prefs.begin("all");
      Serial.println(prefs.putChar("a", -5)); Serial.println(prefs.putUShort("b", 65535)); Serial.println(prefs.putULong("c", 4000000000UL)); Serial.println(prefs.putBool("d", true)); Serial.println(prefs.putFloat("e", 21.75)); Serial.println(prefs.putDouble("f", 0.1)); Serial.println(prefs.putString("g", "Ada"));
      Set one = {7, 2.5, "xyz"}; Set two; Serial.println(prefs.putBytes("h", &one, sizeof(one)));
      Serial.println(prefs.getChar("a")); Serial.println(prefs.getUShort("b")); Serial.println(prefs.getULong("c")); Serial.println(prefs.getBool("d")); Serial.println(prefs.getFloat("e")); Serial.println(prefs.getDouble("f"), 3); Serial.println(prefs.getString("g"));
      prefs.getBytes("h", &two, sizeof(two)); Serial.println(two.hour + two.limit); Serial.println(two.name); Serial.println(prefs.getBytesLength("h"));
      Serial.println(prefs.getString("none", "nobody")); Serial.println(isnan(prefs.getFloat("none")));
      Serial.println(prefs.isKey("g")); prefs.remove("g"); Serial.println(prefs.isKey("g")); prefs.clear(); Serial.println(prefs.isKey("a"));`).run(0.2);
    expect(t.text.split('\n')).toEqual(['1', '2', '4', '1', '4', '8', '3', '16', '-5', '65535', '4000000000', '1', '21.75', '0.100', 'Ada', '9.50', 'xyz', '16', 'nobody', '1', '1', '0', '0']);
    expect(t.notes).toEqual([]);
  });

  it('explains what goes wrong', () => {
    const t = prefs('prefs.putInt("x", 1); prefs.begin("game"); prefs.putInt("x", 1); Serial.println(prefs.getUInt("x", 9)); prefs.putInt("a_very_long_name", 1); prefs.end(); prefs.begin("game", true); Serial.println(prefs.putInt("x", 2)); Serial.println(prefs.getInt("x"));').run(0.2);
    expect(t.text.split('\n')).toEqual(['9', '0', '1']);
    expect(t.notes).toEqual([
      'No value is read or stored, because preferences.begin("game"); is missing or end(); was called.',
      '"x" was stored as another type, so it cannot be read. Use the same type for writing and reading, such as putInt and getInt.',
      'The name "a_very_long_name" does not work. A name has 1 to 15 letters.',
      '"game" was opened only for reading, so "x" is not stored. Write begin("game", false);',
    ]);
  });
});

describe('memory chips', () => {
  const legs = ['u:5V m:VCC', 'u:GND1 m:VSS', 'u:A4 m:SDA', 'u:A5 m:SCL', 'm:A0 m:VSS', 'm:A1 m:VSS', 'm:A2 m:VSS', 'm:WP m:VSS'];
  const plain = (address: string, pause: string, body: string): string => `
#include <Wire.h>
void writeByte(unsigned int at, byte value) { Wire.beginTransmission(${address}); Wire.write((int)(at >> 8)); Wire.write((int)(at & 0xFF)); Wire.write(value); Serial.print(Wire.endTransmission()); ${pause} }
byte readByte(unsigned int at) {
  byte value = 0xFF;
  Wire.beginTransmission(${address}); Wire.write((int)(at >> 8)); Wire.write((int)(at & 0xFF)); Wire.endTransmission();
  Wire.requestFrom(${address}, 1); if (Wire.available()) value = Wire.read(); return value;
}
void setup() { Serial.begin(115200); Wire.begin(); ${body} }
void loop() {}`;
  const BYTES = 'writeByte(100, 42); writeByte(32767, 43); Serial.print(\' \'); Serial.print(readByte(100)); Serial.print(\' \'); Serial.println(readByte(32767));';

  it('stores bytes with plain Wire, at the address of its legs', () => {
    const t = new Trial({ u: UNO, m: MEMORY }, legs, plain('0x50', 'delay(5);', BYTES)).run(0.3);
    expect(t.text).toBe('00 42 43');
    expect(t.notes).toEqual([]);
    const other = new Trial({ u: UNO, m: MEMORY }, legs.map((w) => (w === 'm:A1 m:VSS' ? 'm:A1 m:VCC' : w)), plain('0x52', 'delay(5);', BYTES)).run(0.3);
    expect(other.text).toBe('00 42 43');
    t.board.reset();
    expect((t.run(0.01).rig.wiring.device('m') as Memory24lc256).cells[100]).toBe(42);
  });

  it('begins a page again at its end, and takes 5 ms to store it', () => {
    const t = new Trial({ u: UNO, m: MEMORY }, legs, plain('0x50', 'delay(5);', `
      Wire.beginTransmission(0x50); Wire.write(0); Wire.write(60); for (byte i = 1; i <= 8; i++) Wire.write(i); Wire.endTransmission();
      unsigned long since = micros(); do { Wire.beginTransmission(0x50); } while (Wire.endTransmission() != 0); Serial.println((micros() - since) / 1000);
      int places[] = {60, 63, 64, 0, 3, 4}; for (int at : places) { Serial.print(readByte(at)); Serial.print(' '); }
      Wire.beginTransmission(0x50); Wire.write(0x7F); Wire.write(0xFF); Wire.endTransmission(); Wire.requestFrom(0x50, 2); Wire.read(); Serial.print(Wire.read());`)).run(0.3);
    // The time is counted from the start of the message that writes, which itself takes about a millisecond.
    expect(t.text).toBe('4\n1 4 255 5 8 255 5');
  });

  it('does not answer while it stores, and stores nothing with WP at plus', () => {
    const fast = new Trial({ u: UNO, m: MEMORY }, legs, plain('0x50', '', BYTES)).run(0.3);
    expect(fast.text).toBe('02 255 255');
    const locked = new Trial({ u: UNO, m: MEMORY }, [...legs.slice(0, 7), 'm:WP m:VCC'], plain('0x50', 'delay(5);', BYTES)).run(0.3);
    expect(locked.text).toBe('00 255 255');
    expect(fast.notes).toEqual(['The memory chip does not answer while it stores what was written last. Wait after each write: delay(5);']);
    expect(locked.notes).toEqual(['The memory chip does not store what is written, because its leg WP is at VCC. Connect WP to GND to write.']);
  });

  it('goes with the library of SparkFun', () => {
    const t = new Trial({ u: UNO, m: MEMORY }, legs, `
#include <Wire.h>
#include "SparkFun_External_EEPROM.h"
ExternalEEPROM myMem;
struct Set { int a; float b; char name[8]; };
void setup() {
  Serial.begin(115200); Wire.begin();
  myMem.setMemoryType(256);
  if (myMem.begin() == false) { Serial.println("No memory detected. Freezing."); while (true); }
  Serial.println(myMem.length());
  myMem.write(0, 200); byte one = myMem.read(0); Serial.println(one);
  int v = -366; myMem.put(10, v); int w; myMem.get(10, w); Serial.println(w);
  float f = -7.35; myMem.put(20, f); float g; myMem.get(20, g); Serial.println(g);
  String s = "Hi, I am just a simple test string"; unsigned long next = myMem.putString(30, s); String back = ""; myMem.getString(30, back); Serial.println(back); Serial.println(next);
  Set a = {7, 1.5, "abc"}; myMem.put(100, a); Set b; myMem.get(100, b); Serial.print(b.a); Serial.print(b.b); Serial.println(b.name);
  uint8_t many[80]; for (int i = 0; i < 80; i++) many[i] = i; myMem.write(1000, many, 80); uint8_t got[80]; myMem.read(1000, got, 80); Serial.println(got[79]);
}
void loop() {}`).run(1);
    expect(t.text.split('\n')).toEqual(['32768', '200', '-366', '-7.35', 'Hi, I am just a simple test string', '65', '71.50abc', '79']);
    expect(t.notes).toEqual([]);
  });

  it('finds the memory next to the clock DS3231', () => {
    const wires = ['u:5V m:VCC', 'u:GND1 m:GND', 'u:A4 m:SDA', 'u:A5 m:SCL'];
    const t = new Trial({ u: UNO, m: 'generic/ds3231-zs-042' }, wires, plain('0x57', 'delay(10);', `
      for (byte at = 1; at < 127; at++) { Wire.beginTransmission(at); if (Wire.endTransmission() == 0) { Serial.print(at, HEX); Serial.print(' '); } } ${BYTES}`)).run(0.5);
    // It has 4096 places, so that the place 32767 is the last one again.
    expect(t.text).toBe('57 68 00 42 43');
    expect(storedIn(t.rig.wiring.device('m')!)!.cells![4095]).toBe(43);
  });
});

describe('MCP23017', () => {
  const wires = ['u:5V m:VDD', 'u:GND1 m:VSS', 'u:A4 m:SDA', 'u:A5 m:SCL', 'm:A0 m:VSS', 'm:A1 m:VSS', 'm:A2 m:VSS', 'm:RESET m:VDD'];
  const HEAD = '#include <Adafruit_MCP23X17.h>\nAdafruit_MCP23X17 mcp;';
  const START = 'if (!mcp.begin_I2C()) { Serial.println("Error."); while (1); }';

  it('drives sixteen lights', () => {
    const pins = Array.from({ length: 16 }, (_, i) => `GP${i < 8 ? 'A' : 'B'}${i % 8}`);
    const parts = Object.fromEntries(pins.flatMap((_, i) => [[`r${i}`, ohms(1000)], [`l${i}`, LED]]));
    const t = new Trial({ u: UNO, m: MCP, ...parts }, [...wires, ...pins.flatMap((pin, i) => [`m:${pin} r${i}:1`, `r${i}:2 l${i}:A`, `l${i}:K u:GND2`])], `
${HEAD}
void setup() { Serial.begin(115200); ${START} for (int i = 0; i < 16; i++) mcp.pinMode(i, OUTPUT); }
void loop() { for (int i = 0; i < 16; i++) { mcp.digitalWrite(i, HIGH); delay(100); mcp.digitalWrite(i, LOW); } }`).run(0.05);
    const lit = (): number[] => {
      t.rig.bench.look();
      t.rig.run(0.01);
      const solved = t.rig.bench.look();
      return pins.flatMap((_, i) => ((solved.light(`l${i}`, 'A') ?? 0) > 1e-3 ? [i] : []));
    };
    expect(lit()).toEqual([0]);
    t.run(0.31);
    expect(lit()).toEqual([3]);
    t.run(0.72);
    expect(lit()).toEqual([10]);
    expect(t.notes).toEqual([]);
  });

  it('calls the board when a button is pressed', () => {
    const t = new Trial({ u: UNO, m: MCP, b: BUTTON }, [...wires, 'm:GPA1 b:1', 'b:3 u:GND2', 'm:INTA u:D2'], `
${HEAD}
volatile bool pressed = false;
void onChange() { pressed = true; }
void setup() {
  Serial.begin(115200); ${START}
  mcp.setupInterrupts(true, false, LOW); mcp.pinMode(1, INPUT_PULLUP); mcp.setupInterruptPin(1, CHANGE);
  pinMode(2, INPUT); attachInterrupt(digitalPinToInterrupt(2), onChange, FALLING);
  Serial.print(mcp.digitalRead(1)); Serial.println(mcp.getLastInterruptPin());
}
void loop() {
  if (!pressed) return;
  pressed = false;
  Serial.print("pin "); Serial.print(mcp.getLastInterruptPin()); Serial.print(" is "); Serial.println((mcp.getCapturedInterrupt() >> 1) & 1);
}`).run(0.1);
    expect(t.text).toBe('1255');
    t.hold('b', { closed: [0] }).run(0.05).hold('b', { closed: [] }).run(0.05);
    expect(t.text.split('\n')).toEqual(['1255', 'pin 1 is 0', 'pin 1 is 1']);
    expect(t.notes).toEqual([]);
  });

  it('understands plain Wire in both orders of its registers', () => {
    const t = new Trial({ u: UNO, m: MCP, r: ohms(1000), l: LED }, [...wires, 'm:GPB0 r:1', 'r:2 l:A', 'l:K u:GND2', 'm:GPA0 m:VDD', 'm:GPA2 m:VDD'], once(`#include <Wire.h>
void put(byte at, byte value) { Wire.beginTransmission(0x20); Wire.write(at); Wire.write(value); Wire.endTransmission(); }
byte get(byte at) { Wire.beginTransmission(0x20); Wire.write(at); Wire.endTransmission(); Wire.requestFrom(0x20, 1); return Wire.read(); }`, `
      Wire.begin(); Serial.println(get(0x00)); put(0x0C, 0xFF); put(0x04, 0); put(0x02, 0x01); Serial.println(get(0x12), BIN); put(0x02, 0);
      put(0x01, 0x00); put(0x13, 0x01); Serial.println(get(0x15)); put(0x0A, 0x80); Serial.println(get(0x05)); Serial.println(get(0x10)); Serial.println(get(0x1A));
      Wire.beginTransmission(0x20); Wire.write(0x05); Wire.write(0x00); Wire.endTransmission(); Serial.println(get(0x0A));`)).run(0.1);
    expect(t.text.split('\n')).toEqual(['255', '11111110', '1', '128', '0', '1', '0']);
    expect(t.rig.bench.look().light('l', 'A')).toBeGreaterThan(1e-3);
  });

  it('wants the old names from the old library, and has a leg that switches it off', () => {
    const old = new Trial({ u: UNO, m: MCP }, wires, once('#include <Wire.h>\n#include "Adafruit_MCP23017.h"\nAdafruit_MCP23017 mcp;', 'mcp.begin(); mcp.pinMode(0, INPUT); mcp.pullUp(0, HIGH); Serial.print(mcp.digitalRead(0)); mcp.pinMode(1, INPUT_PULLUP); mcp.writeGPIOAB(0x8000); mcp.pinMode(15, OUTPUT); Serial.println(mcp.readGPIOAB() >> 15);')).run(0.1);
    expect(old.text).toBe('11');
    expect(old.notes).toEqual(['This old library does not know INPUT_PULLUP. Write mcp.pinMode(pin, INPUT); and mcp.pullUp(pin, HIGH);']);
    const held = new Trial({ u: UNO, m: MCP }, [...wires.slice(0, 7), 'm:RESET m:VSS'], once(HEAD, START)).run(0.1);
    expect(held.text).toBe('Error.');
    expect(held.notes).toEqual(['The MCP23017 does not answer because its leg RESET is at GND. Connect RESET to VDD.']);
    const turned = new Trial({ u: UNO, m: MCP }, ['u:A5 m:SDA', 'u:A4 m:SCL', ...wires.filter((w) => !/SDA|SCL/.test(w))], once(HEAD, START)).run(0.1);
    expect(turned.notes[0]).toContain('is connected the wrong way round');
  });
});

describe('PCF8574', () => {
  const legs = ['p:A0 p:GND', 'p:A1 p:GND', 'p:A2 p:GND'];
  const wires = ['u:5V p:VCC', 'u:GND1 p:GND', 'u:A4 p:SDA', 'u:A5 p:SCL', ...legs];

  it('blinks with plain Wire: bright with a 0, dim with a 1', () => {
    const t = new Trial({ u: UNO, p: PCF, r: ohms(330), l: LED, s: ohms(330), k: LED }, [...wires, 'p:VCC r:1', 'r:2 l:A', 'l:K p:P0', 'p:P1 s:1', 's:2 k:A', 'k:K p:GND'], `
#include <Wire.h>
void setup() { Wire.begin(); }
void loop() { Wire.beginTransmission(0x20); Wire.write(0xFE); Wire.endTransmission(); delay(500); Wire.beginTransmission(0x20); Wire.write(0xFF); Wire.endTransmission(); delay(500); }`).run(0.1);
    const milliamps = (uid: string): number => {
      t.rig.bench.look();
      t.rig.run(0.05);
      return (t.rig.bench.look().light(uid, 'A') ?? 0) * 1000;
    };
    expect(milliamps('l')).toBeGreaterThan(5);
    // A light from the pin to ground only gets the current of the weak plus, about a tenth of a milliampere.
    const weak = milliamps('k');
    expect(weak).toBeGreaterThan(0.03);
    expect(weak).toBeLessThan(0.3);
    t.run(0.5);
    expect(milliamps('l')).toBeLessThan(0.05);
  });

  it('goes with the library of Rob Tillaart', () => {
    const t = new Trial({ u: UNO, p: PCF }, [...wires, 'p:P3 p:GND'], once('#include "PCF8574.h"\nPCF8574 pcf(0x20);', `
      Wire.begin(); if (!pcf.begin()) Serial.println("could not initialize...");
      Serial.println(pcf.read8(), BIN); pcf.write(0, LOW); Serial.println(pcf.valueOut(), BIN); pcf.toggle(0); Serial.println(pcf.read(0)); Serial.println(pcf.readButton(3)); pcf.write8(1); pcf.rotateRight(); Serial.println(pcf.valueOut()); Serial.println(pcf.isConnected());`)).run(0.1);
    expect(t.text.split('\n')).toEqual(['11110111', '11111110', '1', '0', '128', '1']);
    const silent = new Trial({ u: UNO, p: PCF }, wires, once('#include "PCF8574.h"\nPCF8574 pcf(0x20);', 'pcf.begin();')).run(0.1);
    expect(silent.notes).toEqual(['I2C does not work because Wire.begin(); is missing.']);
  });

  it('takes the lines by their address, as the library of Adafruit wants them', () => {
    const t = new Trial({ u: UNO, p: PCF }, [...wires, 'p:P3 p:GND'], once('#include <Adafruit_PCF8574.h>\nAdafruit_PCF8574 pcf;', `
      if (!pcf.begin(0x20, &Wire)) Serial.println("Error."); pcf.pinMode(3, INPUT_PULLUP); pcf.pinMode(4, INPUT_PULLUP); Serial.print(pcf.digitalRead(3)); Serial.print(pcf.digitalRead(4));`)).run(0.1);
    expect(t.text).toBe('01');
  });

  it('goes with the library of Renzo Mischianti, and calls the board', () => {
    const t = new Trial({ u: ESP, p: PCF, b: BUTTON }, ['u:3V3 p:VCC', 'u:GND1 p:GND', 'u:GPIO21 p:SDA', 'u:GPIO22 p:SCL', ...legs, 'p:P0 b:1', 'b:3 p:GND', 'p:INT u:GPIO4'], `
#include "Arduino.h"
#include "PCF8574.h"
PCF8574 pcf8574(0x20);
volatile bool changed = false;
void IRAM_ATTR keyChanged() { changed = true; }
void setup() {
  Serial.begin(115200); pinMode(4, INPUT_PULLUP); attachInterrupt(digitalPinToInterrupt(4), keyChanged, FALLING);
  pcf8574.pinMode(P0, INPUT); pcf8574.pinMode(P1, OUTPUT);
  Serial.println(pcf8574.begin() ? "OK" : "KO");
}
void loop() {
  if (!changed) return;
  changed = false;
  PCF8574::DigitalInput all = pcf8574.digitalReadAll(); Serial.print(all.p0); Serial.println(all.p7);
}`).run(0.2);
    expect(t.text).toBe('OK');
    t.hold('b', { closed: [0] }).run(0.05).hold('b', { closed: [] }).run(0.05);
    expect(t.text.split('\n')).toEqual(['OK', '01', '11']);
    expect(t.notes).toEqual([]);
  });
});

it('sets nothing up twice for two boards on one desk', () => {
  const t = new Trial({ u: ESP }, [], once('#include <LittleFS.h>', 'LittleFS.begin(true);')).run(0.1);
  expect(flashOf(t.board)).toBe(flashOf({ net: t.rig.net, uid: 'u' }));
  expect(flashOf({ net: t.rig.net, uid: 'other' }).disk).toBeUndefined();
});

describe('folders of a new file', () => {
  const body = 'LittleFS.begin(HOW); File f = LittleFS.open("/log/2026/a.txt", "w"); Serial.print(f ? "made " : "no "); f.print("x"); f.close(); Serial.print(LittleFS.exists("/log/2026")); LittleFS.remove("/log/2026/a.txt"); Serial.print(LittleFS.exists("/log"));';
  const run = (board: string, how: string): string => new Trial({ u: board }, [], once('#include <LittleFS.h>', body.replace('HOW', how))).run(0.5).text;
  it('the ESP8266 and the Pico make them and take them away with the last file', () => {
    expect([run(NODE, ''), run(PICO, '')]).toEqual(['made 10', 'made 10']);
  });
  it('the ESP32 wants them first', () => expect(run(ESP, 'true')).toBe('no 00'));
});

it('settings in a file, as many projects keep them', () => {
  const t = new Trial({ u: ESP }, [], once('#include <LittleFS.h>\n#include <ArduinoJson.h>', `
LittleFS.begin(true);
JsonDocument out; out["ssid"] = "home"; out["minutes"] = 15;
File w = LittleFS.open("/config.json", "w"); serializeJson(out, w); w.close();
File r = LittleFS.open("/config.json", "r");
JsonDocument in;
DeserializationError error = deserializeJson(in, r);
r.close();
if (error) { Serial.println(error.c_str()); return; }
Serial.print(in["ssid"].as<const char*>()); Serial.println(in["minutes"].as<int>() + 1);`)).run(0.5);
  expect(t.text).toBe('home16');
});

describe('a card that a project keeps files for', () => {
  const project = (stored?: CardFile[]): Project => ({
    format: 1,
    name: '',
    items: [{ uid: 'u', item: UNO, at: [0, 0], rot: 0 }, { uid: 's', item: CARD, at: [100, 0], rot: 0, ...(stored && { stored }) }],
    wires: ['u:5V s:VCC', 'u:GND1 s:GND', 'u:D13 s:SCK', 'u:D11 s:MOSI', 'u:D12 s:MISO', 'u:D10 s:CS'].map((w, i) => {
      const [from, to] = w.split(' ').map((e) => e.split(':') as [string, string]);
      return { id: `w${i}`, from: from!, to: to!, color: 'green' };
    }),
  });
  const items = new Map([UNO, CARD].map((id) => [id, load(id) as Item]));
  const READ = once('#include <SPI.h>\n#include <SD.h>\nFile f;', 'SD.begin(10); f = SD.open("logs/day1.csv"); while (f.available()) Serial.write(f.read()); f.close(); f = SD.open("logs/day1.csv", FILE_WRITE); f.print("more"); f.close();');
  const run = (stored?: CardFile[]): Rig => {
    const rig = new Rig(new Bench(project(stored), items, new Map()));
    rig.load('u', build(READ, items.get(UNO)!).program);
    rig.run(0.5);
    return rig;
  };
  const words = (rig: Rig): string => new TextDecoder().decode(storedIn(rig.wiring.device('s')!)!.files!.read('/logs/day1.csv'));

  it('starts with them, in their folders, and writes only on the card', () => {
    const stored: CardFile[] = [{ name: 'logs/day1.csv', text: 'time,çay\n1,20\n' }, { name: 'a.bin', data: 'AAH/' }];
    const rig = run(stored);
    expect(rig.controllers[0]!.text).toBe('time,çay\n1,20\n');
    expect(words(rig)).toBe('time,çay\n1,20\nmore');
    expect(storedIn(rig.wiring.device('s')!)!.files!.list().map((f) => f.path)).toEqual(['/logs/day1.csv', '/a.bin']);
    expect(stored[0]!.text).toBe('time,çay\n1,20\n');
    // What the program added is still there when the power comes back.
    const again = new Rig(new Bench(project(stored), items, new Map()));
    keepStored(rig, again);
    expect(words(again)).toBe('time,çay\n1,20\nmore');
  });

  it('is empty without them', () => {
    expect(run().controllers[0]!.text).toBe('');
  });
});
