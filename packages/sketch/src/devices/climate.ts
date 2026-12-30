import { Bosch } from './climate-bosch.ts';
import { Dht } from './climate-dht.ts';
import { Ds18b20 } from './climate-onewire.ts';
import { Device, type Kinds } from './device.ts';

/** Seconds from the order to the result. */
const AHT_MEASURES = 80e-3;

/** The check byte of the AHT20. */
const check = (bytes: readonly number[]): number =>
  bytes.reduce((sum, byte) => {
    let crc = sum ^ byte;
    for (let i = 0; i < 8; i++) crc = crc & 0x80 ? ((crc << 1) ^ 0x31) & 255 : (crc << 1) & 255;
    return crc;
  }, 0xff);

/** The AHT20 for temperature and humidity. It measures once for each order. */
class Aht20 extends Device {
  private values: number[] = [];
  private next: number[] | undefined;
  private ready = 0;

  override start(): void {
    Object.assign(this, { values: [0, 0, 0, 0, 0], next: undefined, ready: 0 });
  }

  override receive(bytes: readonly number[]): boolean {
    const [order, a, b] = bytes;
    if (order === 0xba) this.start();
    if (order === 0xac && a === 0x33 && b === 0) {
      // Both values have 20 bits: 0 to 100 percent and -50 to 150 degrees.
      const part = (share: number) => Math.max(0, Math.min(2 ** 20 - 1, Math.round(share * 2 ** 20)));
      const wet = part(this.site.sense('humidity') / 100);
      const warm = part((this.site.sense('celsius') + 50) / 200);
      this.next = [wet >> 12, (wet >> 4) & 255, ((wet & 15) << 4) | (warm >> 16), (warm >> 8) & 255, warm & 255];
      this.ready = this.site.now() + AHT_MEASURES;
    }
    return true;
  }

  override request(count: number): number[] {
    const busy = this.next !== undefined && this.site.now() < this.ready;
    if (this.next && !busy) {
      this.values = this.next;
      this.next = undefined;
    }
    // The first byte: works on something, and the values of the maker are loaded.
    const all = [busy ? 0x98 : 0x18, ...this.values];
    all.push(check(all));
    return Array.from({ length: count }, (_, i) => all[i] ?? 255);
  }
}

/** Usual time for one measurement with the factory setting 69, in seconds. */
const FINE = 120e-3;
const ROUGH = 16e-3;

/** The BH1750 for brightness. One order says how it measures, then it only gives a number. */
class Bh1750 extends Device {
  private value = 0;
  private how = 0;
  private begun = 0;
  private awake = false;
  private time = 69;

  override start(): void {
    Object.assign(this, { value: 0, how: 0, begun: 0, awake: false, time: 69 });
  }

  private measure(): void {
    if (!this.how) return;
    const rough = (this.how & 3) === 3;
    if (this.site.now() - this.begun < ((rough ? ROUGH : FINE) * this.time) / 69) return;
    // With the factory setting 1.2 counts are one lux. The second mode counts twice as fine.
    const counts = (this.site.sense('lux') * 1.2 * this.time * ((this.how & 3) === 1 ? 2 : 1)) / 69;
    this.value = Math.min(65535, rough ? Math.floor(counts / 4) * 4 : Math.floor(counts));
    // After a single measurement it switches itself off.
    if (this.how & 0x20) Object.assign(this, { how: 0, awake: false });
  }

  override receive(bytes: readonly number[]): boolean {
    this.measure();
    for (const order of bytes) {
      if (order === 0) Object.assign(this, { how: 0, awake: false });
      else if (order === 1) this.awake = true;
      else if (order === 7) {
        if (this.awake) this.value = 0;
      } else if ([0x10, 0x11, 0x13, 0x20, 0x21, 0x23].includes(order)) Object.assign(this, { how: order, begun: this.site.now(), awake: true });
      else if (order >> 3 === 0b01000) this.time = (this.time & 31) | ((order & 7) << 5);
      else if (order >> 5 === 0b011) this.time = (this.time & 0xe0) | (order & 31);
    }
    return true;
  }

  override request(count: number): number[] {
    this.measure();
    return Array.from({ length: count }, (_, i) => [this.value >> 8, this.value & 255][i] ?? 255);
  }
}

/** Sensors for temperature, humidity, pressure and light. */
export const CLIMATE: Kinds = { dht: Dht, ds18b20: Ds18b20, bme280: Bosch, bmp280: Bosch, aht20: Aht20, bh1750: Bh1750 };
