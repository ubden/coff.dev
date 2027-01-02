import { change, KINDS, offered, read, sites } from '@coff/tiles';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { load } from '../../../packages/project/test/desk.ts';
import type { Finding } from '../src/code/cm-findings.ts';
import { partTiles } from '../src/code/part-tiles.ts';
import { isElsewhere } from '../src/tiles/desk-kinds.ts';
import { DRAWERS, drawerOf, search, shelvesOf } from '../src/tiles/drawers.ts';
import { pinAt, pinFor, pinRows, pinWords } from '../src/tiles/pins.ts';
import { HELP, KEYS_HELP, TILES } from '../src/tiles/texts-tiles.ts';
import { Alone, colorOf, lightsIn, Lines, NOTHING_TOLD, wordOf, type Look, type Told } from '../src/tiles/TileView.tsx';
import { askView, readView, setView, speechOf, viewNow } from '../src/tiles/view-choice.ts';
import { ViewSwitch } from '../src/tiles/ViewSwitch.tsx';
import { fieldWords, saidOf } from '../src/tiles/walk.ts';
import { placeOf } from './blocks-desk.ts';

// The real one looks into the window as soon as it is loaded.
vi.mock('../src/store.ts', () => ({ useApp: () => 'en', useText: () => (t: { en: string }) => t.en }));

const plain = (html: string) => html.replace(/<svg.*?<\/svg>/gs, '').replace(/<[^>]*>/g, ' ').replace(/&nbsp;|\s+/g, ' ').replace(/&quot;/g, '"').trim();
const look: Look = { lang: 'en', pins: new Map([['13', 'light on the board']]), fix: () => undefined };
const drawn = (text: string, speech: 'arduino' | 'microbit' = 'arduino', told: Told = NOTHING_TOLD, way = look) => {
  const tree = read(text, speech);
  return renderToStaticMarkup(<Lines tree={tree} tiles={tree.top.tiles} look={way} told={told} top />);
};

// ---- The shelf

it('puts every block into one drawer with a word of its own in both languages', () => {
  const shelves = shelvesOf(KINDS);
  expect(shelves.flatMap((s) => [...s.kinds, ...s.more])).toHaveLength(KINDS.length);
  expect(shelves.map((s) => s.id)).toEqual(DRAWERS.map((d) => d.id).filter((id) => shelves.some((s) => s.id === id)));
  for (const lang of ['tr', 'en'] as const) expect(new Set(DRAWERS.map((d) => d.say[lang])).size).toBe(DRAWERS.length);
  const of = (line: string) => drawerOf(KINDS.find((k) => k.id === read(`void loop() {\n  ${line}\n}\n`, 'arduino').top.tiles[0]!.mouth!.tiles[0]!.kind)!);
  expect([of('if (true) {\n  }'), of('while (true) {\n  }'), of('delay(5);'), of('digitalWrite(13, HIGH);')]).toEqual(['if', 'repeat', 'time', 'pins']);
});

it('finds blocks in Turkish, in English and by the word of the program, the plain ones first', () => {
  const kinds = offered(read('void loop() {\n}\n', 'arduino'));
  const first = (words: string) => search(kinds, words)[0]?.say.en;
  expect(first('bekle')).toMatch(/^wait/);
  expect(first('BEKLE ms')).toMatch(/^wait .* ms/);
  expect(first('wait')).toMatch(/^wait/);
  expect(first('delay')).toMatch(/^wait/);
  // Somebody without Turkish letters on the keys finds it too.
  expect(search(kinds, 'degisken').length).toBeGreaterThan(0);
  expect(search(kinds, 'degisken')).toEqual(search(kinds, 'değişken'));
  expect(search(kinds, 'xyzzy')).toEqual([]);
});

const DESK = placeOf({ parts: { u: 'arduino/uno-r3', arm: 'towerpro/sg90', far: 'generic/hc-sr04' }, wires: ['arm:Signal u:D4', 'arm:VCC u:5V', 'arm:GND u:GND1', 'far:Trig u:D7', 'far:Echo u:D8', 'far:VCC u:5V', 'far:GND u:GND2'] }, 'arduino');
it('offers the parts on the desk and leaves out what neither the desk nor the program has', () => {
  const tree = read('void setup() {\n}\n\nvoid loop() {\n}\n', 'arduino', partTiles('', DESK, 'en', []));
  const kinds = [...tree.kinds.values()].filter((k) => k.group === 'parts');
  const shown = kinds.filter((k) => !isElsewhere(k, tree)).map((k) => k.say.en).join(' | ');
  expect(shown).toMatch(/istance/);
  expect(shown).toMatch(/ervo/);
  const remote = KINDS.find((k) => Object.values(k.blanks ?? {}).some((b) => b.is === 'name' && b.ready?.includes('IrReceiver')))!;
  expect(isElsewhere(remote, tree)).toBe(true);
  expect(isElsewhere(remote, read('void setup() {\n  IrReceiver.begin(2);\n}\n', 'arduino'))).toBe(false);
});

