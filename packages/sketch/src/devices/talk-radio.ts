import { LinePart } from './talk-line.ts';

const SPEEDS = [1200, 2400, 4800, 9600, 19200, 38400, 57600, 115200];
/** Power in dBm by the numbers 1 to 8. */
const POWER = [-1, 2, 5, 8, 11, 14, 17, 20];
const VERSION = 'www.hc01.com HC-12_V2.4';

/** Speed in the setting mode when SET was low as the power came. */
const FIXED_SPEED = 9600;
/** Seconds until it is in the setting mode, and until it is out again. */
const [ENTERS, LEAVES] = [0.04, 0.08];
/** Seconds without a byte after which a command is over. Commands have no sign at their end. */
const PAUSE = 0.01;

/** Amperes: while it sends, while it sleeps, and while it listens in the modes FU1 to FU4. */
const [SENDS, SLEEPS] = [0.1, 22e-6];
const LISTENS = [0.0036, 80e-6, 0.016, 0.016];

/** What it keeps without power. */
const DELIVERED = { speed: 9600, channel: 1, mode: 3, power: 8 };

/** A radio that carries a serial line to every other one with the same settings: HC-12. */
export class Hc12 extends LinePart {
  private kept = { ...DELIVERED };
  /** The settings it works with. New ones count when the setting mode is over. */
  private used = { ...DELIVERED };
  private commands = false;
  /** Second at which it changes between talking and the setting mode, and to what. */
  private turns: { at: number; to: boolean } | undefined;
  private asleep = false;
  private sleepsNext = false;
  private line = '';
  private came = 0;
  /** Second at which the radio has sent everything. */
  private sending = 0;

  override start(): void {
    this.used = { ...this.kept };
    this.commands = !this.high('set', true);
    this.turns = undefined;
    this.asleep = this.sleepsNext = false;
    this.line = '';
    this.sending = 0;
    this.listen(this.commands ? FIXED_SPEED : this.used.speed);
  }

  /** Its outputs are as high as its supply. */
  private listen(speed: number): void {
    const plus = this.site.item.pins.find((p) => p.kind === 'supply')!.id;
    this.open(speed, this.site.volts(plus) ?? 3.3);
  }

  override feel(): void {
    this.look();
  }
  override edge(pin: string): void {
    if (pin === this.job('set')) this.look();
  }

  private look(): void {
    const to = !this.high('set', true);
    if (to === (this.turns?.to ?? this.commands)) return;
    this.turns = to === this.commands ? undefined : { at: this.site.now() + (to ? ENTERS : LEAVES), to };
  }

  override act(): void {
    const now = this.site.now();
    const bytes = this.heard();
    if (this.commands) {
      if (bytes) {
        this.line += bytes;
        this.came = now;
      } else if (this.line && now - this.came >= PAUSE) this.obey();
    } else if (bytes && !this.asleep) this.send(bytes, now);
    if (this.turns && now >= this.turns.at) this.turn(this.turns.to);
    this.site.load(now < this.sending ? SENDS : this.asleep ? SLEEPS : LISTENS[this.used.mode - 1]!);
  }

  private turn(to: boolean): void {
    this.turns = undefined;
    this.commands = to;
    this.line = '';
    if (to) {
      this.asleep = false;
      return;
    }
    this.asleep = this.sleepsNext;
    this.sleepsNext = false;
    this.used = { ...this.kept };
    this.listen(this.used.speed);
  }

  /** Bits in a second over the air. It follows from the mode and the speed of the serial line. */
  private get air(): number {
    const { mode, speed } = this.used;
    if (mode === 4) return 500;
    if (mode < 3) return 250_000;
    return speed <= 2400 ? 5000 : speed <= 9600 ? 15_000 : speed <= 38400 ? 58_000 : 236_000;
  }

  /** Seconds until the first byte comes out at the other end. The maker gives 4 to 80 ms for FU3, and 31 ms at 9600 for the way there and back. */
  private get way(): number {
    const { mode } = this.used;
    if (mode < 3 || mode === 4) return mode === 1 ? 0.02 : mode === 2 ? 0.5 : 1;
    return { 5000: 0.08, 15_000: 0.015, 58_000: 0.008, 236_000: 0.004 }[this.air]!;
  }

  private send(bytes: string, now: number): void {
    this.sending = Math.max(this.sending, now) + (bytes.length * 10) / this.air;
    const { channel, mode } = this.used;
    for (const other of this.site.near(Hc12)) if (other !== this && other.used.channel === channel && other.used.mode === mode && other.air === this.air) other.arrive(bytes, now + this.way);
  }

  private arrive(bytes: string, at: number): void {
    // It cannot hear while it sends, sleeps or takes commands.
    if (!this.commands && !this.asleep && this.site.now() >= this.sending) this.say(bytes, at);
  }

  private obey(): void {
    const line = this.line.trim();
    this.line = '';
    if (line) this.say(`${this.answer(line)}\r\n`);
  }

  private answer(line: string): string {
    const { kept } = this;
    const m = /^AT(?:\+(\w+))?$/.exec(line);
    if (!m) return 'ERROR';
    const [, word] = m;
    if (word === undefined) return 'OK';
    const three = String(kept.channel).padStart(3, '0');
    const power = `${kept.power > 1 ? '+' : ''}${POWER[kept.power - 1]}dBm`;
    const [head, number] = [word.slice(0, 1), Number(word.slice(1))];
    if (word === 'RX') return `OK+FU${kept.mode}\r\nOK+B${kept.speed}\r\nOK+C${three}\r\nOK+RP:${power}`;
    if (word === 'RB') return `OK+B${kept.speed}`;
    if (word === 'RC') return `OK+RC${three}`;
    if (word === 'RF') return `OK+FU${kept.mode}`;
    if (word === 'RP') return `OK+RP:${power}`;
    if (word === 'V') return VERSION;
    if (word === 'DEFAULT') {
      this.kept = { ...DELIVERED };
      return 'OK+DEFAULT';
    }
    if (word === 'SLEEP') {
      this.sleepsNext = true;
      return 'OK+SLEEP';
    }
    // Eight bits, no check, one stop bit: everything on this desk talks like that.
    if (word === 'U8N1') return 'OK+U8N1';
    if (head === 'B' && SPEEDS.includes(number)) {
      // The two thrifty modes only know the slow speeds.
      if (number > (kept.mode === 2 ? 4800 : kept.mode === 4 ? 1200 : Infinity)) return 'ERROR';
      kept.speed = number;
      return `OK+${word}`;
    }
    if (head === 'C' && /^C\d{3}$/.test(word) && number >= 1 && number <= 127) {
      kept.channel = number;
      return `OK+${word}`;
    }
    if (/^FU[1-4]$/.test(word)) {
      kept.mode = Number(word.slice(2));
      if (kept.mode === 2) kept.speed = Math.min(kept.speed, 4800);
      if (kept.mode === 4) kept.speed = 1200;
      return `OK+${word}`;
    }
    if (/^P[1-8]$/.test(word)) {
      kept.power = number;
      return `OK+${word}`;
    }
    return 'ERROR';
  }
}
