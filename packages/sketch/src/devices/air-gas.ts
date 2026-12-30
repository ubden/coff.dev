import { Cabled } from './air-registers.ts';
import { guessed, vapours } from './air-vapour.ts';
import { Commands, EARLY, packed, unpacked } from './air-words.ts';
import { Device } from './device.ts';
import { numberOf } from './talk-line.ts';

/** Vapours in ppm of ethanol, never quite zero, because the signals follow the logarithm. */
const ethanol = (ppb: number): number => Math.max(0.1, ppb / 1000);
/** A value rounded to the steps in which the chip gives it: up to this value, steps of this size. */
const inSteps = (value: number, steps: readonly (readonly [top: number, step: number])[]): number => {
  const [, step] = steps.find(([top]) => value <= top) ?? steps.at(-1)!;
  return Math.round(value / step) * step;
};
const TVOC_STEPS = [[2008, 1], [11_110, 6], [60_000, 32]] as const;
const CO2_STEPS = [[1479, 1], [5144, 3], [17_597, 9], [60_000, 31]] as const;

/** SGP30 for vapours. That it finds its zero anew over half a day is left out: its zero is always right here. */
class Sgp30 extends Commands {
  /** The soft reset for everybody on the wires. */
  override general(bytes: readonly number[]): boolean {
    return bytes[0] === 0x06 && this.receive([0x00, 0x06]);
  }

  /** Since when it judges the air. Undefined: nobody has sent the first command yet. */
  private since: number | undefined;
  private zero = [0x8f3c, 0x92a6];

  override start(): void {
    super.start();
    this.since = undefined;
  }

  protected obey(bytes: readonly number[]): boolean {
    if (bytes.length < 2) return false;
    const order = bytes[0]! * 256 + bytes[1]!;
    const said = unpacked(bytes.slice(2), (bytes.length - 2) / 3 || 0) ?? [];
    const { site } = this;
    const ppb = vapours(site);
    if (order === 0x2003) {
      this.since = site.now();
      this.rest(0.01);
    } else if (order === 0x2008) {
      if (this.since === undefined) this.advice = { tr: 'SGP30 henüz ölçüme başlatılmadı, bu yüzden hep 400 ve 0 verir. Önce IAQinit komutunu gönder.', en: 'The SGP30 has not been told to start measuring, so it always gives 400 and 0. Send the command IAQinit first.' };
      const sure = this.since !== undefined && site.now() - this.since >= 15;
      this.answer(packed(sure ? [inSteps(guessed(ppb), CO2_STEPS), inSteps(Math.min(60_000, ppb), TVOC_STEPS)] : [400, 0]), 0.012);
    } else if (order === 0x2050) {
      // Signals for hydrogen and ethanol at the reference of the data sheet, then its formula. The two starting points are our own.
      const at = (start: number, reference: number, ppm: number): number => Math.max(0, Math.round(start - 512 * Math.log(ppm / reference)));
      this.answer(packed([at(13_600, 0.5, 0.5 + ethanol(ppb) / 2), at(18_700, 0.4, ethanol(ppb))]), 0.025);
    } else if (order === 0x2015) this.answer(packed(this.zero), 0.01);
    else if (order === 0x201e && said.length === 2) {
      // They are read as carbon dioxide first, but written the other way round.
      this.zero = [said[1]!, said[0]!];
      this.rest(0.01);
    } else if ((order === 0x2061 || order === 0x2077) && said.length === 1) this.rest(0.01);
    else if (order === 0x20b3) this.answer(packed([this.zero[1]!]), 0.01);
    else if (order === 0x2032) this.answer(packed([0xd400]), 0.22);
    else if (order === 0x202f) this.answer(packed([0x0022]), 0.01);
    else if (order === 0x0006) {
      this.start();
      this.rest(0.6e-3);
    }
    else if (order === 0x3682) this.answer(packed([0, numberOf(site.uid) >>> 16, numberOf(site.uid) & 0xffff]), 0.0005);
    else return false;
    return true;
  }

  protected override early(seconds: number): void {
    this.advice = EARLY('SGP30', Math.ceil(seconds * 1000));
  }
}

