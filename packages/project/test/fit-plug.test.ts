import { describe, expect, it } from 'vitest';
import { fitPart } from '../src/index.ts';
import { load } from './desk.ts';

const wires = (part: string, board: string, busy: string[] = []) => Object.fromEntries(fitPart(load(part), load(board), new Set(busy)).wiring);

describe('a cable with four wires', () => {
  it('goes into the socket of the board', () => {
    expect(wires('m5stack/unit-dlight', 'm5stack/atoms3')).toEqual({ GND: 'GND2', '5V': '5V2', SDA: 'GPIO2', SCL: 'GPIO1' });
    expect(wires('m5stack/unit-oled', 'm5stack/stickc-plus2')).toEqual({ GND: 'GND2', '5V': '5V', SDA: 'GPIO32', SCL: 'GPIO33' });
    expect(wires('m5stack/unit-angle', 'm5stack/atom-lite')).toEqual({ GND: 'GND_2', '5V': '5V_2', OUT: 'GPIO32' });
    expect(wires('m5stack/unit-neohex', 'm5stack/atoms3-lite')).toMatchObject({ GND: 'GND2', '5V': '5V2', IN: 'GPIO2' });
  });

  it('takes other pins where those are in use, but shares a bus', () => {
    expect(wires('m5stack/unit-angle', 'm5stack/atom-lite', ['GPIO32'])['OUT']).toBe('GPIO33');
    expect(wires('m5stack/unit-dlight', 'm5stack/atoms3', ['GPIO1', 'GPIO2'])).toMatchObject({ SDA: 'GPIO2', SCL: 'GPIO1' });
  });

  it('does not bring a signal of 5 V to a board for 3.3 V', () => {
    expect(wires('elecrow/crowtail-am2302', 'm5stack/atom-lite')).toMatchObject({ VCC: '3V3', SIG: 'GPIO21' });
  });

  it('is nothing for a part whose legs go elsewhere', () => {
    expect(wires('generic/ssd1306-128x64-i2c', 'm5stack/atoms3')).toMatchObject({ SDA: 'GPIO38', SCL: 'GPIO39' });
  });
});

describe('a module of which the maker gives one voltage', () => {
  it('gets that voltage', () => {
    const fit = fitPart(load('m5stack/unit-env-pro'), load('m5stack/core-basic'));
    expect(Object.fromEntries(fit.wiring)).toMatchObject({ '5V': '5V', GND: 'GND' });
    expect(fit.rest).toEqual([]);
    expect(fit.reasons.map((r) => r.text.en)).toContain('Runs from the 5V pin (5 V).');
    // A board without 5 V does not do.
    const other = fitPart(load('m5stack/unit-env-pro'), { ...load('m5stack/core-basic'), pins: load('m5stack/core-basic').pins.filter((p) => p.volts !== 5) });
    expect(other.level).toBe('extra');
    expect(other.reasons[0]!.text.en).toBe('It needs 5 V and the board has no such power pin. It needs its own supply.');
  });

  it('does not say how high its signals are', () => {
    // A resistor inside lowers the 5 V, and the item only says so in words.
    expect(fitPart(load('m5stack/unit-angle'), load('m5stack/atom-lite')).reasons.map((r) => r.text.en)).toEqual(['Runs from the 5V pin (5 V).', 'The signal voltage of the part is not known.']);
  });

  it('does not hang on the battery while there is another pin', () => {
    expect(wires('m5stack/unit-neohex', 'm5stack/core-basic')['5V']).toBe('5V');
  });
});
