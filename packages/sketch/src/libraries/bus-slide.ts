import { mode, takes, write } from '../core.ts';
import type { Functions, Library } from '../library.ts';
import type { Machine } from '../machine.ts';
import { later } from './tools-help.ts';

const LAST = 99;

/** The three pins of an X9C103. The chip cannot be asked for its place, so everybody has to count along. */
class Steps {
  private pins: { step: number; way: number; select: number } | undefined;

  begin(m: Machine, step: number, way: number, select: number): number {
    this.pins = { step, way, select };
    // The select pin goes up first. So the chip does not take the changes of the others for an order.
    for (const pin of [select, step, way]) {
      mode(m, pin, 'out');
      write(m, pin, 1);
    }
    return later(m, 500);
  }

  /** Moves some steps, up when `by` is more than zero. */
  go(m: Machine, by: number): void {
    const { pins } = this;
    if (!pins) return m.world.note('x9c begin', 'X9C103 hareket etmiyor, çünkü setup içinde ….begin(INC, U/D, CS); yok.', 'The X9C103 does not move because ….begin(INC, U/D, CS); is missing in setup.');
    write(m, pins.way, by > 0 ? 1 : 0);
    write(m, pins.select, 0);
    for (let i = Math.abs(by); i > 0; i--) {
      write(m, pins.step, 1);
      takes(m, 20, 2);
      write(m, pins.step, 0);
      takes(m, 20, 2);
    }
    // With the step pin low it is let go without storing the place.
    write(m, pins.select, 1);
  }
  store(m: Machine): number {
    const { pins } = this;
    if (!pins) return (this.go(m, 0), 0);
    write(m, pins.select, 0);
    write(m, pins.step, 1);
    write(m, pins.select, 1);
    return later(m, 20_000);
  }
}

/** This one also knows where the contact should be, and how many ohms that are. */
class Place extends Steps {
  place = 0;
  /** Whether the program has made sure that both agree. */
  private sure = false;
  readonly ohms: number;
  readonly type: number;
  constructor(ohms: number, type: number) {
    super();
    this.ohms = ohms;
    this.type = type;
  }

  set(m: Machine, to: number, forced: boolean): number {
    const place = Math.min(LAST, to);
    if (forced) {
      const low = place < 50;
      this.go(m, low ? -LAST : LAST);
      this.place = low ? 0 : LAST;
      this.sure = true;
    } else if (!this.sure) m.world.note('x9c forced', 'Kütüphane X9C103 kontağının nerede olduğunu bilemez ve 0 sanar. İlk seferinde setPosition(yer, true); yaz, o zaman önce uca gidip oradan sayar.', 'The library cannot know where the contact of the X9C103 is and thinks it is at 0. Write setPosition(place, true); the first time, then it goes to an end first and counts from there.');
    if (place !== this.place) this.go(m, place - this.place);
    return (this.place = place);
  }
  step(m: Machine, by: 1 | -1): number {
    const next = this.place + by;
    if (next < 0 || next > LAST) return 0;
    this.go(m, by);
    this.place = next;
    return 1;
  }
  know = (place: number): number => ((this.sure = true), (this.place = Math.min(LAST, place)));
}

const BEGIN: Functions = { 'void begin(uint8_t step, uint8_t way, uint8_t select)': (m: Machine, d: Steps, step: number, way: number, select: number) => d.begin(m, step, way, select) };
const PLACE: Functions = {
  ...BEGIN,
  'uint8_t setPosition(uint8_t position, bool forced = false)': (m: Machine, d: Place, to: number, forced: number) => d.set(m, to, !!forced),
  'uint8_t getPosition()': (_m: Machine, d: Place) => d.place,
  'bool incr()': (m: Machine, d: Place) => d.step(m, 1),
  'bool decr()': (m: Machine, d: Place) => d.step(m, -1),
  'uint8_t store()': (m: Machine, d: Place) => (d.store(m), m.wait && (m.wait.test = () => (m.time >= m.wait!.until ? d.place : undefined)), d.place),
  'uint8_t restoreInternalPosition(uint8_t position)': (_m: Machine, d: Place, place: number) => d.know(place),
  'uint32_t getOhm()': (_m: Machine, d: Place) => Math.round((d.ohms * d.place) / LAST),
  'uint32_t getMaxOhm()': (_m: Machine, d: Place) => d.ohms,
  'uint8_t Ohm2Position(uint32_t ohms, bool invert = false)': (_m: Machine, d: Place, ohms: number, invert: number) => {
    const place = Math.round((LAST * Math.min(ohms, d.ohms)) / d.ohms);
    return invert ? LAST - place : place;
  },
  'uint16_t getType()': (_m: Machine, d: Place) => d.type,
};
const kind = (ohms: number, type: number) => ({ make: { [`(uint32_t ohms = ${ohms})`]: (_m: Machine, most: number) => new Place(most, type) }, methods: PLACE });

/** Belongs to the header X9C10X.h of Rob Tillaart. */
export const X9C10X: Library = {
  classes: {
    X9C: {
      make: { '()': () => new Steps() },
      methods: {
        ...BEGIN,
        // Without counting it cannot know whether it stands at an end.
        'bool incr()': (m: Machine, d: Steps) => (d.go(m, 1), 1),
        'bool decr()': (m: Machine, d: Steps) => (d.go(m, -1), 1),
        'void store()': (m: Machine, d: Steps) => d.store(m),
      },
    },
    X9C10X: kind(10_000, 0),
    X9C102: kind(1000, 102),
    X9C103: kind(10_000, 103),
    X9C104: kind(100_000, 104),
    X9C503: kind(50_000, 503),
  },
  code: 'const char X9C10X_LIB_VERSION[] = "0.2.5";',
};