/** SGP40 for vapours. It gives a bare number; the library makes an index out of it. Humidity changes nothing here. */
class Sgp40 extends Commands {
  /** The soft reset for everybody on the wires. */
  override general(bytes: readonly number[]): boolean {
    return bytes[0] === 0x06 && this.receive([0x00, 0x06]);
  }

  protected obey(bytes: readonly number[]): boolean {
    if (bytes.length < 2) return false;
    const order = bytes[0]! * 256 + bytes[1]!;
    if (order === 0x260f) {
      if (!unpacked(bytes.slice(2), 2)) return false;
      // 870 steps less each time the vapours double (data sheet, table 1). The starting point is our own.
      this.answer(packed([Math.max(0, Math.round(31_000 - 870 * Math.log2((150 + vapours(this.site)) / 150)))]), 0.03);
    } else if (order === 0x280e) this.answer(packed([0xd400]), 0.32);
    // Not in the data sheet, but the libraries ask: the kind of chip is 0x32.
    else if (order === 0x202f) this.answer(packed([0x3220]), 0.001);
    else if (order === 0x3615 || order === 0x0006) this.rest(0.001);
    else if (order === 0x3682) this.answer(packed([0, numberOf(this.site.uid) >>> 16, numberOf(this.site.uid) & 0xffff]), 0.001);
    else return false;
    return true;
  }
  protected override early(seconds: number): void {
    this.advice = EARLY('SGP40', Math.ceil(seconds * 1000));
  }
}

/** Seconds between two values by the mode of the CCS811. */
const DRIVE = [0, 1, 10, 60, 0.25] as const;
const RESET = [0x11, 0xe5, 0x72, 0x8a];

/** CCS811 for vapours. It starts in a loader; one command starts the real program. New programs cannot be loaded. */
class Ccs811 extends Device {
  private place = 0;
  private running = false;
  private mode = 0;
  private error = 0;
  private from = 0;
  private taken = 0;
  private result = [400, 0];
  private zero = [0x84, 0x7b];
  private limits = [1500, 2500, 50];
  private band = 0;
  private told = false;

  override start(): void {
    Object.assign(this, { place: 0, running: false, mode: 0, error: 0, from: 0, taken: 0, result: [400, 0], limits: [1500, 2500, 50], band: 0, told: false });
    this.tell();
  }

  /** The reason why it does not answer, from its two pins. */
  private get held(): 'off' | 'reset' | undefined {
    return !this.high('reset', true) ? 'reset' : this.job('off') !== undefined && this.high('off', true) ? 'off' : undefined;
  }
  override get ownAddress(): number | undefined {
    return this.held ? -1 : undefined;
  }
  override feel(): void {
    const { held } = this;
    if (held === 'reset') this.start();
    this.advice = !held
      ? undefined
      : held === 'reset'
        ? { tr: 'CCS811 cevap vermiyor, çünkü RST pini toprağa bağlı. Pini boş bırak ya da 1 yap.', en: 'The CCS811 does not answer because its pin RST is at ground. Leave the pin free or make it 1.' }
        : { tr: 'CCS811 uyuyor. WAKE (WAK) pinini toprağa bağla, yoksa cevap vermez.', en: 'The CCS811 is asleep. Connect its pin WAKE (WAK) to ground, otherwise it does not answer.' };
  }
  override edge(pin: string): void {
    if (pin === this.job('reset') || pin === this.job('off')) this.feel();
  }

  private get pause(): number {
    return DRIVE[(this.mode >> 4) & 7] ?? 0;
  }
  private get rounds(): number {
    return this.running && this.pause ? Math.floor((this.site.now() + 1e-6 - this.from) / this.pause) : 0;
  }
  private get status(): number {
    return (this.running ? 0x80 : 0) | 0x10 | (this.rounds > this.taken ? 8 : 0) | (this.error ? 1 : 0);
  }

  override receive(bytes: readonly number[]): boolean {
    if (!bytes.length) return true;
    const [place, ...said] = bytes;
    this.place = place!;
    if (place === 0xff && RESET.every((byte, i) => said[i] === byte)) this.start();
    else if (place === 0xf4 && !this.running) this.running = true;
    else if (said.length && this.running) this.write(place!, said);
    return true;
  }

