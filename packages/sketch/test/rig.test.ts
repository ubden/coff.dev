import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { Item } from '@coff/catalog';
import { Bench, type AllHands, type Hands, type Lesson, type Project } from '@coff/project';
import { describe, expect, it, vi } from 'vitest';
import { boardOf, build, Rig } from '../src/index.ts';
import { Machine } from '../src/machine.ts';

const root = resolve(import.meta.dirname, '../../..');
const read = <T>(file: string): T => JSON.parse(readFileSync(file, 'utf8')) as T;
const known = new Map<string, Item>();
const itemOf = (id: string): Item => {
  let item = known.get(id);
  if (!item) known.set(id, (item = read<Item>([join(root, 'boards', id, 'board.json'), join(root, 'parts', id, 'part.json')].find(existsSync)!)));
  return item;
};
const itemsOf = (project: Project) => new Map(project.items.map((p) => [p.item, itemOf(p.item)]));

/** Switches a circuit on, with a program on its board. */
function start(project: Project, code: string, hands: AllHands = new Map()) {
  const items = itemsOf(project);
  const placed = project.items.find((p) => items.get(p.item)!.kind === 'board')!;
  const { program, problem } = build(code, items.get(placed.item)!);
  if (problem) throw new Error(`${problem.line}: ${problem.text.en}`);
  const bench = new Bench(project, items, hands);
  const rig = new Rig(bench, new Map([[placed.uid, program]]));
  return { rig, bench, board: rig.controllers[0]!, hands: (h: Record<string, Hands>) => bench.setHands(new Map(Object.entries(h))) };
}
const lesson = (id: string) => read<Lesson>(join(root, `content/lessons/${id}.json`));
const lessonOn = (id: string) => start(lesson(id).project, lesson(id).code!.en);

/** One board and parts that touch its pins without wires in between. */
const circuit = (board: string, parts: Record<string, { item: string; props?: Record<string, string | number>; to: Record<string, string> }>): Project => ({
  format: 1,
  name: 'test',
  items: [{ uid: 'b', item: board, at: [0, 0], rot: 0 }, ...Object.entries(parts).map(([uid, p], i) => ({ uid, item: p.item, at: [0, 80 + 40 * i] as [number, number], rot: 0 as const, ...(p.item.includes('push-button') ? { props: { bounce: 'no' } } : p.props && { props: p.props }) }))],
  wires: Object.entries(parts).flatMap(([uid, p]) => Object.entries(p.to).map(([pin, to], i) => ({ id: `${uid}${i}`, from: [uid, pin] as [string, string], to: (to.includes('.') ? to.split('.') : ['b', to]) as [string, string], color: 'red' as const }))),
});

describe('programs of the lessons in their circuits', () => {
  it('lets the first light blink twice a second', () => {
    const { rig, bench } = lessonOn('first-light');
    const seen: number[] = [];
    for (let i = 0; i < 20; i++) {
      rig.run(0.1);
      seen.push(Math.round(bench.look().light('led', 'A')! * 1e4) / 10);
    }
    expect(seen.join(' ')).toMatch(/^(1\d(\.\d)? ){5}(0 ){5}(1\d(\.\d)? ){5}(0 ?){5}$/);
  });

  it('follows the button', () => {
    const { rig, bench, hands } = lessonOn('button');
    rig.run(0.01);
    bench.look();
    rig.run(0.01);
    expect(bench.look().light('led', 'A')).toBeLessThan(1e-6);
    hands({ btn: { closed: [0] } });
    rig.run(0.01);
    bench.look();
    rig.run(0.01);
    expect(bench.look().light('led', 'A')).toBeGreaterThan(0.005);
  });

  it('dims with the knob, and the voltage it reads is the one of the circuit', () => {
    const { rig, bench, board, hands } = lessonOn('dimmer');
    const mean = (turned: number) => {
      hands({ pot: { turned } });
      rig.run(0.15);
      bench.look();
      board.clear();
      rig.run(0.2);
      return [bench.look().light('led', 'A')! * 1000, Number(board.text.split('\n').at(-2))] as const;
    };
    const [dark, low] = mean(0);
    const [half, middle] = mean(0.5);
    const [bright, high] = mean(1);
    expect(Math.min(low, high)).toBeLessThan(5);
    expect(Math.max(low, high)).toBeGreaterThan(1015);
    expect(middle).toBeGreaterThan(500);
    expect(middle).toBeLessThan(524);
    expect(half / Math.max(dark, bright)).toBeCloseTo(0.5, 1);
    expect(Math.min(dark, bright)).toBeLessThan(0.1);
  });

  it('sends bits through a shift register, one light at a time', () => {
    const { rig, bench } = lessonOn('running-light');
    const lit: string[] = [];
    rig.run(0.04);
    for (let i = 0; i < 14; i++) {
      bench.look();
      rig.run(0.001);
      const now = bench.look();
      lit.push([1, 2, 3, 4, 5, 6, 7, 8].filter((n) => now.light(`led${n}`, 'A')! > 0.003).join('+'));
      rig.run(0.0795);
    }
    expect(lit).toEqual(['1', '2', '3', '4', '5', '6', '7', '8', '7', '6', '5', '4', '3', '2']);
  });

  it('keeps the order of the traffic light', () => {
    const { rig, board } = lessonOn('traffic-light');
    const seen: string[] = [];
    for (let i = 0; i < 24; i++) {
      rig.run(0.5);
      const now = ['D8', 'D7', 'D6'].map((p) => (board.hands.get(p) === 'high' ? 1 : 0)).join('');
      if (now !== seen.at(-1)) seen.push(now);
    }
    expect(seen).toEqual(['100', '110', '001', '010', '100']);
  });

  it('feels a finger on an ESP32', () => {
    const { rig, board } = lessonOn('touch-lamp');
    rig.run(1.2);
    expect(board.hands.get('D18')).toBe('low');
    expect([...board.touchPins]).toEqual([4]);
    board.touching.add(4);
    rig.run(0.2);
    board.touching.clear();
    rig.run(0.2);
    expect(board.hands.get('D18')).toBe('high');
  });
});

