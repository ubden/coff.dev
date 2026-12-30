import { describe, expect, it } from 'vitest';
import { Trial } from './show.ts';
const glass = (t: Trial) => { const p = t.rig.wiring.device('d')!.picture()!; return (x: number, y: number) => [...p.pixels.slice((y * p.width + x) * 4, (y * p.width + x) * 4 + 4)]; };
const lcd = ['u:5V d:VDD', 'u:GND1 d:VSS', 'u:D13 d:E', 'u:D11 d:RW', 'u:D10 d:RS', 'u:D8 d:RST', 'u:GND2 d:PSB', 'u:5V d:BLA', 'u:GND1 d:BLK'];
const nokia = ['u:3V3 d:VCC', 'u:GND1 d:GND', 'u:3V3 d:BL', 'u:D13 d:CLK', 'u:D11 d:DIN', 'u:D5 d:DC', 'u:D4 d:CE', 'u:D3 d:RST'];
const DRAW = 'u8g2.setFont(u8g2_font_ncenB08_tr); u8g2.drawFrame(0, 0, u8g2.getDisplayWidth(), u8g2.getDisplayHeight()); u8g2.drawPixel(5, 37);';
const go = (make: string, d: string, wires: string[], loop = false) => new Trial({ u: 'arduino/uno-r3', d } as { u: 'arduino/uno-r3'; d: 'generic/lcd12864-st7920' }, wires, `
#include <Arduino.h>
#include <U8g2lib.h>
#include <SPI.h>
${make}
void setup() { Serial.begin(9600); Serial.println(1); Serial.println(u8g2.begin()); ${loop ? '' : `u8g2.clearBuffer(); ${DRAW} u8g2.sendBuffer();`} }
void loop() { ${loop ? `u8g2.firstPage(); do { ${DRAW} } while (u8g2.nextPage());` : ''} }`).run(3);
describe('U8g2 without I2C', () => {
  it.each([['F_SW_SPI u8g2(U8G2_R0, 13, 11, 10, 8);', false], ['F_HW_SPI u8g2(U8G2_R0, 10, 8);', false], ['1_HW_SPI u8g2(U8G2_R0, 10, 8);', true], ['2_SW_SPI u8g2(U8G2_R0, /* clock=*/ 13, /* data=*/ 11, /* CS=*/ 10);', true]])('ST7920 %s', (c, loop) => {
    const t = go(`U8G2_ST7920_128X64_${c}`, 'generic/lcd12864-st7920', lcd, loop);
    const at = glass(t);
    const on = (x: number, y: number) => at(x, y)[0]! > 128;
    expect(t.notes).toEqual([]);
    expect([on(0, 0), on(127, 0), on(0, 63), on(127, 63), on(5, 37), on(6, 37), on(5, 5), on(1, 1), on(126, 62), on(64, 31)]).toEqual([true, true, true, true, true, false, false, false, false, false]);
  });
  it.each([['F_4W_SW_SPI u8g2(U8G2_R0, 13, 11, 4, 5, 3);', false], ['F_4W_HW_SPI u8g2(U8G2_R0, 4, 5, 3);', false], ['1_4W_SW_SPI u8g2(U8G2_R0, 13, 11, 4, 5, 3);', true]])('PCD8544 %s', (c, loop) => {
    const t = go(`U8G2_PCD8544_84X48_${c}`, 'generic/nokia-5110-84x48', nokia, loop);
    const at = glass(t);
    const on = (x: number, y: number) => at(x + 13, y + 8)[1]! < 100;
    expect(t.notes).toEqual([]);
    expect([on(0, 0), on(83, 0), on(0, 47), on(83, 47), on(5, 37), on(6, 37), on(5, 5)]).toEqual([true, true, true, true, true, false, false]);
  });
});
