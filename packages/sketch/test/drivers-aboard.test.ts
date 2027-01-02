import { describe, expect, it } from 'vitest';
import { Trial } from './show.ts';

const MOTOR = 'generic/dc-motor-130';

/** Volts between the two screws of a motor on a board, after the program ran for a moment. */
function turn(board: string, screws: readonly [string, string], setup: string, wires: string[] = [], parts: Record<string, string> = {}): number {
  const t = new Trial({ u: board, m: MOTOR, ...parts }, [`u:${screws[0]} m:M1`, `u:${screws[1]} m:M2`, ...wires], `void setup() { ${setup} }\nvoid loop() {}`);
  t.run(0.5);
  const look = t.rig.bench.look();
  return Math.round(((look.volts('m', 'M1') ?? NaN) - (look.volts('m', 'M2') ?? NaN)) * 10) / 10 + 0;
}
const out = (...pins: number[]): string => pins.map((p) => `pinMode(${p}, OUTPUT);`).join(' ');

describe('motors on the screws of a board', () => {
  it('turn both ways on the Maker Pi RP2040 and stop with both pins low', () => {
    const at = (code: string): number => turn('cytron/maker-pi-rp2040', ['M1A', 'M1B'], `${out(8, 9)} ${code}`);
    expect([at('digitalWrite(8, HIGH);'), at('digitalWrite(9, HIGH);'), at('')]).toEqual([4.5, -4.5, 0]);
  });
  it('have pins of their own for each motor', () => {
    expect(turn('cytron/maker-pi-rp2040', ['M2A', 'M2B'], `${out(8, 9, 10, 11)} digitalWrite(10, HIGH);`)).toBe(4.5);
    expect(turn('cytron/maker-pi-rp2040', ['M2A', 'M2B'], `${out(8, 9, 10, 11)} digitalWrite(8, HIGH);`)).toBe(0);
    expect(turn('cytron/motion-2350-pro', ['M4A', 'M4B'], `${out(14, 15)} digitalWrite(15, HIGH);`)).toBe(-4.5);
  });
  it('need a battery on the boards whose USB does not feed them', () => {
    const battery = { b: 'generic/battery-9v' };
    const code = `${out(4, 5)} digitalWrite(4, HIGH); digitalWrite(5, HIGH);`;
    expect(turn('dfrobot/romeo-ble', ['M1+', 'M1-'], code)).toBe(0);
    expect(turn('dfrobot/romeo-ble', ['M1+', 'M1-'], code, ['b:+ u:M-VIN', 'b:- u:M-GND'], battery)).toBeGreaterThan(5);
  });
  it('follow speed and direction on the Romeo ESP32-S3, from VIN over the jumper or from VM', () => {
    const battery = { b: 'generic/battery-9v' };
    const code = (way: string): string => `${out(12, 13)} digitalWrite(13, ${way}); digitalWrite(12, HIGH);`;
    for (const [plus, minus] of [['VIN', 'VIN-'], ['VM', 'VM-']] as const) {
      const wires = [`b:+ u:${plus}`, `b:- u:${minus}`];
      expect(turn('dfrobot/romeo-esp32-s3', ['M1+', 'M1-'], code('HIGH'), wires, battery)).toBeGreaterThan(5);
      expect(turn('dfrobot/romeo-esp32-s3', ['M1+', 'M1-'], code('LOW'), wires, battery)).toBeLessThan(-5);
    }
    expect(turn('dfrobot/romeo-esp32-s3', ['M1+', 'M1-'], code('HIGH'))).toBe(0);
  });
  it('run slower with PWM', () => {
    const full = turn('cytron/maker-pi-rp2040', ['M1A', 'M1B'], `${out(8, 9)} analogWrite(8, 255);`);
    const half = turn('cytron/maker-pi-rp2040', ['M1A', 'M1B'], `${out(8, 9)} analogWrite(8, 128);`);
    expect(half).toBeGreaterThan(0.5);
    expect(half).toBeLessThan(full);
  });
});

describe('the relays of the Olimex ESP32-EVB', () => {
  const relay = (setup: string): [number, number] => {
    const t = new Trial({ u: 'olimex/esp32-evb', r: 'generic/resistor', s: 'generic/resistor' }, ['u:5V_1 u:COM1', 'u:NO1 r:1', 'r:2 u:GND', 'u:NC1 s:1', 's:2 u:GND'], `void setup() { ${setup} }\nvoid loop() {}`);
    t.run(0.5);
    const look = t.rig.bench.look();
    return [Math.round(look.volts('r', '1') ?? NaN), Math.round(look.volts('s', '1') ?? NaN)];
  };
  it('join COM to NC at rest and to NO once the pin is high', () => {
    expect(relay('pinMode(32, OUTPUT);')).toEqual([0, 5]);
    expect(relay('pinMode(32, OUTPUT); digitalWrite(32, HIGH);')).toEqual([5, 0]);
    expect(relay('pinMode(33, OUTPUT); digitalWrite(33, HIGH);')).toEqual([0, 5]);
  });
});
