import { isFlat, isPulse, type PinHand } from '@coff/project';
import { charsText } from '../compile.ts';
import { byName, CORE, memory, SERIAL_METHODS, SerialLine, takes } from '../core.ts';
import type { Library } from '../library.ts';
import { Ref, type Machine } from '../machine.ts';
import { until } from './net-base.ts';
import type { Client } from './net-client.ts';
import { Servo } from './servo.ts';
import { repeat } from './tools-help.ts';

// The library that shows a real board in the drawing, spoken by a simulated one. firmware/coff-link/PROTOCOL.md
// describes the messages. A real board sends them on its own. Here the drawing knows the pins already, so nothing
// is sent until somebody asks, and the serial monitor stays clean.

const START = '\x02';
/** Microseconds between two pictures of the pins, and between two complete ones. */
const TURN = 50_000;
const FULL = 2_000_000;
/** Signs that fit between the head and the end of a message. */
const MOST = 51;

/** CRC-16/CCITT-FALSE. */
function checksum(words: string): string {
  let sum = 0xffff;
  for (let i = 0; i < words.length; i++) {
    let x = (sum >> 8) ^ words.charCodeAt(i);
    x ^= x >> 4;
    sum = ((sum << 8) ^ (x << 12) ^ (x << 5) ^ x) & 0xffff;
  }
  return hex(sum, 4);
}
const hex = (n: number, digits: number): string => Math.round(n).toString(16).toUpperCase().padStart(digits, '0');

/** What only the board of a rig knows, not each world of a test. */
interface Told {
  hands?: ReadonlyMap<string, PinHand>;
  used?: Set<number>;
  item?: { id: string };
}

/** The state of one conversation. */
class Talk {
  readonly line: SerialLine | Client;
  asked = false;
  private count = 0;
  private next = 0;
  private full = 0;
  private readonly said = new Map<number, string>();
  private readonly arms: ReadonlyMap<number, Servo>;

  constructor(line: SerialLine | Client, arms: ReadonlyMap<number, Servo>) {
    this.line = line;
    this.arms = arms;
  }

  /** STX, a question mark and the end of the line. Everything else belongs to the program. */
  hear(m: Machine): void {
    const inbox = this.line.inbox(m);
    if (inbox[0] !== START.charCodeAt(0)) return;
    if (inbox.length < 3) return;
    const [, what, end] = inbox;
    if (what !== 0x3f || end !== 0x0a) return void inbox.shift();
    inbox.splice(0, 3);
    this.asked = true;
    this.said.clear();
    this.greet(m);
    this.next = m.time;
    this.full = m.time + FULL;
  }

  tell(m: Machine): void {
    if (!this.asked || m.time < this.next) return;
    this.next = m.time + TURN;
    if (m.time >= this.full) {
      this.full = m.time + FULL;
      this.said.clear();
    }
    const states: string[] = [];
    const values: string[] = [];
    // The library looks at each pin. The monitor of the app shows which ones the program uses, and those stay as they are.
    const { used } = m.world as Told;
    const before = used && new Set(used);
    for (const [n, pin] of m.world.chip.pins) {
      const word = this.look(m, n, pin.id, !!before?.has(n));
      if (word === this.said.get(n)) continue;
      if (word) this.said.set(n, word);
      else this.said.delete(n);
      (/^[AV]/.test(word ?? '') ? values : states).push(`${n}${word ?? 'N'}`);
    }
    if (used && before) for (const n of used) if (!before.has(n)) used.delete(n);
    this.pack(m, 's', states);
    this.pack(m, 'v', values);
  }

