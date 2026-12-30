import { listed, takes } from '../core.ts';
import { Max7219 } from '../devices/glow-max7219.ts';
import type { Functions, Library } from '../library.ts';
import { FnRef, Ref, type Machine } from '../machine.ts';
import { FONT } from './font.ts';
import { partsAt } from './lights-find.ts';
import { outputs, SPI_OBJECT, type Spi } from './spi.ts';

/** How the dots of a module hang on its chip. In this order the types are numbered, eight more follow with a systematic name. */
const KINDS = [
  { digitRows: false, turnCols: true, turnRows: false }, // GENERIC_HW
  { digitRows: true, turnCols: false, turnRows: false }, // FC16_HW
  { digitRows: true, turnCols: true, turnRows: false }, // PAROLA_HW
  { digitRows: true, turnCols: true, turnRows: true }, // ICSTATION_HW
  ...Array.from({ length: 8 }, (_, i) => ({ digitRows: !!(i & 4), turnCols: !!(i & 2), turnRows: !!(i & 1) })),
];
const FC16 = 1;

/** Moves of a picture by their numbers. */
const [TSL, TSR, TSU, TSD, TFLR, TFUD, TRC, TINV] = [0, 1, 2, 3, 4, 5, 6, 7];

const turned = (byte: number): number => Array.from({ length: 8 }, (_, i) => ((byte >> i) & 1) << (7 - i)).reduce((a, b) => a | b, 0);

/** Letters as columns from left to right, the lowest bit on top. */
export class Letters {
  /** A table that the program brought along. */
  private table: Ref | undefined;
  private first = 0;
  private last = 255;
  private start = 0;
  /** Letters that the program made itself. */
  readonly own = new Map<number, Ref>();

  /** The table of the program begins with F, a version and the range of its letters. Without that it holds all 256. */
  use(table: unknown): boolean {
    this.table = undefined;
    if (!(table instanceof Ref)) return true;
    const at = (i: number) => Number(table.at[table.i + i] ?? 0) & 255;
    const version = at(0) === 0x46 ? at(1) : 0;
    if (version > 2) return false;
    [this.first, this.last, this.start] = version === 2 ? [(at(2) << 8) | at(3), (at(4) << 8) | at(5), 7] : version === 1 ? [at(2), at(3), 5] : [0, 255, 0];
    this.table = table;
    return true;
  }

  of(code: number): number[] {
    const own = this.own.get(code);
    if (own) return listed(new Ref(own.at, own.i + 1), Number(own.at[own.i]) & 255);
    if (this.table) {
      if (code < this.first || code > this.last) return [];
      const { at, i } = this.table;
      let place = i + this.start;
      for (let c = this.first; c < code; c++) place += (Number(at[place] ?? 0) & 255) + 1;
      return listed(new Ref(at, place + 1), Number(at[place] ?? 0) & 255);
    }
    // The letters of the lab are five columns wide. Here every letter is only as wide as it has to be.
    if (code === 32) return [0, 0];
    const all = [...FONT.subarray((code & 255) * 5, (code & 255) * 5 + 5)];
    while (all.length && !all[0]) all.shift();
    while (all.length && !all.at(-1)) all.pop();
    return all;
  }
}

/**
 * Dots of one or more MAX7219 as one picture. Row 0 is on top, column 0 on the right, because the module at
 * the input stands on the right.
 */
export class Matrix {
  readonly count: number;
  readonly letters = new Letters();
  private kind: number;
  private readonly select: number;
  /** The two other wires. Without them the SPI of the board is used. */
  private readonly wires: { data: number; clock: number } | undefined;
  private readonly spi: Spi;
  /** A byte for each column, the lowest bit on top. */
  readonly columns: Uint8Array;
  /** What the chips hold, eight bytes for each. */
  private readonly sent: Uint8Array;
  private updates = true;
  private wraps = false;
  begun = false;
  /** Functions of the program for the column that comes in at the end, and for the one that leaves. */
  source: unknown;
  sink: unknown;
  /** The module that gets the next column, and the way in which the picture moved. */
  gap = { chip: 0, how: 0 };