it('lists the pins that can do it, those with something on them first', () => {
  const code = 'const int ARM_PIN = 4;\n\nvoid setup() {\n}\n\nvoid loop() {\n}\n';
  const all = pinRows(code, DESK, 'digital');
  expect(all.slice(0, 3).map((r) => r.pin).sort()).toEqual(['4', '7', '8']);
  expect(all.find((r) => r.pin === '4')).toMatchObject({ word: 'ARM_PIN' });
  // Only these six of an Uno can make a wave, and of them none has a wire.
  expect(pinRows(code, DESK, 'pwm').map((r) => r.pin).sort()).toEqual(['10', '11', '3', '5', '6', '9']);
  expect(pinRows(code, DESK, 'analog').every((r) => /^A\d$/.test(r.pin))).toBe(true);
  // A new block that listens takes the pin that says something.
  expect(pinFor(code, DESK, 'digital', true)).toBe('8');
});

it('knows which constants hold a pin, and says behind the number what hangs there', () => {
  const code = 'const int ARM_PIN = 4;\nconst int ECHO_PIN = 8;\nconst int TIMES = 4;\n#define KNOB A0\n\nvoid setup() {\n  pinMode(ARM_PIN, OUTPUT);\n}\n\nvoid loop() {\n  int x = analogRead(KNOB) + digitalRead(ECHO_PIN) + TIMES;\n}\n';
  const holds = (line: string, word: string) => pinAt(code, DESK, code.indexOf(line) + line.indexOf(word));
  expect([holds('ARM_PIN = 4', '4'), holds('KNOB A0', 'A0'), holds('TIMES = 4', '4')]).toEqual(['digital', 'analog', undefined]);
  const html = plain(drawn(code, 'arduino', NOTHING_TOLD, { ...look, pins: pinWords(code, DESK, 'en') }));
  expect(html).toMatch(/ARM_PIN always stands for 4 \S.*whole number \) ECHO_PIN/);
  expect(html).toMatch(/TIMES always stands for 4 \( whole number/);
});

// ---- The view

it('remembers how somebody looks at programs, and a lesson only asks for its own', () => {
  expect([readView(null), readView('both'), readView('<b>')]).toEqual(['code', 'both', 'code']);
  const kept = new Map<string, string>();
  vi.stubGlobal('localStorage', { setItem: (k: string, v: string) => kept.set(k, v), getItem: (k: string) => kept.get(k) ?? null });
  setView('code');
  askView('a', 'tiles');
  expect([viewNow('a'), viewNow('b')]).toEqual(['tiles', 'code']);
  expect(kept.get('coff.view')).toBe('code');
  setView('both');
  expect([viewNow('a'), viewNow('b'), kept.get('coff.view')]).toEqual(['both', 'both', 'both']);
  vi.stubGlobal('localStorage', { setItem: () => { throw new Error('full'); } });
  setView('code');
  expect(viewNow('b')).toBe('code');
  vi.unstubAllGlobals();
});

it('knows which files have blocks, and says why the others have none', () => {
  const [uno, pi, bit, pico] = ['arduino/uno-r3', 'raspberry-pi/4-model-b', 'bbc/microbit-v2', 'raspberry-pi/pico'].map(load);
  expect([speechOf(uno!, 'arduino'), speechOf(pi!, 'python'), speechOf(bit!, 'python'), speechOf(pico!, 'python')]).toEqual(['arduino', 'pi', 'microbit', 'python']);
  expect([speechOf(uno!, 'assembly'), speechOf(uno!, 'arduino', 'page.html'), speechOf(uno!, 'arduino', 'arm.h')]).toEqual([undefined, undefined, 'arduino']);
  const html = renderToStaticMarkup(<ViewSwitch view="code" not={TILES.noFile} />);
  expect(html.match(/disabled=""/g)).toHaveLength(2);
  expect(html).toContain('This file has no blocks');
  expect(plain(renderToStaticMarkup(<ViewSwitch view="tiles" not={undefined} />))).toBe('Blocks Code Side by side');
});

// ---- The drawing

it('draws a program as sentences, with roles and shapes that need no colour', () => {
  const html = drawn('void loop() {\n  if (digitalRead(2) == LOW) {  // pressed\n    digitalWrite(13, HIGH);\n  } else {\n  }\n  Serial.println("on");\n}\n');
  expect(plain(html)).toMatch(/^Then again and again/);
  expect(plain(html)).toContain('pressed');
  expect(plain(html)).toContain('13 light on the board');
  for (const shape of ['is-event', 'is-mouth', 'is-arm', 'is-line', 'is-value gives-truth', 'is-value gives-text']) expect(html, shape).toContain(shape);
  // The drawers have a sign in the block as well.
  for (const drawer of ['events', 'if', 'pins', 'serial']) expect(html).toContain(`data-drawer="${drawer}"`);
  expect(html).toContain('role="treeitem"');
  // The empty mouth is a place of its own.
  expect(html).toMatch(/class="tl-hollow" data-at="&gt;" role="treeitem"/);
});

