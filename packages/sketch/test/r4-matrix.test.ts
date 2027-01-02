import { describe, expect, it } from 'vitest';
import { build as desk, load } from '../../project/test/desk.ts';
import { build } from '../src/index.ts';
import { shownOn } from '../src/shown.ts';
import { Trial } from './show.ts';

const WIFI = 'arduino/uno-r4-wifi';
const on = (source: string) => new Trial({ u: WIFI }, [], source);
/** What the 96 lights show, a line for each row. */
const look = (t: Trial): string[] => (shownOn(t.rig, t.rig.bench.project.items[0]!, load(WIFI), t.rig.bench.look()) as { rows: string[] }).rows;
const lit = (t: Trial): number => look(t).join('').split('').filter((c) => c === '#').length;
const program = (setup: string, loop = '', first = '') => `#include "Arduino_LED_Matrix.h"\n${first}\nArduinoLEDMatrix matrix;\nvoid setup() { Serial.begin(115200); ${setup} }\nvoid loop() { ${loop} }`;
const drawing = (setup: string, loop = '', first = '') => `#include "ArduinoGraphics.h"\n${program(setup, loop, first)}`;
const problem = (source: string, board = WIFI): string | undefined => build(source, desk({ u: board }, []).items.get(board)!).problem?.text.en;

const SMILE = '{0x0, 0x6006, 0x1020090F}';

describe('pictures on the UNO R4 WiFi', () => {
  it('shows three numbers of 32 bits from the top left corner on', () => {
    const t = on(program('matrix.begin(); const uint32_t a[] = {0x80000000, 0x0, 0x1}; matrix.loadFrame(a);')).run(0.05);
    expect(look(t)).toEqual(['#...........', '............', '............', '............', '............', '............', '............', '...........#']);
    expect(t.notes).toEqual([]);
  });
  it('shows a list of rows and columns', () => {
    const t = on(program('matrix.begin(); frame[0][1] = 1; frame[2][11] = 1; matrix.renderBitmap(frame, 8, 12);', 'delay(100); frame[7][0] = !frame[7][0]; matrix.renderBitmap(frame, 8, 12);', 'uint8_t frame[8][12] = {};'));
    t.run(0.05);
    expect(look(t)).toEqual(['.#..........', '............', '...........#', '............', '............', '............', '............', '............']);
    expect(look(t.run(0.1))[7]).toBe('#...........');
    expect(look(t.run(0.1))[7]).toBe('............');
  });
  it('pushes numbers other than 0 and 1 into the lights next to them, and says so', () => {
    const t = on(program('matrix.begin(); frame[1][5] = 255; matrix.renderBitmap(frame, 8, 12);', '', 'byte frame[8][12];')).run(0.05);
    expect(look(t)[0]).toBe('..........##');
    expect(look(t)[1]).toBe('######......');
    expect(t.notes.join()).toContain('The lights have no shades');
  });
  it('stays dark without begin() and says why', () => {
    const t = on(program(`const uint32_t a[] = ${SMILE}; matrix.loadFrame(a);`)).run(0.2);
    expect(lit(t)).toBe(0);
    expect(t.notes.join()).toContain('matrix.begin(); is missing');
  });
  it('shows what was loaded before begin()', () => {
    const t = on(program(`const uint32_t a[] = {0x1}; const uint32_t b[] = {1, 1, 1}; matrix.loadFrame(b); delay(200); matrix.begin();`)).run(0.3);
    expect(lit(t)).toBe(3);
    expect(t.notes).toEqual([]);
  });
  it('clears, and lights a single one only before begin()', () => {
    expect(lit(on(program('matrix.begin(); const uint32_t a[] = {1, 1, 1}; matrix.loadFrame(a); matrix.clear();')).run(0.05))).toBe(0);
    expect(look(on(program('matrix.on(13);')).run(0.05))[1]).toBe('.#..........');
    const t = on(program('matrix.begin(); matrix.on(13);')).run(0.05);
    expect(lit(t)).toBe(0);
    expect(t.notes.join()).toContain('cannot be seen after begin()');
  });
  it('is dark again when the board starts anew', () => {
    const t = on(`#include "Arduino_LED_Matrix.h"
ArduinoLEDMatrix matrix;
const uint32_t a[] = {1, 1, 1};
void setup() { delay(100); matrix.begin(); matrix.loadFrame(a); }
void loop() {}`).run(0.2);
    expect(lit(t)).toBe(3);
    t.board.reset();
    expect(lit(t.run(0.05))).toBe(0);
    expect(lit(t.run(0.1))).toBe(3);
  });
});

