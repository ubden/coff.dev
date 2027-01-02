import { fold, type Pin, type Text } from '@coff/catalog';
import type { End, Placed } from '@coff/project';
import type { Ask, Called } from '@coff/sketch';
import { CHECK } from '../texts-links-code.ts';
import { able, DRIVEN, endsOf, forMemory, freeFor, HEARD, hangName, hangText, onBus, pinName, plainly, shortName, spotText, type Desk, type Hang, type Spot } from './links-desk.ts';
import { hex } from './links-kit.ts';
import { constantFor, edit, fits, intoSetup, readOf, speaksTo, tells, wantOf, wordsOf, type Read, type Use, type Want } from './links-read.ts';
import type { Change, Mismatch, Place } from './types.ts';
import { mask } from './weave.ts';

/** Where the program and the circuit do not fit, with what puts it right. Whatever is not certain stays unsaid. */

type Fix = NonNullable<Mismatch['fixes']>[number];

/** Numbers that libraries take for "no pin". */
const NO_PIN = new Set([-1, 255]);

export function mismatches(source: string, place: Place): Mismatch[] {
  const read = source.trim() ? readOf(source, place) : undefined;
  if (!read) return [];
  const found: Mismatch[] = [];
  const said = new Set<number>();
  const say = (from: number, to: number, text: Text, fixes: Fix[] = [], shows: End[] = []): void => {
    if (said.has(from)) return;
    said.add(from);
    const start = source.lastIndexOf('\n', from - 1) + 1;
    fixes = fixes.filter((f) => f.edit.changes.every((c) => c.insert || c.from === c.to));
    found.push({ from, to, line: source.slice(0, from).split('\n').length, col: from - start + 1, length: Math.max(1, to - from), text, ...(shows.length && { shows }), ...(fixes.length && { fixes }) });
  };
  const at = (use: Use, text: Text, fixes?: Fix[], shows?: End[]) => {
    const { at: from, length } = use.written;
    const [word, there] = [source.slice(from, from + length), use.spot?.word];
    // 5 is D1 on some boards, and analogRead(0) measures A0.
    say(from, from + length, there !== undefined && /^\d+$/.test(word) && word !== there ? join(text, CHECK.written(word, there)) : text, fixes, shows);
  };
  order(read, say);
  numbers(read, at);
  places(read, at);
  twice(read, at);
  abilities(read, at);
  if (read.python) modesPython(read, at);
  else modes(read, at, say);
  addresses(read, say);
  bus(read, say);
  return found.sort((a, b) => a.from - b.from);
}

type At = (use: Use, text: Text, fixes?: Fix[], shows?: End[]) => void;
type Say = (from: number, to: number, text: Text, fixes?: Fix[], shows?: End[]) => void;

/** ESP-IDF writes GPIO_NUM_4 or ADC_CHANNEL_6. Empty: this pin cannot be written there, so there is no such repair. */
const wordIn = ({ asks }: Use, { n, word }: Spot): string => {
  const own = asks.find((a) => a.writes);
  return own ? own.writes!(n) ?? '' : word;
};
const put = (use: Use, spot: Spot): Change => ({ from: use.written.at, to: use.written.at + use.written.length, insert: wordIn(use, spot) });
const write = (use: Use, spot: Spot): Fix => ({ label: CHECK.write(wordIn(use, spot)), edit: edit(put(use, spot)) });
/** A wrong pin mostly stands in several places. One repair puts all of them right. */
const writeAll = (uses: readonly Use[], spot: Spot): Fix => ({ label: uses.length > 1 ? CHECK.writeAll(spot.word, uses.length) : CHECK.write(wordIn(uses[0]!, spot)), edit: edit(...uses.map((u) => put(u, spot))) });
/** What the program does with a pin tells more than the mode it gave it, which may be the mistake. */
function wantsOf({ source, python }: Read, { asks }: Use): Want[] {
  const [ask] = asks;
  const object = ask?.object?.replace('[]', '');
  if (python && ask?.by === 'Pin' && asks.length === 1 && object && ask.mode?.text !== 'OUT' && sends(source, object)) return [wantOf({ by: 'digitalWrite' })!];
  const doing = asks.filter((a) => a.by !== 'pinMode');
  return (doing.length ? doing : asks).flatMap((a) => wantOf(a) ?? []);
}
const wide = (wants: readonly Want[], spot: Spot, desk: Desk): string | undefined => wants.map((w) => w.can).find((can) => can !== 'digital' && !able(desk, spot, can));
const works = (wants: readonly Want[], h: Hang): boolean => wants.length > 0 && wants.every((w) => fits(w, h) || (!w.does.length && !w.job));

const free = (read: Read, wants: readonly Want[]): Spot[] => freeFor(read.desk, read.pins.used, wants.map((w) => w.can));

/** The name in front of the `=` that a pin stands behind, alone or in a list. */
const nameOf = (source: string, { written }: Use): string | undefined => /(\w+)\s*(?:\[\s*\w*\s*\]\s*)?=[^=;]*$/.exec(source.slice(source.lastIndexOf('\n', written.at - 1) + 1, written.at))?.[1];

/** Does this name speak of this pin? `IN1` does, and not of `ENA` beside it. Undefined: it says nothing. */
function speaksOf(name: string | undefined, h: Hang): boolean | undefined {
  const told = tells(name, h);
  if (told !== undefined || !h.job) return told;
  const words = wordsOf(name);
  const called = (p: Pin) => [p.label, p.id].some((x) => x !== undefined && words.includes(fold(x)));
  return called(h.pin) || (h.item.pins.some(called) ? false : undefined);
}

