import { word } from './measure-registers.ts';
import { Lean, lies } from './motion-lean.ts';

const DEGREE = Math.PI / 180;
const G = 9.80665;
/** Seconds until it answers after switching on, and after a restart that a program asked for. */
const STARTS = 0.4;
const RESTARTS = 0.65;
/** From the setup mode to one that measures. */
const CHANGES = 0.007;

/** Modes that work out how the board lies. The last three know where north is. */
const [SETUP, IMU, COMPASS] = [0, 8, 9];
/** Which of the three sensors run in the modes 1 to 7: 1 acceleration, 2 compass, 4 turning. */
const RUNS = [0, 1, 2, 4, 3, 5, 6, 7];

/** What the second page holds after the start: how the three sensors work and when an alarm comes. */
const SECOND = { 0x08: 0x0d, 0x09: 0x0b, 0x0a: 0x38, 0x11: 0x14, 0x12: 3, 0x13: 0x0f, 0x14: 0xc0, 0x15: 0x0a, 0x16: 0x0b, 0x18: 1, 0x19: 0x19, 0x1a: 1, 0x1b: 0x19, 0x1c: 1, 0x1d: 0x19, 0x1e: 4, 0x1f: 0x0a };

// The data sheet only says what one has to do so that the chip knows its sensors: let it rest, turn it to
// different sides, move it in the shape of an 8. How much of it is needed is an assumption.
const REST = 1;
/** Cosine of the angle between two directions that count as different ones, for the compass and for the acceleration. */
const APART = { compass: Math.cos(20 * DEGREE), pull: Math.cos(45 * DEGREE) };

const WAKING = { tr: 'BNO055 elektrik gelince ya da baştan başlayınca yarım saniyeden uzun süre cevap vermez. İlk okumadan önce setup içine delay(700); yaz.', en: 'After power-on or a restart the BNO055 does not answer for more than half a second. Write delay(700); in setup before you read it for the first time.' };

/**
 * The BNO055 has a small computer inside that puts acceleration, turning and compass together and gives
 * angles. Left out: its alarms (pin INT) and the ranges of the single sensors, which a program can only
 * change in modes without angles.
 */
export class Bno055 extends Lean {
  private readonly second = new Uint8Array(128);
  private ready = 0;
  private began = 0;
  private held = false;
  /** Where it looked when the mode without a compass began. That direction is its 0. */
  private ahead = 0;
  private restless = 0;
  private looked = 0;
  private seen: { compass: number[][]; pull: number[][] } = { compass: [], pull: [] };

  override start(): void {
    this.settle();
    this.boot(STARTS);
  }

  private boot(seconds: number): void {
    this.fresh({ 0x00: 0xa0, 0x01: 0xfb, 0x02: 0x32, 0x03: 0x0f, 0x04: 0x11, 0x05: 0x03, 0x06: 0x15, 0x36: 0x0f, 0x3b: 0x80, 0x3d: 0x10, 0x41: 0x24, 0x44: 0x40, 0x4c: 0x40, 0x54: 0x40, 0x69: 0xe0, 0x6a: 1 });
    this.second.fill(0);
    for (const [at, value] of Object.entries(SECOND)) this.second[Number(at)] = value;
    this.ready = this.site.now() + seconds;
    this.began = this.ready;
    this.advice = undefined;
    this.forget();
  }
  private forget(): void {
    this.seen = { compass: [], pull: [] };
    this.restless = this.site.now();
  }

  /** Nobody answers while it starts. */
  override get ownAddress(): number | undefined {
    const away = this.held || this.site.now() < this.ready;
    // Whoever asks too early gets to know why it is silent.
    if (away) this.advice = WAKING;
    else if (this.advice === WAKING) this.advice = undefined;
    return away ? -1 : super.ownAddress;
  }

  private get mode(): number {
    return this.memory[0x3d]! & 15;
  }
  private get awake(): boolean {
    return (this.memory[0x3e]! & 3) !== 2 && this.mode !== SETUP && this.site.now() >= this.began;
  }
  private get north(): boolean {
    return this.mode >= COMPASS;
  }

  override act(): void {
    const pin = this.job('reset');
    const level = pin === undefined ? undefined : this.site.level(pin);
    if (level !== undefined && level < 0.5) {
      this.held = true;
      return;
    }
    if (this.held) {
      this.held = false;
      this.boot(RESTARTS);
    }
    const now = this.site.now();
    if (now - this.looked < 0.01 || !this.awake || this.mode < IMU) return;
    this.looked = now;
    if (this.turning().some((v) => Math.abs(v) > 1) || this.site.sense('shaking') > 0.5) this.restless = now;
    this.notice('pull', this.up());
    if (this.north) this.notice('compass', this.field());
  }

  /** Remembers a side that it has not seen yet. */
  private notice(kind: 'compass' | 'pull', way: number[]): void {
    const size = Math.hypot(...way);
    const one = way.map((v) => v / size);
    const all = this.seen[kind];
    if (all.length < 4 && all.every((other) => other.reduce((sum, v, i) => sum + v * one[i]!, 0) < APART[kind])) all.push(one);
  }