  private write(at: number, said: readonly number[]): void {
    if (at === 0x01) {
      if (((said[0]! >> 4) & 7) > 4) this.error |= 4;
      else {
        this.mode = said[0]!;
        this.from = this.site.now();
        this.taken = 0;
      }
    } else if (at === 0x10 && said.length >= 4) this.limits = [said[0]! * 256 + said[1]!, said[2]! * 256 + said[3]!, said[4] ?? 50];
    else if (at === 0x11 && said.length === 2) this.zero = [...said];
    else if (at !== 0x05) this.error |= 1;
  }

  override request(count: number): number[] {
    const list = this.box();
    if (list) return Array.from({ length: count }, (_, i) => list[i] ?? 0);
    this.error |= 2;
    return new Array<number>(count).fill(0);
  }

  private box(): number[] | undefined {
    const { place } = this;
    if (place === 0x00) return [this.status];
    if (place === 0x20) return [0x81];
    if (place === 0x21) return [0x12];
    if (place === 0x23) return [0x10, 0x00];
    if (place === 0x24) return [0x11, 0x00];
    if (place === 0xe0) {
      const { error } = this;
      this.error = 0;
      return [error];
    }
    if (!this.running) return undefined;
    if (place === 0x01) return [this.mode];
    if (place === 0x02) {
      this.look();
      const { status } = this;
      this.taken = this.rounds;
      this.tell(false);
      return [...this.result.flatMap((v) => [v >> 8, v & 255]), status, this.error, ...this.raw()];
    }
    if (place === 0x03) return this.raw();
    // The boards carry no thermistor. The two voltages stand for its 10 kilo-ohms at 25 degrees next to 100.
    if (place === 0x06) return [1500 >> 8, 1500 & 255, 0, 150];
    return place === 0x11 ? this.zero : undefined;
  }

  /** The current through the sensor, 5 microamps, and the voltage there. Its resistance falls when vapours come. */
  private raw(): number[] {
    const count = Math.round(800 / (1 + vapours(this.site) / 1000) ** 0.6);
    return [(5 << 2) | (count >> 8), count & 255];
  }

  private look(): void {
    if (this.rounds <= this.taken || this.pause === 0.25) return;
    const ppb = vapours(this.site);
    this.result = [Math.min(8192, Math.round(guessed(ppb))), Math.min(1187, Math.round(ppb))];
  }

  override act(): void {
    if (!(this.mode & 8) || this.told || this.rounds <= this.taken) return;
    this.look();
    if (this.mode & 4) {
      const [low, high, slack] = this.limits as [number, number, number];
      const value = this.result[0]!;
      const now = [low, high].reduce((sum, edge, i) => sum + Number(value > edge + (this.band > i ? -slack : slack)), 0);
      this.taken = this.rounds;
      if (now === this.band) return;
      this.band = now;
    }
    this.tell(true);
  }
  /** The pin INT goes to ground when there is something new. */
  private tell(on = false): void {
    this.told = on;
    const pin = this.job('out');
    if (pin) this.site.drive(pin, on ? 'low' : 'high');
  }
}

/** ENS160 for vapours. Its hour of burning in, once in its life, and heater programs of one's own are left out. */
class Ens160 extends Cabled {
  private born = 0;
  private from = 0;
  private done = 0;
  private sum = 0;
  private told = false;
  /** Over four wires: what the first byte of the message has asked for. */
  private way: 'read' | 'write' | undefined;

  override start(): void {
    this.born = this.site.now();
    this.begin();
  }
  private begin(): void {
    this.fresh({ 0x00: 0x60, 0x01: 0x01, 0x21: 1, 0x24: 400 & 255, 0x25: 400 >> 8 });
    this.pairLow(0x13, Math.round((25 + 273.15) * 64));
    this.pairLow(0x15, 50 * 512);
    this.from = this.done = this.sum = 0;
    this.told = false;
  }