  /** What the pin does, in the words of the protocol. Undefined: nothing that anybody could tell. */
  private look(m: Machine, n: number, id: string, used: boolean): string | undefined {
    const { world } = m;
    const main = world.chip.uarts[0];
    if (n === main?.rx || n === main?.tx) return undefined;
    const arm = this.arms.get(n);
    if (arm) return `S${hex(arm.pin < 0 ? 0 : arm.width, 4)}`;
    const avr = world.chip.kind === 'avr';
    const hand = (world as Told).hands?.get(id);
    if (isPulse(hand)) return `P${hex(hand.duty * 255, 2)}`;
    if (isFlat(hand)) return `V${hex(hand.volts * 1000, 4)}`;
    if (hand === 'high' || hand === 'low') return hand === 'high' ? 'O' : 'o';
    if (hand === undefined && !avr && !used && !memory(m).mode.has(n)) return undefined;
    const volts = world.volts(n);
    // Nothing holds the pin. A real board would tell what it picks up from the air.
    if (volts === undefined) return undefined;
    if (world.chip.pins.get(n)!.analog && (avr ? n >= 14 : !memory(m).mode.has(n))) {
      return avr ? `A${hex(Math.min(1023, Math.floor((volts / world.chip.adcVolts) * 1024)) * 4, 3)}` : `V${hex(volts * 1000, 4)}`;
    }
    const letter = hand === 'up' ? 'U' : 'I';
    return world.level(n) ? letter : letter.toLowerCase();
  }

  private greet(m: Machine): void {
    const { chip } = m.world;
    const { rx, tx } = chip.uarts[0] ?? {};
    const pins = [...chip.pins.keys()].filter((n) => n !== rx && n !== tx).sort((a, b) => a - b);
    const spans: string[] = [];
    for (let i = 0; i < pins.length; ) {
      let to = i;
      while (pins[to + 1] === pins[to]! + 1) to++;
      spans.push(to > i ? `${pins[i]}-${pins[to]}` : String(pins[i]));
      i = to + 1;
    }
    this.send(m, 'h', `l=0.1.0;n=d;v=${Math.round(chip.volts * 1000)}`);
    this.send(m, 'h', `b=${(m.world as Told).item?.id ?? ''}`);
    this.send(m, 'h', `c=${chip.model}`);
    for (let words = spans.shift(); words !== undefined; words = spans.shift()) {
      while (spans[0] && words.length + spans[0].length < MOST - 6) words += `,${spans.shift()}`;
      this.send(m, 'h', `p=${words}${spans.length ? '' : ';e'}`);
    }
  }

  private pack(m: Machine, kind: string, words: string[]): void {
    let payload = '';
    for (const word of words) {
      if (payload.length + word.length > MOST) {
        this.send(m, kind, payload);
        payload = '';
      }
      payload += word;
    }
    if (payload) this.send(m, kind, payload);
  }

  private send(m: Machine, kind: string, payload: string): void {
    const words = `1${kind}${hex(this.count, 2)}${payload}`;
    this.count = (this.count + 1) & 255;
    this.line.write(m, `${START}${words}*${checksum(words)}\n`);
  }
}

/** The object with the name CoffLink. It lives as long as the program, its conversations as long as one run. */
class CoffLink {
  private readonly talks = new WeakMap<Machine, Talk>();
  private readonly arms = new Map<number, Servo>();
  private ended = false;

  begin(m: Machine, line: SerialLine | Client | undefined = byName(m, SerialLine)): void {
    if (line) this.talks.set(m, new Talk(line, this.arms));
  }

  /** Names a servo, so that its pulses are told. Only an object that says how long they are is one. */
  watch(pin: number, servo: unknown): void {
    const arm = servo instanceof Ref ? servo.at[servo.i] : servo;
    if (arm instanceof Servo) this.arms.set(pin, arm);
  }

  end(m: Machine): void {
    this.talks.delete(m);
    this.ended = true;
  }

  update(m: Machine): void {
    const talk = this.talks.get(m);
    takes(m, 12, 1);
    if (!talk && this.ended) return;
    if (!talk) return m.world.note('coff link', 'CoffLink.begin(); yazılmadığı için CoffLink bir şey yapmıyor. Onu setup içine yaz.', 'CoffLink does nothing because CoffLink.begin(); is missing. Write it into setup.');
    talk.hear(m);
    talk.tell(m);
  }

