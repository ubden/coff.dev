import type { Item } from '@coff/catalog';
import { runsSketches, speaksPython, Trial } from '@coff/sketch';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { cardBytes, cardFile, crc32, fromWokwiFolder, readProject, readWokwiFolder, unzip, withoutFolder, wokwiFolderItems, writeProject, zip, type Loose } from '../src/index.ts';
import { readNames, readToml, readYaml, whichLibraries } from '../src/wokwi-files.ts';
import { WARM } from '../src/wokwi-parts.ts';
import { secondsOf } from '../src/wokwi-steps.ts';

const root = resolve(import.meta.dirname, '../../..');
const load = (id: string): Item => {
  for (const [kind, file] of [['parts', 'part'], ['boards', 'board']])
    try {
      return JSON.parse(readFileSync(resolve(root, kind!, id, `${file}.json`), 'utf8')) as Item;
    } catch {
      // It is in the other folder.
    }
  throw new Error(id);
};
const pack = (files: Record<string, string | Uint8Array>): Loose[] => Object.entries(files).map(([name, data]) => ({ name, data: typeof data === 'string' ? new TextEncoder().encode(data) : data }));
const open = (files: Record<string, string | Uint8Array>, headers: string[] = ['Servo.h', 'DHT.h', 'Adafruit_SSD1306.h']) => {
  const folder = readWokwiFolder(pack(files))!;
  const items = new Map(wokwiFolderItems(folder).map((id) => [id, load(id)]));
  return { ...fromWokwiFolder(folder, items, 'demo', { runs: runsSketches, speaks: speaksPython, headers }), items };
};
const diagram = (parts: unknown[], connections: unknown[] = []): string => JSON.stringify({ version: 1, parts, connections });
const UNO = { id: 'uno', type: 'wokwi-arduino-uno', top: 0, left: 0 };

