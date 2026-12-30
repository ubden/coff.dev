import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { STD } from '../src/libraries/std.ts';
import { plain } from './plain.ts';

const folder = join(import.meta.dirname, 'samples');
const read = (file: string) => readFileSync(join(folder, file), 'utf8').replace(/\r/g, '');

describe('a program prints what a real compiler makes of it', () => {
  for (const file of readdirSync(folder).filter((f) => f.endsWith('.ino')))
    it(file, () => {
      const wanted = read(file.replace('.ino', '.txt'));
      const { out, problem } = plain(read(file), { wide: true, ms: 4000, libraries: STD });
      expect(problem).toBeUndefined();
      expect(out.slice(0, wanted.length)).toBe(wanted);
    });
});

describe('on a small board', () => {
  const print = (code: string) => {
    const { out, problem } = plain(`void setup() { Serial.begin(115200); ${code} }\nvoid loop() {}`);
    expect(problem).toBeUndefined();
    return out.trimEnd().split('\n');
  };
  it('has whole numbers of 16 bits', () => {
    expect(print('int a = 32767; a++; Serial.println(a); Serial.println(sizeof(int)); Serial.println(200 * 200); long b = 200L * 200; Serial.println(b); unsigned int c = 0; c--; Serial.println(c); Serial.println(1 << 15);')).toEqual(['-32768', '2', '-25536', '40000', '65535', '-32768']);
  });
  it('has char with a sign and double as short as float', () => {
    expect(print('char c = 200; Serial.println((int)c); Serial.println(sizeof(double)); double d = 0.1; Serial.println(d * 3, 9); float f = 16777217; Serial.println(f, 0);')).toEqual(['-56', '4', '0.300000012', '16777216']);
  });
  it('leaves %f out of sprintf', () => expect(print('char b[20]; sprintf(b, "%.1f", 2.5); Serial.println(b);')).toEqual(['?']));
  it('has dtostrf instead', () => expect(print('char b[20]; dtostrf(2.456, 6, 1, b); Serial.println(b);')).toEqual(['   2.5']));
  it('writes numbers with bits, letters and points', () => expect(print('Serial.println(B101); Serial.println(5, BIN); Serial.println(\'A\', DEC); Serial.println(3.14159, 4); Serial.print("ç"); Serial.println(strlen("ç"));')).toEqual(['5', '101', '65', '3.1416', 'ç2']));
});

describe('time', () => {
  it('goes on with delay, not faster and not slower', () => {
    const { out } = plain('void setup() { Serial.begin(115200); }\nvoid loop() { Serial.println(millis()); delay(100); }', { ms: 450 });
    const times = out.trim().split('\n').map(Number);
    expect(times).toHaveLength(5);
    times.forEach((t, i) => expect(Math.abs(t - i * 100)).toBeLessThan(3));
  });
  it('is spent waiting when the serial line cannot keep up', () => {
    // 100 lines of 12 bytes need 1.25 s at 9600 baud; only 64 bytes wait in the board.
    const { machine } = plain('void setup() { Serial.begin(9600); for (int i = 0; i < 100; i++) Serial.println("0123456789"); }\nvoid loop() { for (;;) ; }', { ms: 100 });
    expect(machine.time).toBeGreaterThan(90_000);
    const { out } = plain('void setup() { Serial.begin(9600); for (int i = 0; i < 100; i++) Serial.println("0123456789"); Serial.end(); }\nvoid loop() {}', { ms: 600 });
    expect(out.length).toBeGreaterThan(550);
    expect(out.length).toBeLessThan(700);
  });
  it('starts over after about 50 days', () => {
    const { out } = plain('void setup() { Serial.begin(9600); unsigned long last = 4294967000UL; unsigned long now = 200; Serial.println(now - last); }\nvoid loop() {}');
    expect(out.trim()).toBe('496');
  });
});

describe('reading from the computer', () => {
  it('takes lines, numbers and single characters', () => {
    const { out } = plain(
      `void setup() { Serial.begin(9600); String a = Serial.readStringUntil('\\n'); Serial.println("[" + a + "]"); int n = Serial.parseInt(); Serial.println(n * 2); while (Serial.available()) { char c = Serial.read(); Serial.print(c); } Serial.println(Serial.read()); }\nvoid loop() {}`,
      { input: 'on\n42;x', ms: 3000 },
    );
    expect(out).toBe('[on]\n84\n;x-1\n');
  });
  it('waits a second when the end of the line never comes', () => {
    const { out } = plain(`void setup() { Serial.begin(9600); String a = Serial.readStringUntil('\\n'); Serial.println(a); Serial.println(millis() / 100); }\nvoid loop() {}`, { input: 'half', ms: 1500 });
    expect(out).toBe('half\n10\n');
  });
});
