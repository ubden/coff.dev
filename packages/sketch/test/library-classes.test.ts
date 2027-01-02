import { describe, expect, it } from 'vitest';
import { Trial } from './show.ts';

const run = (source: string, board = 'm5stack/core-basic', seconds = 0.6): Trial => new Trial({ u: board }, [], source).run(seconds);
const head = '#include <M5GFX.h>\n';

describe('classes of a program that are built on one of a library', () => {
  it('have its functions and can be given where it is asked for', () => {
    const t = run(`${head}class Panel : public M5GFX {
  int count = 0;
public:
  Panel(int from) : count(from) {}
  void mark(int x, int y) { count++; fillRect(x, y, 4, 4, TFT_RED); this->fillRect(x + 10, y, 4, 4, TFT_GREEN); }
  int marks() const { return count; }
};
Panel panel(5);
void dot(LovyanGFX &g, int x) { g.fillRect(x, 50, 4, 4, TFT_BLUE); }
void far(LovyanGFX *g, int x) { g->fillRect(x, 50, 4, 4, TFT_BLUE); }
M5Canvas pic(&panel);
void setup() {
  Serial.begin(115200);
  panel.begin(); panel.mark(0, 0); dot(panel, 0); far(&panel, 10);
  pic.createSprite(4, 4); pic.fillSprite(TFT_WHITE); pic.pushSprite(20, 50);
  panel.setCursor(0, 100); panel.print("seen");
  Serial.printf("%d %d %d\\n", panel.marks(), panel.width(), panel.getCursorX());
}
void loop() {}`);
    const p = t.screen('u')!;
    const at = (x: number, y: number) => [...p.pixels.slice((y * p.width + x) * 4, (y * p.width + x) * 4 + 3)];
    expect([t.notes, t.text]).toEqual([[], '6 320 24']);
    expect([at(1, 1), at(11, 1), at(1, 51), at(11, 51), at(21, 51)]).toEqual([[255, 0, 0], [0, 255, 0], [0, 0, 255], [0, 0, 255], [255, 255, 255]]);
  });

  it('can have a pointer to the class that they are built on', () => {
    const t = run(`${head}class Face : public M5Canvas {
public:
  Face(M5GFX *to) : M5Canvas(to) {}
  void draw(int x) { createSprite(6, 6); fillSprite(TFT_YELLOW); pushSprite(x, 0); deleteSprite(); }
};
M5GFX lcd; Face face(&lcd); M5Canvas *some = &face;
void setup() { Serial.begin(115200); lcd.begin(); face.draw(7); Serial.println(some->width()); }
void loop() {}`);
    expect([t.notes, t.text, [...t.screen('u')!.pixels.slice(8 * 4, 8 * 4 + 3)]]).toEqual([[], '0', [255, 255, 0]]);
  });

  it('say so when there is no such function', () => {
    expect(() => run(`${head}class Panel : public M5GFX {};\nPanel panel;\nvoid setup() { panel.fly(1); }\nvoid loop() {}`)).toThrow(/fly/);
  });
});

describe('references to objects of a library', () => {
  it('stay good inside of an object, and after the function that made them', () => {
    const t = run(`#include <Wire.h>
class Talker {
  HardwareSerial &out = Serial;
  Print &also;
  TwoWire &bus;
  int n = 0;
public:
  Talker(Print &p, TwoWire &w) : also(p), bus(w) {}
  void say(const char *word) { out.print(word); also.println(++n); }
  int ask(int address) { bus.beginTransmission(address); return bus.endTransmission(); }
};
Talker *made() { static Talker t(Serial, Wire); return &t; }
Talker other(Serial, Wire);
void setup() {
  Serial.begin(115200); Wire.begin();
  int noise[20]; for (int i = 0; i < 20; i++) noise[i] = i;
  made()->say("a"); made()->say("b"); other.say("c");
  Serial.println(other.ask(0x22)); Serial.println(noise[19]);
}
void loop() {}`, 'espressif/esp32-devkitc-v4', 0.3);
    expect(t.text.split(/\s*\n/)).toEqual(['a1', 'b2', 'c1', '2', '19']);
  });
});
