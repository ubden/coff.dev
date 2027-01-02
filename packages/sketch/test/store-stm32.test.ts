import { describe, expect, it } from 'vitest';
import { build } from '../src/index.ts';
import { load } from '../../project/test/desk.ts';
import { Trial } from './show.ts';

const BLACK = 'generic/black-f407ve';
const SLOT = 'adafruit/microsd-sdio-breakout';
const once = (body: string, before = ''): string => `#include <STM32SD.h>\n${before}\nvoid setup() {\nSerial.begin(115200);\n${body}\n}\nvoid loop() {}`;
const WRITE = 'File f = SD.open("log.txt", FILE_WRITE);\nf.seek(f.size());\nf.println("one more line");\nf.close();\nf = SD.open("log.txt");\nSerial.println(f.size());\nwhile (f.available()) Serial.write(f.read());\nf.close();';

/** The module with its own socket, on pins of a Nucleo. */
const wired = (board: string, [clk, cmd, d0, d1, d2, d3]: readonly string[], source: string): Trial =>
  new Trial({ u: board, c: SLOT }, ['u:3V3 c:3V', 'u:GND_1 c:GND', `u:${clk} c:CLK`, `u:${cmd} c:SI`, `u:${d0} c:SO`, `u:${d1} c:D1`, `u:${d2} c:DAT2`, `u:${d3} c:CS`], source);

describe('A memory card on a board with an STM32', () => {
  it.each([BLACK, 'generic/devebox-f407vg'])('sits in the slot of %s', (board) => {
    const t = new Trial({ u: board }, [], once(`Serial.println(SD.begin());\n${WRITE}`));
    t.run(1);
    expect(t.text).toBe('1\n15\none more line');
    expect(t.notes).toEqual([]);
  });

  it('tells when the slot is empty', () => {
    const t = new Trial({ u: BLACK }, [], '#include <STM32SD.h>\nvoid setup() { Serial.begin(115200); }\nvoid loop() { Serial.println(SD.begin()); delay(500); }');
    t.hold('u', { sense: { cardOut: 1 } });
    t.run(0.4);
    expect(t.text).toBe('0');
    expect(t.notes.join()).toContain('There is no memory card in the slot.');
  });

  it('writes from the start of a file, and says so when that takes old lines away', () => {
    const t = new Trial({ u: BLACK }, [], once('SD.begin();\nFile f = SD.open("a long name.text", FILE_WRITE);\nf.print("first");\nf.close();\nf = SD.open("a long name.text", FILE_WRITE);\nf.print("se");\nf.close();\nf = SD.open("a long name.text");\nSerial.println(f.readString());\nSerial.println(f.name());'));
    t.run(3);
    expect(t.text).toBe('serst\na long name.text');
    expect(t.notes.join()).toContain('The program writes from the start of a long name.text although there is something in it');
  });

  it('says nothing when a number takes the place of the old one', () => {
    const t = new Trial({ u: BLACK }, [], once('SD.begin();\nfor (int i = 1; i < 3; i++) {\nFile f = SD.open("n.txt", FILE_WRITE);\nf.print("n=");\nf.print(i);\nf.close();\n}\nFile f = SD.open("n.txt");\nSerial.println(f.readString());'));
    t.run(3);
    expect(t.text).toBe('n=2');
    expect(t.notes).toEqual([]);
    const log = new Trial({ u: BLACK }, [], once('SD.begin();\nfor (int i = 1; i < 3; i++) {\nFile f = SD.open("n.txt", FILE_WRITE);\nf.println(i);\nf.close();\n}'));
    log.run(1);
    expect(log.notes.join()).toContain('file.seek(file.size());');
  });

  it('goes to the end with FA_OPEN_APPEND, makes folders and lists them', () => {
    const t = new Trial({ u: BLACK }, [], once('SD.begin();\nSerial.println(SD.mkdir("days"));\nSerial.println(SD.mkdir("days"));\nfor (int i = 0; i < 2; i++) {\nFile f = SD.open("days/one.txt", FA_WRITE | FA_OPEN_APPEND);\nf.print("ab");\nf.close();\n}\nFile root = SD.openRoot();\nroot.ls(LS_R | LS_SIZE);\nSerial.println(SD.exists("days/one.txt"));\nSerial.println(SD.remove("days/one.txt"));\nSerial.println(SD.rmdir("days"));\nSerial.println(SD.exists("days"));'));
    t.run(1);
    expect(t.text.split('\n')).toEqual(['1', '1', 'days/         ', '  one.txt        4', '1', '1', '1', '0']);
    expect(t.notes).toEqual([]);
  });

  it('knows what a chip has on its pins', () => {
    const info = once('Sd2Card card;\nSdFatFs fat;\nSerial.println(card.init(SD_DETECT_NONE));\nSerial.println(card.type() == SD_CARD_TYPE_SDHC);\nSerial.println(fat.init());\nSerial.println(fat.fatType());\nSerial.println(fat.blocksPerCluster() * fat.clusterCount() / 2048);');
    const t = new Trial({ u: BLACK }, [], info);
    t.run(1);
    expect(t.text.split('\n').slice(0, 4)).toEqual(['1', '1', '1', '32']);
    expect(t.notes).toEqual([]);
  });

  it('looks on the first pins of the table, which are others on a Nucleo F446RE', () => {
    const body = `Serial.println(SD.begin());\n`;
    const usual = ['PC12', 'PD2', 'PC8', 'PC9', 'PC10', 'PC11'];
    const lost = wired('stmicroelectronics/nucleo-f446re', usual, once(body));
    lost.run(1);
    expect(lost.text).toBe('0');
    expect(lost.notes.join()).toContain('PB2');
    const chosen = wired('stmicroelectronics/nucleo-f446re', usual, once(`SD.setDx(PC8, PC9, PC10, PC11);\nSD.setCK(PC12);\nSD.setCMD(PD2);\n${body}`));
    chosen.run(1);
    expect(chosen.text).toBe('1');
    expect(chosen.notes).toEqual([]);
  });

  it('names the pins that a line can have', () => {
    const t = new Trial({ u: BLACK }, [], once('SD.setCK(PA5);\nSerial.println(SD.begin());'));
    t.run(1);
    expect(t.text).toBe('0');
    expect(t.notes.join()).toContain('The line CLK of a memory card cannot be on pin PA5. It can be on: PC12.');
  });

  it('needs pins of one part of the chip on a Nucleo F767ZI', () => {
    const t = new Trial({ u: 'stmicroelectronics/nucleo-f767zi' }, [], once('Serial.println(SD.begin());'));
    t.run(1);
    expect(t.text).toBe('0');
    expect(t.notes.join()).toContain('Write this before it: SD.setDx(PC8, PC9, PC10, PC11); SD.setCK(PC12); SD.setCMD(PD2);');
  });

  it('is not there on boards whose package leaves it out', () => {
    for (const [board, words] of [['weact/black-pill-f411ce', 'Connect it with SPI'], ['arduino/uno-r3', 'only works on boards with an STM32']] as const) {
      const built = build(once('SD.begin();'), load(board));
      expect(JSON.stringify(built), board).toContain(words);
    }
  });
});