  constructor(kind: number, select: number, count: number, wires?: { data: number; clock: number }, spi = SPI_OBJECT) {
    this.kind = kind;
    this.select = select;
    this.count = Math.max(1, count);
    this.wires = wires;
    this.spi = spi;
    this.columns = new Uint8Array(this.count * 8);
    this.sent = new Uint8Array(this.count * 8);
  }

  begin(m: Machine): boolean {
    if (this.wires) outputs(m, this.select, this.wires.data, this.wires.clock);
    else {
      if (!this.spi.of(m).begun) this.spi.begin(m);
      this.spi.speed(m, 8e6);
      outputs(m, this.select);
    }
    this.begun = true;
    this.order(m, 15, 0);
    this.order(m, 11, 7);
    this.order(m, 10, 7);
    this.order(m, 9, 0);
    this.columns.fill(0);
    for (let y = 0; y < 8; y++) this.order(m, y + 1, 0);
    this.sent.fill(0);
    this.order(m, 12, 1);
    this.compare(m);
    return true;
  }

  /** The parts on the desk next to what the program says. */
  private compare(m: Machine): void {
    const { clock, mosi } = { clock: this.wires?.clock ?? this.spi.of(m).pins.sck, mosi: this.wires?.data ?? this.spi.of(m).pins.mosi };
    if (clock === undefined || mosi === undefined) return;
    const first = partsAt(m, Max7219, [mosi, (d) => d.data], [clock, (d) => d.clock], [this.select, (d) => d.select])[0];
    if (!first) return;
    const there = first.row;
    if (there > this.count) m.world.note('md count', `Panoda ${there} matris var ama program ${this.count} matris ile kuruldu. Bu yüzden bazıları karışık şeyler gösterir. Kütüphaneye ${there} yaz.`, `There are ${there} matrices, but the program was made for ${this.count}. That is why some of them show odd things. Give the library the number ${there}.`);
    else if (there < this.count) m.world.note('md count', `Program ${this.count} matris ile kuruldu ama panoda ${there} matris var. Yazının bir kısmı bu yüzden görünmez. Kütüphaneye ${there} yaz.`, `The program was made for ${this.count} matrices, but there are ${there}. That is why a part of the text cannot be seen. Give the library the number ${there}.`);
    const { digitRows, turnCols, turnRows } = KINDS[this.kind] ?? KINDS[FC16]!;
    if (first.count > 1 && (!digitRows || turnCols || turnRows)) m.world.note('md kind', 'Harfler yan yatar ya da ters çıkar, çünkü programdaki matris türü bu modüle uymuyor. Türü MD_MAX72XX::FC16_HW yap.', 'The letters lie on their side or are mirrored because the kind of matrix in the program does not fit this module. Set it to MD_MAX72XX::FC16_HW.');
  }

  /** Two bytes for each chip in the row. The first ones that go out reach the last chip. */
  private send(m: Machine, bytes: number[]): void {
    if (!this.begun) return m.world.note('md begin', 'Matris karanlık, çünkü setup içinde begin() yok.', 'The display stays dark because begin() is missing in setup.');
    if (!this.wires) {
      this.spi.swap(m, bytes, this.select);
      return takes(m, 8, 1);
    }
    m.world.bus.swap({ clock: this.wires.clock, out: this.wires.data, select: this.select }, bytes);
    // It moves the wires with shiftOut: 24 steps for each byte.
    takes(m, 12 + bytes.length * 95, 1 + bytes.length * 4);
  }

  /** The same order for the chips from `from` to `to`. The others get zeros, which they ignore. */
  order(m: Machine, place: number, value: number, from = 0, to = this.count - 1): void {
    this.send(m, Array.from({ length: this.count }, (_, i) => this.count - 1 - i).flatMap((chip) => (chip >= from && chip <= to ? [place, value] : [0, 0])));
  }

