import { Bench } from '@coff/project';
import { describe, expect, it } from 'vitest';
import { build as desk } from '../../project/test/desk.ts';
import { build, Lines, Rig, type Language, type Sent } from '../src/index.ts';

const ESP = 'espressif/esp32-devkitc-v4';
const PICO = 'raspberry-pi/pico';
const UNO = 'arduino/uno-r3';

/** A board `u` with a program, and what its serial lines have sent. */
function on(board: string, source: string, parts: Record<string, string> = {}, wires: string[] = [], language: Language = 'arduino') {
  const { project, items } = desk({ u: board, ...parts }, wires);
  const built = build(source, items.get(board)!, language);
  if (built.problem) throw new Error(`${built.problem.line}: ${built.problem.text.en}`);
  const rig = new Rig(new Bench(project, items), new Map([['u', built.program!]]));
  const u = rig.controllers[0]!;
  const lines = (): Sent[] => (u.bus as Lines).sent;
  return { rig, u, lines, of: (pin: string) => lines().find((l) => l.pin === pin) };
}
/** Reads lines on a second port and answers them in both places. */
const ECHO = `void setup() { Serial.begin(115200); Serial2.begin(9600, SERIAL_8N1, 16, 17); Serial2.println("ready"); }
void loop() { if (Serial2.available()) { String s = Serial2.readStringUntil('\\n'); Serial.println("got " + s); Serial2.print("you said "); Serial2.println(s); } }`;

describe('the other serial lines of a board', () => {
  it('can be read although nobody listens', () => {
    const t = on(ESP, ECHO);
    t.rig.run(0.1);
    expect(t.lines()).toEqual([{ pin: 'GPIO17', bytes: 'ready\r\n', baud: 9600, to: [], into: 'GPIO16' }]);
  });

  it('take what somebody writes', () => {
    const t = on(ESP, ECHO);
    t.rig.run(0.1);
    t.u.sendOver('GPIO17', 'hello');
    t.rig.run(0.1);
    expect(t.u.text).toBe('got hello\n');
    expect(t.of('GPIO17')!.bytes).toBe('ready\r\nyou said hello\r\n');
  });

  it('name the part that listens, and leave its line to it', () => {
    const t = on(ESP, 'void setup() { Serial2.begin(9600, SERIAL_8N1, 16, 17); Serial2.print("AT\\r\\n"); }\nvoid loop() {}', { g: 'generic/hc-05-module' }, ['g:VCC u:5V', 'g:GND u:GND1', 'g:RXD u:GPIO17', 'g:TXD u:GPIO16']);
    t.rig.run(0.1);
    expect(t.of('GPIO17')).toMatchObject({ bytes: 'AT\r\n', to: ['g'] });
    expect(t.of('GPIO17')!.into).toBeUndefined();
    // What is written to a line that belongs to somebody else goes nowhere.
    t.u.sendOver('GPIO17', 'x');
    t.rig.run(0.1);
    expect(t.u.problem).toBeUndefined();
  });

  it('do not show the one to the computer twice', () => {
    const t = on(UNO, '#include <SoftwareSerial.h>\nSoftwareSerial soft(10, 11);\nvoid setup() { Serial.begin(9600); Serial.println("usb"); soft.begin(4800); soft.print("soft"); }\nvoid loop() { if (soft.available()) Serial.write(soft.read()); }');
    t.rig.run(0.1);
    expect(t.lines()).toMatchObject([{ bytes: 'soft', baud: 4800 }]);
    t.u.sendOver(t.lines()[0]!.pin, 'abc', '');
    t.rig.run(0.1);
    expect(t.u.text).toBe('usb\nabc');
  });

  it('work in MicroPython', () => {
    const t = on(PICO, 'from machine import UART, Pin\nimport time\nu = UART(1, 9600, tx=Pin(4), rx=Pin(5))\nu.write("hi\\n")\nwhile True:\n    if u.any():\n        print(u.read())\n    time.sleep_ms(20)\n', {}, [], 'python');
    t.rig.run(0.1);
    expect(t.lines()).toMatchObject([{ pin: 'GP4', bytes: 'hi\n', to: [], into: 'GP5' }]);
    t.u.sendOver('GP4', 'ok');
    t.rig.run(0.1);
    expect(t.u.text).toBe("b'ok\\n'\n");
  });

  it('keep only the last of a long talk', () => {
    const t = on(ESP, 'void setup() { Serial2.begin(921600, SERIAL_8N1, 16, 17); }\nvoid loop() { Serial2.print("0123456789"); }');
    t.rig.run(0.6);
    expect(t.of('GPIO17')!.bytes).toHaveLength(20000);
    expect(t.of('GPIO17')!.bytes).toMatch(/^(\d+)$/);
  });
});
