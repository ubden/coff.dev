import { describe, expect, it } from 'vitest';
import { buildNets, checkProject, pluggedHoles, snap, swapBoard, type PinUse, type Placed, type Swap } from '../src/index.ts';
import { build, load } from './desk.ts';

const ESP32 = 'espressif/esp32-devkitc-v4';
const [UNO, NANO, MEGA, PICO, D1, S3] = ['arduino/uno-r3', 'arduino/nano', 'arduino/mega-2560-rev3', 'raspberry-pi/pico', 'wemos/d1-mini', 'espressif/esp32-s3-devkitc-1'];
const RESISTOR = load('generic/resistor');

function swap(parts: Parameters<typeof build>[0], wires: string[], to: string, uses: Record<string, PinUse> = {}, resistor = false) {
  const { project, items } = build(parts, wires);
  const board = load(to);
  const out = swapBoard(project, items, 'u', board, new Map(Object.entries(uses)), resistor ? RESISTOR : undefined);
  const all = new Map([...items, [to, board], [RESISTOR.id, RESISTOR]]);
  /** Pin of the new board that this pin of a part is connected to. */
  const at = (uid: string, pin: string) => buildNets(out.project, all).of(uid, pin)?.contacts.filter((c) => c.placed.uid === 'u').map((c) => c.pin.id);
  return { ...out, before: project, items: all, at, pin: (id: string) => board.pins.find((p) => p.id === out.pins.find(([a]) => a === id)?.[1]) };
}
const rules = (s: Swap & { items: Map<string, ReturnType<typeof load>> }) => checkProject(s.project, s.items).filter((f) => f.level !== 'info').map((f) => f.rule);