/** Could this place in the program mean this pin of a part? Only asked where the command itself does not say it. */
function meant({ source, desk, pins, uses }: Read, use: Use, h: Hang): boolean {
  const { written, spot } = use;
  const told = speaksOf(nameOf(source, use), h);
  // In a list the others tell what is meant.
  const list = [Math.max(source.lastIndexOf('{', written.at), source.lastIndexOf('[', written.at)), written.at + source.slice(written.at).search(/[}\]]/)] as const;
  if (list[0] > source.lastIndexOf('=', written.at) && !source.slice(...list).includes(';')) {
    const others = uses.filter((u) => u.written.at > list[0] && u.written.at < list[1] && u.written.at !== written.at).flatMap((u) => u.spot?.hangs ?? []);
    if (others.length) return others.some((x) => x.does[0] === h.does[0]);
  }
  if (told !== undefined) return told;
  // Pins with a job of their own, such as IN1, only when the program works with the rest of the part, or with the same pin of another one like it.
  if (!h.job) return true;
  return /^(?:light|sound|button|sense|analog|motor|gate)$/.test(h.does[0]!) || [...desk.spots.values()].some((s) => s !== spot && pins.used.has(s.n) && s.hangs.some((x) => x.placed.uid === h.placed.uid || (x.item.id === h.item.id && x.job === h.job)));
}

/** Pins that the program works with. One that only pinMode names is not among them, and for pinMode those that still wait for theirs are not. */
function busy({ pins, source }: Read, { asks }: Use): ReadonlySet<number> {
  if (/\b(?:PORT|PIN|DDR)[A-L]\b|\bGPIO\.|digitalWriteFast/.test(source)) return pins.used;
  const [named, working] = [new Set<number>(), new Set<number>()];
  const only = asks.every((a) => a.by === 'pinMode');
  for (const a of pins.asks) for (const { pin } of a.pins) (only ? SIGNALS.test(a.by) : a.by === 'pinMode') ? named.add(pin) : working.add(pin);
  return new Set([...pins.used].filter((n) => working.has(n) || !named.has(n)));
}

/** Pins of parts of the right kind that the program does not touch. */
function unused(read: Read, wants: readonly Want[], use: Use): { spot: Spot; hang: Hang }[] {
  const sure = wants.some((w) => w.sure);
  // Something is calculated: the pin may be among that.
  if (!sure && read.pins.asks.some((a) => a.open && wantOf(a)?.does.some((d) => wants.some((w) => w.does.includes(d))))) return [];
  const used = busy(read, use);
  return [...read.desk.spots.values()].filter((s) => !used.has(s.n)).flatMap((spot) => {
    // A servo can hang on a pin that is only switched, but nobody who writes HIGH or LOW means one. The same for an echo that is only read.
    const hang = spot.hangs.find((h) => works(wants, h) && (sure || ((h.does[0] !== 'servo' || wants.some((w) => w.can !== 'out')) && (h.does[0] !== 'echo' || wants.some((w) => !w.does.includes('button'))) && meant(read, use, h))));
    return hang ? [{ spot, hang }] : [];
  });
}

// ---- digitalWrite(HIGH, 13)

function order({ source, python }: Read, say: Say): void {
  if (python) return;
  for (const m of mask(source, false).matchAll(/\b(digitalWrite|pinMode)\s*\(\s*(HIGH|LOW|OUTPUT|INPUT(?:_PULLUP|_PULLDOWN)?)\s*,\s*(\w+)\s*\)/g)) {
    const [text, call, value, pin] = m as unknown as [string, string, string, string];
    const from = m.index + text.indexOf(value, call.length);
    const right = `${pin}, ${value}`;
    say(from, m.index + text.length - 1, CHECK.order(`${call}(${right})`), [{ label: CHECK.turnRound, edit: edit({ from, to: m.index + text.length - 1, insert: right }) }]);
  }
}

// ---- pins that the board does not have

function numbers(read: Read, at: At): void {
  const { desk } = read;
  for (const use of read.uses) {
    const { pin, name } = use.written;
    if (use.spot || use.written.loop || (name === undefined && NO_PIN.has(pin))) continue;
    const wants = wantsOf(read, use);
    let others = unused(read, wants, use);
    // No free pin fits: then one that only this object leaves out.
    const objects = use.asks.flatMap((a) => a.object ?? []);
    if (!others.length && objects.length) {
      const taken = new Set(read.pins.asks.filter((a) => a.object !== undefined && objects.includes(a.object)).flatMap((a) => a.pins.map((p) => p.pin)));
      others = [...desk.spots.values()].filter((s) => !taken.has(s.n)).flatMap((spot) => spot.hangs.filter((h) => works(wants, h)).slice(0, 1).map((hang) => ({ spot, hang })));
    }
    // The light of a Pico is on pin 25. That of a Pico W only has a name.
    const light = name === undefined && pin === 25 && !others.length && desk.board.chip.family === 'rp2040' ? [...desk.spots.values()].find((s) => s.light && s.hidden) : undefined;
    if (light) {
      at(use, CHECK.lightName, [write(use, { ...light, word: read.python ? '"LED"' : 'LED_BUILTIN' })], endsOf(desk, light).slice(0, 1));
      continue;
    }
    const word = name ?? String(pin);
    const wanted = name === undefined ? pin : Number(/\d+$/.exec(name)![0]);
    // D9 is 9 on boards that count their pins, A7 is not.
    const meant = name !== undefined && !/^A/.test(name) ? desk.spots.get(wanted) : undefined;
    const good = [...desk.spots.values()].filter((s) => !s.hidden && !forMemory(s) && !wide(wants, s, desk));
    // Who writes a plain number looks for one.
    const alike = good.filter((s) => (/^A/.test(name ?? '') ? /^A/ : /^\d/).test(s.word));
    const near = (alike.length ? alike : good).sort((a, b) => Math.abs(a.n - wanted) - Math.abs(b.n - wanted) || a.n - b.n).slice(0, 3).sort((a, b) => a.n - b.n);
    const list = (near.length ? near : good.slice(0, 3)).map((s) => s.word);
    const same = read.uses.filter((u) => !u.spot && !u.written.loop && u.written.pin === pin && u.written.name === name);
    const fixes = (others.length ? others.slice(0, 3).map((o) => o.spot) : meant ? [meant] : near.filter((s) => !read.pins.used.has(s.n)).slice(0, 3)).map((s) => writeAll(same, s));
    at(use, CHECK.none(word, list), fixes, others[0] && endsOf(desk, others[0].spot));
  }
}

