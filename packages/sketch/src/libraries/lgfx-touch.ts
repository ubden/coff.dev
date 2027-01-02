import { jobOf } from '@coff/catalog';
import { takes } from '../core.ts';
import { Panel } from '../devices/tft-panel.ts';
import { Ref, type Machine } from '../machine.ts';
import { outputs, Spi } from './spi.ts';

/** How a program describes the touch chip (Touch.hpp, Touch_XPT2046.hpp). Only the XPT2046 is on a display here. */
export const TOUCH_CODE = `
  struct touch_point_t { int16_t x = -1; int16_t y = -1; uint16_t size = 0; uint16_t id = 0; };
  struct ITouch {
    struct config_t {
      uint32_t freq = 400000; uint16_t x_min = 0; uint16_t x_max = 3600; uint16_t y_min = 0; uint16_t y_max = 3600;
      bool bus_shared = true; int16_t pin_int = -1; int16_t pin_rst = -1; uint8_t offset_rotation = 0;
      int8_t spi_host = 0; int16_t pin_sclk = -1; int16_t pin_mosi = -1; int16_t pin_miso = -1;
      int8_t i2c_port = 0; int16_t pin_scl = -1; int16_t pin_sda = -1; int16_t i2c_addr = 0; int16_t pin_cs = -1;
    };
    config_t _cfg;
    bool _known = false;
    config_t config() { return _cfg; }
    void config(config_t c) { _cfg = c; }
  };
  struct Touch_XPT2046 : public ITouch { Touch_XPT2046() { _known = true; _cfg.freq = 1000000; _cfg.x_min = 300; _cfg.x_max = 3900; _cfg.y_min = 400; _cfg.y_max = 3900; } };
${'CHSC6540 CHSC6x CST816S CST226 FT5x06 GSLx680 GT911 NS2009 RA8875 STMPE610 TT21xxx'.split(' ').map((name) => `  struct Touch_${name} : public ITouch {};`).join('\n')}`;

/** The touch chip of a display: its pins, and the numbers that it gives at the edges of the glass. */
export interface TouchPlan {
  known: boolean;
  spi: { sck: number; mosi: number; miso: number };
  cs: number;
  irq: number;
  hertz: number;
  x: readonly [number, number];
  y: readonly [number, number];
  turned: number;
}

const unknown = (m: Machine): void => m.world.note('lgfx touch', 'Programdaki dokunma çipi burada yok. Burada yalnız XPT2046 çipli dokunmatik ekranlar var: Touch_XPT2046 kullan.', 'The touch chip in the program is not here. The displays here that can be touched have an XPT2046: use Touch_XPT2046.');

export class Finger {
  private readonly plan: TouchPlan;
  private readonly spi = new Spi();
  private begun = false;
  constructor(plan: TouchPlan) {
    this.plan = plan;
  }

  /** What the chip measures in the middle of a few tries: two places and how hard. Undefined without a finger. */
  raw(m: Machine): [x: number, y: number, size: number] | undefined {
    const { plan, spi } = this;
    if (!plan.known) return void unknown(m);
    if (!this.begun) {
      this.begun = true;
      outputs(m, plan.cs);
      spi.begin(m, plan.spi);
      const there = m.world.bus.at(plan.cs).some(({ device, pin }) => device instanceof Panel && jobOf(device.site.item.works!, 'touchSelect')[0] === pin);
      if (!there) m.world.note('lgfx touch', `Programdaki pin_cs = ${plan.cs} bir ekranın dokunma çipine (T_CS) bağlı değil, bu yüzden dokunma hiç görülmez.`, `pin_cs = ${plan.cs} in the program is not connected to the touch chip (T_CS) of a display, so a touch is never seen.`);
    }
    takes(m, 20, 5);
    if (plan.irq >= 0 && m.world.level(plan.irq)) return undefined;
    spi.speed(m, plan.hertz);
    const back = spi.swap(m, [0x91, 0, 0xb1, 0, 0xd1, 0, 0xc1, 0, 0x80], plan.cs);
    // The library does this seven times and takes the value in the middle. Here all are the same.
    m.time += (48 * 8e6) / plan.hertz;
    const read = (i: number): number => (back[i]! * 256 + back[i + 1]!) >> 3;
    const [x, y] = [read(5), read(1)];
    const size = (0x3200 + y - x + (((back[3]! * 256 + back[4]!) - (back[7]! * 256 + back[8]!)) >> 1)) >> 8;
    return size > 0 && x > 128 && y > 128 && x <= 3968 && y <= 3968 ? [x, y, size] : undefined;
  }

  /** A measured place as a dot of the picture. `way`: how the picture is turned on the glass. */
  dot(x: number, y: number, way: number, glass: readonly [number, number], size: readonly [number, number]): [number, number] {
    const { plan } = this;
    const r = ((way + plan.turned) & 3) | ((way & 4) ^ (plan.turned & 4));
    const [w, h] = plan.turned & 1 ? [glass[1], glass[0]] : glass;
    let a = Math.trunc(((x - plan.x[0]) * (w - 1)) / (plan.x[1] - plan.x[0] || 1));
    let b = Math.trunc(((y - plan.y[0]) * (h - 1)) / (plan.y[1] - plan.y[0] || 1));
    if (r & 1) [a, b] = [b, a];
    if (r & 2) a = size[0] - 1 - a;
    if ((1 << r) & 0b10010110) b = size[1] - 1 - b;
    return [a, b];
  }
}

/** Puts a place where the program wants it. Without a pointer there is nothing to do. */
export const put = (to: unknown, v: number): void => {
  if (to instanceof Ref) to.at[to.i] = v;
};
