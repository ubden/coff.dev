import { describe, expect, it } from 'vitest';
import { checkProject, type Finding } from '../src/index.ts';
import { build } from './desk.ts';

/** What the rules say about real parts that are wired in a certain way. */
const says = (parts: Parameters<typeof build>[0], wires: string[]): Finding[] => {
  const { project, items } = build(parts, wires);
  return checkProject(project, items);
};
const about = (rule: string, ...args: Parameters<typeof says>): Finding[] => says(...args).filter((f) => f.rule === rule);

const uno = 'arduino/uno-r3';
const ohms = (value: number): [string, { ohms: number }] => ['generic/resistor', { ohms: value }];

describe('an open output whose module brings the resistor along', () => {
  const sensor = ['u:5V s:VCC', 'u:GND1 s:GND', 's:ALE u:D3'];
  it('needs no other one', () => {
    expect(about('open-output', { u: uno, s: 'dfrobot/sen0435' }, sensor)).toEqual([]);
  });
});

describe('a level shifter', () => {
  const both = ['u:5V s:HV', 'u:3V3 s:LV', 'u:GND1 s:GND'];
  it('gives each side the voltage of its own supply', () => {
    // A display for 3.3 V on the low side of the shifter, a clock for 5 V on the high side.
    const wires = [...both, 'u:A4 s:HV1', 'u:A5 s:HV2', 's:LV1 d:SDA', 's:LV2 d:SCL', 'u:3V3 d:VCC', 'u:GND2 d:GND'];
    expect(about('bus-volts', { u: uno, s: 'sparkfun/logic-level-converter', d: 'generic/gy-bmp280' }, wires)).toEqual([]);
  });

  it('pulls a chip for 3.3 V too high when its low side hangs on 5 V, or when the two sides are swapped', () => {
    for (const shifter of ['generic/level-shifter-8-bss138', 'sparkfun/logic-level-converter', 'adafruit/bss138-level-shifter-4']) {
      const [high, low] = shifter.startsWith('adafruit') ? ['B', 'A'] : ['HV', 'LV'];
      const lines = ['u:GND1 s:GND', `u:A4 s:${high}1`, `u:A5 s:${high}2`, `s:${low}1 d:SDA`, `s:${low}2 d:SCL`, 'u:3V3 d:VDD', 'u:GND2 d:GND'];
      const side = (hv: string, lv: string) => about('shifter-side', { u: uno, s: shifter, d: 'generic/aht20-bmp280' }, [...lines, `u:${hv} s:HV`, `u:${lv} s:LV`]);
      expect(side('5V', '3V3')).toEqual([]);
      for (const hv of ['5V', '3V3']) {
        const [found, ...more] = side(hv, '5V');
        expect(more).toEqual([]);
        expect(found?.text.en).toContain('LV of ');
        expect(found?.text.en).toContain('survives 3.6 V at most');
      }
    }
    // One with its own 3.3 V cannot be wired that way.
    const own = ['u:5V s:AVCC', 'u:GND1 s:AGND', 'u:A4 s:ASDA', 'u:A5 s:ASCL', 's:BVCC d:VDD', 's:BGND d:GND', 's:BSDA d:SDA', 's:BSCL d:SCL'];
    expect(says({ u: uno, s: 'generic/i2c-level-converter-regulator', d: 'generic/aht20-bmp280' }, own)).toEqual([]);
  });

  it('is named with the side that has no power', () => {
    const [found, ...more] = about('no-supply', { u: uno, s: 'sparkfun/logic-level-converter' }, ['u:5V s:HV', 'u:GND1 s:GND']);
    expect(more).toEqual([]);
    expect(found?.pins).toEqual([['s', 'LV']]);
    expect(found?.text.en).toContain('LV');
  });
});

describe('a part with several supply pins', () => {
  const scale = { u: uno, h: 'sparkfun/hx711-amplifier' };
  const signal = ['u:GND1 h:GND', 'u:D2 h:DAT', 'u:D3 h:CLK'];
  it('misses the one that nothing leads to', () => {
    expect(about('no-supply', scale, [...signal, 'u:5V h:VCC']).map((f) => f.pins)).toEqual([[['h', 'VDD']]]);
    expect(about('no-supply', scale, [...signal, 'u:5V h:VDD']).map((f) => f.pins)).toEqual([[['h', 'VCC']]]);
    expect(about('no-supply', scale, [...signal, 'u:5V h:VDD', 'u:5V h:VCC'])).toEqual([]);
  });
});

