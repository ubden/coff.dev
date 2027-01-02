/**
 * The computer that a board is plugged into, as far as a keyboard and a mouse reach: an empty page to write on, a pointer, and the keys for sound.
 * The numbers of the keys are those of the USB standard: HID Usage Tables, page "Keyboard/Keypad" and page "Consumer".
 */

/** What is printed on a keyboard, key by key from number 4 on: without and with Shift. An empty place writes nothing. */
const US = [...'aAbBcCdDeEfFgGhHiIjJkKlLmMnNoOpPqQrRsStTuUvVwWxXyYzZ1!2@3#4$5%6^7&8*9(0)'];
const US_SIGNS: Record<number, string> = { 0x2c: '  ', 0x2d: '-_', 0x2e: '=+', 0x2f: '[{', 0x30: ']}', 0x31: '\\|', 0x33: ';:', 0x34: '\'"', 0x35: '`~', 0x36: ',<', 0x37: '.>', 0x38: '/?', 0x64: '\\|' };
/** The Turkish Q keyboard where it differs. */
const TR: Record<number, string> = {
  0x0c: 'ıI', 0x1e: '1!', 0x1f: "2'", 0x20: '3^', 0x21: '4+', 0x22: '5%', 0x23: '6&', 0x24: '7/', 0x25: '8(', 0x26: '9)', 0x27: '0=',
  0x2d: '*?', 0x2e: '-_', 0x2f: 'ğĞ', 0x30: 'üÜ', 0x31: ',;', 0x33: 'şŞ', 0x34: 'iİ', 0x35: '"é', 0x36: 'öÖ', 0x37: 'çÇ', 0x38: '.:', 0x64: '<>',
};
const PAD = '/*-+\n1234567890.';

/** What a key writes. */
function letter(key: number, shift: boolean, layout: Layout): string {
  if (key === 0x28) return '\n';
  if (key === 0x2b) return '\t';
  if (key >= 0x54 && key <= 0x63) return PAD[key - 0x54]!;
  const both = (layout === 'tr' ? TR[key] : undefined) ?? US_SIGNS[key];
  return both ? both[shift ? 1 : 0]! : key >= 4 && key < 0x28 ? US[(key - 4) * 2 + (shift ? 1 : 0)]! : '';
}

export type Layout = 'us' | 'tr';

/** Names of keys that write nothing. */
const NAMED: Record<number, string> = {
  0x28: 'Enter', 0x29: 'Esc', 0x2a: 'Backspace', 0x2b: 'Tab', 0x2c: 'Space', 0x39: 'Caps Lock', 0x46: 'Print Screen', 0x47: 'Scroll Lock', 0x48: 'Pause', 0x49: 'Insert', 0x4a: 'Home', 0x4b: 'Page Up',
  0x4c: 'Delete', 0x4d: 'End', 0x4e: 'Page Down', 0x4f: '→', 0x50: '←', 0x51: '↓', 0x52: '↑', 0x53: 'Num Lock', 0x65: 'Menu',
};
const keyName = (key: number): string => NAMED[key] ?? (key >= 0x3a && key <= 0x45 ? `F${key - 0x39}` : key >= 0x68 && key <= 0x73 ? `F${key - 0x5b}` : letter(key, true, 'us'));
/** Modifier keys by their bits in a report. Left and right do the same. */
const [CTRL, SHIFT, ALT, GUI] = [0x11, 0x22, 0x44, 0x88];

/** Keys for sound and films that have a name of their own. */
const MEDIA: Record<number, [tr: string, en: string]> = {
  0xb5: ['Sonraki parça', 'Next track'], 0xb6: ['Önceki parça', 'Previous track'], 0xb7: ['Durdur', 'Stop'], 0xcd: ['Oynat / duraklat', 'Play / pause'], 0xe2: ['Sesi kapat', 'Mute'], 0xe9: ['Ses aç', 'Volume up'], 0xea: ['Ses kıs', 'Volume down'],
  0x6f: ['Ekranı aydınlat', 'Brighter display'], 0x70: ['Ekranı karart', 'Darker display'], 0x192: ['Hesap makinesi', 'Calculator'], 0x194: ['Dosyalar', 'Files'], 0x18a: ['E-posta', 'Mail'], 0x221: ['Ara', 'Search'], 0x223: ['Ana sayfa', 'Home page'], 0x224: ['Geri', 'Back'],
};

/** A computer repeats a key that stays down: after this long, and then so often. In seconds. */
const [PAUSE, EVERY] = [0.5, 1 / 30];
/** Most signs on the page, strokes that are told, and points of a drawing that are kept. */
const [PAGE, TOLD, POINTS] = [20_000, 24, 4000];
/** The screen in points. The pointer starts in its middle. */
export const SCREEN: readonly [number, number] = [1280, 720];

