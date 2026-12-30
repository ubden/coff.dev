import { Talk } from '../talk.ts';
import type { Glow } from './device.ts';
import { hangUp, LinePart, LOGIC, numberOf } from './talk-line.ts';

/** Speed in the full setting mode, whatever is set for talking. */
const SETTING_SPEED = 38400;
const SPEEDS = [4800, 9600, 19200, 38400, 57600, 115200, 230400, 460800, 921600, 1382400];
const VERSION = '2.0-20100601';
const [SLAVE, MASTER, LOOP] = [0, 1, 2];

/** Seconds that words need over the air: a few hundredths. */
const AIR = 0.03;
/** Seconds that a master looks around before it has found the other one. */
const SEEKS = 2;
/** Seconds after which it is up again when a program asks for a new start. */
const RESTARTS = 0.5;
/** Amperes while it waits for somebody, and while somebody is connected. */
const [WAITING, CONNECTED] = [0.045, 0.008];

/** What it keeps without power. */
const DELIVERED = { name: 'HC-05', word: '1234', role: SLAVE as number, anybody: false, bound: '0:0:0', speed: 9600, stop: 0, parity: 0 };
/** What `AT+ORGL` makes of it. The document of the commands names other values than those it is sold with. */
const ORIGINAL = { ...DELIVERED, name: 'H-C-2010-06-01', speed: 38400 };

const error = (code: number): string => `ERROR:(${code.toString(16).toUpperCase()})`;
const OK = 'OK';

/** Whether the status light is on, `t` seconds after its pattern began. */
const LIGHTS = {
  /** Waits for somebody: fast. */
  waiting: (t: number) => (t * 5) % 1 < 0.5,
  /** Two short flashes and a pause. */
  connected: (t: number) => t % 2 < 0.1 || (t % 2 > 0.2 && t % 2 < 0.3),
  /** Full setting mode: two seconds on, two seconds off. */
  setting: (t: number) => t % 4 < 2,
};

/** A Bluetooth module that makes a serial line out of the air: HC-05. */
export class Hc05 extends LinePart {
  declare phone?: Talk;
  /** The setting mode with its own speed. It was chosen when the power came. */
  full = false;
  /** The other HC-05 to which it is connected. */
  partner: Hc05 | undefined;
  private kept = { ...DELIVERED };
  private readonly talk = new Talk(
    () => this.kept.name,
    (bytes) => this.arrive(bytes),
  );
  /** The key pin is high: what comes in is a command. */
  private commands = false;
  private line = '';
  private began = 0;
  private wasOn = false;
  private lit = false;
  /** Second at which a master has looked around long enough. */
  private finds = 0;
  private restarts = Infinity;

  override start(): void {
    const { site } = this;
    this.leave();
    hangUp(this.talk);
    this.full = this.high('key', false);
    this.commands = this.full;
    this.line = '';
    this.restarts = Infinity;
    this.wasOn = false;
    this.began = site.now();
    this.finds = this.began + SEEKS;
    this.open(this.full ? SETTING_SPEED : this.kept.speed);
    this.show();
  }

  override feel(): void {
    this.look();
  }
  override edge(pin: string): void {
    if (pin === this.job('key')) this.look();
  }

  /** The key pin may have changed. The speed stays as it is then. */
  private look(): void {
    const commands = this.full || this.high('key', false);
    if (commands !== this.commands) this.line = '';
    this.commands = commands;
  }

  override act(): void {
    const now = this.site.now();
    if (now >= this.restarts) return this.start();
    if (this.partner && (this.partner.partner !== this || !this.site.near(Hc05).includes(this.partner))) this.leave();
    const bytes = this.heard();
    if (this.commands) this.obey(bytes);
    else if (bytes) this.pass(bytes);
    if (this.kept.role === MASTER && !this.partner && !this.full && now >= this.finds) this.seek(now);
    if (this.on !== this.wasOn) this.show();
    const lit = this.light('led')!.level > 0;
    if (lit !== this.lit) {
      this.lit = lit;
      this.version++;
    }
  }

  /** Somebody is connected. */
  get on(): boolean {
    return this.talk.on || !!this.partner;
  }

  /** Makes known who can connect and who is connected. */
  private show(): void {
    if (this.on !== this.wasOn) this.began = this.site.now();
    this.wasOn = this.on;
    // A phone finds it only while it waits to be called.
    if (this.full || this.kept.role === MASTER || this.partner) {
      hangUp(this.talk);
      delete this.phone;
    } else this.phone = this.talk;
    const state = this.job('out');
    if (state) this.site.drive(state, this.on ? 'high' : 'low', LOGIC);
    this.site.load(this.on ? CONNECTED : WAITING);
  }

  override light(name: string): Glow | undefined {
    if (name !== 'led') return undefined;
    const pattern = this.full ? LIGHTS.setting : this.on ? LIGHTS.connected : LIGHTS.waiting;
    return { level: pattern(Math.max(0, this.site.now() - this.began)) ? 1 : 0 };
  }

  /** Bytes from the serial line go into the air. */
  private pass(bytes: string): void {
    if (this.partner) this.partner.arrive(bytes);
    else this.talk.tell(bytes);
  }

