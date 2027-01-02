import { eepromOf } from './libraries/tools-eeprom.ts';
import type { Machine } from './machine.ts';

/** Microseconds for the ways to write: clear and write, only clear, only write. */
const TIMES = [3400, 1800, 1800, 3400];
/** The chip gives four cycles between EEMPE and EEPE. A program that is read line by line gets a little more. */
const OPEN = 12;
const [EERE, EEPE, EEMPE, EERIE] = [1, 2, 4, 8];

/** The EEPROM of the small chips as its registers show it: EEAR holds the place, EEDR the byte, EECR starts the work. The bytes are those of the library EEPROM. */
export class EepromRegisters {
  /** When the byte that is being written is in its place. */
  due = Infinity;
  private place = 0;
  private data = 0;
  private control = 0;
  private open = -1;
  private readonly m: Machine;
  private readonly arrange: () => void;

  constructor(m: Machine, arrange: () => void) {
    this.m = m;
    this.arrange = arrange;
  }

  private get busy(): boolean {
    if (this.due <= this.m.time) this.due = Infinity;
    return this.due < Infinity;
  }
  /** The interrupt comes again and again for as long as nothing is written. */
  get ready(): boolean {
    return !!(this.control & EERIE) && !this.busy;
  }

  /** The place stays as it is while a byte is being written. */
  readonly EEAR = { get: (): number => this.place, set: (v: number): void => void (this.free('EEAR') && (this.place = v & 0xfff)) };
  readonly EEDR = { get: (): number => this.data, set: (v: number): void => void (this.data = v & 255) };
  readonly EECR = {
    get: (): number => this.control | (this.busy ? EEPE : 0) | (this.m.time <= this.open ? EEMPE : 0),
    set: (v: number): void => {
      const { m, busy } = this;
      this.control = (v & EERIE) | ((busy ? this.control : v) & 48);
      if (v & EEMPE && !(v & EEPE)) this.open = m.time + OPEN;
      if (v & EEPE && !busy) this.write();
      else if (v & EERE && this.free('EERE')) {
        m.time += 0.25;
        this.data = this.bytes[this.at]!;
      }
      this.arrange();
    },
  };

  private get bytes(): number[] {
    return eepromOf(this.m.world);
  }
  private get at(): number {
    const { length } = this.bytes;
    if (this.place >= length) this.m.world.note('eeprom end', `EEPROM ${length} baytlıktır: adresler 0 ile ${length - 1} arasında olur, burada ${this.place} kullanılıyor.`, `The EEPROM has ${length} bytes: its addresses are 0 to ${length - 1}, and ${this.place} is used here.`);
    return this.place % length;
  }
  private free(name: string): boolean {
    if (this.busy) this.m.world.note('eeprom busy', `EEPROM önceki baytı yazmayı bitirmedi, bu yüzden ${name} işe yaramadı. Önce while (EECR & _BV(EEPE)); ile bekle.`, `The EEPROM has not finished the byte before, so ${name} did nothing. Wait with while (EECR & _BV(EEPE)); first.`);
    return !this.busy;
  }
  private write(): void {
    const { m, bytes, at } = this;
    if (m.time > this.open) {
      return m.world.note('eeprom locked', 'EEPROM\'a yazılmadı: çip bunu yanlışlıkla olmasın diye kilitler. EECR |= _BV(EEPE); satırının hemen önüne EECR |= _BV(EEMPE); yaz.', 'Nothing was written to the EEPROM: the chip locks it, so that it does not happen by accident. Write EECR |= _BV(EEMPE); right before EECR |= _BV(EEPE);.');
    }
    const how = (this.control >> 4) & 3;
    bytes[at] = how === 1 ? 255 : how === 2 ? bytes[at]! & this.data : this.data;
    this.open = -1;
    m.time += 0.125;
    this.due = m.time + TIMES[how]!;
  }
}