/** A stroke that writes nothing, as it is told to a person. */
export interface Stroke {
  tr: string;
  en: string;
  /** How often one after the other. */
  times: number;
  /** A key for sound or films. */
  media: boolean;
}

export class UsbHost {
  layout: Layout = 'us';
  text = '';
  /** Where the next letter goes. */
  caret = 0;
  /** The whole text is marked. */
  all = false;
  /** Shortcuts and other keys, the newest last. */
  readonly strokes: Stroke[] = [];
  /** How often each of them came altogether, by both of its names. */
  readonly counts = new Map<string, number>();
  caps = false;
  pointer: [number, number] = [SCREEN[0] / 2, SCREEN[1] / 2];
  /** Bits of the buttons that are down: 1 left, 2 right, 4 middle. */
  buttons = 0;
  clicks = { left: 0, right: 0, middle: 0 };
  /** Steps of the wheel, up is positive. */
  wheel = 0;
  /** Lines that were drawn with the left button down, as on a page for drawing. */
  readonly lines: [number, number][][] = [];
  volume = 50;
  muted = false;
  playing = false;
  /** Counts every change, for those who show it. */
  changes = 0;
  /** A keyboard or a mouse has come. */
  keyboard = false;
  mouse = false;
  private clipboard = '';
  private down: number[] = [];
  private modifiers = 0;
  /** The key that repeats, and the second at which it does so next. */
  private held: { key: number; next: number } | undefined;
  private points = 0;
  /** A modifier went down and nothing was pressed with it yet. */
  private lone = false;

  /** What a keyboard sends: all keys that are down now. `now`: the second at which it comes. */
  report(modifiers: number, keys: readonly number[], now: number): void {
    this.tend(now);
    const fresh = keys.filter((k) => k && !this.down.includes(k));
    if (modifiers & ~this.modifiers & GUI) this.lone = true;
    if (fresh.length) this.lone = false;
    // The Windows key alone opens the start menu when it comes up again.
    if (this.lone && this.modifiers & GUI && !(modifiers & GUI)) {
      this.tell('Windows', 'Windows');
      this.lone = false;
    }
    this.modifiers = modifiers;
    this.down = keys.filter(Boolean);
    for (const key of fresh) this.stroke(key);
    if (fresh.length) this.held = { key: fresh.at(-1)!, next: now + PAUSE };
    else if (this.held && !this.down.includes(this.held.key)) this.held = undefined;
  }

  /** The cable was pulled off, or the board starts anew. */
  gone(): void {
    [this.down, this.modifiers, this.buttons, this.held, this.lone, this.keyboard, this.mouse] = [[], 0, 0, undefined, false, false, false];
    this.changes++;
  }

  /** Lets a key that is still down repeat. */
  tend(now: number): void {
    const { held } = this;
    if (!held || this.modifiers & (CTRL | ALT | GUI)) return;
    for (let n = 0; held.next <= now && n < PAGE; n++, held.next += EVERY) this.stroke(held.key, true);
  }

  private stroke(key: number, again = false): void {
    this.changes++;
    const { modifiers } = this;
    if (modifiers & (CTRL | ALT | GUI)) {
      const name = [modifiers & CTRL && 'Ctrl', modifiers & ALT && 'Alt', modifiers & SHIFT && 'Shift', modifiers & GUI && 'Windows', keyName(key)].filter(Boolean).join('+');
      this.tell(name, name);
      if (modifiers & CTRL && !(modifiers & (ALT | GUI | SHIFT))) this.shortcut(key);
      return;
    }
    if (key === 0x39) {
      if (!again) this.caps = !this.caps;
      return void this.tell('Caps Lock', 'Caps Lock');
    }
    const big = !!(modifiers & SHIFT);
    const small = letter(key, false, this.layout);
    // Caps Lock turns letters around, and only letters.
    const sign = letter(key, big !== (this.caps && /\p{L}/u.test(small)), this.layout);
    if (sign) return this.write(sign);
    const name = `${big ? 'Shift+' : ''}${keyName(key)}`;
    if (!this.move(key)) this.tell(name, name);
  }

  private write(words: string): void {
    if (this.all) [this.text, this.caret, this.all] = ['', 0, false];
    if (this.text.length + words.length > PAGE) return;
    this.text = this.text.slice(0, this.caret) + words + this.text.slice(this.caret);
    this.caret += words.length;
  }

