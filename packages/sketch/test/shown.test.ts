import { itemLights, type Item } from '@coff/catalog';
import { describe, expect, it } from 'vitest';
import { asText, lightsInFields, reads, sameRows, shownOn } from '../src/shown.ts';
import { load } from '../../project/test/desk.ts';
import { Trial } from './show.ts';

const UNO = 'arduino/uno-r3';
const BARS = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'DP'];
/** A display with its bars on D2 to D9 over resistors and its digits straight on D10 to D13. */
const display = (item = 'kingbright/cc56-12', digits = 4, ohms = 330) => ({
  parts: { u: UNO, d: item, ...Object.fromEntries(BARS.map((_, i) => [`r${i}`, ['generic/resistor', { ohms }] as [string, Record<string, number>]])) },
  wires: [...BARS.flatMap((b, i) => [`u:D${i + 2} r${i}:1`, `r${i}:2 d:${b}`]), ...Array.from({ length: digits }, (_, i) => `u:D${10 + i} d:DIG${i + 1}`)],
});
const SHAPES = 'const byte shapes[] = {0x3f, 0x06, 0x5b, 0x4f, 0x66, 0x6d, 0x7d, 0x07, 0x7f, 0x6f, 0x77, 0x40};';
/** Four digits by hand: `text` gives a shape for each digit, the wait stands between two digits. */
const scan = (text: string, wait: string, on = 'HIGH', off = 'LOW') => `
${SHAPES}
byte text[] = {${text}};
void setup() { Serial.begin(9600); for (int p = 2; p < 14; p++) pinMode(p, OUTPUT); for (int p = 10; p < 14; p++) digitalWrite(p, ${on}); }
void loop() {
  for (int d = 0; d < 4; d++) {
    for (int s = 0; s < 8; s++) digitalWrite(s + 2, bitRead(text[d], s) ? ${on} : ${off});
    digitalWrite(d + 10, ${off});
    ${wait}
    digitalWrite(d + 10, ${on});
  }
}`;
/** What an eye reads after this time. */
const look = (t: Trial, seconds = 0.02, uid = 'd') => {
  t.rig.bench.look();
  t.run(seconds);
  const placed = t.rig.bench.project.items.find((i) => i.uid === uid)!;
  return shownOn(t.rig, placed, load(placed.item), t.rig.bench.look());
};

describe('four digits that a program scans', () => {
  const show = (source: string, item?: string) => new Trial(display(item).parts, display(item).wires, source).run(0.05);
  it('stand still for the eye when the scan is fast', () => {
    const t = show(scan('shapes[1], shapes[2] | 0x80, shapes[10], shapes[11]', 'delay(5);'));
    expect(asText(look(t)!)).toBe('12.A-');
    expect(t.rig.bench.look().overloads).toEqual([]);
  });
  it('work with a common plus as well', () => {
    expect(asText(look(show(scan('shapes[7], shapes[0], shapes[4], shapes[9]', 'delay(5);', 'LOW', 'HIGH'), 'kingbright/ca56-12'))!)).toBe('7049');
  });
  it('are seen one after the other when the scan is slow', () => {
    const t = show(scan('shapes[1], shapes[2], shapes[3], shapes[4]', 'delay(300);'));
    const seen = [asText(look(t)!)];
    for (let i = 0; i < 3; i++) t.run(0.28), seen.push(asText(look(t)!));
    expect(seen).toEqual(['1   ', ' 2  ', '  3 ', '   4']);
  });
  it('leave one digit alone and bright when the program hangs', () => {
    const fast = show(scan('shapes[8], shapes[8], shapes[8], shapes[8]', 'delay(5);'));
    const dim = fast.run(0.02).rig.bench.look().light('d', '2a')!;
    const stuck = show(scan('shapes[8], shapes[8], shapes[8], shapes[8]', 'if (d == 2 && millis() > 30) while (true) {}'));
    expect(asText(look(stuck)!)).toBe('  8 ');
    expect(stuck.rig.bench.look().light('d', '2a')! / dim).toBeGreaterThan(3);
  });
  it('show a ghost of the neighbour when the bars change before the digit is off', () => {
    // The digit goes off only after the bars of the next one are on already, which takes a part of each turn.
    const t = show(`${SHAPES}
byte text[] = {1, 8, 1, 8};
void setup() { for (int p = 2; p < 14; p++) pinMode(p, OUTPUT); }
void loop() { for (int d = 0; d < 4; d++) { for (int s = 0; s < 8; s++) digitalWrite(s + 2, bitRead(shapes[text[d]], s)); delay(1); for (int k = 0; k < 4; k++) digitalWrite(10 + k, k != d); delay(3); } }`);
    expect(asText(look(t, 0.016)!)).toBe('8888');
  });
});

it('keeps a clock with a timer going while the program does something else', () => {
  const { parts, wires } = display('kingbright/cc56-21');
  const t = new Trial(parts, wires, `
${SHAPES}
volatile byte digit = 0;
byte text[] = {0x06, 0x5b, 0x4f, 0x66};
ISR(TIMER1_COMPA_vect) {
  digitalWrite(10 + digit, HIGH);
  digit = (digit + 1) % 4;
  for (int s = 0; s < 8; s++) digitalWrite(s + 2, bitRead(text[digit], s));
  digitalWrite(10 + digit, LOW);
}
void setup() {
  Serial.begin(9600);
  for (int p = 2; p < 14; p++) { pinMode(p, OUTPUT); if (p > 9) digitalWrite(p, HIGH); }
  TCCR1A = 0; TCCR1B = (1 << WGM12) | (1 << CS11); OCR1A = 4999; TIMSK1 = (1 << OCIE1A);
}
void loop() { Serial.println("busy"); delay(200); }`).run(0.5);
  const seen = look(t)!;
  expect(seen.digits!.map((d) => d.signs[0]).join('')).toBe('1234');
  expect(t.text.split('\n').length).toBeGreaterThan(2);
});