  /** How well it knows its sensors, 0 to 3 each. */
  private get known(): number {
    if (!this.awake || this.mode < IMU) return 0;
    const gyro = Math.min(3, Math.floor((3 * (this.site.now() - Math.max(this.began, this.restless))) / REST));
    const pull = Math.max(0, this.seen.pull.length - 1);
    const compass = Math.max(0, this.seen.compass.length - 1);
    const system = this.north ? Math.min(gyro, compass) : gyro;
    return (system << 6) | (gyro << 4) | (pull << 2) | compass;
  }

  /** Values along the axes that the program has chosen for it. */
  private turned(v: readonly number[]): number[] {
    const [from, signs] = [this.memory[0x41]!, this.memory[0x42]!];
    return [0, 1, 2].map((i) => v[(from >> (2 * i)) & 3]! * ((signs >> (2 - i)) & 1 ? -1 : 1));
  }

  private measure(): void {
    const { memory, site, mode } = this;
    memory.fill(0, 0x08, 0x35);
    if (!this.awake) return;
    const units = memory[0x3b]!;
    const runs = mode < IMU ? RUNS[mode]! : mode === IMU ? 5 : mode === COMPASS || mode === 10 ? 3 : 7;
    const three = (at: number, values: readonly number[], scale: number) => values.forEach((v, i) => this.pairLow(at + 2 * i, word(v * scale)));
    // Metres per second squared in hundredths, or thousandths of a g.
    const force = units & 1 ? 1000 : 100 * G;
    const pull = this.turned(this.pull()).map((v) => Math.max(-4, Math.min(4, v)));
    const field = this.turned(this.field());
    if (runs & 1) three(0x08, pull, force);
    if (runs & 2) three(0x0e, field, 16);
    if (runs & 4) three(0x14, this.turned(this.turning()), units & 2 ? 900 * DEGREE : 16);
    memory[0x34] = Math.round(units & 16 ? (site.sense('celsius') * 1.8 + 32) / 2 : site.sense('celsius'));
    if (mode < IMU) return;

    const up = this.turned(this.up());
    let [around, tilt, heading] = lies(up, field);
    if (!this.north) heading = (heading - this.ahead + 360) % 360;
    const [r, p, y] = [around, tilt, -heading].map((v) => (v * DEGREE) / 2) as [number, number, number];
    const [sr, cr, sp, cp, sy, cy] = [Math.sin(r), Math.cos(r), Math.sin(p), Math.cos(p), Math.sin(y), Math.cos(y)];
    const step = units & 4 ? 900 * DEGREE : 16;
    // What the chip calls pitch goes around the X axis and gets smaller when the board turns clockwise around it, as on Android phones.
    if (units & 0x80) around = -around;
    this.pairLow(0x1a, word(heading * step) % Math.round(360 * step));
    this.pairLow(0x1c, word(tilt * step));
    this.pairLow(0x1e, word(around * step));
    [cr * cp * cy + sr * sp * sy, sr * cp * cy - cr * sp * sy, cr * sp * cy + sr * cp * sy, cr * cp * sy - sr * sp * cy].forEach((v, i) => this.pairLow(0x20 + 2 * i, Math.round(v * 16384)));
    three(0x28, pull.map((v, i) => v - up[i]!), force);
    three(0x2e, up, force);
  }

  protected override write(at: number, byte: number): void {
    const { memory } = this;
    if (at === 0x07) {
      memory[at] = byte & 1;
      return;
    }
    if (memory[7]) {
      if (at > 7 && at < 0x20 && (this.mode === SETUP || at === 0x0f || at === 0x10)) this.second[at] = byte;
      return;
    }
    if (at < 0x3b || at > 0x6a) return;
    if (at === 0x3d) return this.change(byte & 15);
    if (at === 0x3f) {
      if (byte & 0x20) return this.boot(RESTARTS);
      memory[at] = byte & 0x80;
      return;
    }
    if (this.mode !== SETUP) {
      this.advice = { tr: 'BNO055 ayarlarını yalnız ayar modunda değiştirir. Önce 0x3D yazmacına 0 yaz, 19 milisaniye bekle, sonra ayarı yaz.', en: 'The BNO055 only changes its settings in the setup mode. Write 0 to register 0x3D first, wait 19 milliseconds, then write the setting.' };
      return;
    }
    memory[at] = byte;
  }

  private change(mode: number): void {
    const before = this.mode;
    this.memory[0x3d] = 0x10 | mode;
    this.advice = undefined;
    if (before === mode) return;
    this.began = this.site.now() + CHANGES;
    if (mode === SETUP) this.forget();
    else this.ahead = lies(this.turned(this.up()), this.turned(this.field()))[2];
  }

  protected override read(at: number): number {
    const { memory } = this;
    if (at !== 7 && memory[7]) return this.second[at & 127]!;
    if (at >= 0x08 && at <= 0x34) {
      if (this.mode === SETUP) this.advice = { tr: 'BNO055 açılınca ayar modunda bekler ve hep 0 verir. Açıları hesaplaması için 0x3D yazmacına 0x0C (NDOF) yaz.', en: 'After switching on the BNO055 waits in its setup mode and always gives 0. Write 0x0C (NDOF) to register 0x3D so that it works out the angles.' };
      if (!(at & 1)) this.measure();
    }
    if (at === 0x35) return this.known;
    if (at === 0x39) return !this.awake ? 0 : this.mode >= IMU ? 5 : 6;
    return memory[at]!;
  }
}