it('puts what a program says into the page as text', () => {
  const html = drawn('void loop() {\n  Serial.print("<img src=x onerror=alert(1)>");  // <b>bold</b>\n  <script>\n}\n');
  expect(html).not.toMatch(/<(?:img|b|script)[ >]/);
  expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
  expect(html).toContain('&lt;b&gt;bold');
});

it('keeps a line with a mistake as it is, with the words and the button of the text window', () => {
  const text = 'void loop() {\n  digitalWrite(9, HIGH)\n  delay(5);\n}\n';
  const tree = read(text, 'arduino');
  const raw = tree.top.tiles[0]!.mouth!.tiles[0]!;
  expect(raw.kind).toBe('raw');
  const wrong: Finding = { from: raw.from, to: raw.to, level: 'wrong', text: { tr: 'Noktalı virgül eksik.', en: 'A semicolon is missing.' }, fixes: [{ label: { tr: 'Ekle', en: 'Add it' }, changes: [] }] } as unknown as Finding;
  const told: Told = { own: new Map([[raw.id, [wrong]]]), key: new Map([[raw.id, 'x']]) };
  const html = drawn(text, 'arduino', told);
  expect(html).toContain('is-raw');
  expect(plain(html)).toContain('digitalWrite(9, HIGH) A semicolon is missing. Add it');
  expect(html).toMatch(/<button type="button" class="cm-fix">Add it<\/button>/);
  // Where nothing can be changed there is no button either, such as on the shelf.
  const { fix: _, ...still } = look;
  expect(drawn(text, 'arduino', told, still)).not.toContain('<button');
});

it('shows a picture for 25 lights and a colour, and reads them aloud in words', () => {
  expect(lightsIn('09090:99999:99999:09990:00900')?.[0]).toEqual([0, 9, 0, 9, 0]);
  expect([lightsIn('09090:99999'), lightsIn('hello'), colorOf('"#ff8800"'), colorOf('0xFF8800'), colorOf('0xFF'), colorOf('red;x')]).toEqual([undefined, undefined, '#ff8800', '#FF8800', undefined, undefined]);
  const text = 'from microbit import *\n\ndisplay.show(Image("09090:99999:99999:09990:00900"))\n';
  const tree = read(text, 'microbit');
  const tile = tree.top.tiles[1]!;
  expect(drawn(text, 'microbit')).toContain('class="tl-lights"');
  expect(saidOf(tree, tile, 'en')).toContain('16 lights on');
  expect(fieldWords(tree, tile, Object.keys(tile.fields)[0]!, 'tr')).toBe('16 ışık yanıyor');
});

it('calls two blocks the same only when everything that can be seen is the same', () => {
  const tree = read('void loop() {\n  delay(5);\n  delay(5);\n  delay(5);  // short\n  delay(6);\n}\n', 'arduino');
  const [a, b, c, d] = tree.top.tiles[0]!.mouth!.tiles.map(wordOf);
  expect(a).toBe(b);
  expect(new Set([a, c, d]).size).toBe(3);
  // One number changes, and the other blocks are not drawn again.
  const done = change(tree, { do: 'set', tile: '0.3', field: Object.keys(sites(tree).get('0.3')!.tile.fields)[0]!, to: '7' }, 'en');
  if (done.why) throw new Error(done.why.en);
  expect(done.tree.top.tiles[0]!.mouth!.tiles.map(wordOf).slice(0, 3)).toEqual([a, b, c]);
});

it('draws a single block for the shelf without places that could be pressed', () => {
  const tree = read('void loop() {\n  delay(5);\n}\n', 'arduino');
  const { fix: _, ...still } = look;
  const html = renderToStaticMarkup(<Alone tree={tree} tile={tree.top.tiles[0]!.mouth!.tiles[0]!} look={still} />);
  expect(plain(html)).toMatch(/^wait 5 ms$/);
  expect(html).not.toContain('<button');
});

it('says everything in both languages without long dashes and exclamation marks', () => {
  const texts = [...Object.values(TILES).flatMap(function all(v: unknown): { tr: string; en: string }[] { return v && typeof v === 'object' ? ('tr' in v ? [v as { tr: string; en: string }] : Object.values(v).flatMap(all)) : []; }), ...HELP.flatMap((h) => [h.title, h.text]), ...KEYS_HELP.map((k) => k.text)];
  expect(texts.length).toBeGreaterThan(80);
  for (const { tr, en } of texts) {
    expect(tr.length && en.length, en).toBeTruthy();
    expect(`${tr}${en}`).not.toMatch(/[—!]/);
  }
});
