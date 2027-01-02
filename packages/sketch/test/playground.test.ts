import { describe, expect, it } from 'vitest';
import { Trial } from './show.ts';

const START = '#include <Adafruit_CircuitPlayground.h>\n';
const BOARDS = [['Express', 'adafruit/circuit-playground-express'], ['Bluefruit', 'adafruit/circuit-playground-bluefruit']] as const;
const on = (board: string, setup: string, loop = '') => new Trial({ u: board }, [], `${START}void setup() { Serial.begin(115200); CircuitPlayground.begin(); ${setup} }\nvoid loop() { ${loop} }`);

describe.each(BOARDS)('The library of the Circuit Playground %s', (_name, board) => {
  it('reads the buttons, the lever, the tilt and the light of the board', () => {
    const t = on(board, '', 'Serial.print(CircuitPlayground.leftButton()); Serial.print(CircuitPlayground.rightButton()); Serial.print(CircuitPlayground.slideSwitch()); Serial.print(" "); Serial.println(CircuitPlayground.motionZ(), 1); delay(100);');
    t.run(0.45);
    expect(t.text).toMatch(/^001 9\.8\n/m);
    t.hold('u', { pressed: ['D5', 'D7'], sense: { roll: 180 } });
    t.run(0.5);
    expect(t.text.split('\n').at(-2)!.trim()).toBe('010 -9.8');
    expect(t.notes).toEqual([]);
  });

  it('lights the ten lights at once, without show()', () => {
    const t = on(board, 'CircuitPlayground.setBrightness(255); CircuitPlayground.setPixelColor(0, 255, 0, 0); CircuitPlayground.setPixelColor(9, CircuitPlayground.colorWheel(0));');
    t.run(0.3);
    expect(t.text).toBe('');
    expect(['0', '5', '9'].map((n) => Number((t.rig.wiring.device('u')?.light(n)?.level ?? 0) > 0))).toEqual([1, 0, 1]);
  });

  it('plays a note, which takes twice its time unless told otherwise', () => {
    const t = on(board, 'unsigned long a = millis(); CircuitPlayground.playTone(440, 100, false); unsigned long b = millis(); CircuitPlayground.playTone(880, 100); Serial.print(b - a); Serial.print(" "); Serial.println(millis() - b);');
    t.run(0.08);
    expect(t.rig.bench.sound('u')?.hertz).toBeCloseTo(440, -1);
    t.run(0.6);
    expect(t.text.trim()).toBe('100 200');
  });

  it('feels a finger on its pads and hears how loud it is', () => {
    const t = on(board, '', 'Serial.print(CircuitPlayground.readCap(1)); Serial.print(" "); Serial.print(CircuitPlayground.readCap(6)); Serial.print(" "); Serial.println((int)CircuitPlayground.mic.soundPressureLevel(50));');
    t.hold('u', { sense: { loudness: 50 } });
    t.run(0.3);
    const rest = t.text.split('\n').at(-2)!.trim().split(' ').map(Number);
    t.hold('u', { touched: ['A1'], sense: { loudness: 90 } });
    t.run(0.3);
    const held = t.text.split('\n').at(-2)!.trim().split(' ').map(Number);
    expect(held[1]! - rest[1]!).toBeGreaterThan(300);
    expect(Math.abs(held[0]! - rest[0]!)).toBeLessThan(40);
    expect(rest[2]).toBeGreaterThan(70);
    expect(rest[2]).toBeLessThan(80);
    expect(held[2]).toBeGreaterThan(108);
  });
});

it('gives the temperature, which comes out a little low on the Bluefruit as long as its core measures against 3.6 V', () => {
  const read = (board: string, first = '') => {
    const t = on(board, `${first} Serial.println(CircuitPlayground.temperature());`);
    t.hold('u', { sense: { celsius: 25 } });
    t.run(0.3);
    return Number(t.text);
  };
  expect(read(BOARDS[0][1])).toBeCloseTo(25, 0);
  expect(read(BOARDS[1][1])).toBeLessThan(23);
  expect(read(BOARDS[1][1], 'analogReference(AR_VDD4);')).toBeCloseTo(25, 0);
});

it('says on another board what the library is for', () => {
  expect(() => new Trial({ u: 'arduino/uno-r3' }, [], `${START}void setup() { CircuitPlayground.begin(); }\nvoid loop() {}`)).toThrow(/only for the Circuit Playground boards/);
});
