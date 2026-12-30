import { jobOf } from '@coff/catalog';
import { mode, takes } from '../core.ts';
import { Panel } from '../devices/tft-panel.ts';
import type { Library } from '../library.ts';
import { Ref, type Machine } from '../machine.ts';
import { outputs, SPI_OBJECT, type Spi } from './spi.ts';

/** Below this a touch does not count, and below the second one the finger is gone. */
const FIRM = 400;
const GONE = 75;

/** The touch chip XPT2046 on its own pins. */
class Touchscreen {
  private readonly cs: number;
  private readonly irq: number;
  private spi: Spi = SPI_OBJECT;
  private rotation = 1;
  private begun = false;
  private last = -Infinity;
  /** The signal pin said that somebody touches. Without the pin the chip is asked every time. */
  private awake = true;
  private at: [x: number, y: number, z: number] = [0, 0, 0];

  constructor(cs: number, irq: number) {
    this.cs = cs;
    this.irq = irq;
  }

  begin(m: Machine, spi: Spi): number {
    this.spi = spi;
    this.begun = true;
    // A program may have started the connection on other pins before. Those stay.
    if (!spi.of(m).begun) spi.begin(m);
    outputs(m, this.cs);
    if (this.irq === 255) return 1;
    mode(m, this.irq, 'in');
    const wired = m.world.bus.at(this.irq).some(({ device, pin }) => jobOf(device.site.item.works!, 'touchIrq')[0] === pin);
    if (!wired) m.world.note('touch irq', `Program dokunmayı ${this.name(m)} pininden bekliyor, ama ekranın T_IRQ ucu oraya bağlı değil. Bu yüzden dokunma hiç görülmez. Bağla ya da XPT2046_Touchscreen ts(CS); yaz.`, `The program waits for a touch at pin ${this.name(m)}, but T_IRQ of the display is not connected to it, so it never sees one. Connect it or write XPT2046_Touchscreen ts(CS);`);
    return 1;
  }

  private name = (m: Machine): string => m.world.chip.pins.get(this.irq)?.id ?? String(this.irq);

  /** Whether the signal pin is low now. */
  private calls(m: Machine): boolean {
    return m.world.bus.at(this.irq).some(({ device, pin }) => device instanceof Panel && jobOf(device.site.item.works!, 'touchIrq')[0] === pin && device.touch!.calls);
  }

  signal(m: Machine): boolean {
    if (this.irq !== 255 && this.calls(m)) this.awake = true;
    takes(m, 1, 0.1);
    return this.awake;
  }

  /** Measures again, at most every 3 ms. */
  private update(m: Machine): void {
    if (!this.begun) return m.world.note('touch begin', 'Dokunma çalışmıyor, çünkü setup içinde ts.begin(); yok.', 'Touch does not work because ts.begin(); is missing in setup.');
    if (!this.signal(m) || m.time - this.last < 3000) return;
    this.last = m.time;
    const state = this.spi.of(m);
    const before = state.hertz;
    this.spi.speed(m, 2e6);
    // How hard, how hard, then both directions a few times. The last command lets the chip sleep.
    const back = this.spi.swap(m, [0xb1, 0, 0xc1, 0, 0x91, 0, 0xd1, 0, 0x91, 0, 0xd1, 0, 0xd0, 0, 0], this.cs);
    state.hertz = before;
    const read = (i: number) => (back[i]! * 256 + back[i + 1]!) >> 3;
    const press = read(1) + 4095 - read(3);
    if (press < FIRM) {
      this.at[2] = 0;
      if (press < GONE && this.irq !== 255) this.awake = false;
      return;
    }
    const [a, b] = [read(9), read(13)];
    this.at = [...([[4095 - b, a], [a, b], [b, 4095 - a], [4095 - a, 4095 - b]][this.rotation] as [number, number]), press];
  }

  touched(m: Machine): number {
    this.update(m);
    return this.at[2] >= FIRM ? 1 : 0;
  }

  point(m: Machine): number[] {
    this.update(m);
    return [...this.at];
  }

  turn(rotation: number): void {
    this.rotation = rotation % 4;
  }

  get resting(): number {
    return this.last;
  }
}

const put = (to: Ref, v: number) => void (to.at[to.i] = v);

export const XPT2046: Library = {
  code: `struct TS_Point {
  int16_t x;
  int16_t y;
  int16_t z;
};`,
  classes: {
    XPT2046_Touchscreen: {
      make: { '(uint8_t cs, uint8_t irq = 255)': (_m: Machine, cs: number, irq: number) => new Touchscreen(cs, irq) },
      methods: {
        'bool begin()': (m: Machine, t: Touchscreen) => t.begin(m, SPI_OBJECT),
        'bool begin(SPIClass spi)': (m: Machine, t: Touchscreen, spi: Spi) => t.begin(m, spi),
        'bool touched()': (m: Machine, t: Touchscreen) => t.touched(m),
        'bool tirqTouched()': (m: Machine, t: Touchscreen) => Number(t.signal(m)),
        'TS_Point getPoint()': (m: Machine, t: Touchscreen) => t.point(m),
        'void readData(uint16_t* x, uint16_t* y, uint8_t* z)': (m: Machine, t: Touchscreen, x: Ref, y: Ref, z: Ref) => {
          const [a, b, c] = t.point(m) as [number, number, number];
          put(x, a);
          put(y, b);
          put(z, c & 255);
        },
        'bool bufferEmpty()': (m: Machine, t: Touchscreen) => Number(m.time - t.resting < 3000),
        'uint8_t bufferSize()': () => 1,
        'void setRotation(uint8_t rotation)': (_m: Machine, t: Touchscreen, r: number) => t.turn(r),
      },
    },
  },
  needs: ['SPI.h'],
};