// ---- pins with nothing on them, or with something else

/** Something on the pin that can never be what the program takes it for. */
const clashes = (wants: readonly Want[], hangs: readonly Hang[]): boolean => hangs.length > 0 && !hangs.some((h) => wants.some((w) => fits(w, h)) || h.does[0] === 'other');

/** Its name speaks of something else that hangs on a pin nobody uses. */
function misnamed(read: Read, use: Use): boolean {
  const name = nameOf(read.source, use);
  return name !== undefined && use.spot!.hangs.every((h) => speaksOf(name, h) === false) && unused(read, wantsOf(read, use), use).some(({ hang }) => speaksOf(name, hang));
}

/** Made an output, but only its value is read: then the mode is wrong and not the pin. */
function onlyRead({ source, pins, python }: Read, { asks, spot }: Use): boolean {
  if (!python) {
    const all = pins.asks.filter((a) => a.by !== 'pinMode' && a.pins.some((p) => p.pin === spot?.n));
    return asks.every((a) => a.by === 'pinMode' && a.mode?.text === 'OUTPUT') && all.length > 0 && all.every((a) => READS.test(a.by));
  }
  const [ask] = asks;
  const object = ask?.object?.replace('[]', '');
  return asks.length === 1 && ask!.by === 'Pin' && ask!.mode?.text === 'OUT' && !!object && new RegExp(`\\b${object}(?:\\.value)?\\s*\\(\\s*\\)`).test(source) && !sends(source, object);
}

/** `digitalWrite(2, HIGH)` on an input: before INPUT_PULLUP was there, this switched the resistor on. */
function oldPull({ desk, pins, source }: Read, n: number, asks: readonly Ask[]): boolean {
  const modes = pins.asks.filter((a) => a.by === 'pinMode' && a.pins.some((p) => p.pin === n));
  return desk.board.chip.family === 'avr' && modes.length > 0 && modes.every((a) => /^(?:INPUT|0)$/.test(a.mode?.text ?? '')) && asks.some((a) => SIGNALS.test(a.by) && /^\w+\s*\([^(),]*,\s*(?:HIGH|1)\s*\)/.test(source.slice(a.at)));
}

/** Does a program in Python change this pin? */
const sends = (source: string, object: string): boolean => new RegExp(`\\b${object}\\.(?:on|off|toggle|high|low|value\\s*\\(\\s*[^)\\s])`).test(source);