  /** Bytes come out of the air. */
  arrive(bytes: string): void {
    if (this.full) return;
    // In this role it only sends back what it gets, to test a connection.
    if (this.kept.role === LOOP) this.pass(bytes);
    else if (!this.commands) this.say(bytes, this.site.now() + AIR);
  }

  /** Two of them find each other when one calls, the other waits and both have the same password. */
  private seek(now: number): void {
    this.finds = now + SEEKS;
    const { word, anybody, bound } = this.kept;
    const other = this.site.near(Hc05).find((o) => o !== this && o.waits && o.kept.word === word && (anybody || o.address === bound));
    if (!other) return;
    this.partner = other;
    other.partner = this;
    this.show();
    other.show();
  }
  private get waits(): boolean {
    return !this.full && !this.on && this.kept.role !== MASTER;
  }
  private leave(): void {
    const { partner } = this;
    this.partner = undefined;
    if (partner?.partner === this) partner.partner = undefined;
    this.finds = this.site.now() + SEEKS;
  }

  /** Its own address in three parts, as the commands write it. Each module has another one. */
  get address(): string {
    const n = numberOf(this.site.uid);
    return `98d3:31:${(n & 0xffffff).toString(16)}`;
  }

  /** Takes commands apart. Each one ends with a new line. */
  private obey(bytes: string): void {
    this.line += bytes;
    for (let end = this.line.indexOf('\n'); end >= 0; end = this.line.indexOf('\n')) {
      const line = this.line.slice(0, end).replace(/\r$/, '');
      this.line = this.line.slice(end + 1);
      if (line) this.say(`${this.answer(line)}\r\n`);
    }
  }

  private answer(line: string): string {
    const { kept } = this;
    const m = /^AT(?:\+([A-Z]+)(?:(\?)|=(.*))?)?$/i.exec(line);
    if (!m) return error(0);
    const [, name, ask, text = ''] = m;
    // Without "=" it is a question, also when the "?" is missing.
    const asks = !!ask || m[3] === undefined;
    const value = text.trim();
    switch (name?.toUpperCase()) {
      case undefined:
        return OK;
      case 'NAME':
        if (asks) return `+NAME:${kept.name}\r\n${OK}`;
        if (value.length > 32) return error(3);
        kept.name = value;
        this.talk.version++;
        return OK;
      case 'PSWD':
      case 'PIN': {
        if (asks) return `${name!.toUpperCase() === 'PIN' ? `+PIN:"${kept.word}"` : `+PSWD:${kept.word}`}\r\n${OK}`;
        const word = value.replace(/^"(.*)"$/, '$1');
        if (!word || word.length > 16) return error(word ? 0x10 : 0xf);
        kept.word = word;
        return OK;
      }
      case 'UART': {
        if (asks) return `+UART:${kept.speed},${kept.stop},${kept.parity}\r\n${OK}`;
        const [speed, stop = 0, parity = 0] = value.split(',').map(Number);
        if (!SPEEDS.includes(speed!)) return error(0x12);
        if (stop !== 0 && stop !== 1) return error(0x13);
        if (![0, 1, 2].includes(parity)) return error(0x14);
        // It counts from the next start on.
        Object.assign(kept, { speed, stop, parity });
        return OK;
      }
      case 'ROLE':
        if (asks) return `+ROLE:${kept.role}\r\n${OK}`;
        if (!/^[012]$/.test(value)) return error(0x11);
        kept.role = Number(value);
        this.leave();
        this.show();
        return OK;
      case 'CMODE':
        if (asks) return `+CMODE:${Number(kept.anybody)}\r\n${OK}`;
        if (!/^[012]$/.test(value)) return error(0);
        kept.anybody = value === '1';
        return OK;
      case 'BIND': {
        if (asks) return `+BIND:${kept.bound}\r\n${OK}`;
        const parts = value.toLowerCase().split(/[,:]/).map((p) => p.trim().replace(/^0+(?=.)/, ''));
        const long = [4, 2, 6].findIndex((n, i) => (parts[i]?.length ?? 0) > n);
        if (long >= 0) return error(5 + long);
        if (parts.length !== 3 || !parts.every((p) => /^[0-9a-f]+$/.test(p))) return error(0);
        kept.bound = parts.join(':');
        return OK;
      }
      case 'ADDR':
        return `+ADDR:${this.address}\r\n${OK}`;
      case 'VERSION':
        return `+VERSION:${VERSION}\r\n${OK}`;
      case 'STATE':
        return `+STATE:${this.on ? 'CONNECTED' : this.full ? 'INITIALIZED' : 'PAIRABLE'}\r\n${OK}`;
      case 'ORGL':
        this.kept = { ...ORIGINAL };
        this.talk.version++;
        return OK;
      case 'RESET':
        this.restarts = this.site.now() + RESTARTS;
        return OK;
      // Starts the serial service, and forgets old partners. Neither changes anything that can be seen here.
      case 'INIT':
      case 'RMAAD':
        return OK;
      default:
        return error(0);
    }
  }
}
