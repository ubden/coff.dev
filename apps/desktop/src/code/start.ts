import { colorLight, type Item } from '@coff/catalog';
import { boardOf, type Language } from '@coff/sketch';

/** The language of the first program on this board, where it is not that of an Arduino: schools use a micro:bit with its own Python. */
export const startsIn = (item: Item): Language | undefined => (boardOf(item, 'python')?.chip.family === 'microbit' ? 'python' : undefined);

/** What a micro:bit starts with: it already does something, and the button shows how to go on. */
export const STARTER_MICROBIT = {
  tr: 'from microbit import *\n\n# Buradaki komutlar yukarıdan aşağıya bir kez çalışır.\ndisplay.show(Image.HEART)\n\nwhile True:\n    # Buradakiler durmadan tekrarlanır.\n    if button_a.was_pressed():\n        display.scroll("Merhaba")\n        display.show(Image.HEART)\n    sleep(100)\n',
  en: 'from microbit import *\n\n# These commands run once, from top to bottom.\ndisplay.show(Image.HEART)\n\nwhile True:\n    # These run again and again.\n    if button_a.was_pressed():\n        display.scroll("Hello")\n        display.show(Image.HEART)\n    sleep(100)\n',
};

/** A first program that blinks the light on the board itself, so nothing has to be wired. Undefined for a board without a light. */
export function blinkFor(item: Item, language: Language): { tr: string; en: string } | undefined {
  const board = boardOf(item, language);
  const light = board?.names['LED_BUILTIN'];
  if (!board || light === undefined) return undefined;
  // A light that takes any colour needs a message with three numbers, not a level. On some boards the core means another pin than
  // the one with the light, so the light itself is asked.
  const color = light === board.chip.rgb?.alias ? colorLight(item) : undefined;
  const at = color && [...board.ids].find(([, ids]) => ids.includes(color.data))?.[0];
  // On some boards the light gets its power from a pin. A few cores switch it on by themselves, MicroPython never does.
  const { light: lamp, wakes } = board.chip;
  const power = at !== undefined && lamp?.data === at && (language === 'python' || !wakes?.includes(lamp.feeds)) ? lamp.feeds : undefined;
  const both = (write: (say: (tr: string, en: string) => string) => string) => ({ tr: write((tr) => tr), en: write((_, en) => en) });
  // LED_BUILTIN of a micro:bit is a pin without a light. One of its 25 lights hangs between a row and a column.
  if (startsIn(item))
    return both(
      (say) => `const int ROW_PIN = 21;  // ${say('ekranın ilk satırı', 'the first row of the display')}
const int COL_PIN = 4;   // ${say('ilk sütun: ışık LOW olunca yanar', 'the first column: the light needs LOW here')}

void setup() {
  pinMode(ROW_PIN, OUTPUT);
  pinMode(COL_PIN, OUTPUT);
  digitalWrite(COL_PIN, LOW);
}

void loop() {
  digitalWrite(ROW_PIN, HIGH);
  delay(500);  // ${say('yarım saniye bekle', 'wait for half a second')}
  digitalWrite(ROW_PIN, LOW);
  delay(500);
}
`,
    );
  if (language === 'arduino')
    return both((say) =>
      at !== undefined
        ? `const int LIGHT_PIN = ${at};  // ${say('kartın üstündeki ışık', 'the light on the board')}${power === undefined ? '' : `
const int POWER_PIN = ${power};  // ${say('ışığa elektrik veren pin', 'the pin that powers the light')}`}

void setup() {${power === undefined ? '' : `
  pinMode(POWER_PIN, OUTPUT);
  digitalWrite(POWER_PIN, HIGH);`}
}

void loop() {
  rgbLedWrite(LIGHT_PIN, 0, 40, 0);  // ${say('kırmızı, yeşil, mavi', 'red, green, blue')}
  delay(500);  // ${say('yarım saniye bekle', 'wait for half a second')}
  rgbLedWrite(LIGHT_PIN, 0, 0, 0);
  delay(500);
}
`
        : `void setup() {
  pinMode(LED_BUILTIN, OUTPUT);  // ${say('kartın üstündeki ışık', 'the light on the board')}
}

void loop() {
  digitalWrite(LED_BUILTIN, HIGH);
  delay(500);  // ${say('yarım saniye bekle', 'wait for half a second')}
  digitalWrite(LED_BUILTIN, LOW);
  delay(500);
}
`,
    );
  if (at !== undefined)
    return both(
      (say) => `from machine import Pin
from neopixel import NeoPixel
from time import sleep

${power === undefined ? '' : `power = Pin(${power}, Pin.OUT, value=1)  # ${say('ışığa elektrik veren pin', 'the pin that powers the light')}
`}light = NeoPixel(Pin(${at}), 1)  # ${say('kartın üstündeki ışık', 'the light on the board')}

while True:
    light[0] = (0, 40, 0)  # ${say('kırmızı, yeşil, mavi', 'red, green, blue')}
    light.write()
    sleep(0.5)  # ${say('yarım saniye bekle', 'wait for half a second')}
    light[0] = (0, 0, 0)
    light.write()
    sleep(0.5)
`,
    );
  // Boards from Raspberry Pi have a name for it, because on those with WiFi it is not on a pin of the chip.
  const named = item.id.startsWith('raspberry-pi/pico');
  return both(
    (say) => `from machine import Pin
from time import sleep

light = Pin(${named ? '"LED"' : light}, Pin.OUT)  # ${say('kartın üstündeki ışık', 'the light on the board')}

while True:
    light.toggle()  # ${say('yanıksa söner, sönükse yanar', 'on becomes off, off becomes on')}
    sleep(0.5)  # ${say('yarım saniye bekle', 'wait for half a second')}
`,
  );
}