  /** Waits as delay does and goes on telling. */
  delay(m: Machine, ms: number): number {
    const end = m.time + ms * 1000;
    return repeat(m, () => {
      this.update(m);
      return m.time >= end ? undefined : Math.min(end, m.time + 5000);
    });
  }
}

const { 'void analogWrite(uint8_t pin, int value)': write, 'int analogRead(uint8_t pin)': read } = CORE.functions!;

export const LINK: Library = {
  classes: {
    // Any serial line fits here.
    Stream: { make: {}, methods: SERIAL_METHODS },
    CoffLinkClass: {
      make: {},
      methods: {
        'void begin()': (m: Machine, l: CoffLink) => l.begin(m),
        'void begin(Stream line)': (m: Machine, l: CoffLink, line: SerialLine | Client) => l.begin(m, line),
        'void end()': (m: Machine, l: CoffLink) => l.end(m),
        'void update()': (m: Machine, l: CoffLink) => l.update(m),
        'void delay(unsigned long ms)': (m: Machine, l: CoffLink, ms: number) => l.delay(m, ms),
        'void analogWrite(uint8_t pin, int value)': (m: Machine, _: CoffLink, pin: number, value: number) => write!(m, pin as never, value as never),
        'int analogRead(uint8_t pin, uint8_t bits = 10)': (m: Machine, _: CoffLink, pin: number) => read!(m, pin as never),
        'void servo(uint8_t pin, any servo)': (_m: Machine, l: CoffLink, pin: number, servo: unknown) => l.watch(pin, servo),
      },
    },
  },
  objects: { CoffLink: ['CoffLinkClass', () => new CoffLink()] },
};

/**
 * The same for boards with WiFi. A simulated board opens no door for it: nobody in the lab would knock there,
 * and the drawing knows its pins already. So the program goes on, and a note says what it does on a real board.
 */
export const LINK_WIFI: Library = {
  needs: ['CoffLink.h', 'WiFi.h'],
  lacks: (macros) =>
    macros.ESP32 || macros.ESP8266 || macros.ARDUINO_ARCH_RP2040
      ? undefined
      : { tr: 'CoffLinkWiFi ESP32, ESP8266 ve Pico W içindir. Bu kartta CoffLink.h kullan ve kartı USB kablosuyla bağla.', en: 'CoffLinkWiFi is for ESP32, ESP8266 and Pico W. Use CoffLink.h with this board and connect it with the USB cable.' },
  classes: {
    CoffLinkWiFiClass: {
      make: {},
      methods: {
        'bool begin(const char* password, uint16_t port = 2633)': (m: Machine, _: unknown, password: Ref, port: number) => {
          const size = charsText(m, password).length;
          if (size < 8 || size > 64) {
            m.world.note('coff link password', 'CoffLinkWiFi.begin(…) içindeki parola 8 ile 64 işaret arasında olmalı.', 'The password in CoffLinkWiFi.begin(…) needs 8 to 64 signs.');
            return 0;
          }
          m.world.note('coff link wifi', `CoffLinkWiFi gerçek kart içindir: orada ${port} numaralı kapıyı açar ve pinlerini Coff.dev'e WiFi üzerinden anlatır. Buradaki kartın pinleri zaten canlı.`, `CoffLinkWiFi is for a real board: there it opens port ${port} and tells Coff.dev over WiFi what its pins do. The pins of the board here are live already.`);
          return 1;
        },
        'void update()': (m: Machine) => takes(m, 12, 1),
        'void delay(unsigned long ms)': (m: Machine, _: unknown, ms: number) => until(m, m.time / 1e6 + ms / 1000),
      },
    },
  },
  objects: { CoffLinkWiFi: ['CoffLinkWiFiClass', () => ({})] },
};