describe('another board in the place of one', () => {
  it('keeps every pin where the names mean the same', () => {
    const s = swap({ u: UNO, r: 'generic/resistor', l: 'generic/led-5mm', p: 'generic/potentiometer' }, ['u:D9 r:1', 'r:2 l:A', 'l:K u:GND1', 'u:5V p:1', 'p:2 u:A0', 'p:3 u:GND2'], NANO, { D9: { pulses: true, drives: true }, A0: { reads: true } });
    expect(s.pins.filter(([a]) => /^[AD]\d/.test(a))).toEqual([['D9', 'D9'], ['A0', 'A0']]);
    expect([s.lost, s.project.wires.length]).toEqual([[], 6]);
  });

  it('leaves the project it was given alone and keeps the name and the program of the board', () => {
    const { project, items } = build({ u: UNO, b: 'generic/push-button-6mm' }, ['u:D2 b:1', 'b:2 u:GND1']);
    Object.assign(project.items[0]!, { name: 'Beyin', code: 'void loop() {}' });
    const copy = structuredClone(project);
    const { project: next } = swapBoard(project, items, 'u', load(ESP32));
    expect(project).toEqual(copy);
    expect(next.items[0]).toMatchObject({ uid: 'u', item: ESP32, name: 'Beyin', code: 'void loop() {}' });
  });

  it('puts a button of the old board on the button of the new one', () => {
    const wires = ['u:D9 r:1', 'r:2 l:A', 'l:K u:GND1'];
    const parts = { u: 'doit/esp32-devkit-v1', r: 'generic/resistor', l: 'generic/led-5mm' };
    const uses = { GPIO0: { drives: true }, D4: { drives: true } };
    const pin = (to: string) => swap(parts, wires.map((w) => w.replace('D9', 'D4')), to, uses).pins.find(([a]) => a === 'GPIO0')?.[1];
    expect([ESP32, 'espressif/esp32-c3-devkitm-1', D1, 'generic/blue-pill-f103c8'].map(pin)).toEqual(['GPIO0', 'GPIO9', undefined, undefined]);
    // A wire on that pin counts more than the button.
    const wired = swap({ u: ESP32, b: 'generic/push-button-6mm' }, ['u:GPIO0 b:1', 'b:3 u:GND1'], 'espressif/esp32-c3-devkitm-1', { GPIO0: { drives: true } });
    expect(wired.at('b', '1')).toHaveLength(1);
  });

  it('puts the two lines of a bus on the pair for it, also when they sat on other pins', () => {
    const s = swap({ u: PICO, d: 'generic/ssd1306-128x64-i2c' }, ['u:3V3 d:VCC', 'u:GND1 d:GND', 'u:GP26 d:SDA', 'u:GP27 d:SCL'], ESP32, { GP26: { drives: true }, GP27: { drives: true } });
    expect([s.at('d', 'SDA'), s.at('d', 'SCL')]).toEqual([['GPIO21'], ['GPIO22']]);
    expect(rules(s)).toEqual([]);
  });

  it('finds a pin that can do the same work', () => {
    const wires = ['u:A0 p:2', 'u:D9 r:1', 'r:2 l:A', 'l:K u:GND1', 'u:D2 b:1', 'b:2 u:GND2'];
    const uses = { A0: { reads: true }, D9: { pulses: true, drives: true }, D2: { wakes: true } };
    for (const to of [ESP32, S3, PICO, MEGA, 'arduino/uno-r4-wifi', 'generic/blue-pill-f103c8', 'seeed/xiao-esp32c3']) {
      const s = swap({ u: UNO, p: 'generic/potentiometer', r: 'generic/resistor', l: 'generic/led-5mm', b: 'generic/push-button-6mm' }, wires, to, uses);
      expect([to, s.lost]).toEqual([to, []]);
      expect(s.pin('A0')!.functions!.some((f) => f.startsWith('ADC')), to).toBe(true);
      expect(s.pin('D9')!.functions, to).toContain('PWM');
      expect(s.pin('D9')!.kind).toBe('io');
      // Only grounds may share a pin.
      const signals = s.pins.filter(([a]) => !a.startsWith('GND')).map(([, b]) => b);
      expect(new Set(signals).size).toBe(signals.length);
    }
  });

  it('keeps away from pins that the chip needs for itself', () => {
    const wires = Array.from({ length: 12 }, (_, i) => `u:D${i + 2} r${i}:1`);
    const s = swap({ u: UNO, ...Object.fromEntries(wires.map((_, i) => [`r${i}`, 'generic/resistor'])) }, wires, ESP32, Object.fromEntries(wires.map((_, i) => [`D${i + 2}`, { drives: true }])));
    expect(s.lost).toEqual([]);
    for (const [, id] of s.pins) {
      const pin = load(ESP32).pins.find((p) => p.id === id)!;
      expect(pin.kind, id).toBe('io');
      expect((pin.notes ?? []).filter((n) => n.level === 'danger'), id).toEqual([]);
      expect(['GPIO1', 'GPIO3'], id).not.toContain(id);
    }
  });

  it('puts a bus on the bus of the new board', () => {
    const s = swap({ u: UNO, o: 'generic/ssd1306-128x64-i2c' }, ['u:5V o:VCC', 'u:GND1 o:GND', 'u:A4 o:SDA', 'u:A5 o:SCL'], ESP32);
    expect([s.at('o', 'SDA'), s.at('o', 'SCL'), s.at('o', 'VCC')]).toEqual([['GPIO21'], ['GPIO22'], ['3V3']]);
    expect(rules(s)).toEqual([]);
  });

  it('gives sensors the voltage of the board and leaves motors on theirs', () => {
    const s = swap({ u: UNO, m: 'towerpro/sg90', p: 'generic/potentiometer', x: 'generic/breadboard-400' }, ['u:5V x:L+1', 'x:L+5 m:VCC', 'x:L+9 p:1', 'p:2 u:A0', 'm:Signal u:D9', 'm:GND u:GND1', 'p:3 u:GND2'], ESP32, { A0: { reads: true }, D9: { pulses: true } });
    expect([s.at('m', 'VCC'), s.at('p', '1')]).toEqual([['5V'], ['3V3']]);
    expect(s.calmed).toHaveLength(1);
    expect(rules(s)).not.toContain('too-many-volts');
  });

  it('makes a signal of 5 V small enough with two resistors', () => {
    const parts = { u: UNO, s: 'generic/hc-sr04' };
    const wires = ['u:5V s:VCC', 'u:GND1 s:GND', 'u:D7 s:Trig', 's:Echo u:D8'];
    const uses = { D7: { drives: true }, D8: {} };
    expect(rules(swap(parts, wires, ESP32, uses))).toContain('too-many-volts');
    const s = swap(parts, wires, ESP32, uses, true);
    expect(s.divided).toEqual([{ part: ['s', 'Echo'], pin: s.pin('D8')!.id, volts: 5, to: 3.33, ohms: [1000, 2000] }]);
    expect(s.project.items).toHaveLength(4);
    expect(rules(s)).toEqual([]);
    // A board that bears 5 V needs none.
    expect(swap(parts, wires, MEGA, uses, true).project.items).toHaveLength(2);
  });

  it('says what has no place', () => {
    const battery = swap({ u: UNO, b: 'generic/battery-9v' }, ['b:+ u:VIN', 'b:- u:GND1'], ESP32);
    expect(battery.lost).toEqual([{ pin: 'VIN', why: 'supply', volts: 9 }]);
    expect(battery.project.wires).toHaveLength(1);
    // The D1 mini measures at one pin only, and that pin cannot be read like a button.
    const two = swap({ u: UNO, p: 'generic/potentiometer', q: 'generic/potentiometer' }, ['p:2 u:A0', 'q:2 u:A1'], D1, { A0: { reads: true }, A1: { reads: true } });
    expect(two.lost.map((l) => l.why)).toEqual(['pins']);
  });

  it('takes a board out of the breadboard and gives it wires, unless the new one has the same legs', () => {
    // The Nano lies on its side, so that its legs go into the rows on both sides of the gap.
    const { project, items } = build({ x: 'generic/breadboard-830', u: NANO, b: 'generic/push-button-6mm' }, ['b:1 x:a14', 'b:2 u:GND1']);
    const [x, u] = [project.items[0]!, project.items[1]!];
    x.at = [0, 0];
    const lay = (rot: Placed['rot']) => {
      u.rot = rot;
      for (let left = 0; left < 60; left += 2.54)
        for (let top = 0; top < 30; top += 1.27) {
          u.at = [26.67 - 5.64 + left, top - 5.08];
          u.at = snap(u, items.get(NANO)!, project, items);
          if (pluggedHoles(u, items.get(NANO)!, x, items.get(x.item)!).length >= 28) return true;
        }
      return false;
    };
    expect(lay(90) || lay(270)).toBe(true);
    const [pin, hole] = pluggedHoles(u, items.get(NANO)!, x, items.get(x.item)!).find(([p]) => p === 'D5')!;
    project.wires[0]!.to = ['x', `${/^[a-e]/.test(hole) ? 'a' : 'j'}${hole.slice(1)}`];
    expect(pin).toBe('D5');
    const same = swapBoard(project, items, 'u', load('arduino/nano-every'), new Map([['D5', {}]]));
    expect(same.project.items.find((i) => i.uid === 'u')).toMatchObject({ at: u.at, rot: u.rot });
    expect(same.project.wires).toHaveLength(2);
    const other = swapBoard(project, items, 'u', load(ESP32), new Map([['D5', {}]]));
    const wire = other.project.wires.find((w) => w.from[0] === 'u' && w.to[1] === hole)!;
    expect([wire.from[1], wire.to[1]]).toEqual([other.pins.find(([a]) => a === 'D5')![1], hole]);
    const all = new Map([...items, [ESP32, load(ESP32)]]);
    expect(buildNets(other.project, all).of('b', '1')!.contacts.some((c) => c.placed.uid === 'u')).toBe(true);
  });

  it('puts the new board where nothing else lies', () => {
    const s = swap({ u: NANO, a: 'generic/breadboard-400', b: 'generic/breadboard-400' }, ['u:D2 a:a1', 'u:D3 b:a1'], MEGA, {});
    const board = s.project.items.find((i) => i.uid === 'u')!;
    const [w, h] = load(MEGA).size;
    for (const other of s.project.items.filter((i) => i.uid !== 'u')) {
      const o = s.items.get(other.item)!.size;
      const apart = board.at[0] + w <= other.at[0] || other.at[0] + o[0] <= board.at[0] || board.at[1] + h <= other.at[1] || other.at[1] + o[1] <= board.at[1];
      expect(apart || board.rot !== 0).toBe(true);
    }
  });
});
