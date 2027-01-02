import { fitPart } from '@coff/project';
import { describe, expect, it } from 'vitest';
import { load } from '../../project/test/desk.ts';
import { Trial } from './show.ts';

/** The units of M5Stack on its boards, with the wires that the app suggests. */

const UNIT = 'm5stack/unit-accel';
// The pins of the red socket, as the maker gives them for each board.
const BOARDS: [board: string, sda: number, scl: number][] = [['core-basic', 21, 22], ['stickc-plus2', 32, 33], ['atoms3', 2, 1], ['atoms3-lite', 2, 1], ['atom-lite', 26, 32], ['stamp-s3', 13, 15]];

describe('a unit on the red socket', () => {
  it.each(BOARDS)('of %s', (name, sda, scl) => {
    const board = `m5stack/${name}`;
    const wires = fitPart(load(UNIT), load(board)).wiring.map(([own, pin]) => `u:${pin} s:${own}`);
    const read = (setup: string, more: string) => {
      const t = new Trial({ u: board, s: UNIT }, wires, `#include <M5Unified.h>\n#include <Wire.h>\nvoid setup() { Serial.begin(115200); M5.begin(); ${setup} ${more} }\nvoid loop() {}`).run(0.8);
      expect(t.notes).toEqual([]);
      return t.text.trim();
    };
    expect(read('M5.Ex_I2C.begin();', 'Serial.println(M5.Ex_I2C.readRegister8(0x53, 0x00, 400000), HEX);')).toBe('E5');
    expect(read(`Wire.begin(${sda}, ${scl});`, 'Wire.beginTransmission(0x53); Wire.write(0x00); Wire.endTransmission(false); Wire.requestFrom(0x53, 1); Serial.println(Wire.read(), HEX);')).toBe('E5');
  });
});
