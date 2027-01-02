import { emptyProject, fromFolder, placesIn, type Project, toFolder } from '@coff/project';
import { describe, expect, it } from 'vitest';
import { itemOf } from './code-links-place.ts';
import * as links from '../src/code/links.ts';
import { troublesIn } from '../src/host/troubles.ts';

const items = new Map(['arduino/uno-r3', 'generic/resistor', 'generic/led-5mm'].map((id) => [id, itemOf(id)]));

const lamp = (code: string): Project => ({
  ...emptyProject('Lamp'),
  items: [
    { uid: 'u', item: 'arduino/uno-r3', at: [0, 0], rot: 0, code },
    { uid: 'r', item: 'generic/resistor', at: [90, 0], rot: 0, props: { ohms: 220 } },
    { uid: 'd', item: 'generic/led-5mm', at: [90, 20], rot: 0 },
  ],
  wires: [
    { id: 'w1', from: ['u', 'D8'], to: ['r', '1'], color: 'green' },
    { id: 'w2', from: ['r', '2'], to: ['d', 'A'], color: 'green' },
    { id: 'w3', from: ['d', 'K'], to: ['u', 'GND1'], color: 'green' },
  ],
});
const CODE = (pin: number) => `const int LED = ${pin};\n\nvoid setup() {\n  pinMode(LED, OUTPUT);\n}\n\nvoid loop() {\n  digitalWrite(LED, HIGH);\n}\n`;

describe('the list of problems of an editor', () => {
  it('has the place of a pin where nothing is connected', () => {
    const [one, ...more] = troublesIn(lamp(CODE(9)), items, new Map(), [], links, 'en');
    expect(more).toEqual([]);
    expect(one).toMatchObject({ file: 'uno-r3/uno-r3.ino', from: [0, 16], to: [0, 17] });
    expect(one!.text).toMatch(/pin 9/);
  });

  it('names the folder that the program will get', () => {
    expect(troublesIn(lamp(CODE(9)), items, new Map(), ['uno-r3'], links, 'en')[0]!.file).toBe('uno-r3-2/uno-r3-2.ino');
  });

  it('is empty when the program fits', () => {
    expect(troublesIn(lamp(CODE(8)), items, new Map(), [], links, 'tr')).toEqual([]);
  });

  it('has mistakes of the language, in the file with the name that somebody gave it', () => {
    const files = [...toFolder(lamp('void setup() {\n  int a = ;\n}\nvoid loop() {}\n'))].map(([name, text]) => ({ name: name.replace('uno-r3/uno-r3.ino', 'Blink/first.ino'), text: text.replace('"uno-r3"', '"Blink"') }));
    const project = fromFolder(files.map(({ name, text }) => ({ name, data: new TextEncoder().encode(text) })));
    const places = placesIn(files.map(({ name, text }) => [name, text] as [string, string]));
    const found = troublesIn(project, items, places, [], links, 'en');
    expect(found[0]).toMatchObject({ file: 'Blink/first.ino', level: 'wrong' });
    expect(found[0]!.from[0]).toBe(1);
  });
});
