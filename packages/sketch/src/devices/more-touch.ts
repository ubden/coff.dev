import { propOf } from '@coff/catalog';
import { Device, type Glow } from './device.ts';
import { Registers } from './measure-registers.ts';

/** Seconds of the signal that there is something to fetch, and after which the chip has forgotten an unfinished transfer. */
const [NEWS, FORGETS] = [93e-6, 2e-3];
/** Seconds after the power came on until it knows how its fields look without a finger. */
const LEARNS = 0.5;

/**
 * Feels fingers on 8 or 16 fields: TTP229. A program gives pulses on one wire and sees one field after the other on the
 * second one, where 0 means a finger. With 8 fields each also has an output of its own. Resistors on the module choose
 * between 8 and 16 fields and between one finger and many. Left out: the kind that talks I2C, sleeping to save power, and
 * the limit of a minute for a finger.
 */
export class Ttp229 extends Device {
  private readonly clock = this.job('clock')!;
  private readonly data = this.job('data')!;
  /** Fields with a finger, a bit for each. */
  private touched = 0;
  /** What is being fetched, and how many pulses there were. */
  private sent = 0;
  private pulses = 0;
  /** Second of the last pulse, and the one at which it looks at its fields again. */
  private last = -1;
  private due = 0;

  override start(): void {
    Object.assign(this, { touched: 0, sent: 0, pulses: 0, last: -1, due: this.site.now() + LEARNS });
    this.level(false);
    this.show();
  }

  private setting(name: string): string {
    return String(propOf(this.site.item, this.site.props, name));
  }
  private get many(): number {
    return this.setting('fields') === '16' ? 16 : 8;
  }
  /** What the supply gives is the height of a 1. */
  private get volts(): number {
    const { site } = this;
    return Math.max(0, ...site.item.pins.filter((p) => p.kind === 'supply').map((p) => site.volts(p.id) ?? 0));
  }
  private level(finger: boolean): void {
    this.site.drive(this.data, finger ? 'low' : 'high', this.volts);
  }
  private get fetching(): boolean {
    return this.pulses > 0 && this.site.now() - this.last < FORGETS - 1e-9;
  }

  /** With the usual setting only the first finger counts until it is gone. */
  private feels(): number {
    const now = this.site.fingers('fields').reduce((all, field) => (field > 0 && field <= this.many ? all | (1 << (field - 1)) : all), 0);
    if (this.setting('touches') === 'many') return now;
    const stays = now & this.touched;
    return stays || now & -now;
  }

  override act(): void {
    const now = this.site.now();
    if (now < this.due) return;
    this.due = now + (this.many === 16 ? 32e-3 : 16e-3);
    const before = this.touched;
    this.touched = this.feels();
    if (this.touched !== before) this.show();
    // It says so again and again while a finger is there, and once more when the last one is gone.
    if ((this.touched || before) && !this.fetching) this.site.play(this.data, [[0, 'low'], [NEWS, 'high']]);
  }

  /** The outputs of the first eight fields. With sixteen they are not used. */
  private show(): void {
    this.version++;
    const { volts } = this;
    this.jobs('out').forEach((pin, i) => this.site.drive(pin, this.many === 16 ? undefined : (this.touched >> i) & 1 ? 'high' : 'low', volts));
  }

  override edge(pin: string, high: boolean): void {
    if (pin !== this.clock) return;
    const now = this.site.now();
    if (!this.fetching) this.pulses = 0;
    if (!high) {
      if (!this.pulses) this.sent = now < this.due - 0.1 ? 0 : this.touched;
      this.level(this.pulses < this.many && ((this.sent >> this.pulses) & 1) === 1);
      this.pulses++;
    }
    this.last = now;
    // Without more pulses the wire goes back by itself.
    if (this.pulses) this.site.play(this.data, [[FORGETS, 'high']]);
  }
}

/** Seconds of one look at all inputs, by the two lowest bits of a setting, and until a held field tells once more. */
const BEATS = [0.035, 0.07, 0.105, 0.14];
const AGAIN = 0.175;

/**
 * Feels fingers on eight fields and can have a light shine for each: CAP1188. A finger stays in its list until the program
 * has taken the alarm back, so none gets lost. Left out: SPI, slow fading and pulsing of the lights, patterns of several
 * fingers, and the strength of single touches.
 */
export class Cap1188 extends Registers {
  private touched = 0;
  private due = 0;
  /** Second at which a finger that stays gives the next alarm. */
  private again = Infinity;