describe('reading a display', () => {
  const digits = (text: string, colon = false) => ({ digits: [...text].map((signs) => ({ signs, point: false })), colon });
  it('leaves dark digits at the edge aside, and nothing else', () => {
    expect([reads(digits('  42'), '42'), reads(digits('  42'), ' 42'), reads(digits('  42'), '4'), reads(digits('4 2 '), '42'), reads(digits('4 2 '), '4 2')]).toEqual([true, true, false, false, true]);
  });
  it('wants the colon and the points where they stand', () => {
    expect([reads(digits('1234', true), '12:34'), reads(digits('1234'), '12:34'), reads(digits('1234', true), '1234')]).toEqual([true, false, false]);
    const point = { digits: [{ signs: '3', point: true }, { signs: '1Il', point: false }, { signs: '4', point: false }] };
    expect([reads(point, '3.14'), reads(point, '314'), asText(point)]).toEqual([true, false, '3.14']);
  });
  it('takes signs that look the same for each other', () => {
    const t = { digits: [{ signs: '5S', point: false }, { signs: '0OD', point: false }, { signs: '5S', point: false }] };
    expect([reads(t, 'SOS'), reads(t, '505'), reads(t, 'sos'), reads(t, '503')]).toEqual([true, true, true, false]);
  });
  it('compares pictures row by row', () => {
    expect([sameRows(['#..', '.R.'], ['#', '.#']), sameRows(['#..', '.R.'], ['#', '.G']), sameRows(['#..', '.R.'], ['#', '.R.', '']), sameRows(['#..'], ['#...'])]).toEqual([true, false, false, false]);
  });
});

describe('a field of lights that a program scans', () => {
  const source = `
const byte picture[] = {B00111100, B01000010, B10100101, B10000001, B10100101, B10011001, B01000010, B00111100};
const byte cols[] = {2, 3, 4, 5, 6, 7, 8, 9};
const byte rows[] = {10, 11, 12, 13, A0, A1, A2, A3};
void setup() { for (int i = 0; i < 8; i++) { pinMode(cols[i], OUTPUT); pinMode(rows[i], OUTPUT); digitalWrite(rows[i], HIGH); } }
void loop() {
  for (int y = 0; y < 8; y++) {
    for (int x = 0; x < 8; x++) digitalWrite(cols[x], bitRead(picture[y], 7 - x));
    digitalWrite(rows[y], LOW);
    delay(2);
    digitalWrite(rows[y], HIGH);
  }
}`;
  const rows = ['D10', 'D11', 'D12', 'D13', 'A0', 'A1', 'A2', 'A3'];
  const t = new Trial(
    { u: UNO, d: 'generic/matrix-8x8-1088as', ...Object.fromEntries(rows.map((_, i) => [`r${i}`, ['generic/resistor', { ohms: 470 }] as [string, Record<string, number>]])) },
    [...rows.flatMap((_, i) => [`u:D${i + 2} r${i}:1`, `r${i}:2 d:C${i + 1}`]), ...rows.map((p, i) => `u:${p} d:R${i + 1}`)],
    source,
  ).run(0.05);
  it('shows the picture', () => {
    expect(look(t, 0.016)!.rows).toEqual(['..####..', '.#....#.', '#.#..#.#', '#......#', '#.#..#.#', '#..##..#', '.#....#.', '..####..']);
  });
  it('is quick enough to be watched', () => {
    const before = performance.now();
    t.run(2);
    // It takes 2 seconds in the real world, and must be far from that even on a slow computer.
    expect(performance.now() - before).toBeLessThan(1500);
  });
});

it('reads the letters of fourteen bars', () => {
  const pin = ['a', 'b', 'c', 'd', 'e', 'f', 'g1', 'g2', 'h', 'j', 'k', 'l', 'm', 'n'];
  const r = Object.fromEntries(pin.map((_, i) => [`r${i}`, ['generic/resistor', { ohms: 470 }] as [string, Record<string, number>]]));
  const t = new Trial({ u: 'arduino/mega-2560-rev3', d: 'kingbright/pdc54-11', ...r }, [...pin.flatMap((p, i) => [`u:D${22 + i} r${i}:1`, `r${i}:2 d:${p}`]), 'u:D50 d:DIG1', 'u:D51 d:DIG2'], `
void setup() { for (int p = 22; p < 52; p++) pinMode(p, OUTPUT); }
void loop() {
  for (int d = 0; d < 2; d++) {
    unsigned int bars = d ? 0x0039 : 0x00F7;
    for (int i = 0; i < 14; i++) digitalWrite(22 + i, (bars >> i) & 1);
    digitalWrite(50 + d, LOW); delay(5); digitalWrite(50 + d, HIGH);
  }
}`).run(0.05);
  expect(asText(look(t)!)).toBe('AC');
});

it('knows every light of a display by its place', () => {
  for (const id of ['kingbright/cc56-12', 'kingbright/cc56-21', 'kingbright/pdc54-11', 'kingbright/tc07-11', 'kingbright/tbc15-11', 'kingbright/sc36-11', 'generic/matrix-8x8-1088as']) {
    const item: Item = load(id);
    expect([id, lightsInFields(item, {}).size]).toEqual([id, itemLights(item).length]);
  }
});
