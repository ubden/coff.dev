import { controlValue, isOwn, type Control, type Item, type Lang, type Pin, type PinKind } from '@coff/catalog';
import { chipItem, isModelChip, readSpice, stampOf, startsAt, type ChipFiles, type Mistake, type Project } from '@coff/project';
import type { Problem } from '../problem.ts';
import { readProgram } from './chip.ts';
import { MODE, Runner } from './run.ts';

/** A chip that a person wrote, as the desk, the rules and the circuit know it. */
export interface OwnItem {
  /** Missing while something is wrong in the description. */
  item?: Item;
  /** What is wrong in the description, or worth a second look. */
  mistakes: Mistake[];
  /** What keeps the program from running, or stops it right after the power comes on. */
  problem?: Problem;
  warnings: Problem[];
}

const known = new Map<string, OwnItem>();

/** Reads the files of a chip. The same files give the same item, so that nothing starts again without a reason. */
export function ownItem(name: string, chip: ChipFiles, lang: Lang = 'en'): OwnItem {
  const key = `${name} ${stampOf(chip)} ${lang}`;
  let made = known.get(key);
  if (!made) {
    made = make(name, chip, lang);
    if (known.size > 200) known.delete(known.keys().next().value!);
    known.set(key, made);
  }
  return made;
}

function make(name: string, chip: ChipFiles, lang: Lang): OwnItem {
  const { item, mistakes } = chipItem(name, chip, lang);
  // The model of a maker has no program. What cannot be worked out in it is told like a mistake of one.
  if (isModelChip(chip)) {
    const said = item?.own?.model ? readSpice(chip.program, item.own.model.name).mistakes : [];
    const problem = said.find((m) => !m.note);
    return { mistakes, warnings: said.filter((m) => m !== problem), ...(problem && { problem }), ...(item && { item }) };
  }
  const { code, problem, warnings } = readProgram(chip.program);
  if (!item) return { mistakes, warnings, ...(problem && { problem }) };
  if (!code) return { item, mistakes, warnings, problem };
  // The program itself says what its pins do. It is started once without a circuit around it.
  const run = new Runner(code, { item, pins: undefined, now: () => 0, value: (id) => item.own!.controls.find((c) => c.id === id && !c.open)?.start, say: () => undefined });
  run.start();
  const first = run.problem;
  const controls = item.own!.controls.map((c) => began(c, run));
  return { item: first ? item : learned(controls.length ? startsAt(item, controls) : item, run, chip.program), mistakes, warnings, ...(first && { problem: first }) };
}

/** A control begins where the description says, and otherwise at the value that the program gives to attr_init. */
function began(c: Control, run: Runner): Control {
  const said = c.open && run.attributes.find((a) => a.name === c.id);
  if (!said) return c;
  // attr_init takes numbers without a sign, so -5 arrives as a very large one.
  const usual = !said.float && said.usual >= 2 ** 31 ? said.usual - 2 ** 32 : said.usual;
  return { ...c, start: controlValue(c, usual) };
}

/** The item with what its program told about the pins. */
function learned(item: Item, run: Runner, program: string): Item {
  const modes = new Map(run.pins.map((p) => [p.id, new Set([p.mode])]));
  // Some pins change their direction, or give a voltage, only once a timer rings.
  for (const t of run.timers.slice(0, 8)) if (t.due < Infinity && run.on) run.call(t.call, t.user);
  for (const p of run.pins) modes.get(p.id)?.add(p.mode);
  const turns = /\bpin_mode\s*\(/.test(program);
  const functions = new Map<string, string[]>();
  const give = (n: number, what: string) => {
    const id = run.pins[n]?.id;
    if (id !== undefined) functions.set(id, [...(functions.get(id) ?? []), what]);
  };
  const [bus] = run.i2c;
  if (bus) (give(bus.sda, 'I2C SDA'), give(bus.scl, 'I2C SCL'));
  for (const s of run.spi) (give(s.sck, 'SPI SCK'), give(s.mosi, 'SPI MOSI'), give(s.miso, 'SPI MISO'));
  for (const u of run.uarts) (give(u.rx, 'UART RX'), give(u.tx, 'UART TX'));
  for (const id of run.analog.out) functions.set(id, [...(functions.get(id) ?? []), 'ANALOG OUT']);
  const kind = (id: string): PinKind => {
    const all = [...(modes.get(id) ?? [])];
    const out = all.some((m) => m === MODE.OUTPUT || m === MODE.OUTPUT_LOW || m === MODE.OUTPUT_HIGH) || run.analog.out.has(id);
    if (functions.get(id)?.some((f) => f.startsWith('I2C'))) return 'io';
    if (functions.get(id)?.includes('UART TX')) return 'output';
    return out ? (all.length > 1 && !run.analog.out.has(id) ? 'io' : 'output') : turns ? 'io' : 'input';
  };
  const pulled = (id: string) => [...(modes.get(id) ?? [])].some((m) => m === MODE.INPUT_PULLUP || m === MODE.INPUT_PULLDOWN);
  const pins = item.pins.map((p): Pin => {
    if (p.kind !== 'io') return p;
    // A pin that the program never opens does nothing.
    if (!modes.has(p.id)) return { ...p, kind: 'input', optional: true };
    return { ...p, kind: kind(p.id), ...(functions.has(p.id) && { functions: functions.get(p.id)! }), ...((pulled(p.id) || kind(p.id) !== 'input') && { optional: true }) };
  });
  const addresses = run.i2c.filter((s) => s.address).map((s) => `0x${s.address.toString(16).toUpperCase().padStart(2, '0')}`);
  // Ready made boards bring the two resistors along that I2C needs. A chip with legs does not.
  const legs = item.pins.some((p) => p.style === 'lead');
  // A chip that hears every address (0) is on the bus too, but nobody knows at which one it will answer.
  return { ...item, pins, ...(bus && { i2c: { addresses, ...(legs && !pulled(run.pins[bus.sda]!.id) && { bare: true as const }), source: 'own' } }) };
}

type Grown = WeakMap<ReadonlyMap<string, Item>, WeakMap<object, ReadonlyMap<string, Item>>>;
const grown: Record<Lang, Grown> = { tr: new WeakMap(), en: new WeakMap() };

/** Everything that can lie in this project: the items of the catalogue and the chips that the project brings along. */
export function withChips(items: ReadonlyMap<string, Item>, { chips }: Pick<Project, 'chips'>, lang: Lang = 'en'): ReadonlyMap<string, Item> {
  if (!chips) return items;
  let made = grown[lang].get(items);
  if (!made) grown[lang].set(items, (made = new WeakMap()));
  let all = made.get(chips);
  if (!all) {
    const next = new Map(items);
    for (const id of next.keys()) if (isOwn(id)) next.delete(id);
    for (const [name, chip] of Object.entries(chips)) {
      const { item } = ownItem(name, chip, lang);
      if (item) next.set(item.id, item);
    }
    made.set(chips, (all = next));
  }
  return all;
}