  override start(): void {
    this.reset();
  }
  private reset(): void {
    this.fresh({ 0x02: 0x08, 0x1f: 0x2f, 0x20: 0x20, 0x21: 0xff, 0x22: 0xa4, 0x23: 0x07, 0x24: 0x39, 0x27: 0xff, 0x28: 0xff, 0x2a: 0x80, 0x41: 0x39, 0xfd: 0x50, 0xfe: 0x5d, 0xff: 0x83 });
    this.memory.fill(0x40, 0x30, 0x38);
    this.touched = 0;
    // For a fifth of a second it learns how the fields look without a finger.
    this.due = this.site.now() + 0.2;
    this.advice = undefined;
    this.alarm(false);
    this.shine();
  }

  /** With the pin AD on ground it listens to SPI only. */
  private get spi(): boolean {
    const pin = this.site.item.i2c?.leg?.pin;
    return pin !== undefined && this.site.level(pin) === 0;
  }
  override get ownAddress(): number | undefined {
    return this.spi || this.high('reset', false) ? -1 : undefined;
  }
  override feel(): void {
    this.advice = this.spi
      ? { tr: 'CAP1188 şimdi SPI bekliyor, çünkü AD pini GND telinde. I2C için AD pinini boş bırak (adres 0x29) ya da 3Vo pinine bağla (adres 0x28). SPI ile konuşması burada yok.', en: 'The CAP1188 waits for SPI now because its pin AD is on GND. For I2C leave AD free (address 0x29) or connect it to 3Vo (address 0x28). Talking to it over SPI is not possible here.' }
      : undefined;
  }

  override edge(pin: string, high: boolean): void {
    // A 1 at RST holds it, and it begins anew afterwards.
    if (pin === this.job('reset') && !high) this.reset();
  }

  /** Fields that may count. Some fingers more than allowed are ignored, those that came first stay. */
  private feels(): number {
    const on = this.memory[0x21]!;
    const now = this.site.fingers('fields').reduce((all, field) => (field > 0 && field <= 8 ? all | (1 << (field - 1)) : all), 0) & on;
    const limit = this.memory[0x2a]! & 0x80 ? ((this.memory[0x2a]! >> 2) & 3) + 1 : 8;
    let left = limit;
    let seen = 0;
    for (const list of [now & this.touched, now & ~this.touched]) for (let i = 0; i < 8; i++) if ((list >> i) & 1 && left > 0) ((seen |= 1 << i), left--);
    this.memory[0x02] = (this.memory[0x02]! & ~4) | (seen === now ? 0 : 4);
    return seen;
  }

  override act(): void {
    const now = this.site.now();
    if (now < this.due || this.memory[0]! & 0x10) return;
    this.due = Math.max(this.due + BEATS[this.memory[0x24]! & 3]!, now);
    const before = this.touched;
    this.touched = this.feels();
    const [came, went] = [this.touched & ~before, before & ~this.touched];
    this.memory[0x03]! |= this.touched;
    if (came) this.again = now + AGAIN;
    const held = now >= this.again && (this.touched & this.memory[0x28]!) !== 0;
    if (held) this.again = now + AGAIN;
    if ((came && came & this.memory[0x27]!) || held || (went && !(this.memory[0x44]! & 1))) this.alarm(true);
    if (came || went) this.shine();
  }

  /** ALERT goes to 0 and stays there until the program takes back the lowest bit at the first place. */
  private alarm(on: boolean): void {
    this.memory[0]! = (this.memory[0]! & ~1) | Number(on);
    const pin = this.job('alert');
    if (pin !== undefined) this.site.drive(pin, on ? 'low' : undefined, 3);
  }

  private lit(i: number): boolean {
    return (((this.memory[0x72]! & this.touched) | (~this.memory[0x72]! & this.memory[0x74]!)) >> i & 1) === 1;
  }
  private shine(): void {
    this.version++;
    this.jobs('out').forEach((pin, i) => {
      const turned = (this.memory[0x73]! >> i) & 1;
      const pushes = (this.memory[0x71]! >> i) & 1;
      this.site.drive(pin, this.lit(i) !== (turned === 1) ? 'low' : pushes ? 'high' : undefined, 3);
    });
  }
  /** The lights on the module lie between its supply and these pins. */
  override light(name: string): Glow {
    const i = Number(/\d$/.exec(name)?.[0]) - 1;
    return { level: Number(this.lit(i) !== (((this.memory[0x73]! >> i) & 1) === 1)) };
  }

  protected override write(at: number, byte: number): void {
    // What it has felt, and who it is, cannot be written.
    if ((at >= 0x02 && at <= 0x17) || at >= 0xb1) return;
    super.write(at, byte);
    if (at === 0 && !(byte & 1)) {
      this.memory[0x03] = this.touched;
      this.memory[0x02]! &= ~8;
      this.alarm(false);
    }
    if (at >= 0x71 && at <= 0x74) this.shine();
  }
  protected override read(at: number): number {
    if (at === 0x02) return (this.memory[0x02]! & ~1) | Number(this.memory[0x03] !== 0);
    return super.read(at);
  }
}