describe('a folder of Wokwi', () => {
  it('brings the program, its other files and its libraries', () => {
    const { project, libraries, programs, notes } = open({
      'diagram.json': diagram([UNO]),
      'sketch.ino': '#include "Blinker.h"\n#include <Knob.h>\nvoid setup() {}\nvoid loop() {}\n',
      'Blinker.h': '#pragma once\n',
      'Blinker.cpp': '#include "Blinker.h"\n',
      'more.ino': 'int more() { return 1; }\n',
      'notes.md': 'nothing of use',
      'lib/Knob/Knob.h': '#pragma once\nstruct Knob {};\n',
      'libraries.txt': '# what it needs\nServo\nDHT sensor library@1.4.4\n\nAdafruit SSD1306\nKnob\nSdFat\nmine@wokwi:0123456789abcdef\nAdafruit BusIO\n',
    });
    const board = project.items[0]!;
    expect(board.code).toMatch(/^#include "Blinker\.h"/);
    expect(board.files!.map((f) => f.name)).toEqual(['Blinker.cpp', 'Blinker.h', 'more.ino']);
    expect(project.libraries!.map((l) => l.name)).toEqual(['Knob']);
    expect([...programs.values()]).toEqual(['sketch.ino']);
    expect(notes).toEqual([]);
    expect(libraries.map((l) => [l.name, l.state])).toEqual([['Servo', 'built'], ['DHT sensor library', 'built'], ['Adafruit SSD1306', 'built'], ['Knob', 'own'], ['SdFat', 'missing'], ['mine', 'missing'], ['Adafruit BusIO', 'silent']]);
    expect(libraries[1]!.version).toBe('1.4.4');
    expect(libraries[4]!.instead!.en).toContain('SD library');
    expect(libraries[5]!.custom).toBe(true);
    // What came in can be saved and opened again.
    expect(readProject(writeProject(project))).toEqual(project);
  });

  it('gives each board its own program', () => {
    const boards = [UNO, { id: 'esp', type: 'board-esp32-devkit-c-v4', left: 500 }, { id: 'pico', type: 'wokwi-pi-pico', left: 1000 }];
    const { project, programs, notes, names } = open({
      'diagram.json': diagram(boards),
      'sketch.ino': 'void setup() {} void loop() {} // uno',
      'esp/esp.ino': 'void setup() {} void loop() {} // esp',
      'esp/pins.h': '#define LED 2',
      'pico/main.py': 'print("pico")',
      'pico/helper.py': 'x = 1',
    });
    const at = (id: string) => project.items.find((i) => i.uid === names.get(id))!;
    expect(at('uno').code).toContain('// uno');
    expect(at('uno').files).toBeUndefined();
    expect(at('esp').code).toContain('// esp');
    expect(at('esp').files!.map((f) => f.name)).toEqual(['pins.h']);
    expect(at('pico')).toMatchObject({ language: 'python', code: 'print("pico")', files: [{ name: 'helper.py' }] });
    expect(programs.size).toBe(3);
    expect(notes).toEqual([]);

    // The configuration names the compiled files, which lie next to the source.
    const toml = '[wokwi]\nversion = 1\n[[mcu]]\npart = "esp"\nfirmware = "talker/build/talker.ino.bin" # with a comment\n[[mcu]]\npart = "uno"\nfirmware = "listener/build/listener.ino.hex"\n';
    const two = open({ 'diagram.json': diagram(boards.slice(0, 2)), 'wokwi.toml': toml, 'talker/talker.ino': '// talker', 'listener/listener.ino': '// listener' });
    expect(two.project.items.map((i) => i.code)).toEqual(['// listener', '// talker']);

    // And one that is missing is named.
    const lone = open({ 'diagram.json': diagram(boards.slice(0, 2)), 'sketch.ino': '// one' });
    expect(lone.project.items.map((i) => i.code)).toEqual(['// one', undefined]);
    expect(lone.notes.map((n) => n.en).join()).toContain('"esp"');
  });

  it('reads a project of PlatformIO', () => {
    const { project } = open({ 'diagram.json': diagram([{ id: 'esp', type: 'board-esp32-devkit-c-v4' }]), 'src/main.cpp': '#include <Arduino.h>\n#include "config.h"\nvoid setup() {}\nvoid loop() {}\n', 'src/motor.cpp': 'int m;', 'include/config.h': '#define A 1', 'platformio.ini': '[env:esp32]', '.pio/build/x/main.cpp': 'void setup() {}' });
    expect(project.items[0]!.code).toContain('config.h');
    expect(project.items[0]!.files!.map((f) => f.name)).toEqual(['config.h', 'motor.cpp']);
  });

  it('reads a project of ESP-IDF, and one for it in PlatformIO', () => {
    const esp = diagram([{ id: 'esp', type: 'board-esp32-devkit-c-v4' }]);
    const app = '#include "pins.h"\nvoid app_main(void) { printf("out of a folder\\n"); }\n';
    const lists = { 'CMakeLists.txt': 'project(lamp)\n', 'main/CMakeLists.txt': 'idf_component_register(SRCS "main.c" "motor.c" INCLUDE_DIRS "")\n', 'main/idf_component.yml': 'dependencies:\n  espressif/led_strip: "^3"\n' };
    const idf = open({ 'diagram.json': esp, 'README.md': '# for people', ...lists, 'main/main.c': app, 'main/pins.h': '#define LED 2', 'main/motor.c': 'int m;', 'sdkconfig.defaults': 'CONFIG_X=y\n' });
    expect(idf.project.items[0]).toMatchObject({ code: app });
    expect(idf.project.items[0]!.files!.map((f) => f.name).sort()).toEqual(['CMakeLists.txt', 'main/CMakeLists.txt', 'main/idf_component.yml', 'main/motor.c', 'main/pins.h', 'sdkconfig.defaults']);
    expect(idf.notes).toEqual([]);
    const trial = new Trial({ project: idf.project }, new Map([[idf.project.items[0]!.item, load(idf.project.items[0]!.item)]]));
    trial.check({ run: 0.5, said: 'out of a folder' });
    expect(trial.problems).toEqual([]);

    const pio = open({ 'diagram.json': esp, 'src/main.c': app, 'include/pins.h': '#define LED 2', 'platformio.ini': 'framework = espidf' });
    expect(pio.project.items[0]).toMatchObject({ code: app, files: [{ name: 'pins.h' }] });
  });

  it('lays the other files of a program in MicroPython on its disk', () => {
    const pico = diagram([{ id: 'pico', type: 'wokwi-pi-pico' }]);
    const { project } = open({ 'diagram.json': pico, 'main.py': 'print(open("words.txt").read())', 'words.txt': 'hello from a file', 'web/index.html': '<b>hi</b>', 'wokwi.toml': '[wokwi]\nversion = 1\n', 'README.md': '# for people', 'a.test.yaml': 'steps:\n  - delay: 1ms\n', 'picture.png': new Uint8Array([137, 80, 0]) });
    expect(project.items[0]!.files!.map((f) => f.name)).toEqual(['web/index.html', 'words.txt']);
    const trial = new Trial({ project }, new Map([[project.items[0]!.item, load(project.items[0]!.item)]]));
    trial.check({ run: 0.2, said: 'hello from a file' });
    expect(trial.problems).toEqual([]);
  });

  it('says why there is no program', () => {
    const esp = diagram([{ id: 'esp', type: 'board-esp32-devkit-c-v4' }]);
    const note = (files: Record<string, string | Uint8Array>) => open({ 'diagram.json': esp, ...files }).notes.map((n) => n.en).join();
    expect(note({ 'src/main.rs': 'fn main() {}' })).toContain('Rust');
    expect(note({ 'build/x.bin': new Uint8Array(9), 'x.hex': ':00' })).toContain('compiled');
    expect(note({ 'code.py': 'import board' })).toContain('CircuitPython');
    expect(note({})).toContain('no program');
    const uno = open({ 'diagram.json': diagram([UNO]), 'main.py': 'print(1)' });
    expect(uno.project.items[0]!.code).toBeUndefined();
    expect(uno.notes[0]!.en).toContain('does not run MicroPython');
  });

  it('puts the files of the project on the memory card', () => {
    const card = { id: 'sd', type: 'wokwi-microsd-card', left: 500 };
    const { project } = open({ 'diagram.json': diagram([UNO, card]), 'sketch.ino': '//', 'wokwi.txt': 'Merhaba\n', 'pic.bmp': new Uint8Array([66, 77, 0, 255]) });
    const { stored } = project.items[1]!;
    expect(stored!.map((f) => f.name)).toEqual(['sketch.ino', 'wokwi.txt', 'pic.bmp']);
    expect(stored![1]!.text).toBe('Merhaba\n');
    expect([...cardBytes(stored![2]!)]).toEqual([66, 77, 0, 255]);
    const folder = open({ 'diagram.json': diagram([UNO, card]), 'sketch.ino': '//', 'sdcard/a/b.txt': 'x' });
    expect(folder.project.items[1]!.stored).toEqual([{ name: 'a/b.txt', text: 'x' }]);
    const big = open({ 'diagram.json': diagram([UNO, card]), 'sketch.ino': '//', 'big.txt': 'x'.repeat(500_000) });
    expect(big.project.items[1]!.stored!.map((f) => f.name)).toEqual(['sketch.ino']);
    expect(big.notes.map((n) => n.en).join()).toContain('1 file did not fit');
    // Two names that a card takes for one would make a project that nobody can open again.
    const twins = open({ 'diagram.json': diagram([UNO, card]), 'sketch.ino': '//', 'sdcard/a.txt': 'x', 'sdcard/A.TXT': 'y' });
    expect(twins.project.items[1]!.stored).toEqual([{ name: 'a.txt', text: 'x' }]);
    expect(readProject(writeProject(twins.project))).toEqual(twins.project);
  });

  it('takes a chip that somebody wrote along', () => {
    const { project, unknown, lost } = open({
      'diagram.json': diagram([UNO, { id: 'c', type: 'chip-Inverter', left: 500, attrs: { gain: '3' } }], [['uno:2', 'c:IN', 'green', []], ['c:OUT', 'uno:3', 'green', []], ['c:VCC', 'uno:5V', 'red', []], ['c:GND', 'uno:GND.1', 'black', []]]),
      'sketch.ino': '//',
      'inverter.chip.json': JSON.stringify({ name: 'Inverter', author: 'somebody', pins: ['VCC', 'IN', 'GND', 'OUT'], controls: [{ id: 'gain', label: 'Gain', type: 'range', min: 0, max: 5, step: 1 }] }),
      'inverter.chip.c': '#include "wokwi-api.h"\nvoid chip_init() {}\n',
    });
    expect(unknown).toEqual([]);
    expect(lost).toBe(0);
    expect(project.items[1]).toMatchObject({ item: 'own/inverter', props: { gain: 3 } });
    expect(project.chips!.inverter!.program).toContain('chip_init');
    expect(project.wires).toHaveLength(4);
    expect(readProject(writeProject(project))).toEqual(project);
  });

  it('keeps what the diagram says to a chip, with a slider or without one', () => {
    const { project } = open({
      'diagram.json': diagram([UNO, { id: 'c', type: 'chip-gps', attrs: { lat: '41.0082', greeting: 'hi', rate: '5', unknown: '1', long: 'x'.repeat(2000) } }]),
      'sketch.ino': '//',
      'gps.chip.json': JSON.stringify({ name: 'GPS', pins: ['VCC', 'GND', 'TX'], controls: [{ id: 'lat', label: 'Latitude', type: 'range', min: -90, max: 90, step: 0.0001 }] }),
      'gps.chip.c': '#include "wokwi-api.h"\nvoid chip_init() { attr_init_float("lat", 1); attr_init("rate", 1); attr_string_init("greeting"); attr_string_init("long"); }\n',
    });
    expect(project.items[1]!.props).toEqual({ lat: 41.0082, greeting: 'hi', rate: '5' });
    expect(readProject(writeProject(project))).toEqual(project);
  });

  it('says why a chip stays away', () => {
    const files = (json: string) => ({ 'diagram.json': diagram([UNO, { id: 'c', type: 'chip-gps' }]), 'sketch.ino': '//', 'gps.chip.c': 'void chip_init() {}', ...(json && { 'gps.chip.json': json }) });
    const notes = (json: string) => open(files(json)).notes.map((n) => n.en).join();
    expect(notes('{\n  "name": "GPS",\n  "pins": ["VCC", "VCC"]\n}')).toMatch(/There is a mistake in gps\.chip\.json, so the chip did not come along\. Line 3: /);
    expect(notes('')).toContain('It needs its files .chip.json and .chip.c too');
    const many = Array.from({ length: 51 }, (_, i) => `c${i}`);
    const brought = open({ 'diagram.json': diagram(many.map((name) => ({ id: name, type: `chip-${name}` }))), ...Object.fromEntries(many.flatMap((name) => [[`${name}.chip.json`, '{ "name": "C", "pins": ["VCC", "GND"] }'], [`${name}.chip.c`, 'void chip_init() {}']])) });
    expect(Object.keys(brought.project.chips!)).toHaveLength(50);
    expect(brought.notes.map((n) => n.en).join()).toContain('A project can have 50 different chips at most, so c50 did not come along.');
  });

  it('is nothing without a diagram', () => {
    expect(readWokwiFolder(pack({ 'sketch.ino': '//' }))).toBeUndefined();
    expect(readWokwiFolder(pack({ 'diagram.json': '{ "parts": 3 }' }))).toBeUndefined();
  });
});

describe('a scenario', () => {
  const parts = [UNO, { id: 'btn', type: 'wokwi-pushbutton', left: 400 }, { id: 'pot', type: 'wokwi-potentiometer', left: 600, attrs: { value: '512' } }, { id: 'led', type: 'wokwi-led', left: 800 }, { id: 'r', type: 'wokwi-resistor', left: 900 }];
  const wires = [['btn:1.l', 'uno:2', 'green', []], ['btn:2.l', 'uno:GND.1', 'black', []], ['pot:SIG', 'uno:A0', 'green', []], ['pot:VCC', 'uno:5V', 'red', []], ['pot:GND', 'uno:GND.2', 'black', []], ['uno:13', 'r:1', 'green', []], ['r:2', 'led:A', 'green', []], ['led:C', 'uno:GND.3', 'black', []]];
  const sketch = `void setup() {
  pinMode(2, INPUT_PULLUP);
  pinMode(13, OUTPUT);
  Serial.begin(115200);
  delay(700);
  Serial.println("ready");
  Serial.println("go");
}
void loop() {
  if (Serial.available()) Serial.println("got " + Serial.readStringUntil('\\n'));
  static bool was;
  bool down = digitalRead(2) == LOW;
  if (down && !was) Serial.println("pressed at " + String(analogRead(A0)));
  was = down;
  digitalWrite(13, down);
  delay(5);
}
`;
  const steps = `name: Button and knob
version: 1
steps:
  - wait-serial: 'ready' # printed late
  - wait-serial: "go"
  - expect-pin:
      part-id: uno
      name: 13
      value: 0
  - set-control: { part-id: pot, control: position, value: 1.0 }
  - delay: 100ms
  - set-control:
      part-id: btn
      control: pressed
      value: 1
  - wait-serial: pressed at 1023
  - delay: 50ms
  - expect-pin:
      part-id: led
      pin: A
      value: 0
  - expect-pin:
      part-id: uno
      pin: "13"
      value: 1
  - set-control:
      part-id: btn
      control: pressed
      value: 0
  - delay: 0.1s
  - expect-pin: { part-id: uno, pin: 13, value: 0 }
  - write-serial: "hi\\n"
  - wait-serial: got hi
  - take-screenshot: { part-id: led, save-to: led.png }
`;

  it('becomes checks that the circuit passes, and that fail for a wrong program', () => {
    const opened = open({ 'diagram.json': diagram(parts, wires), 'sketch.ino': sketch, 'button.test.yaml': steps });
    const [scenario] = opened.scenarios;
    expect(scenario!.name).toBe('Button and knob');
    expect(scenario!.notes.map((n) => n.en)).toEqual([expect.stringContaining('step 16: the picture was not compared')]);
    expect(scenario!.checks[0]).toMatchObject({ until: ['ready', 'go'], hold: { i3: { turned: expect.closeTo(0.5, 2) as number } } });
    const run = (code: string) => {
      const project = { ...opened.project, items: opened.project.items.map((i) => (i.uid === 'i1' ? { ...i, code } : i)) };
      const trial = new Trial({ project }, opened.items);
      scenario!.checks.forEach((c, i) => trial.check(c, `step ${i + 1}`));
      return trial.problems;
    };
    // An LED holds its leg at about 2 V, which is a 0 for their check and ours.
    expect(run(sketch)).toEqual([]);
    expect(run(sketch.replace('digitalWrite(13, down)', 'digitalWrite(13, !down)')).join()).toMatch(/uno|Uno|i1/);
    expect(run(sketch.replace('"go"', '"stop"')).join()).toContain('"go" was not printed within 30 seconds');
  });

  it('starts with what the attributes say, and warms, leans and touches the right thing', () => {
    const { hands, scenarios, names } = open({
      'diagram.json': diagram([UNO, { id: 'ntc', type: 'wokwi-ntc-temperature-sensor', left: 400, attrs: { temperature: '50' } }, { id: 'imu', type: 'wokwi-mpu6050', left: 700, attrs: { accelX: '1', accelZ: '0' } }, { id: 'dht', type: 'wokwi-dht22', left: 1000, attrs: { temperature: '-5' } }, { id: 'tft', type: 'board-ili9341-cap-touch', left: 1300 }]),
      'a.yaml': 'steps:\n  - delay: 10ms\n  - set-control: { part-id: ntc, name: temperature, value: 100 }\n  - set-control: { part-id: imu, name: accelX, value: 0 }\n  - set-control: { part-id: imu, name: accelY, value: 1 }\n  - touch-press: { part-id: tft, x: 24, y: 32 }\n  - wait-serial: { text: ok }\n',
    });
    const at = (id: string) => names.get(id)!;
    expect(hands[at('ntc')]!.turned).toBeCloseTo(2 / 3, 2);
    expect(hands[at('imu')]!.sense).toEqual({ celsius: 24, roll: 0, pitch: -90 });
    expect(hands[at('dht')]!.sense).toEqual({ celsius: -5, humidity: 40 });
    const [{ checks, notes }] = scenarios as [(typeof scenarios)[0]];
    expect(notes).toEqual([]);
    // Theirs has 697 ohms at 100 °C, ours 674.
    expect(checks[1]!.hold![at('ntc')]!.turned).toBeCloseTo(0.993, 3);
    expect(checks[1]!.hold![at('imu')]!.sense).toMatchObject({ roll: 90, pitch: 0 });
    // The glass counts from the corner at the bottom right.
    expect(checks[1]!.hold![at('tft')]!.finger).toEqual([0.9, 0.9]);
    expect(checks[1]!.until).toEqual(['ok']);
    // The steps of the thermistor are those of the catalogue.
    expect(load('adafruit/372-thermistor').varies!.steps.map((s) => s.ohms)).toEqual(WARM.map(([, ohms]) => ohms));
  });

  it('names what it does not know, with its place', () => {
    const { scenarios } = open({ 'diagram.json': diagram([UNO]), 'sketch.ino': '//', 'a.yaml': 'name: a\nsteps:\n  - dance: 3\n  - expect-pin: { part-id: nobody, pin: 1, value: 1 }\n  - delay: 90s\n', 'b.yaml': 'steps:\n  - delay: 1\n   - x: "\n' });
    expect(scenarios[0]!.notes.map((n) => n.en)).toEqual(['a.yaml, step 1: there is no match for the step "dance" here.', 'a.yaml, step 2: the circuit has no part "nobody".']);
    expect(scenarios[0]!.checks).toEqual([{ run: 60 }, { run: 30 }]);
    expect(scenarios[0]!.places).toEqual(['1-3', '4']);
    expect(scenarios[1]!.notes[0]!.en).toBe('b.yaml, line 3: this line stands too far to the right');
  });
});

describe('small formats', () => {
  it('reads what TOML files of this kind hold', () => {
    const t = readToml('[wokwi]\nversion = 1\nfirmware = \'a\\b.hex\' # why\ngdbServerPort=3333\nrfc = true\n[[net.forward]]\nfrom = "localhost:8180"\n\n[[net.forward]]\nfrom = "x"\nlist = [1,\n2]\n');
    expect(t.wokwi).toEqual([{ version: 1, firmware: 'a\\b.hex', gdbServerPort: 3333, rfc: true }]);
    expect(t['net.forward']).toHaveLength(2);
  });

  it('reads YAML with lists, pairs, brackets and texts', () => {
    expect(readYaml('a: 1\nb:\n- x: "q: # no"\n  y: [1, two, {z: \'it\'\'s\'}]\n-\n  - 3\nc: |\n  one\n   two\nd: >-\n  one\n  two\ne:\n')).toEqual({ a: 1, b: [{ x: 'q: # no', y: [1, 'two', { z: "it's" }] }, [3]], c: 'one\n two\n', d: 'one two', e: null });
    expect(readYaml('')).toBeNull();
    for (const bad of ['a: [1', 'a: "x', '\ta: 1', 'a: &b 1', `a: ${'['.repeat(50)}`, 'a: 1\n  b: 2']) expect(() => readYaml(bad)).toThrow(/line/);
    expect(({} as Record<string, unknown>).x).toBeUndefined();
    readYaml('__proto__:\n  x: 1\n');
    expect(({} as Record<string, unknown>).x).toBeUndefined();
  });

  it('knows times and names of libraries', () => {
    expect([secondsOf('500ms'), secondsOf('2s'), secondsOf(20), secondsOf('10us'), secondsOf('soon')]).toEqual([0.5, 2, 0.02, expect.closeTo(0.00001, 9), undefined]);
    expect(whichLibraries(readNames('adafruit gfx library\nTM1637\nNope'), ['Adafruit_GFX.h', 'TM1637Display.h']).map((l) => l.header)).toEqual(['Adafruit_GFX.h', 'TM1637Display.h', undefined]);
  });
});

describe('archives', () => {
  const bytes = (n: number) => Uint8Array.from({ length: n }, (_, i) => (i * 7) & 255);

  it('are written and read again', async () => {
    const files = new Map<string, string | Uint8Array>([['ödev/diagram.json', '{}'], ['ödev/a/b.bin', bytes(3000)], ['ödev/empty.txt', '']]);
    const back = await unzip(zip(files));
    expect(back.map((f) => f.name)).toEqual([...files.keys()]);
    expect(back[1]!.data).toEqual(bytes(3000));
    expect(withoutFolder(back, /^diagram\.json$/).map((f) => f.name)).toEqual(['diagram.json', 'a/b.bin', 'empty.txt']);
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
  });

  it('are refused when they are broken, and never lead outside', async () => {
    const good = zip(new Map([['../evil.txt', 'x'], ['/etc/x', 'x'], ['C:/x', 'x'], ['a\\..\\x', 'x'], ['ok.txt', 'x'], ['OK.txt', 'twin']]));
    expect((await unzip(good)).map((f) => f.name)).toEqual(['ok.txt']);
    const broken = zip(new Map([['a.txt', 'hello']]));
    broken[37] = 0x4a;
    await expect(unzip(broken)).rejects.toThrow('structure');
    await expect(unzip(new Uint8Array(100))).rejects.toThrow('structure');
    await expect(unzip(new Uint8Array(5))).rejects.toThrow();
    // Ten million zeros in ten thousand bytes.
    const packed = deflateRawSync(new Uint8Array(10_000_000));
    const bomb = zip(new Map([['a.txt', new Uint8Array(packed)]]));
    const view = new DataView(bomb.buffer);
    const list = 30 + 5 + packed.length;
    for (const at of [8, list + 10]) view.setUint16(at, 8, true);
    await expect(unzip(bomb)).rejects.toThrow('too big');
  });

  it('keeps texts of a card as texts and everything else in base 64', () => {
    expect(cardFile('a.txt', new TextEncoder().encode('ğ\n'))).toEqual({ name: 'a.txt', text: 'ğ\n' });
    expect(cardFile('a.bin', new Uint8Array([0, 1, 254])).data).toBe('AAH+');
    const project = (stored: unknown) => () => readProject(JSON.stringify({ format: 1, name: '', items: [{ uid: 'a', item: 'x/y', at: [0, 0], rot: 0, stored }], wires: [] }));
    expect(project([{ name: 'a', text: 'x' }])().items[0]!.stored).toEqual([{ name: 'a', text: 'x' }]);
    for (const bad of [3, [{ name: '../a', text: '' }], [{ name: 'a' }], [{ name: 'a', data: '?' }], [{ name: 'a', text: '' }, { name: 'A', text: '' }], [{ name: 'a', text: 'x'.repeat(500_000) }]]) expect(project(bad)).toThrow();
  });
});