  control(m: Machine, from: number, to: number, what: number, value: number): boolean {
    if (from < 0 || to >= this.count || from > to) return false;
    if (what === 0) this.order(m, 12, value ? 0 : 1, from, to);
    else if (what === 1) this.order(m, 11, Math.min(7, Math.max(0, value)), from, to);
    else if (what === 2) this.order(m, 10, Math.min(15, Math.max(0, value)), from, to);
    else if (what === 3) this.order(m, 15, value ? 1 : 0, from, to);
    else if (what === 4) this.order(m, 9, value ? 255 : 0, from, to);
    else if (what === 10) {
      this.updates = !!value;
      if (value) this.flush(m);
    } else if (what === 11) this.wraps = !!value;
    return true;
  }

  setKind(kind: number): void {
    this.kind = kind;
  }

  /** What the eight digits of a chip have to hold for the picture. */
  private wanted(chip: number): number[] {
    const { digitRows, turnCols, turnRows } = KINDS[this.kind] ?? KINDS[FC16]!;
    const columns = this.columns.subarray(chip * 8, chip * 8 + 8);
    const bytes = digitRows ? Array.from({ length: 8 }, (_, y) => columns.reduce((sum, c, x) => sum | (((c >> y) & 1) << x), 0)) : [...columns];
    const digits = turnCols ? bytes.map(turned) : bytes;
    return turnRows ? digits.reverse() : digits;
  }

  /** Sends what has changed. */
  flush(m: Machine, only?: number): void {
    const wanted = Array.from({ length: this.count }, (_, chip) => (only === undefined || chip === only ? this.wanted(chip) : undefined));
    for (let y = 0; y < 8; y++) {
      const bytes = new Array<number>(this.count * 2).fill(0);
      let some = false;
      wanted.forEach((digits, chip) => {
        if (!digits || digits[y] === this.sent[chip * 8 + y]) return;
        const at = (this.count - 1 - chip) * 2;
        [bytes[at], bytes[at + 1]] = [y + 1, digits[y]!];
        this.sent[chip * 8 + y] = digits[y]!;
        some = true;
      });
      if (some) this.send(m, bytes);
    }
    takes(m, 20 * this.count, 1);
  }
  /** After a change of the picture. */
  changed(m: Machine): void {
    if (!this.begun) this.send(m, []);
    else if (this.updates) this.flush(m);
  }

  clear(m: Machine, from = 0, to = this.count - 1): void {
    this.columns.fill(0, from * 8, (to + 1) * 8);
    this.changed(m);
  }

  point(m: Machine, y: number, x: number, on: number): boolean {
    if (y < 0 || y > 7 || x < 0 || x >= this.columns.length) return false;
    this.columns[x] = on ? this.columns[x]! | (1 << y) : this.columns[x]! & ~(1 << y);
    this.changed(m);
    return true;
  }

  column(m: Machine, x: number, value: number): boolean {
    if (x < 0 || x >= this.columns.length) return false;
    this.columns[x] = value;
    this.changed(m);
    return true;
  }

  row(m: Machine, from: number, to: number, y: number, value: number): boolean {
    if (y < 0 || y > 7 || from < 0 || to >= this.count || from > to) return false;
    for (let x = from * 8; x < (to + 1) * 8; x++) this.columns[x] = (value >> (x & 7)) & 1 ? this.columns[x]! | (1 << y) : this.columns[x]! & ~(1 << y);
    this.changed(m);
    return true;
  }
  rowOf(chip: number, y: number): number {
    return y > 7 || chip >= this.count ? 0 : this.columns.subarray(chip * 8, chip * 8 + 8).reduce((sum, c, x) => sum | (((c >> y) & 1) << x), 0);
  }

  /** Columns from left to right, beginning at `x`. */
  put(m: Machine, x: number, values: readonly number[]): boolean {
    if (x < 0 || x >= this.columns.length) return false;
    values.forEach((v, i) => x - i >= 0 && (this.columns[x - i] = v));
    this.changed(m);
    return true;
  }

