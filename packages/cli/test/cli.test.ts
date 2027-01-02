import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { change, handsOf } from '@coff/assistant';
import { main } from '../src/main.ts';
import { readI2c, readSerial, readSpi, readVcd, type Hands, type Lane } from '@coff/project';
import { differs, fromPng, toPng } from '../src/png.ts';
import { Shelf } from '../src/shelf.ts';

const folder = mkdtempSync(join(tmpdir(), 'coff-cli-'));
afterAll(() => rmSync(folder, { recursive: true, force: true }));
const file = (name: string, text?: string | object): string => {
  const path = join(folder, name);
  if (text !== undefined) writeFileSync(path, typeof text === 'string' ? text : JSON.stringify(text));
  return path;
};
const coff = async (...words: string[]): Promise<{ code: number; out: string; err: string }> => {
  const out: string[] = [];
  const err: string[] = [];
  const code = await main(['--lang', 'en', ...words], (x) => out.push(x), (x) => err.push(x));
  return { code, out: out.join('\n'), err: err.join('\n') };
};

const shelf = new Shelf();
const EMPTY = { format: 1, name: '', items: [], wires: [] } as const;
const PROGRAM = 'void setup() { pinMode(8, OUTPUT); pinMode(2, INPUT_PULLUP); Serial.begin(9600); }\nvoid loop() { bool on = !digitalRead(2); digitalWrite(8, on); Serial.println(on ? "on" : "off"); delay(100); }\n';
/** A button at D2 that switches an LED at D8. */
const lamp = (ohms = 220, program = PROGRAM) =>
  change({ ...EMPTY, items: [], wires: [] }, {
    parts: { uno: { part: 'arduino/uno-r3', program }, r: { part: 'generic/resistor', props: { ohms } }, led: 'generic/led-5mm', button: 'generic/push-button-6mm' },
    wires: [['uno.8', 'r.1'], ['r.2', 'led.A'], ['led.K', 'uno.GND'], ['button.1', 'uno.2'], ['button.3', 'uno.GND']],
  }, shelf, 'en');