describe('films on the UNO R4 WiFi', () => {
  const FILM = 'const uint32_t film[][4] = {{0x80000000, 0, 0, 100}, {0x40000000, 0, 0, 50}, {0x20000000, 0, 0, 200}};';
  const dot = (t: Trial) => look(t)[0]!.indexOf('#');

  it('go on by themselves while the program does something else', () => {
    const t = on(program('matrix.loadSequence(film); matrix.begin(); matrix.play(true);', 'Serial.println(millis()); delay(30);', FILM));
    expect([0.05, 0.08, 0.05, 0.1, 0.2].map((s) => dot(t.run(s)))).toEqual([0, 1, 2, 2, 1]);
    expect(t.text.split('\n').length).toBeGreaterThan(14);
  });
  it('end with the last picture, tell the program once and call its function', () => {
    const t = on(program('matrix.begin(); matrix.setCallback(over); matrix.loadSequence(film); matrix.play();', 'if (matrix.sequenceDone()) Serial.println("done"); delay(5);', `${FILM}\nvoid over() { Serial.print("over "); Serial.println(millis()); }`)).run(1);
    expect(dot(t)).toBe(2);
    expect(t.text).toMatch(/^over 15\d\ndone$/);
  });
  it('can be shown picture by picture', () => {
    const t = on(program('matrix.begin(); matrix.loadSequence(film); matrix.renderFrame(1);', '', FILM)).run(0.3);
    expect(dot(t)).toBe(1);
    const n = on(program('matrix.begin(); matrix.loadSequence(still);', 'matrix.next(); delay(100);', 'const uint32_t still[][4] = {{0x80000000, 0, 0, 0}, {0x40000000, 0, 0, 0}};'));
    expect([0.05, 0.1, 0.1].map((s) => dot(n.run(s)))).toEqual([0, 1, 0]);
  });
  it('have ready pictures and say that they are drawn anew', () => {
    const t = on(program('matrix.begin(); matrix.loadFrame(LEDMATRIX_HEART_BIG);')).run(0.05);
    expect(look(t)[0]).toBe('..##....##..');
    expect(t.notes.join()).toContain('are drawn anew here');
    expect(lit(on(program('matrix.begin(); matrix.loadSequence(LEDMATRIX_ANIMATION_HEARTBEAT); matrix.play(true);')).run(0.5))).toBeGreaterThan(10);
  });
});