describe('two regulators for the same voltage', () => {
  const boards = { u: uno, e: 'espressif/esp32-devkitc-v4' };
  it('are told when their outputs are joined', () => {
    const [found, ...more] = about('two-regulators', boards, ['u:GND1 e:GND1', 'u:3V3 e:3V3']);
    expect(more).toEqual([]);
    expect(found).toMatchObject({ level: 'caution', pins: [['u', '3V3'], ['e', '3V3']] });
  });
  it('are nothing to talk about when only the grounds are joined, or when one of them feeds the other', () => {
    expect(about('two-regulators', boards, ['u:GND1 e:GND1'])).toEqual([]);
    const supply = ['b:+ m:VIN', 'b:- m:GND', 'm:GND.1 e:GND1', 'm:3V3.1 e:3V3'];
    expect(about('two-regulators', { b: 'generic/battery-9v', m: 'generic/mb102-supply', e: 'espressif/esp32-devkitc-v4' }, supply)).toEqual([]);
  });
});

describe('LEDs in one housing that share their minus', () => {
  const all = ['u:D9 a:1', 'a:2 l:R', 'u:D10 b:1', 'b:2 l:G', 'u:D11 c:1', 'c:2 l:B'];
  const lamp = (r: number) => ({ u: uno, l: 'generic/led-rgb-5mm', a: ohms(r), b: ohms(r), c: ohms(r) });
  it('carry too much through that leg when a pin has to take it all', () => {
    const [found, ...more] = about('pin-current', lamp(220), [...all, 'l:K u:D8']);
    expect(more).toEqual([]);
    expect(found?.pins).toContainEqual(['u', 'D8']);
    expect(found?.text.en).toMatch(/all the lights/);
  });
  it('are fine at ground and with large resistors', () => {
    expect(about('pin-current', lamp(220), [...all, 'l:K u:GND1'])).toEqual([]);
    expect(about('pin-current', lamp(2200), [...all, 'l:K u:D8'])).toEqual([]);
  });
});

describe('a button module that is fed the other way round', () => {
  const button = { u: uno, s: 'joy-it/sbc-button2' };
  it('may be tried: it works the other way round', () => {
    const found = says(button, ['u:GND1 s:VCC', 'u:5V s:GND', 's:S1 u:D2']);
    expect(found.map((f) => [f.rule, f.level])).toEqual([['turned-switch', 'info']]);
    expect(found[0]!.text.en).toContain('you read 0 while it is pressed');
  });
  it('is nothing to talk about the right way round, and a part with a chip stays a danger', () => {
    expect(says(button, ['u:5V s:VCC', 'u:GND1 s:GND', 's:S1 u:D2'])).toEqual([]);
    expect(about('swapped-supply', { u: uno, s: 'generic/hc-sr04' }, ['u:GND1 s:VCC', 'u:5V s:GND']).map((f) => f.level)).toEqual(['danger']);
  });
});

describe('false alarms that are gone', () => {
  it('a speed wire of a fan may hang on a pin with the resistor of the chip', () => {
    const fan = ['u:5V f:VCC', 'u:GND1 f:GND', 'u:D2 f:RPM'];
    expect(about('open-output', { u: uno, f: 'noctua/nf-a4x10-flx' }, fan).map((f) => f.level)).toEqual(['info']);
  });
  it('a light that is fed by a solar cell alone has a supply, even if nobody knows how much', () => {
    const wires = ['p:+ r:1', 'r:2 l:A', 'l:K p:-'];
    expect(says({ p: 'voltaic/p122-solar-panel', r: ohms(100), l: 'generic/led-5mm' }, wires).filter((f) => /no-/.test(f.rule))).toEqual([]);
  });
  it('a sensor whose maker does not say what it takes may be fed from a pin', () => {
    const wires = ['u:D7 s:3V', 'u:GND1 s:GND', 'u:A0 s:OUT'];
    expect(about('no-supply', { u: uno, s: 'adafruit/simple-soil-moisture' }, wires)).toEqual([]);
  });

  it('sees the supply behind a fuse', () => {
    const parts = { a: 'mean-well/gst25a12-p1j', f: 'schurter/ogn', m: 'noctua/nf-a4x10-flx' };
    expect(about('no-supply', parts, ['a:+ f:1', 'f:2 m:VCC', 'a:- m:GND'])).toEqual([]);
    expect(about('no-supply', parts, ['a:+ f:1', 'a:- m:GND', 'f:2 m:RPM'])).toHaveLength(1);
  });
});

describe('a resistor with a very small value', () => {
  it('stays what it is and protects nothing', () => {
    const wires = ['u:5V r:1', 'r:2 l:A', 'l:K u:GND1'];
    const levels = says({ u: uno, r: ohms(0.1), l: 'generic/led-5mm' }, wires).map((f) => f.level);
    expect(levels).toContain('danger');
  });
});