// A search reads the whole catalogue, and a busy computer takes its time for that.
describe('the command line', { timeout: 60_000 }, () => {
  it('explains itself and says what went wrong with a number', async () => {
    expect((await coff('help')).out).toContain('coff check');
    expect((await coff()).code).toBe(2);
    expect(await coff('dance')).toMatchObject({ code: 2, err: expect.stringContaining('no command "dance"') });
    expect(await coff('check', file('none.coff'))).toMatchObject({ code: 2, err: expect.stringContaining('cannot read') });
    expect(await coff('check', file('odd.coff', '{}'))).toMatchObject({ code: 2, err: expect.stringContaining('is no circuit') });
    const odd = await coff('check', file('scope.coff', JSON.stringify({ format: 1, name: '', items: [], wires: [], scope: 5 })));
    expect(odd.out + odd.err).toContain('the settings of the oscilloscope (scope)');
    const parts = [{ uid: 'u', item: 'arduino/uno-r3', at: [0, 0], rot: 0 }, { uid: 'l', item: 'generic/led-5mm', at: [100, 0], rot: 0 }];
    const wires = [{ id: 'w1', from: ['u', 'd13'], to: ['l', 'A'] }, { id: 'w2', from: ['l', 'minus'], to: ['u', 'GND1'] }];
    const lost = await coff('check', file('lost.coff', JSON.stringify({ format: 1, name: '', items: parts, wires })));
    expect(lost.out + lost.err).toContain('has no pin "d13". Did you mean "D13"?');
    expect(lost.out + lost.err).toContain('LED 5 mm has no pin "minus". Its pins: A, K');
    expect((await coff('run', '--fast')).code).toBe(2);
  });

  it('checks the wiring', async () => {
    expect((await coff('check', file('good.coff', lamp()))).code).toBe(0);
    const straight = change(lamp(), { remove: ['r'], wires: [['uno.8', 'led.A']] }, shelf, 'en');
    const bad = await coff('check', file('bad.coff', straight));
    expect(bad.code).toBe(1);
    expect(bad.out).toMatch(/resistor/i);
  });

  it('runs a program from a file of its own', async () => {
    const circuit = file('lamp.coff', lamp(220, ''));
    const run = await coff('run', circuit, '--program', file('lamp.ino', PROGRAM), '--for', '0.3', '--expect', 'off', '--measure', 'uno.8');
    expect(run).toMatchObject({ code: 0, out: expect.stringContaining('Dark: led') });
    expect(run.out).toMatch(/uno\.8: 0 V/);
    expect((await coff('run', circuit, '--program', file('lamp.ino'), '--expect', 'hello')).code).toBe(1);
    const broken = await coff('run', circuit, '--program', file('broken.ino', 'void setup() {}\nvoid loop() { digitalWrit(8, 1); }'));
    expect(broken).toMatchObject({ code: 1, out: expect.stringContaining('Line 2') });
  });

  it('tells where the time comes from without calling it wrong', async () => {
    const circuit = file('clock.coff', JSON.stringify({ ...EMPTY, items: [{ uid: 'esp', item: 'espressif/esp32-devkitc-v4', at: [0, 0], rot: 0 }] }));
    const clock = file('clock.ino', '#include <WiFi.h>\nvoid setup() { WiFi.begin("Coff-WiFi", "coffcoff"); while (WiFi.status() != WL_CONNECTED) delay(100); configTime(0, 0, "pool.ntp.org"); struct tm t; getLocalTime(&t); }\nvoid loop() {}');
    const run = await coff('run', circuit, '--program', clock, '--for', '4');
    expect(run).toMatchObject({ code: 0, out: expect.stringMatching(/Note: .*The time here comes from the clock of your computer/) });
    expect(JSON.parse((await coff('run', circuit, '--program', clock, '--for', '4', '--json')).out)).toMatchObject({ good: true, problems: [], facts: [expect.stringContaining('clock of your computer')] });
  });

  it('gives a recording and numbers for other programs', async () => {
    const blink = 'void setup() { tone(8, 1000); }\nvoid loop() {}';
    const vcd = file('tone.vcd');
    const run = await coff('run', file('tone.coff', lamp(220, blink)), '--for', '0.1', '--measure', 'uno.8', '--vcd', vcd, '--json');
    expect(JSON.parse(run.out).measured[0].hertz).toBeCloseTo(1000, -1);
    expect(readFileSync(vcd, 'utf8')).toContain('$timescale');
  });

  it('records the bits of the fast lines, as a logic analyzer at the real pins would', async () => {
    const program = `#include <SPI.h>
#include <Wire.h>
void setup() { Serial.begin(9600); pinMode(10, OUTPUT); digitalWrite(10, HIGH); SPI.begin(); Wire.begin(); }
void loop() {
  SPI.beginTransaction(SPISettings(1000000, MSBFIRST, SPI_MODE3));
  digitalWrite(10, LOW); SPI.transfer(0xB1); digitalWrite(10, HIGH);
  SPI.endTransaction();
  Wire.beginTransmission(0x3A); Wire.endTransmission();
  Serial.print("Az");
  delay(20);
}`;
    const pins = ['D13', 'D11', 'A4', 'A5', 'D1'];
    const vcd = file('lines.vcd');
    await coff('run', file('lines.coff', lamp(220, program)), '--for', '0.01', ...pins.flatMap((p) => ['--measure', `uno.${p}`]), '--vcd', vcd);
    const read = readVcd(readFileSync(vcd, 'utf8'));
    if ('problem' in read) throw new Error(read.problem.en);
    const lane = (pin: string): Lane => read.lanes.find((l) => l.name === `uno_${pin}`)!.lane;
    const words = (found: { label: string }[]) => found.map((f) => f.label).join(' ');
    expect(words(readSpi({ clock: lane('D13'), out: lane('D11') }, { mode: 3 }))).toBe('B1');
    expect(words(readI2c(lane('A4'), lane('A5')))).toBe('START 0x3A W NACK STOP');
    expect(words(readSerial(lane('D1'), { baud: 9600 }))).toBe("'A' 'z'");
  });

  it('measures pins of a board on which no wire is', async () => {
    const program = 'void setup() { Serial.begin(9600); pinMode(7, OUTPUT); digitalWrite(7, HIGH); Serial.print("U"); }\nvoid loop() {}';
    const run = await coff('run', file('bare.coff', lamp(220, program)), '--for', '0.1', '--measure', 'uno.D7', '--measure', 'uno.D1', '--measure', 'uno.A3', '--lang', 'en');
    expect(run.out).toMatch(/uno\.D7: 5 V/);
    // A serial line rests at 1.
    expect(run.out).toMatch(/uno\.D1: 5 V/);
    expect(run.out).toMatch(/uno\.A3: hangs in the air/);
  });

  it('stops when it takes too long', async () => {
    const run = await coff('run', file('lamp.coff', lamp()), '--for', '100000', '--limit', '0.2');
    expect(run).toMatchObject({ code: 3, out: expect.stringContaining('took too long') });
  });

  it('runs tests from a file', async () => {
    file('lamp.coff', lamp(220, ''));
    file('lamp.ino', PROGRAM);
    const steps = (lit: boolean) => [{ name: 'at rest', run: 0.3, said: 'off', lit: { led: false } }, { name: 'pressed', hold: { button: true }, run: 0.3, said: 'on', lit: { led: lit }, milliamps: { 'r.1': [8, 16] } }, { hold: { button: false }, run: 0.3, lit: { led: false } }];
    expect(await coff('test', file('lamp.check.json', { circuit: 'lamp.coff', program: 'lamp.ino', check: steps(true) }))).toMatchObject({ code: 0, out: expect.stringContaining('✓') });
    expect(await coff('test', file('lamp.check.json', { circuit: 'lamp.coff', program: { uno: 'lamp.ino' }, check: steps(false) }))).toMatchObject({ code: 1, out: expect.stringContaining('pressed: led is on') });
    // The folder has only this one test.
    expect((await coff('test', folder)).code).toBe(1);
  });

  it('stops one of two boards while the other one goes on', async () => {
    const talk = (word: string) => `void setup() { Serial.begin(9600); }\nvoid loop() { Serial.println("${word}"); delay(100); }\n`;
    file('two.coff', change({ ...EMPTY, items: [], wires: [] }, { parts: { one: { part: 'arduino/uno-r3', program: talk('first') }, two: { part: 'arduino/uno-r3', program: talk('second') } } }, shelf, 'en'));
    const check = (hold: object) => file('two.check.json', { circuit: 'two.coff', check: [{ run: 0.3, said: 'first' }, { hold, run: 0.1 }, { run: 0.3, said: 'second', unsaid: 'first' }] });
    expect(await coff('test', check({ one: { stopped: true } }))).toMatchObject({ code: 0 });
    expect(await coff('test', check({}))).toMatchObject({ code: 1, out: expect.stringContaining('"first" was printed') });
    expect((await coff('test', check({ one: { stopped: 3 } }))).err).toContain('has to be true or false');
  });

  it('tells every mistake in a test at once, with what there is instead', async () => {
    file('lamp.coff', lamp());
    const { code, err } = await coff('test', file('wrong.check.json', { circuit: 'lamp.coff', check: [{ run: 'long', lamp: 1, lit: { lamp: true }, volts: { 'uno.99': [0, 1], 'uno.8': 5 }, hold: { led: true, button: 7 } }] }));
    expect(code).toBe(2);
    for (const words of ['"run" has to be', '"lamp" is not known', 'no "lamp". There is: uno, r, led, button', 'no "uno.99"', '"volts: uno.8" has to be [least, most]', 'led: there is nothing to press', 'button: there is nothing to turn']) expect(err).toContain(words);
    for (const wrong of [{ program: 5 }, { program: null }, { program: ['a.ino'] }, { program: { uno: 5 } }, { libraries: 'Knob.zip' }, { libraries: [5] }]) expect(await coff('test', file('wrong.check.json', { circuit: 'lamp.coff', ...wrong }))).toMatchObject({ code: 2, err: expect.stringContaining(`"${Object.keys(wrong)[0]}" has to be`) });
    expect(await coff('test', file('wrong.check.json', { circuit: 'lamp.coff', check: [] }))).toMatchObject({ code: 2, err: expect.stringContaining('"check" is empty') });
    rmSync(file('wrong.check.json'));
  });

  it('says what the system has against a file in plain words', async () => {
    expect(await coff('draw', file('lamp.coff', lamp()), `${'a'.repeat(300)}.svg`)).toMatchObject({ code: 2, err: expect.stringContaining('this name is too long') });
  });

  it('ends with 1 when there is no library of that name', async () => {
    expect((await coff('libraries', 'zzzz')).code).toBe(1);
    expect(await coff('libraries', 'servo')).toMatchObject({ code: 0, out: expect.stringContaining('Servo') });
  });

  it('compares the picture on a display with a file', async () => {
    const test = { circuit: 'example:lcd-uptime', check: [{ run: 1.2, looks: { lcd: 'lcd.png' } }] };
    const path = file('lcd.check.json', test);
    expect(await coff('test', path)).toMatchObject({ code: 1, out: expect.stringContaining('--update') });
    expect((await coff('test', path, '--update')).code).toBe(0);
    expect((await coff('test', path)).code).toBe(0);
    file('lcd.check.json', { ...test, check: [{ ...test.check[0], run: 3.2 }] });
    expect(await coff('test', path)).toMatchObject({ code: 1, out: expect.stringContaining('of the dots differ') });
    rmSync(path);
  });

  it('tries the promises of an example with the program they were written for', async () => {
    expect(await coff('test', 'example:lcd-uptime', '--lang', 'tr')).toMatchObject({ code: 0, out: expect.stringContaining('devrede') });
    expect((await coff('run', 'example:lcd-uptime', '--for', '1.2', '--lang', 'tr')).out).toContain('Merhaba!');
  });

  it('makes a folder that passes its own test, and does not write over files', async () => {
    for (const board of ['arduino/uno-r3', 'raspberry-pi/pico', 'raspberry-pi/zero-2-w']) {
      const to = join(folder, board.replace('/', '-'));
      expect((await coff('init', to, '--board', board)).code).toBe(0);
      expect(await coff('test', to)).toMatchObject({ code: 0 });
      expect(await coff('init', to)).toMatchObject({ code: 2, err: expect.stringContaining('are there already') });
    }
    const to = join(folder, 'from');
    expect((await coff('init', to, '--from', 'example:doorbell-melody')).code).toBe(0);
    expect((await coff('test', to)).code).toBe(0);
  });

  it('runs Python 3 on a Raspberry Pi and nothing else', async () => {
    const pi = change({ ...EMPTY, items: [], wires: [] }, { parts: { pi: { part: 'raspberry-pi/4-model-b', program: 'print(f"{7/2:.2f}")' } } }, shelf, 'en');
    expect(pi.items[0]).toMatchObject({ language: 'python' });
    const path = file('pi.coff', pi);
    expect(await coff('run', path)).toMatchObject({ code: 0, out: expect.stringContaining('3.50') });
    expect(await coff('run', path, '--program', file('name.py', 'print("Hello", input("Name? "))'), '--send', 'Ada')).toMatchObject({ code: 0, out: expect.stringContaining('Name? Ada\nHello Ada') });
    expect(await coff('run', path, '--program', file('blink.ino', PROGRAM))).toMatchObject({ code: 2, err: expect.stringContaining('.py') });
    expect(() => change(pi, { parts: { pi: { language: 'arduino' } } }, shelf, 'en')).toThrow(/Python 3/);
    expect((await coff('boards')).out).toContain('raspberry-pi/4-model-b  BCM2711, Python 3');
    expect((await coff('part', 'raspberry-pi/4-model-b')).out).toContain('Languages: Python 3.');
  });

  it('takes a folder with a program in Python, and refuses it on a board that runs none', async () => {
    const to = join(folder, 'modules');
    mkdirSync(to, { recursive: true });
    writeFileSync(join(to, 'main.py'), 'import words\nprint(words.hello())\n');
    writeFileSync(join(to, 'words.py'), 'def hello():\n    return "from a module"\n');
    const board = (part: string) => file('board.coff', change({ ...EMPTY, items: [], wires: [] }, { parts: { board: { part } } }, shelf, 'en'));
    for (const part of ['raspberry-pi/4-model-b', 'raspberry-pi/pico']) expect(await coff('run', board(part), '--program', to, '--for', '0.2'), part).toMatchObject({ code: 0, out: expect.stringContaining('from a module') });
    for (const lang of ['en', 'tr']) expect(await coff('run', board('arduino/uno-r3'), '--program', to, '--lang', lang)).toMatchObject({ code: 1, out: expect.stringMatching(/does not run MicroPython|MicroPython çalıştırmaz/) });
  });

  it('speaks Turkish with a comma, also where a word is missing', async () => {
    expect((await coff('test', 'example:lcd-uptime', '--lang', 'tr')).out).toMatch(/\(devrede \d+(,\d+)? s, \d+(,\d+)? s sürdü\)/);
    expect(await coff('tell', '--lang', 'tr')).toMatchObject({ code: 2, err: 'coff tell <devre>' });
    expect(await coff('export', file('lamp.coff', lamp()), '--lang', 'tr')).toMatchObject({ code: 2, err: 'coff export <devre> <klasör ya da dosya.zip>' });
  });

  it('says that a folder has no circuit, and that there is no such example', async () => {
    const to = mkdtempSync(join(folder, 'nothing-'));
    expect(await coff('check', to)).toMatchObject({ code: 2, err: expect.stringContaining('no circuit in the folder') });
    for (const odd of ['example:none', 'example:', 'example:Alarm', 'example:a/../lamp.coff']) expect(await coff('check', odd), odd).toMatchObject({ code: 2, err: expect.stringContaining('there is no example') });
  });

  it('gives its notes and its files to other programs too', async () => {
    const to = mkdtempSync(join(folder, 'notes-'));
    writeFileSync(join(to, 'diagram.json'), JSON.stringify({ version: 1, parts: [{ type: 'wokwi-arduino-uno', id: 'uno' }, { type: 'wokwi-odd-thing', id: 'x' }], connections: [] }));
    const odd = { notes: expect.arrayContaining([expect.stringContaining('wokwi-odd-thing')]) };
    const json = async (...words: string[]) => JSON.parse((await coff(...words, '--json')).out) as unknown;
    writeFileSync(join(to, 'odd.check.json'), JSON.stringify({ circuit: 'diagram.json', check: [{ run: 0.1 }] }));
    expect(await json('run', to, '--for', '0.1')).toMatchObject(odd);
    expect(await json('check', to)).toMatchObject([odd]);
    expect(await json('test', join(to, 'odd.check.json'))).toMatchObject([odd]);
    expect((await coff('test', join(to, 'odd.check.json'))).err).toContain('wokwi-odd-thing');
    expect(await json('tell', to)).toMatchObject({ ...odd, text: expect.stringContaining('Arduino') });
    expect(await json('draw', to, join(to, 'x.svg'))).toMatchObject({ ...odd, files: [join(to, 'x.svg')] });
    expect(await json('export', file('lamp.coff', lamp()), join(to, 'out'))).toMatchObject({ files: expect.arrayContaining([join(to, 'out', 'diagram.json')]) });
    expect(await json('init', join(to, 'new'))).toMatchObject({ files: expect.arrayContaining([join(to, 'new', 'circuit.coff')]) });
  });

  it('opens a diagram of Wokwi with the program next to it', async () => {
    const to = mkdtempSync(join(folder, 'wokwi-'));
    writeFileSync(join(to, 'sketch.ino'), 'void setup() { pinMode(13, OUTPUT); digitalWrite(13, HIGH); }\nvoid loop() {}');
    writeFileSync(join(to, 'diagram.json'), JSON.stringify({ version: 1, parts: [{ type: 'wokwi-arduino-uno', id: 'uno' }, { type: 'wokwi-led', id: 'led1', attrs: { color: 'green' } }, { type: 'wokwi-resistor', id: 'r1', attrs: { value: '330' } }, { type: 'wokwi-odd-thing', id: 'x' }], connections: [['uno:13', 'r1:1', 'green', []], ['r1:2', 'led1:A', 'green', []], ['led1:C', 'uno:GND.1', 'black', []]] }));
    const run = await coff('run', join(to, 'diagram.json'));
    expect(run).toMatchObject({ code: 0, err: expect.stringContaining('wokwi-odd-thing') });
    expect(run.out).toMatch(/LED 5 mm, green \d/);
  });

  it('runs a whole folder of Wokwi: two boards, a library that is missing, and a scenario', async () => {
    const to = mkdtempSync(join(folder, 'wokwi-'));
    const put = (name: string, text: string) => (mkdirSync(dirname(join(to, name)), { recursive: true }), writeFileSync(join(to, name), text));
    put('diagram.json', JSON.stringify({ version: 1, parts: [{ type: 'wokwi-arduino-uno', id: 'uno' }, { type: 'wokwi-arduino-nano', id: 'nano', top: 300 }, { type: 'wokwi-pushbutton', id: 'btn', left: 400 }], connections: [['btn:1.l', 'uno:2', 'green', []], ['btn:2.l', 'uno:GND.1', 'black', []], ['uno:GND.2', 'nano:GND.1', 'black', []], ['uno:8', 'nano:8', 'blue', []]] }));
    put('sketch.ino', 'void setup() { Serial.begin(9600); pinMode(2, INPUT_PULLUP); pinMode(8, OUTPUT); Serial.println("ready"); }\nvoid loop() { digitalWrite(8, !digitalRead(2)); }');
    put('nano/nano.ino', 'void setup() { Serial.begin(9600); pinMode(8, INPUT); }\nvoid loop() { static int was = 0; int is = digitalRead(8); if (is && !was) Serial.println("nano saw it"); was = is; }');
    put('libraries.txt', 'Servo\nNo Such Library@1.0.0\n');
    put('press.test.yaml', "name: Press\nversion: 1\nsteps:\n  - wait-serial: 'ready'\n  - set-control:\n      part-id: btn\n      control: pressed\n      value: 1\n  - wait-serial: 'nano saw it'\n  - expect-pin:\n      part-id: uno\n      pin: 8\n      value: 1\n");
    const good = await coff('test', to);
    expect(good).toMatchObject({ code: 0, err: expect.stringContaining('No Such Library') });
    expect(good.err).not.toContain('Servo');
    expect(good.out).toContain('press.test.yaml');
    // The same scenario fails when the second board has another program.
    put('nano/nano.ino', 'void setup() {}\nvoid loop() {}');
    expect(await coff('test', join(to, 'press.test.yaml'))).toMatchObject({ code: 1 });
    expect(await coff('test', join(to, 'none.test.yaml'))).toMatchObject({ code: 2 });
    // What is wrong is told with the steps of the file and with the name of the part.
    expect((await coff('test', join(to, 'press.test.yaml'))).out).toContain('step 2-4: "nano saw it" was not printed');
    put('pin.test.yaml', "steps:\n  - wait-serial: 'ready'\n  - expect-pin: { part-id: uno, pin: 8, value: 1 }\n");
    expect((await coff('test', join(to, 'pin.test.yaml'), '--lang', 'tr')).out).toContain('adım 1-2: Arduino Uno R3.D8 0 V, 2,5 ile 5,5 V arasında olmalı');
  });

  it('keeps what is wrong with one scenario of Wokwi to that one, and never lets one pass that it cannot read', async () => {
    const to = mkdtempSync(join(folder, 'wokwi-'));
    const put = (name: string, text: string) => writeFileSync(join(to, name), text);
    put('diagram.json', JSON.stringify({ version: 1, parts: [{ type: 'wokwi-arduino-uno', id: 'uno' }, { type: 'wokwi-odd-thing', id: 'x' }], connections: [] }));
    put('sketch.ino', 'void setup() { Serial.begin(9600); Serial.println("ready"); }\nvoid loop() {}');
    put('good.test.yaml', "steps:\n  - wait-serial: 'ready'\n");
    put('odd.test.yaml', "steps:\n  - wait-serial: 'ready'\n  - dance: 5\n");
    const good = await coff('test', join(to, 'good.test.yaml'));
    expect(good).toMatchObject({ code: 0, err: expect.stringContaining('wokwi-odd-thing') });
    expect(good.err + (await coff('run', to)).err).not.toContain('dance');
    expect(await coff('test', join(to, 'odd.test.yaml'))).toMatchObject({ code: 0, err: expect.stringContaining('"dance"') });
    put('torn.test.yaml', 'steps:\n  - wait-serial: "ready\n   - x: 1\n');
    expect(await coff('test', join(to, 'torn.test.yaml'))).toMatchObject({ code: 2, err: expect.stringContaining('torn.test.yaml, line ') });
    // A folder for git says what it left out, and takes only the tests that can be read.
    const made = await coff('init', join(to, 'made'), '--from', to);
    expect(made).toMatchObject({ code: 0, err: expect.stringMatching(/wokwi-odd-thing[^]*dance[^]*torn\.test\.yaml/) });
    expect(made.out.split('\n').filter((l) => l.includes('.check.json'))).toHaveLength(2);
  });

  it('starts a circuit of Wokwi with the world that its attributes describe', async () => {
    const to = mkdtempSync(join(folder, 'warm-'));
    writeFileSync(join(to, 'diagram.json'), JSON.stringify({ version: 1, parts: [{ type: 'wokwi-arduino-uno', id: 'uno' }, { type: 'wokwi-potentiometer', id: 'pot', left: 400, attrs: { value: '1023' } }], connections: [['pot:SIG', 'uno:A0', 'green', []], ['pot:VCC', 'uno:5V', 'red', []], ['pot:GND', 'uno:GND.1', 'black', []]] }));
    writeFileSync(join(to, 'sketch.ino'), 'void setup() { Serial.begin(9600); Serial.println(analogRead(A0) > 1000 ? "high" : "low"); }\nvoid loop() {}');
    expect((await coff('run', to, '--expect', 'high')).code).toBe(0);
    const made = join(to, 'made');
    expect((await coff('init', made, '--from', to)).code).toBe(0);
    expect(JSON.parse(readFileSync(join(made, 'circuit.check.json'), 'utf8')).check).toEqual([{ run: 1, hold: { i2: { turned: 1 } } }]);
    expect((await coff('test', made)).code).toBe(0);
  });

  it('writes a circuit as a project of Wokwi and never over what is there', async () => {
    const zip = join(folder, 'back.zip');
    expect(await coff('export', file('lamp.coff', lamp()), zip)).toMatchObject({ code: 0, out: expect.stringContaining('back.zip') });
    expect((await coff('export', file('lamp.coff'), zip)).code).toBe(2);
    const to = join(folder, 'back');
    expect((await coff('export', file('lamp.coff'), to)).code).toBe(0);
    const [ours, theirs] = [await coff('run', file('lamp.coff')), await coff('run', to)];
    expect([ours.code, theirs.code]).toEqual([0, 0]);
    expect(ours.out).toContain('Dark: led');
    expect(theirs.out).toContain('Dark: LED');
    expect((await coff('export', file('lamp.coff'), to)).code).toBe(2);
  });

  it('finds parts, tells about them and draws', async () => {
    expect((await coff('find', 'hc-sr04')).out).toMatch(/^generic\/hc-sr04 /);
    expect((await coff('find', 'arduino uno')).out).toMatch(/^arduino\/uno-r3 /);
    expect(await coff('find', 'potansiometre', '--lang', 'tr')).toMatchObject({ code: 0, out: expect.stringMatching(/potentiometer/), err: expect.stringMatching(/potansiyometre/i) });
    expect((await coff('part', 'generic/ldr-5mm')).out).toMatch(/hold\)[\s\S]*0\.2 = [^;]* 10 lux/);
    expect((await coff('part', 'generic/hc-sr04')).out).toContain('- Trig: input');
    expect(await coff('part', 'generic/hc-sr05')).toMatchObject({ code: 2 });
    expect((await coff('boards')).out).toContain('arduino/uno-r3  ATmega328P');
    const svg = file('lamp.svg');
    expect((await coff('draw', file('lamp.coff', lamp()), svg)).code).toBe(0);
    expect(readFileSync(svg, 'utf8')).toMatch(/^<svg /);
  });
});