  move(m: Machine, from: number, to: number, how: number): boolean {
    if (from < 0 || to >= this.count || from > to) return false;
    const part = this.columns.subarray(from * 8, (to + 1) * 8);
    const last = part.length - 1;
    if (how === TSL) {
      const lost = part[last]!;
      part.copyWithin(1, 0, last);
      part[0] = this.wraps ? lost : 0;
    } else if (how === TSR) {
      const lost = part[0]!;
      part.copyWithin(0, 1);
      part[last] = this.wraps ? lost : 0;
    } else if (how === TSU) part.forEach((c, x) => (part[x] = (c >> 1) | (this.wraps ? (c & 1) << 7 : 0)));
    else if (how === TSD) part.forEach((c, x) => (part[x] = ((c << 1) & 255) | (this.wraps ? c >> 7 : 0)));
    else if (how === TFUD) part.forEach((c, x) => (part[x] = turned(c)));
    else if (how === TINV) part.forEach((c, x) => (part[x] = ~c & 255));
    // These two turn each matrix by itself.
    else if (how === TFLR) for (let i = 0; i <= last; i += 8) part.subarray(i, i + 8).reverse();
    else if (how === TRC)
      for (let i = 0; i <= last; i += 8) {
        const old = part.slice(i, i + 8);
        // Row 0 becomes the right column, and the left end of a row comes to the top.
        for (let x = 0; x < 8; x++) part[i + x] = old.reduce((sum, c, j) => sum | (((c >> x) & 1) << (7 - j)), 0);
      }
    else return false;
    this.changed(m);
    return true;
  }

  /** Moves the whole picture. When it goes sideways, functions of the program can take and give a column. */
  moveAll(m: Machine, how: number): boolean {
    const last = this.count - 1;
    if (this.wraps || (how !== TSL && how !== TSR)) return this.move(m, 0, last, how);
    const [from, to] = how === TSL ? [0, last] : [last, 0];
    const lost = this.columns[how === TSL ? this.columns.length - 1 : 0]!;
    const { updates } = this;
    // The picture goes out once, when the new column is there too.
    this.updates = updates && !(this.source instanceof FnRef);
    this.move(m, 0, last, how);
    this.updates = updates;
    if (this.sink instanceof FnRef) m.call(this.sink, to, how, lost);
    if (this.source instanceof FnRef) {
      this.gap = { chip: from, how };
      m.call(new FnRef(m.code.functions.findIndex((f) => f.name === 'md_shift_')), new Ref([this], 0), this.source);
    }
    return true;
  }
  fillGap(m: Machine, value: number): void {
    this.columns[this.gap.how === TSL ? 0 : this.columns.length - 1] = value;
    this.changed(m);
  }
}

const letters: Functions = {
  'uint8_t getChar(uint16_t code, uint8_t size, uint8_t* to)': (_m: Machine, d: Matrix, code: number, size: number, to: Ref) => {
    const all = d.letters.of(code).slice(0, size);
    all.forEach((v, i) => (to.at[to.i + i] = v));
    return all.length;
  },
  'uint8_t setChar(uint16_t column, uint16_t code)': (m: Machine, d: Matrix, x: number, code: number) => {
    const all = d.letters.of(code);
    return d.put(m, x, all) ? all.length : 0;
  },
  'bool setFont(const uint8_t* table)': (_m: Machine, d: Matrix, table: unknown) => (d.letters.use(table) ? 1 : 0),
  'uint8_t getMaxFontWidth()': () => 5,
  'uint8_t getFontHeight()': () => 8,
};

const NAMES = ['GENERIC_HW', 'FC16_HW', 'PAROLA_HW', 'ICSTATION_HW', ...Array.from({ length: 8 }, (_, i) => `DR${(i >> 2) & 1}CR${(i >> 1) & 1}RR${i & 1}_HW`)];
const named = (type: string, names: readonly string[]) => Object.fromEntries(names.map((n, i) => [`MD_MAX72XX::${n}`, [type, i] as [string, number]]));