  /** Keys that work on the text. False for one that does nothing there. */
  private move(key: number): boolean {
    const { text, caret } = this;
    const from = text.lastIndexOf('\n', caret - 1) + 1;
    const end = (at: number): number => (text.indexOf('\n', at) + text.length + 1) % (text.length + 1);
    if (key === 0x2a || key === 0x4c) {
      if (this.all) [this.text, this.caret] = ['', 0];
      else if (key === 0x2a && caret) [this.text, this.caret] = [text.slice(0, caret - 1) + text.slice(caret), caret - 1];
      else if (key === 0x4c) this.text = text.slice(0, caret) + text.slice(caret + 1);
    } else if (key === 0x4f) this.caret = Math.min(text.length, caret + 1);
    else if (key === 0x50) this.caret = Math.max(0, caret - 1);
    else if (key === 0x4a) this.caret = from;
    else if (key === 0x4d) this.caret = end(caret);
    else if (key === 0x52) {
      const above = text.lastIndexOf('\n', from - 2) + 1;
      this.caret = from ? Math.min(above + caret - from, from - 1) : 0;
    } else if (key === 0x51) {
      const below = end(caret) + 1;
      this.caret = below > text.length ? text.length : Math.min(below + caret - from, end(below));
    } else return false;
    this.all = false;
    return true;
  }

  /** What a page for text does with Ctrl and a letter. */
  private shortcut(key: number): void {
    const does = letter(key, false, 'us');
    if (does === 'a') this.all = this.text !== '';
    if (this.all && (does === 'c' || does === 'x')) this.clipboard = this.text;
    if (this.all && does === 'x') [this.text, this.caret, this.all] = ['', 0, false];
    if (does === 'v') this.write(this.clipboard);
  }

  private tell(tr: string, en: string, media = false): void {
    this.changes++;
    for (const name of new Set([tr, en])) this.counts.set(name, (this.counts.get(name) ?? 0) + 1);
    const last = this.strokes.at(-1);
    if (last?.en === en) last.times++;
    else this.strokes.push({ tr, en, times: 1, media });
    if (this.strokes.length > TOLD) this.strokes.shift();
  }

  /** One of the keys for sound and films went down. */
  media(usage: number): void {
    const [tr, en] = MEDIA[usage] ?? [`Tuş 0x${usage.toString(16).toUpperCase()}`, `Key 0x${usage.toString(16).toUpperCase()}`];
    if (usage === 0xe9) this.volume = Math.min(100, this.volume + 2);
    if (usage === 0xea) this.volume = Math.max(0, this.volume - 2);
    if (usage === 0xe9 || usage === 0xea) this.muted = false;
    if (usage === 0xe2) this.muted = !this.muted;
    if (usage === 0xcd) this.playing = !this.playing;
    if (usage === 0xb7) this.playing = false;
    this.tell(tr, en, true);
  }

  /** What a mouse sends: its buttons, how far it went and how far its wheel turned. */
  slide(buttons: number, x: number, y: number, wheel = 0): void {
    this.changes++;
    for (const [bit, name] of [[1, 'left'], [2, 'right'], [4, 'middle']] as const) if (buttons & ~this.buttons & bit) this.clicks[name]++;
    const drawing = buttons & 1;
    if (drawing && !(this.buttons & 1)) this.lines.push([[...this.pointer]]);
    this.buttons = buttons;
    this.wheel += wheel;
    if (!x && !y) return;
    this.pointer = [Math.min(SCREEN[0] - 1, Math.max(0, this.pointer[0] + x)), Math.min(SCREEN[1] - 1, Math.max(0, this.pointer[1] + y))];
    if (!drawing) return;
    this.lines.at(-1)!.push([...this.pointer]);
    if (++this.points > POINTS) {
      this.points -= this.lines[0]!.length;
      this.lines.shift();
    }
  }

  /** An empty page again. What the keyboard holds down stays down. */
  clear(): void {
    [this.text, this.caret, this.all, this.wheel] = ['', 0, false, 0];
    this.strokes.length = this.lines.length = this.points = 0;
    this.clicks = { left: 0, right: 0, middle: 0 };
    this.changes++;
  }
}

/** Key and Shift for a sign, as an American keyboard has it. Libraries for boards count on that one. */
const KEYS = new Map<string, [key: number, shift: boolean]>();
for (let key = 0x63; key >= 4; key--) if (key < 0x54) for (const shift of [true, false]) {
  const sign = letter(key, shift, 'us');
  if (sign) KEYS.set(sign, [key, shift]);
}
export const keyFor = (sign: string): [key: number, shift: boolean] | undefined => KEYS.get(sign);