describe('ArduinoGraphics on the UNO R4 WiFi', () => {
  it('writes letters', () => {
    const t = on(drawing('matrix.begin(); matrix.beginDraw(); matrix.stroke(0xFFFFFFFF); matrix.textFont(Font_4x6); matrix.beginText(0, 1, 0xFFFFFF); matrix.println("UNO"); matrix.endText(); matrix.endDraw();')).run(0.05);
    expect(look(t)).toEqual(['............', '#.#...#..#..', '#.#.#.#.#.#.', '#.#.###.#.#.', '#.#.#.#.#.#.', '###.#....#..', '............', '............']);
    expect(t.notes).toEqual([]);
  });
  it('draws lines, boxes and circles', () => {
    expect(look(on(drawing('matrix.begin(); matrix.beginDraw(); matrix.stroke(255, 0, 0); matrix.rect(0, 0, 5, 4); matrix.line(6, 0, 11, 5); matrix.fill(0, 0, 1); matrix.noStroke(); matrix.rect(1, 5, 2, 2); matrix.endDraw();')).run(0.05))).toEqual([
      '#####.#.....', '#...#..#....', '#...#...#...', '#####....#..', '..........#.', '.##........#', '.##.........', '............',
    ]);
    expect(look(on(drawing('matrix.begin(); matrix.beginDraw(); matrix.stroke(0xFFFFFF); matrix.circle(5, 4, 6); matrix.endDraw();')).run(0.05)).slice(1, 8)).toEqual(['.....#......', '...##.##....', '...#...#....', '..#.....#...', '...#...#....', '...##.##....', '.....#......']);
  });
  it('lets a text run through while the program waits in endText', () => {
    const t = on(drawing('matrix.begin(); matrix.textFont(Font_5x7); matrix.textScrollSpeed(50); matrix.beginText(0, 1, 127, 0, 0); matrix.print("   HI "); Serial.println("go"); matrix.endText(SCROLL_LEFT); Serial.println(millis());'));
    const first = look(t.run(0.02));
    expect(first.join('').includes('#')).toBe(false);
    // 15 columns of blanks come first: after 5 steps the H has come in with two columns.
    expect(look(t.run(0.27)).map((row) => row.slice(10))).toEqual(['..', '#.', '#.', '##', '#.', '#.', '#.', '..']);
    expect(t.text).toBe('go');
    // 6 letters of 5 columns and one more step, 50 ms each.
    expect(Number(t.run(1.5).text.split('\n')[1])).toBeGreaterThanOrEqual(1550);
    expect(lit(t)).toBe(0);
  });
  it('keeps a running text as a film', () => {
    const t = on(`#include "ArduinoGraphics.h"
#include "Arduino_LED_Matrix.h"
#include "TextAnimation.h"
ArduinoLEDMatrix matrix;
TEXT_ANIMATION_DEFINE(anim, 100)
volatile bool again = false;
void over() { again = true; }
void setup() {
  Serial.begin(115200);
  matrix.begin();
  matrix.textFont(Font_5x7);
  matrix.textScrollSpeed(60);
  matrix.setCallback(over);
  matrix.beginText(0, 1, 0xFFFFFF);
  matrix.print("   HI ");
  matrix.endTextAnimation(SCROLL_LEFT, anim);
  matrix.loadTextAnimationSequence(anim);
  matrix.play();
}
void loop() { if (again) { again = false; Serial.println(millis()); } delay(1); }`);
    t.run(0.02);
    expect(lit(t)).toBe(0);
    expect(look(t.run(5 * 0.061 - 0.005)).map((row) => row.slice(10))).toEqual(['..', '#.', '#.', '##', '#.', '#.', '#.', '..']);
    expect(t.run(2).text).toMatch(/^18\d\d$/);
  });
  it('explains why a text stays dark', () => {
    expect(on(drawing('matrix.begin(); matrix.beginText(0, 1, 0xFFFFFF); matrix.print("A"); matrix.endText();')).run(0.05).notes.join()).toContain('no font is chosen');
    expect(on(drawing('matrix.begin(); matrix.textFont(Font_5x7); matrix.beginText(0, 1); matrix.print("A"); matrix.endText();')).run(0.05).notes.join()).toContain('it has no color');
    expect(on(drawing('matrix.begin(); matrix.textFont(Font_5x7); matrix.beginText(0, 1, 0xFFFFFF); matrix.print("A"); matrix.endText(SCROLL_LEFT);')).run(0.05).notes.join()).toContain('matrix.textScrollSpeed(100)');
  });
  it('draws a picture of the program', () => {
    expect(look(on(drawing('matrix.begin(); matrix.beginDraw(); matrix.image(img, 2, 1); matrix.endDraw();', '', 'const uint16_t dots[] = {0xFFFF, 0, 0xF800, 0, 0x1F, 0};\nImage img(ENCODING_RGB16, dots, 3, 2);')).run(0.05)).slice(1, 3)).toEqual(['..#.#.......', '...#........']);
  });
});

describe('what this library cannot do', () => {
  it('belongs to other boards', () => {
    expect(problem(program(''), 'arduino/uno-r4-minima')).toContain('this board has none');
    expect(problem(drawing(''), 'arduino/uno-r3')).toContain('only draws on the LED matrix of the UNO R4 WiFi');
  });
  it('needs ArduinoGraphics above it', () => {
    expect(problem(`#include "Arduino_LED_Matrix.h"\n#include "ArduinoGraphics.h"\nvoid setup() {}\nvoid loop() {}`)).toContain('above the one with Arduino_LED_Matrix.h');
    expect(() => on(program('matrix.beginDraw();')).run(0.1)).toThrow('need the library ArduinoGraphics');
  });
  it('has no shades of gray', () => {
    expect(() => on(program('matrix.begin(); matrix.setGrayscaleBits(3);')).run(0.1)).toThrow('no shades of gray');
  });
  it('wants the right lists', () => {
    expect(() => on(program('const uint32_t a[] = {1, 2, 3, 4}; matrix.loadSequence(a);')).run(0.1)).toThrow('needs a list of pictures');
    expect(() => on(program('uint8_t a[96]; matrix.renderBitmap(a, 8, 12);')).run(0.1)).toThrow('use loadPixels');
    expect(() => on(program('uint8_t a[4][12]; matrix.renderBitmap(a, 8, 12);')).run(0.1)).toThrow('needs 96 numbers');
  });
  it('does not know the pins of the lights', () => {
    expect(on('void setup() { pinMode(28, OUTPUT); }\nvoid loop() {}').run(0.05).notes.join()).toContain('This board has no pin 28');
  });
});