export const MD_MAX72XX: Library = {
  // The names stand inside of the class, so that ON, OFF and TEST stay free for the program.
  code: 'enum moduleType_t { MD_MODULE_TYPE_ };\nenum controlRequest_t { MD_CONTROL_REQUEST_ };\nenum controlValue_t { MD_CONTROL_VALUE_ };\nenum transformType_t { MD_TRANSFORM_TYPE_ };\ntypedef const uint8_t fontType_t;\n' +
    // As constants of the language they can also be the length of a list.
    'const int ROW_SIZE = 8, COL_SIZE = 8;\n' +
    'void md_shift_(MdShift_* matrix, uint8_t (*source)(uint8_t, transformType_t)) { matrix->fill_(source(matrix->chip_(), matrix->how_())); }',
  classes: {
    MD_MAX72XX: {
      make: {
        '(moduleType_t kind, int8_t data, int8_t clock, int8_t select, uint8_t count = 1)': (_m: Machine, kind: number, data: number, clock: number, select: number, count: number) => new Matrix(kind, select, count, { data, clock }),
        '(moduleType_t kind, int8_t select, uint8_t count = 1)': (_m: Machine, kind: number, select: number, count: number) => new Matrix(kind, select, count),
        '(moduleType_t kind, SPIClass& spi, int8_t select, uint8_t count = 1)': (_m: Machine, kind: number, spi: Ref, select: number, count: number) => new Matrix(kind, select, count, undefined, spi.at[spi.i] as Spi),
      },
      methods: {
        'bool begin()': (m: Machine, d: Matrix) => (d.begin(m) ? 1 : 0),
        'bool control(uint8_t which, controlRequest_t what, int value)': (m: Machine, d: Matrix, which: number, what: number, value: number) => (d.control(m, which, which, what, value) ? 1 : 0),
        'void control(controlRequest_t what, int value)': (m: Machine, d: Matrix, what: number, value: number) => void d.control(m, 0, d.count - 1, what, value),
        'bool control(uint8_t from, uint8_t to, controlRequest_t what, int value)': (m: Machine, d: Matrix, from: number, to: number, what: number, value: number) => (d.control(m, from, to, what, value) ? 1 : 0),
        'uint8_t getDeviceCount()': (_m: Machine, d: Matrix) => d.count,
        'uint16_t getColumnCount()': (_m: Machine, d: Matrix) => d.count * 8,
        'void setModuleType(moduleType_t kind)': (_m: Machine, d: Matrix, kind: number) => d.setKind(kind),
        'void clear()': (m: Machine, d: Matrix) => d.clear(m),
        'void clear(uint8_t which)': (m: Machine, d: Matrix, which: number) => d.clear(m, which, which),
        'void clear(uint8_t from, uint8_t to)': (m: Machine, d: Matrix, from: number, to: number) => d.clear(m, from, to),
        'bool getBuffer(uint16_t column, uint8_t size, uint8_t* to)': (_m: Machine, d: Matrix, x: number, size: number, to: Ref) => {
          if (x >= d.columns.length) return 0;
          for (let i = 0; i < size; i++) to.at[to.i + i] = d.columns[x - i] ?? 0;
          return 1;
        },
        'bool setBuffer(uint16_t column, uint8_t size, uint8_t* from)': (m: Machine, d: Matrix, x: number, size: number, from: Ref) => (d.put(m, x, listed(from, size)) ? 1 : 0),
        'uint8_t getColumn(uint16_t column)': (_m: Machine, d: Matrix, x: number) => d.columns[x] ?? 0,
        'uint8_t getColumn(uint8_t which, uint8_t column)': (_m: Machine, d: Matrix, which: number, x: number) => (x < 8 ? (d.columns[which * 8 + x] ?? 0) : 0),
        'bool setColumn(uint16_t column, uint8_t value)': (m: Machine, d: Matrix, x: number, value: number) => (d.column(m, x, value) ? 1 : 0),
        'bool setColumn(uint8_t which, uint8_t column, uint8_t value)': (m: Machine, d: Matrix, which: number, x: number, value: number) => (x < 8 && d.column(m, which * 8 + x, value) ? 1 : 0),
        'bool getPoint(uint8_t row, uint16_t column)': (_m: Machine, d: Matrix, y: number, x: number) => ((d.columns[x] ?? 0) >> y) & 1,
        'bool setPoint(uint8_t row, uint16_t column, bool on)': (m: Machine, d: Matrix, y: number, x: number, on: number) => (d.point(m, y, x, on) ? 1 : 0),
        'uint8_t getRow(uint8_t which, uint8_t row)': (_m: Machine, d: Matrix, which: number, y: number) => d.rowOf(which, y),
        'bool setRow(uint8_t row, uint8_t value)': (m: Machine, d: Matrix, y: number, value: number) => (d.row(m, 0, d.count - 1, y, value) ? 1 : 0),
        'bool setRow(uint8_t which, uint8_t row, uint8_t value)': (m: Machine, d: Matrix, which: number, y: number, value: number) => (d.row(m, which, which, y, value) ? 1 : 0),
        'bool setRow(uint8_t from, uint8_t to, uint8_t row, uint8_t value)': (m: Machine, d: Matrix, from: number, to: number, y: number, value: number) => (d.row(m, from, to, y, value) ? 1 : 0),
        'bool transform(transformType_t how)': (m: Machine, d: Matrix, how: number) => (d.moveAll(m, how) ? 1 : 0),
        'void setShiftDataInCallback(function source)': (_m: Machine, d: Matrix, source: unknown) => void (d.source = source),
        'void setShiftDataOutCallback(function sink)': (_m: Machine, d: Matrix, sink: unknown) => void (d.sink = sink),
        'bool transform(uint8_t which, transformType_t how)': (m: Machine, d: Matrix, which: number, how: number) => (d.move(m, which, which, how) ? 1 : 0),
        'bool transform(uint8_t from, uint8_t to, transformType_t how)': (m: Machine, d: Matrix, from: number, to: number, how: number) => (d.move(m, from, to, how) ? 1 : 0),
        'void update()': (m: Machine, d: Matrix) => d.flush(m),
        'void update(controlValue_t on)': (m: Machine, d: Matrix, on: number) => void d.control(m, 0, d.count - 1, 10, on),
        'void update(uint8_t which)': (m: Machine, d: Matrix, which: number) => d.flush(m, which),
        'void wraparound(controlValue_t on)': (m: Machine, d: Matrix, on: number) => void d.control(m, 0, d.count - 1, 11, on),
        ...letters,
      },
    },
    // What the function in `code` asks while it gets a column from the program.
    MdShift_: {
      make: {},
      methods: {
        'uint8_t chip_()': (_m: Machine, d: Matrix) => d.gap.chip,
        'transformType_t how_()': (_m: Machine, d: Matrix) => d.gap.how,
        'void fill_(uint8_t value)': (m: Machine, d: Matrix, value: number) => d.fillGap(m, value),
      },
    },
  },
  constants: {
    ...named('moduleType_t', NAMES),
    ...named('controlRequest_t', ['SHUTDOWN', 'SCANLIMIT', 'INTENSITY', 'TEST', 'DECODE']),
    'MD_MAX72XX::UPDATE': ['controlRequest_t', 10],
    'MD_MAX72XX::WRAPAROUND': ['controlRequest_t', 11],
    ...named('controlValue_t', ['OFF', 'ON']),
    ...named('transformType_t', ['TSL', 'TSR', 'TSU', 'TSD', 'TFLR', 'TFUD', 'TRC', 'TINV']),
    MAX_INTENSITY: 15,
    MAX_SCANLIMIT: 7,
  },
  needs: ['SPI.h'],
};