  private get mode(): number {
    return this.memory[0x10]!;
  }
  /** One value each second in the usual mode. The first ones come after the first second. */
  private settle(): void {
    if (this.mode !== 2) return;
    const rounds = Math.floor(this.site.now() + 1e-6 - this.from);
    if (rounds <= this.done) return;
    this.done = rounds;
    const ppb = Math.min(65_000, Math.round(vapours(this.site)));
    this.memory[0x21] = [65, 220, 660, 2200].filter((edge) => ppb > edge).length + 1;
    this.pairLow(0x22, ppb);
    this.pairLow(0x24, Math.min(65_000, Math.round(guessed(ppb))));
    this.pairLow(0x30, this.memory[0x13]! + this.memory[0x14]! * 256);
    this.pairLow(0x32, this.memory[0x15]! + this.memory[0x16]! * 256);
    // Resistances of the four fields as 2048 times their logarithm to the base 2. They fall when vapours come.
    [250_000, 120_000, 90_000, 60_000].forEach((ohms, i) => this.pairLow(0x48 + 2 * i, Math.round(2048 * Math.log2(ohms / (1 + ppb / 1000) ** 0.7))));
    this.memory[0x20]! |= 3;
    const how = this.memory[0x11]!;
    if (how & 1 && how & 0x0a) this.tell(true);
  }

  // Over four wires the address is in the upper seven bits, and the lowest one says that the board reads.
  override edge(pin: string, high: boolean): void {
    if (!high && this.ports.some((p) => p.select === pin)) this.way = undefined;
  }
  override swap(byte: number): number | undefined {
    if (this.way === 'read') return this.request(1)[0];
    if (this.way) this.receive([this.place, byte]);
    else {
      this.place = byte >> 1;
      this.way = byte & 1 ? 'read' : 'write';
    }
    return undefined;
  }

  protected override write(at: number, byte: number): void {
    this.settle();
    if (at === 0x10) {
      if (byte === 0xf0) return this.begin();
      this.memory[0x10] = byte;
      this.from = this.site.now();
      this.done = 0;
      const known = byte <= 2;
      this.memory[0x20] = known ? (byte === 2 ? 0x80 : 0) : 0x40;
      this.advice = known ? undefined : { tr: 'ENS160 bu çalışma kipini bilmiyor. Ölçmesi için standart kipi (2) seç.', en: 'The ENS160 does not know this mode. Choose the standard mode (2) so that it measures.' };
    } else if (at === 0x12) {
      if (this.mode !== 1) return;
      if (byte === 0xcc) this.memory.fill(0, 0x48, 0x50);
      else if (byte === 0x0e) [5, 4, 6].forEach((part, i) => (this.memory[0x4c + i] = part));
      else return;
      this.memory[0x20]! |= 1;
    } else if (at === 0x11 || (at >= 0x13 && at <= 0x16) || (at >= 0x40 && at <= 0x47)) this.memory[at] = byte;
  }

  protected override read(at: number): number {
    this.settle();
    // Bits 2 and 3: it still warms up in the first minute after the power came on.
    const warming = at === 0x20 && this.mode === 2 && this.site.now() - this.born < 60;
    const byte = this.memory[at]! | (warming ? 4 : 0);
    if (at >= 0x21 && at <= 0x25) {
      this.memory[0x20]! &= ~2;
      this.tell(false);
    }
    if (at >= 0x48 && at <= 0x4f) this.memory[0x20]! &= ~1;
    // Over all that was read it keeps a check sum in 0x38.
    if (at >= 0x20 && at <= 0x37) this.memory[0x38] = this.sum = (((this.sum << 1) ^ byte) & 255) ^ (this.sum & 0x80 ? 0x1d : 0);
    return byte;
  }

  override act(): void {
    if (this.memory[0x11]! & 1) this.settle();
  }
  private tell(on: boolean): void {
    const pin = this.job('out');
    if (!pin || this.told === on) return;
    this.told = on;
    const up = (this.memory[0x11]! & 0x40) !== 0;
    // Without "push and pull" it only pulls down and lets go.
    this.site.drive(pin, on === up ? (this.memory[0x11]! & 0x20 ? 'high' : undefined) : 'low');
  }
}

export const GAS = { sgp30: Sgp30, sgp40: Sgp40, ccs811: Ccs811, ens160: Ens160 };