describe('a program and its pins', () => {
  const empty = 'void setup() {}\nvoid loop() {}';

  it('reads its own output back through a wire', () => {
    const { rig, board } = start(circuit('arduino/uno-r3', { r: { item: 'generic/resistor', props: { ohms: 1000 }, to: { 1: 'D4', 2: 'D7' } } }), 'void setup() { Serial.begin(9600); pinMode(4, OUTPUT); for (int i = 0; i < 4; i++) { digitalWrite(4, i % 2); Serial.print(digitalRead(7)); } }\nvoid loop() {}');
    rig.run(0.05);
    expect(board.text).toBe('0101');
  });

  it('reads nonsense from a pin that hangs in the air, and 1 with the resistor inside', () => {
    const code = (mode: string) => `void setup() { Serial.begin(115200); pinMode(4, ${mode}); for (int i = 0; i < 40; i++) { Serial.print(digitalRead(4)); delay(3); } }\nvoid loop() {}`;
    const project = circuit('arduino/uno-r3', { b1: { item: 'generic/push-button-6mm', to: { [itemOf('generic/push-button-6mm').contacts![0]![0]]: 'D4', [itemOf('generic/push-button-6mm').contacts![0]![1]]: 'GND1' } } });
    const open = start(project, code('INPUT'));
    open.rig.run(0.3);
    expect(open.board.text).toMatch(/0/);
    expect(open.board.text).toMatch(/1/);
    const up = start(project, code('INPUT_PULLUP'));
    up.rig.run(0.3);
    expect(up.board.text).toBe('1'.repeat(40));
    up.hands({ b1: { closed: [0] } });
    up.board.reset();
    up.board.clear();
    up.rig.run(0.3);
    expect(up.board.text).toBe('0'.repeat(40));
  });

  it('measures the time a capacitor needs', () => {
    // 10 kΩ and 1 µF: 0.6 of the voltage after 9.2 ms.
    const project = circuit('arduino/uno-r3', { r: { item: 'generic/resistor', props: { ohms: 10000 }, to: { 1: 'D4', 2: 'A0' } }, c: { item: 'generic/capacitor-electrolytic', props: { microfarads: 1 }, to: { '+': 'A0', '-': 'GND1' } } });
    const { rig, board } = start(project, 'void setup() { Serial.begin(9600); pinMode(4, OUTPUT); delay(100); unsigned long t = micros(); digitalWrite(4, HIGH); while (analogRead(A0) < 614) ; Serial.println(micros() - t); }\nvoid loop() {}');
    rig.run(0.2);
    expect(Number(board.text)).toBeGreaterThan(9000);
    expect(Number(board.text)).toBeLessThan(9500);
  });

  it('calls a function when a pin changes', () => {
    const contact = itemOf('generic/push-button-6mm').contacts![0]!;
    const project = circuit('arduino/uno-r3', { b1: { item: 'generic/push-button-6mm', to: { [contact[0]]: 'D2', [contact[1]]: 'GND1' } } });
    const { rig, board, hands } = start(project, 'volatile int n = 0; void hit() { n++; }\nvoid setup() { Serial.begin(9600); pinMode(2, INPUT_PULLUP); attachInterrupt(digitalPinToInterrupt(2), hit, FALLING); }\nvoid loop() { delay(20); Serial.print(n); }');
    rig.run(0.05);
    hands({ b1: { closed: [0] } });
    rig.run(0.05);
    hands({});
    rig.run(0.05);
    hands({ b1: { closed: [0] } });
    rig.run(0.05);
    expect(board.text).toMatch(/^0+1+2+$/);
  });

  it('plays a tone for as long as it was asked to', () => {
    const { rig, board } = start(circuit('arduino/uno-r3', {}), 'void setup() { tone(8, 440, 100); }\nvoid loop() {}');
    rig.run(0.05);
    expect(board.hands.get('D8')).toEqual({ duty: 0.5, hertz: 440 });
    rig.run(0.1);
    expect(board.hands.get('D8')).toBe('low');
  });

  it('starts from the beginning after a short, and stops while it lasts', () => {
    const contact = itemOf('generic/push-button-6mm').contacts![0]!;
    const project = circuit('arduino/uno-r3', { b1: { item: 'generic/push-button-6mm', to: { [contact[0]]: '5V', [contact[1]]: 'GND1' } } });
    const { rig, bench, board, hands } = start(project, 'void setup() { Serial.begin(9600); Serial.print("start"); }\nvoid loop() { delay(10); }');
    rig.run(0.05);
    hands({ b1: { closed: [0] } });
    rig.run(0.05);
    expect(bench.short).toBeDefined();
    expect(rig.busy).toBe(false);
    hands({});
    rig.run(0.05);
    expect(board.text).toBe('startstart');
  });

  it('lets two boards talk to each other', () => {
    const project: Project = {
      format: 1,
      name: 'two',
      items: [{ uid: 'a', item: 'arduino/uno-r3', at: [0, 0], rot: 0 }, { uid: 'z', item: 'arduino/nano', at: [100, 0], rot: 0 }],
      wires: [{ id: '1', from: ['a', 'D7'], to: ['z', 'D3'], color: 'yellow' }, { id: '2', from: ['a', 'GND1'], to: ['z', 'GND1'], color: 'black' }],
    };
    const items = itemsOf(project);
    const bench = new Bench(project, items, new Map());
    const programs = new Map([
      ['a', build('void setup() { pinMode(7, OUTPUT); }\nvoid loop() { digitalWrite(7, HIGH); delay(30); digitalWrite(7, LOW); delay(30); }', items.get('arduino/uno-r3')!).program!],
      ['z', build('int last = 0, n = 0; void setup() { Serial.begin(9600); pinMode(3, INPUT); }\nvoid loop() { int v = digitalRead(3); if (v && !last) Serial.print(++n); last = v; }', items.get('arduino/nano')!).program!],
    ]);
    const rig = new Rig(bench, programs);
    rig.run(0.31);
    expect(rig.controllers[1]!.text).toBe('123456');
  });

  describe('a loop that only waits', () => {
    const bare = circuit('arduino/uno-r3', {});
    const press = itemOf('generic/push-button-6mm').contacts![0]!;
    const button = circuit('arduino/uno-r3', { k: { item: 'generic/push-button-6mm', to: { [press[0]]: 'D2', [press[1]]: 'GND1' } } });
    /** The text of a program, and how often it asked for something that had not changed. */
    const wait = (loop: string, seconds: number) => {
      const looks = vi.spyOn(Machine.prototype, 'same');
      const { rig, board } = start(bare, `unsigned long last = 0; long n = 0;\nvoid setup() { Serial.begin(115200); }\nvoid loop() { ${loop} }`);
      rig.run(seconds);
      const often = looks.mock.calls.length;
      looks.mockRestore();
      return { text: board.text, often };
    };

    it('comes to its moment without going through every round', () => {
      const each = 'if (millis() - last < 100) return; last = millis(); Serial.println(last);';
      const quick = wait(each, 1);
      // The count makes every round a new one.
      const slow = wait(`n++; ${each}`, 1);
      expect(quick.text).toBe(slow.text);
      expect(quick.text.trim().split(/\s+/)).toHaveLength(9);
      expect(quick.often).toBeLessThan(slow.often / 20);
      expect(wait('', 1).often).toBeLessThan(3000);
    });

    it('waits as quickly for a button that lights a lamp, and for letters', () => {
      const tell = (each: string) => {
        const looks = vi.spyOn(Machine.prototype, 'same');
        const { rig, board, hands } = start(button, `int state = 0; int was = 0; long n = 0;\nvoid setup() { Serial.begin(9600); pinMode(2, INPUT_PULLUP); pinMode(13, OUTPUT); }\nvoid loop() { ${each} state = digitalRead(2);\n if (state == HIGH) digitalWrite(13, LOW); else digitalWrite(13, HIGH);\n if (state != was) { was = state; Serial.println(millis()); }\n if (Serial.available()) { Serial.write(Serial.read()); Serial.println(millis()); } }`);
        rig.run(0.1);
        hands({ k: { closed: [0] } });
        rig.run(0.1);
        board.send('a');
        rig.run(0.1);
        hands({});
        rig.run(0.1);
        const often = looks.mock.calls.length;
        looks.mockRestore();
        return { text: board.text, often };
      };
      const [quick, slow] = [tell(''), tell('n++;')];
      expect(quick.text).toBe(slow.text);
      expect(quick.text).toMatch(/^0\s+10\d\s+a20\d\s+20\d\s+30\d\s+$/);
      expect(quick.often).toBeLessThan(slow.often / 20);
    });

    it('hears every letter that another line sends', () => {
      const loop = circuit('espressif/esp32-devkitc-v4', { r: { item: 'generic/resistor', props: { ohms: 100 }, to: { 1: 'GPIO17', 2: 'GPIO16' } } });
      const { rig, board } = start(loop, 'int n = 0; unsigned long last = 0;\nvoid setup() { Serial.begin(115200); Serial2.begin(9600, SERIAL_8N1, 16, 17); }\nvoid loop() { if (millis() - last >= 20) { last = millis(); Serial2.print(n++); }\n while (Serial2.available()) { Serial.write(Serial2.read()); Serial.print(millis() % 20); Serial.print(" "); } }');
      rig.run(0.15);
      // One letter at 9600 baud is on its way for a little more than a millisecond.
      expect(board.text.trim()).toBe('01 11 21 31 41 51 61');
    });

    it('goes through every round that does something', () => {
      const rounds = Number(wait('n++; if (millis() < 100) return; Serial.print(n); while (1);', 0.2).text);
      expect(rounds).toBeGreaterThan(10_000);
      const inside = Number(wait('long k = 0; while (millis() < 100) k++; Serial.print(k); while (1);', 0.2).text);
      expect(inside).toBeGreaterThan(10_000);
    });

    it('still sees a button, a call from outside and a timer', () => {
      const asks = start(button, 'void setup() { Serial.begin(115200); pinMode(2, INPUT_PULLUP); }\nvoid loop() { if (digitalRead(2)) return; Serial.print(millis()); while (1); }');
      const called = start(button, 'volatile bool hit = false; void on() { hit = true; }\nvoid setup() { Serial.begin(115200); pinMode(2, INPUT_PULLUP); attachInterrupt(0, on, FALLING); }\nvoid loop() { if (!hit) return; Serial.print(millis()); while (1); }');
      for (const { rig, board, hands } of [asks, called]) {
        rig.run(0.2);
        expect(board.text).toBe('');
        hands({ k: { closed: [0] } });
        rig.run(0.01);
        expect(Number(board.text)).toBeGreaterThanOrEqual(199);
        expect(Number(board.text)).toBeLessThanOrEqual(202);
      }
      // 16 MHz / 8 / 200: ten thousand calls a second.
      const timer = start(bare, 'volatile long n = 0;\nISR(TIMER1_COMPA_vect) { n++; }\nvoid setup() { Serial.begin(115200); TCCR1A = 0; TCCR1B = _BV(WGM12) | _BV(CS11); OCR1A = 199; TIMSK1 = _BV(OCIE1A); }\nvoid loop() { if (millis() < 100) return; Serial.print(n); while (1); }');
      timer.rig.run(0.15);
      expect(Math.abs(Number(timer.board.text) - 1000)).toBeLessThan(5);
    });
  });

  it('fits every board that runs programs', () => {
    for (const [folder, ...rest] of readdirSync(join(root, 'boards'), { recursive: true }).map((f) => String(f).replaceAll('\\', '/').split('/')).filter((p) => p.at(-1) === 'board.json')) {
      const item = itemOf([folder, ...rest.slice(0, -1)].join('/'));
      const board = boardOf(item);
      // The smallest one, the Gemma M0, has three pads and a light.
      expect(board!.ids.size, item.id).toBeGreaterThan(3);
      expect(board!.ground, item.id).toBeDefined();
      // A Raspberry Pi with Linux has no analog input and reads Python only.
      if (/^(BCM|RP3A0)/.test(item.chip!)) {
        expect([...board!.chip.pins.values()].some((p) => p.analog), item.id).toBe(false);
        expect(build('print(1)\n', item), item.id).toMatchObject({ program: { language: 'python' } });
        continue;
      }
      // The MacroPad only brings out the two pins of its socket, and those do not measure.
      if (item.id !== 'adafruit/macropad-rp2040') expect([...board!.chip.pins.values()].some((p) => p.analog), item.id).toBe(true);
      expect(build(empty, item).problem, item.id).toBeUndefined();
    }
  });
});