function places(read: Read, at: At): void {
  const { desk, source } = read;
  const bad = read.uses.flatMap((use) => {
    const { spot, written } = use;
    const wants = wantsOf(read, use);
    if (!spot || written.loop || !wants.length || source.startsWith('LED_BUILTIN', written.at)) return [];
    // Noise from a pin without a wire makes good chance.
    if (use.asks.some((a) => /randomSeed\s*\(\s*$/.test(source.slice(0, a.at)))) return [];
    if (wants.every((w) => !w.does.length && !w.job)) return [];
    if (!spot.hangs.length) {
      // A chip on the board itself is joined to it, like the slot for a memory card.
      if (desk.place.item.aboard?.some((chip) => Object.values(chip.legs).some((pin) => spot.ids.includes(pin)))) return [];
      const name = nameOf(source, use);
      const other = name !== undefined && unused(read, wants, use).some(({ hang }) => speaksOf(name, hang));
      if (!other && ((spot.light && wants.some((w) => w.does.includes('light'))) || (spot.button && wants.some((w) => w.does.includes('button'))))) return [];
      return [{ use, spot, wants, there: false }];
    }
    return (clashes(wants, spot.hangs) && !onlyRead(read, use) && !oldPull(read, spot.n, use.asks)) || misnamed(read, use) ? [{ use, spot, wants, there: true }] : [];
  });
  const done = new Set<Use>();
  for (const { use, spot, wants, there } of bad) {
    if (done.has(use)) continue;
    // Two pins the other way round.
    const twin = there && bad.find((b) => b.use !== use && b.there && b.spot !== spot && b.spot.hangs.some((h) => works(wants, h)) && spot.hangs.some((h) => works(b.wants, h)));
    if (twin) {
      const [mine, other] = [twin.spot.hangs.find((h) => works(wants, h))!, spot.hangs.find((h) => works(twin.wants, h))!];
      const all = bad.filter((b) => (b.use === use || b.use === twin.use || b.spot === spot || b.spot === twin.spot) && !done.has(b.use));
      const fix = { label: CHECK.swap(spot.word, twin.spot.word), edit: edit(...all.map((b) => put(b.use, b.spot === spot ? twin.spot : spot))) };
      const able_ = !wide(wants, twin.spot, desk) && !wide(twin.wants, spot, desk);
      for (const b of all) {
        done.add(b.use);
        at(b.use, CHECK.swapped(named(desk, mine), twin.spot.word, named(desk, other), spot.word), able_ ? [fix] : [], [...endsOf(desk, spot), ...endsOf(desk, twin.spot)]);
      }
      continue;
    }
    let [first, ...rest] = unused(read, wants, use).sort((a, b) => Math.abs(a.spot.n - spot.n) - Math.abs(b.spot.n - spot.n));
    if (!first && there && wants.some((w) => w.sure)) {
      // The right pin has another task in the program, which is wrong there as well.
      const all = [...desk.spots.values()].flatMap((s) => s.hangs.filter((h) => works(wants, h)).slice(0, 1).map((hang) => ({ spot: s, hang })));
      if (all.length === 1) [first] = all;
    }
    // Nothing is on the pin: then it is wrong wherever it stands. Otherwise other places may mean what hangs there.
    const same = there ? bad.filter((b) => b.spot === spot && b.there).map((b) => b.use) : read.uses.filter((u) => u.spot === spot && !u.written.loop && !source.startsWith('LED_BUILTIN', u.written.at));
    if (first) {
      const part = named(desk, first.hang);
      const text = there ? CHECK.taken(spot.word, spotText(desk, spot)!, part, first.spot.word) : CHECK.empty(spot.word, part, first.spot.word);
      const bare = wide(wants, first.spot, desk);
      const target = bare && !wide(wants, spot, desk) && !there ? spot : free(read, wants)[0];
      const more = bare && target ? CHECK.move(first.spot.word, bare, target.word) : undefined;
      at(use, more ? join(text, more) : text, bare ? [] : [first, ...rest].filter((o) => !wide(wants, o.spot, desk)).slice(0, 3).map((o) => writeAll(same, o.spot)), [...endsOf(desk, spot).slice(0, 1), ...endsOf(desk, first.spot)]);
      continue;
    }
    if (!there && wants.some((w) => w.sure)) {
      const lost = loose(desk, wants);
      if (lost) at(use, CHECK.loose(spot.word, lost.name, lost.pin), [], [[desk.place.board.uid, spot.ids[0]!], lost.end]);
    }
  }
}

// ---- one pin for two things

/** Two places hold the same pin while something that fits is left out. */
function twice(read: Read, at: At): void {
  const { desk, source, pins } = read;
  /** The bracket of the list or the call that the pin stands in. */
  const row = ({ written: { at: from } }: Use): number => {
    const open = Math.max(...['{', '[', '('].map((c) => source.lastIndexOf(c, from)));
    return open > source.lastIndexOf('=', from) ? open : -1;
  };
  const home = (u: Use) => nameOf(source, u) ?? u.asks.find((a) => a.object !== undefined)?.object;
  const body = ({ written: { at: from } }: Use) => [...pins.bodies.values()].find(([a, b]) => from > a && from < b)?.[0];
  const all = read.uses.filter((u) => u.spot?.hangs.length && !u.written.loop);
  const told = new Set<Spot>();
  for (const [i, second] of all.entries()) {
    const spot = second.spot!;
    for (const first of told.has(spot) ? [] : all.slice(0, i).filter((u) => u.spot === spot)) {
      const list = row(first) >= 0 && row(first) === row(second);
      const [a, b] = [home(first), home(second)];
      const modes = [first, second].some((u) => u.asks.every((x) => x.by === 'pinMode'));
      // A driver of motors gets one command for each of its pins, right behind each other.
      const driver = a === undefined && b === undefined && !modes && /^(?:half-bridges|pull-downs)\./.test(spot.hangs[0]!.job) && body(first) !== undefined && body(first) === body(second) && !/\bdelay/.test(source.slice(first.written.at, second.written.at));
      if (!list && !driver && (modes || a === undefined || b === undefined || a === b)) continue;
      const leftOut = (u: Use) => {
        const wants = wantsOf(read, u);
        const left = unused(read, wants, u).filter((o) => !wide(wants, o.spot, desk) && (!driver || o.hang.placed.uid === spot.hangs[0]!.placed.uid));
        // Two names can speak of one thing. It is a mistake when one of them speaks of something else, or when the rest is of the same kind.
        return !list && !driver && spot.hangs.some((h) => speaksOf(nameOf(source, u), h) !== false) ? left.filter((o) => spot.hangs.some((h) => h.does[0] === o.hang.does[0])) : left;
      };
      const [mine, others] = [leftOut(second), leftOut(first)];
      const [left] = [...mine, ...others];
      if (!left || (driver && new Set([...mine, ...others].map((o) => o.spot)).size > 1)) continue;
      const wrong = (u: Use) => spot.hangs.every((h) => speaksOf(nameOf(source, u), h) === false);
      let places = [others.length ? first : undefined, mine.length ? second : undefined];
      if (wrong(first) !== wrong(second)) places = wrong(first) ? [places[0], undefined] : [undefined, places[1]];
      else if (list || driver) {
        // Pins mostly stand in the order of the part.
        const line = all.filter((u) => (list ? row(u) === row(second) : body(u) === body(second)));
        const order = (instead: Use) => {
          const keys = line.flatMap((u) => (u === instead ? left.hang : u.spot!.hangs.find((h) => h.placed.uid === left.hang.placed.uid && h.job === left.hang.job)) ?? []).map((h) => h.item.pins.indexOf(h.pin));
          return Math.min(...[1, -1].map((way) => keys.filter((k, n) => n > 0 && (k - keys[n - 1]!) * way < 0).length));
        };
        const [x, y] = [order(first), order(second)];
        if (x !== y && places.every(Boolean)) places = x < y ? [first, undefined] : [undefined, second];
      }
      const wrongs = places.filter((u) => u !== undefined);
      if (!wrongs.length) continue;
      told.add(spot);
      const labels = wrongs.length > 1 ? [CHECK.writeFirst, CHECK.writeSecond] : [CHECK.write];
      at(wrongs.at(-1)!, CHECK.twice(spot.word, named(desk, left.hang), left.spot.word), wrongs.map((u, n) => ({ label: labels[n]!(left.spot.word), edit: edit(put(u, left.spot)) })), [...endsOf(desk, spot).slice(0, 1), ...endsOf(desk, left.spot)]);
      break;
    }
  }
}

const join = (a: Text, b: Text): Text => ({ tr: `${a.tr} ${b.tr}`, en: `${a.en} ${b.en}` });
/** A part with one signal is named alone, of the others the pin counts. */
const named = (desk: Desk, h: Hang): Text => {
  const [name, pin] = [hangName(desk, h), pinName(h)];
  return !pin || h.load || /^(?:signal|data)$/.test(pin.en) ? name : { tr: `${name.tr}, ${pin.tr}`, en: `${name.en}, ${pin.en}` };
};

/** A part of the right kind whose pin has no wire at all. */
function loose(desk: Desk, wants: readonly Want[]): { name: Text; pin: Text; end: End } | undefined {
  // On another board the program says which pins it speaks with, and that is not known here.
  const wired = (placed: Placed, pin: string) => (desk.circuit.at(placed, pin)?.real.length ?? 0) > 1;
  for (const { placed, item } of desk.parts.filter((p) => p.item.kind !== 'board')) {
    // A sensor that speaks over I2C already needs none of its wires for SPI.
    const settled = item.pins.some((p) => plainly(item, p).includes('scl') && wired(placed, p.id));
    for (const pin of item.pins) {
      const hang: Hang = { placed, item, pin, job: item.works ? `${item.works.as}.${Object.entries(item.works.pins ?? {}).find(([, ids]) => [ids].flat().includes(pin.id))?.[0] ?? ''}` : '', does: plainly(item, pin), low: false };
      if (!works(wants, hang) || wired(placed, pin.id) || (settled && hang.does.some((d) => d === 'miso' || d === 'select'))) continue;
      return { name: desk.names.get(placed.uid) ?? shortName(item, placed), pin: pinName(hang) ?? { tr: pin.id, en: pin.id }, end: [placed.uid, pin.id] };
    }
  }
  return undefined;
}

// ---- what a pin cannot do

function abilities(read: Read, at: At): void {
  const { desk, source } = read;
  const radio = desk.board.chip.family === 'esp32' && /\bWiFi\s*\.\s*(?:begin|softAP|mode)\b|\bnetwork\.WLAN\b|\besp_wifi_start\b/.test(source);
  for (const use of read.uses) {
    const { spot } = use;
    if (!spot || use.written.loop) continue;
    const wants = wantsOf(read, use);
    const shows = endsOf(desk, spot);
    const others = free(read, wants);
    const taken = spot.hangs.length > 0;
    const instead = (): Fix[] => (taken ? others.slice(0, 1) : others.slice(0, 3)).map((s) => write(use, s));
    if (forMemory(spot)) {
      at(use, CHECK.memory(spot.word, others[0]?.word), instead(), shows);
      continue;
    }
    const can = wide(wants, spot, desk);
    if (can) {
      const all = [...desk.spots.values()].filter((s) => able(desk, s, can) && !s.hidden && !forMemory(s)).sort((a, b) => a.n - b.n);
      const open = all.filter((s) => !s.hangs.length);
      const list = (open.length ? open : all).map((s) => s.word);
      const text = CHECK.cannot(spot.word, can, list.length > 8 ? others.slice(0, 5).map((s) => s.word) : list);
      at(use, taken && others.length ? join(text, { tr: CHECK.andWire.tr.trim(), en: CHECK.andWire.en.trim() }) : text, instead(), shows);
      continue;
    }
    const second = (s: Spot) => s.pin.notes?.some((n) => n.text.en.startsWith('Analog reading does not work')) ?? false;
    if (radio && wants.some((w) => w.can === 'analog') && second(spot)) {
      const list = others.filter((s) => !second(s));
      at(use, join(CHECK.wifi(spot.word, list.slice(0, 5).map((s) => s.word)), { tr: CHECK.andWire.tr.trim(), en: CHECK.andWire.en.trim() }), list.slice(0, 1).map((s) => write(use, s)), shows);
    }
  }
}

// ---- pinMode

const SIGNALS = /^(?:digitalWrite|digitalToggle|shiftOut)$/;
const READS = /^(?:digitalRead|digitalPinToInterrupt|attachInterrupt|pulseIn|analogRead)/;

function modes(read: Read, at: At, say: Say): void {
  const { desk, pins, source } = read;
  // DDRB = ... sets pins without pinMode, and what is calculated may be any of them.
  if (/\bDDR[A-L]\b|\bGPIO\.enable/.test(source)) return;
  const set = pins.asks.filter((a) => a.by === 'pinMode');
  const open = set.some((a) => a.open || a.mode === undefined || !/^(?:INPUT|OUTPUT|INPUT_PULLUP|INPUT_PULLDOWN|OUTPUT_OPEN_DRAIN|0|1|2)$/.test(a.mode.text));
  const modesOf = (n: number) => set.filter((a) => a.pins.some((p) => p.pin === n));
  const told = new Set<number>();
  // On these boards SPI.begin() makes the select pin an output, whatever the program says.
  const chosen = desk.board.chip.family === 'avr' && /\bSPI\s*\.\s*begin\s*\(/.test(source) ? [...desk.spots.values()].find((s) => s.pin.functions?.includes('SPI CS'))?.n : undefined;
  for (const use of read.uses) {
    const { spot } = use;
    if (!spot || told.has(spot.n) || spot.n === chosen) continue;
    const all = pins.asks.filter((a) => a.pins.some((p) => p.pin === spot.n));
    const mine = modesOf(spot.n);
    const others = all.filter((a) => a.by !== 'pinMode' && !SIGNALS.test(a.by) && !/^(?:digitalRead|digitalPinToInterrupt|attachInterrupt|pulseIn)/.test(a.by));
    const word = pins.names.find((x) => x.at === use.written.at)?.name ?? constantFor(read, spot.n) ?? spot.word;
    const own = source.startsWith('LED_BUILTIN', use.written.at) ? 'LED_BUILTIN' : word;

    // It gets a signal, but was never made an output.
    const sent = all.find((a) => SIGNALS.test(a.by) && a.pins.some((p) => p.at === use.written.at || p.loop));
    if (sent && !others.length && !open && !spot.hangs.some((h) => h.does[0] === 'button' || h.does[0] === 'dht')) {
      told.add(spot.n);
      if (!mine.length && spot.hangs.length + Number(!!spot.light) > 0) {
        const line = `pinMode(${own}, OUTPUT);`;
        const change = intoSetup(read, line);
        at(use, CHECK.noMode(spot.word), change ? [{ label: CHECK.add(line), edit: edit(change) }] : [], endsOf(desk, spot));
      } else if (mine.length && mine.every((a) => /^(?:INPUT|0|2|INPUT_PULLUP|INPUT_PULLDOWN)$/.test(a.mode!.text)) && spot.hangs.some((h) => DRIVEN.includes(h.does[0]!))) {
        const { at: from, length, text } = mine[0]!.mode!;
        say(from, from + length, CHECK.asInput(spot.word, text), [{ label: CHECK.write('OUTPUT'), edit: edit(...mine.map((a) => ({ from: a.mode!.at, to: a.mode!.at + a.mode!.length, insert: 'OUTPUT' }))) }], endsOf(desk, spot));
      }
      continue;
    }

    const inside = spot.pin.kind === 'io';
    const { INPUT_PULLDOWN: down } = PULLS[desk.board.chip.family] ?? {};
    /** Another mode in every pinMode of this pin. */
    const instead = (mode: string): Fix => ({ label: CHECK.write(mode), edit: edit(...mine.map((a) => ({ from: a.mode!.at, to: a.mode!.at + a.mode!.length, insert: mode }))) });

    // It is read all the time, but was made an output.
    if (mine.length && !open && spot.hangs.length > 0 && spot.hangs.every((h) => HEARD.includes(h.does[0]!)) && onlyRead(read, { ...use, asks: mine })) {
      told.add(spot.n);
      const [h] = spot.hangs as [Hang];
      const mode = h.does[0] !== 'button' || !inside ? 'INPUT' : h.low ? (spot.up ? 'INPUT' : 'INPUT_PULLUP') : spot.down ? 'INPUT' : down ?? 'INPUT';
      const { at: from, length } = mine[0]!.mode!;
      say(from, from + length, CHECK.asOutput(spot.word, hangText(desk, h), mode), [instead(mode)], endsOf(desk, spot));
      continue;
    }

    // A button, and nothing that holds the wire while nobody presses it.
    const button = spot.hangs.find((h) => h.does[0] === 'button');
    const local = !spot.hangs.length && spot.button && !spot.button.pulled ? spot.button : undefined;
    if ((!button && !local) || spot.hangs.length > 1 || others.length || open || !all.some((a) => /^(?:digitalRead|digitalPinToInterrupt|attachInterrupt|pulseIn)/.test(a.by) || a.by === 'pinMode')) continue;
    const low = button ? button.low : !local!.high;
    const plain = mine.every((a) => /^(?:INPUT|0)$/.test(a.mode!.text));
    if (oldPull(read, spot.n, all)) continue;
    const [pulls, drops] = [/^(?:INPUT_PULLUP|2)$/, /^INPUT_PULLDOWN$/].map((re) => mine.length > 0 && mine.every((a) => re.test(a.mode!.text)));
    if (!spot.up && !spot.down && (plain || (!inside && (pulls || drops)))) {
      told.add(spot.n);
      const mode = low ? 'INPUT_PULLUP' : down;
      const text = join2(CHECK.floating(spot.word), !inside ? (low ? CHECK.noInside : CHECK.noInsideDown) : low ? CHECK.pullUp : CHECK.pullDown(down));
      const fixes: Fix[] = [];
      if (mode && inside) {
        const line = `pinMode(${own}, ${mode});`;
        const change = mine.length ? undefined : intoSetup(read, line);
        if (mine.length) fixes.push(instead(mode));
        else if (change) fixes.push({ label: CHECK.add(line), edit: edit(change) });
      }
      const spotOf = mine[0]?.mode;
      if (spotOf) say(spotOf.at, spotOf.at + spotOf.length, text, fixes, endsOf(desk, spot));
      else at(use, text, fixes, endsOf(desk, spot));
    } else if (button && inside && ((!low && pulls && !spot.down) || (low && drops && !spot.up))) {
      told.add(spot.n);
      const { at: from, length } = mine[0]!.mode!;
      const [text, mode] = low ? [join2(CHECK.never(spot.word, 'INPUT_PULLDOWN'), CHECK.pullUp), 'INPUT_PULLUP'] : [join2(CHECK.always(spot.word, 'INPUT_PULLUP'), down ? CHECK.pullDown(down) : CHECK.turnButton), down];
      say(from, from + length, text, mode ? [instead(mode)] : [], endsOf(desk, spot));
    }
  }
}

const PULLS: Partial<Record<string, { INPUT_PULLDOWN?: string }>> = { esp32: { INPUT_PULLDOWN: 'INPUT_PULLDOWN' }, rp2040: { INPUT_PULLDOWN: 'INPUT_PULLDOWN' } };
const join2 = (a: Text, b: Text): Text => ({ tr: a.tr + b.tr, en: a.en + b.en });

function modesPython(read: Read, at: At): void {
  const { desk, pins, source } = read;
  for (const use of read.uses) {
    const { spot, asks } = use;
    const [ask] = asks;
    if (!spot || use.written.loop || !ask || asks.length > 1 || ask.by !== 'Pin' || !spot.hangs.length) continue;
    const mode = ask.mode?.text ?? '';
    const end = use.written.at + use.written.length;
    const driven = spot.hangs.every((h) => /^(?:light|sound|gate|motor|trigger)$/.test(h.does[0]!));
    const object = ask.object?.replace('[]', '');
    // The program sets it up later.
    if (object && new RegExp(`\\b${object}\\.init\\s*\\(`).test(source)) continue;
    if (driven && !/OUT/.test(mode) && object && sends(source, object)) {
      const fix = ask.mode ? { from: ask.mode.at, to: ask.mode.at + ask.mode.length, insert: `${prefix(source, ask.mode.at)}OUT` } : { from: end, to: end, insert: ', Pin.OUT' };
      at(use, CHECK.asInputPython(spot.word, spotText(desk, spot)!), [{ label: CHECK.write('Pin.OUT'), edit: edit(fix) }], endsOf(desk, spot));
      continue;
    }
    if (pins.asks.some((a) => a !== ask && a.pins.some((p) => p.pin === spot.n))) continue;
    const inside = spot.pin.kind === 'io';
    const button = spot.hangs.length === 1 ? spot.hangs.find((h) => h.does[0] === 'button') : undefined;
    const pull = button?.low ? 'Pin.PULL_UP' : 'Pin.PULL_DOWN';
    // `mode=Pin.IN` wants a name for what follows it as well.
    const pullWord = (words: string) => (ask.mode && /=\s*(?:\w+\.)*$/.test(source.slice(end, ask.mode.at)) ? `pull=${words}` : words);
    const instead = (words: string, from: number, length: number, more = ''): Fix[] => [{ label: CHECK.write(words + (more && `, ${more}`)), edit: edit({ from, to: from + length, insert: words.slice(prefix(source, from) ? 0 : 4) + (more && `, ${pullWord(more)}`) }) }];
    // An output whose value is only read.
    if (spot.hangs.every((h) => HEARD.includes(h.does[0]!)) && onlyRead(read, use)) {
      const more = button && inside && !spot.up && !spot.down ? pull : '';
      at(use, CHECK.asOutput(spot.word, spotText(desk, spot)!, more ? `Pin.IN, ${more}` : 'Pin.IN'), instead('Pin.IN', ask.mode!.at, ask.mode!.length, more), endsOf(desk, spot));
      continue;
    }
    if (!button || spot.up || spot.down || /OUT/.test(mode)) continue;
    const wrong = mode.includes(button.low ? 'PULL_DOWN' : 'PULL_UP');
    if (inside && wrong) {
      at(use, button.low ? join2(CHECK.never(spot.word, 'Pin.PULL_DOWN'), CHECK.pullUpInstead) : join2(CHECK.always(spot.word, 'Pin.PULL_UP'), CHECK.pullDown(pull)), instead(pull, source.indexOf('PULL_', ask.mode!.at), /PULL_\w+/.exec(mode)![0].length), endsOf(desk, spot));
      continue;
    }
    if (inside && /PULL/.test(mode)) continue;
    const from = ask.mode ? ask.mode.at + ask.mode.length : end;
    at(use, join2(CHECK.floating(spot.word), !inside ? (button.low ? CHECK.noInside : CHECK.noInsideDown) : button.low ? CHECK.pullUpPython : CHECK.pullDown(pull)), inside ? [{ label: CHECK.add(pull), edit: edit({ from, to: from, insert: ask.mode ? `, ${pullWord(pull)}` : `, Pin.IN, ${pull}` }) }] : [], endsOf(desk, spot));
  }
}

/** The tokens of a mode begin behind `Pin.`, so nothing has to be written again. */
const prefix = (source: string, at: number): string => (source[at - 1] === '.' ? '' : 'Pin.');

// ---- the I2C bus

function addresses(read: Read, say: Say): void {
  const { pins, desk, source } = read;
  if (!pins.called.length) return;
  const parts = onBus(desk).filter((p) => p.address !== undefined);
  const there = new Set(parts.map((p) => p.address));
  const asked = new Set(pins.called.map((c) => c.address));
  const plain = (c: Called) => /^(?:TwoWire\.|readfrom|writeto|writevto|i2c_|esp_lcd)/.test(c.by);
  for (const c of pins.called) {
    if (there.has(c.address) || (c.spot && /^0+$/.test(source.slice(c.spot.at, c.spot.at + c.spot.length)))) continue;
    // The same object is told its address in another place.
    if (!c.spot && pins.called.some((o) => o !== c && (o.spot || there.has(o.address)) && (o.object === c.object || o.by.split('.')[0] === c.by.split('.')[0]))) continue;
    const fitting = parts.filter((p) => !asked.has(p.address!) && (plain(c) ? p.item.i2c?.addresses?.some((a) => Number(a) === c.address) || parts.length === 1 : speaksTo(c.by, p.item)));
    const [part] = fitting;
    if (!part || new Set(fitting.map((p) => p.address)).size > 1) continue;
    const real = hex(part.address!);
    const shows: End[] = [...endsOf(desk, part.sda), ...endsOf(desk, part.scl)].filter(([uid]) => uid === part.placed.uid || uid === desk.place.board.uid);
    const text = CHECK.address(hex(c.address), desk.names.get(part.placed.uid)!, real);
    if (c.spot) {
      say(c.spot.at, c.spot.at + c.spot.length, text, [{ label: CHECK.write(real), edit: edit({ from: c.spot.at, to: c.spot.at + c.spot.length, insert: real }) }], shows);
      continue;
    }
    const word = /^\w+/.exec(source.slice(c.at))![0];
    const open = /^\w+\s*\(\s*\)/.exec(source.slice(c.at));
    const at = c.at + (open ? open[0].length - 1 : word.length);
    const bare = /^\w+\s*;/.test(source.slice(c.at));
    say(c.at, c.at + word.length, text, open || bare ? [{ label: CHECK.write(real), edit: edit({ from: at, to: at, insert: open ? real : `(${real})` }) }] : [], shows);
  }
}

function bus(read: Read, say: Say): void {
  const { desk, pins, source, python } = read;
  // With pins of its own the program is looked at like any other call.
  if (python || /\bWire1\b|\bSoftwareWire\b|\bTinyWire/.test(source) || !pins.objects.some((o) => o.of === 'TwoWire' && o.name === 'Wire') && !pins.called.length) return;
  if (pins.asks.some((a) => /^(?:TwoWire\.|i2c_)/.test(a.by)) || /\bWire\s*\.\s*(?:setSDA|setSCL|setPins)\b/.test(source)) return;
  const { lines, family } = desk.board.chip;
  const [sda, scl] = [desk.spots.get(lines.sda ?? -1), desk.spots.get(lines.scl ?? -1)];
  if (!sda || !scl) return;
  const all = onBus(desk).filter((p) => pins.called.some((c) => c.address === p.address || speaksTo(c.by, p.item)) || pins.objects.some((o) => speaksTo(o.of, p.item)));
  // On an STM32 one hole has two numbers.
  const hole = (a: Spot, b: Spot) => a.ids[0] === b.ids[0];
  const fine = (p: (typeof all)[number]) => hole(p.sda, sda) && hole(p.scl, scl);
  const part = all.find((p) => !fine(p));
  // Some of them on the usual pins: then the wires of the others are wrong, and which ones only a person knows.
  if (!part || all.some(fine)) return;
  const name = desk.names.get(part.placed.uid)!;
  const shows: End[] = [...endsOf(desk, part.sda), ...endsOf(desk, part.scl)];
  const begin = /\bWire\s*\.\s*begin\s*\(\s*\)/.exec(source);
  const at = begin?.index ?? pins.called[0]?.at ?? source.search(/\bWire\b/);
  const length = begin ? begin[0].length : /^\w*/.exec(source.slice(at))![0].length;
  const swapped = hole(part.sda, scl) && hole(part.scl, sda);
  const free = (family === 'esp32' || family === 'esp8266' || family === 'rp2040') && able(desk, part.sda, 'sda') && able(desk, part.scl, 'scl');
  const lines_ = family === 'rp2040' ? [`Wire.setSDA(${part.sda.word});`, `Wire.setSCL(${part.scl.word});`, 'Wire.begin();'] : [`Wire.begin(${part.sda.word}, ${part.scl.word});`];
  const indent = begin ? /[^\S\n]*$/.exec(source.slice(0, begin.index))![0] : '';
  const change = begin ? { from: begin.index, to: begin.index + begin[0].length, insert: lines_.join(`\n${indent}`).replace(/;$/, '') } : intoSetup(read, lines_.join('\n'));
  const text = swapped ? CHECK.busSwapped(name) : CHECK.bus(name, part.sda.word, part.scl.word, sda.word, scl.word);
  say(at, at + length, free ? text : join2(text, CHECK.busWire(sda.word, scl.word)), free && change ? [{ label: CHECK.write(lines_.length > 1 ? lines_.slice(0, 2).join(' ') : lines_[0]!.replace(/;$/, '')), edit: edit(change) }] : [], shows);
}