// Looking for something like an id that does not exist reads the whole catalogue.
describe('building in words', { timeout: 60_000 }, () => {
  it('puts nothing on top of something else', () => {
    const { items } = lamp();
    expect(new Set(items.map((i) => i.at.join())).size).toBe(items.length);
  });

  it('seats a part in a breadboard', () => {
    const p = change({ ...EMPTY, items: [], wires: [] }, { parts: { bb: 'generic/breadboard-400', led: { part: 'generic/led-5mm', seat: 'bb.e10' }, uno: 'arduino/uno-r3', r: { part: 'generic/resistor', props: { ohms: 330 } } }, wires: [['uno.5V', 'r.1'], ['r.2', 'bb.a10'], ['bb.a11', 'uno.GND']] }, shelf, 'en');
    file('seat.coff', p);
    return coff('run', file('seat.coff')).then(({ out }) => expect(out).toMatch(/Lights that are on: led/));
  });

  it('takes a light sensor in lux and says what else it takes', () => {
    const ldr = shelf.get('generic/ldr-5mm')!;
    expect((handsOf({ lux: 10 }, ldr, 'en') as Hands).turned).toBeCloseTo(0.2, 2);
    expect(handsOf({ lux: 0 }, ldr, 'en')).toEqual({ turned: 0 });
    expect(handsOf({ light: 10 }, ldr, 'en')).toMatch(/number from 0 \(Dark\) to 1 \(.*\) or \{"lux": …\}/);
  });

  // This is the first search here, which reads the whole catalogue from the disk.
  it('changes nothing when a part of the wish cannot be done', () => {
    const before = lamp();
    const text = JSON.stringify(before);
    expect(() => change(before, { parts: { x: 'generic/no-such-thing', r: { props: { ohms: -1, size: 2 } }, led: 'arduino/uno-r3', uno: { language: 'python' } }, wires: [['uno.8', 'nobody.1'], ['uno.8', 'r.1', 'pink']], cut: [['uno.8', 'led.A']], remove: ['ghost'] }, shelf, 'en')).toThrow(/no-such-thing[\s\S]*"ohms"[\s\S]*"size"[\s\S]*Remove it first[\s\S]*MicroPython[\s\S]*nobody\.1[\s\S]*pink/);
    expect(JSON.stringify(before)).toBe(text);
  }, 60_000);
});

describe('pictures as PNG', () => {
  it('reads what it wrote', () => {
    const pixels = new Uint8ClampedArray(5 * 3 * 4).map((_, i) => (i * 37) % 256);
    const picture = { width: 5, height: 3, pixels };
    expect(fromPng(toPng(picture))).toEqual(picture);
    expect(differs(picture, fromPng(toPng(picture))!)).toBe(0);
    expect(fromPng(toPng(picture, 3))).toMatchObject({ width: 15, height: 9 });
    expect(fromPng(Buffer.from('no picture at all, only a text that is long enough'))).toBeUndefined();
    expect(differs(picture, { ...picture, width: 3, height: 5 })).toBeUndefined();
  });
});
