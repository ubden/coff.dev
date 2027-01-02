import type { Text } from '@coff/catalog';
import { boardOf, isApp } from '@coff/sketch';
import { kindsFor, KINDS, known, type Blank, type Choice, type Gives, type Kind, type Needs, type Speech, type Way } from '@coff/tiles';
import { ACTS } from '../texts-links-code.ts';
import { ASKS, DARK_AT, GIVES, LATCH, LATCHED, LEVELS, LOOSE, ON_PIN, READY, TELLS, type Sort, type Tell } from '../texts-part-tiles.ts';
import { blocksFor, filledBlock, forChip } from './blocks.ts';
import { kitFor } from './links-acts.ts';
import { deskOf, type Desk } from './links-desk.ts';
import { Names, type Act, type Kit, type Part } from './links-kit.ts';
import { aboardOf } from './part-tiles-aboard.ts';
import { lacking, looseParts, others, ownParts, partsOn, readyFor } from './links-parts.ts';
import { constantFor, readOf, type Read } from './links-read.ts';
import type { Block, Change, Pieces, Place } from './types.ts';
import { soundsLikePin, stepOf, weave } from './weave.ts';

/**
 * The parts on the desk as kinds of blocks. What a part can do is told in one place, by the kits behind @. Each of their
 * actions is looked up among the kinds that are there for any pin and any object, and that kind is then bound to the part.
 * An action of its own gets a kind of its own. The code has the names of this very program in it, so a block is known
 * again in a program that somebody has written by hand.
 */

/** The part that a block belongs to. */
export interface PartOf {
  uid: string;
  item: string;
  name: Text;
  /** What was set on it, such as the colour of a light. */
  props?: Part['placed']['props'];
}
const OWNER = new WeakMap<Kind, PartOf>();
export const partOf = (kind: Kind): PartOf | undefined => OWNER.get(kind) ?? aboardOf(kind);

/** So many parts get blocks of their own. A desk with a hundred lights would only make the list long. */
const MOST_PARTS = 48;

/** What a program calls a part, or one pin of it. */
interface Thing {
  /** As the lines of the kit write it. */
  code: string;
  also: string[];
  say: Text;
  /** Only what hangs on a pin has these. */
  sort?: Sort;
  low?: boolean;
  does?: string;
  /** The class of an object. */
  type?: string;
  /** One of several that the program keeps together, as `lights[0]`, is looked up under this name. */
  as?: string;
}
interface Draft {
  kind: Kind;
  part: Part;
  /** Where the part stands in it, and what it is there. */
  blank?: string;
  of?: Choice[];
  /** Kinds of two parts with the same one can be changed into each other. */
  same: string;
}

const plain = (s: string): string => s.replace(/[{}]/g, '');
const nameOf = (part: Part): Text => ({ tr: plain(part.name.tr), en: plain(part.name.en) });
const withLabel = (name: Text, label: string): Text => ({ tr: `${name.tr} ${plain(label)}`, en: `${name.en} ${plain(label)}` });
/** `{}` stands for the part: a blank where it can be changed, or else its name. */
const telling = (say: Text, part: string | Text): Text => (typeof part === 'string' ? { tr: say.tr.replace('{}', `{${part}}`), en: say.en.replace('{}', `{${part}}`) } : { tr: say.tr.replace('{}', () => part.tr), en: say.en.replace('{}', () => part.en) });
const escaped = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const wordIn = (word: string): RegExp => new RegExp(`(?<![\\w.$])${escaped(word)}(?![\\w])`, 'g');
const sayOf = (says: (typeof ON_PIN)[string], sort: Sort): Text => ('any' in says ? (says[sort] ?? says.any) : says);

/** How this program says things. Where `code` of a kind has `python`, that counts for all three kinds of Python. */
const speechOf = ({ python, desk }: Read): Speech => (!python ? 'arduino' : ({ microbit: 'microbit', linux: 'pi' } as const)[desk.board.chip.family as string] ?? 'python');
/** A micro:bit has an object for each pin, and RPi.GPIO speaks of their numbers. Any other Python makes an object of a pin first. */
const byPin = (read: Read): boolean => !read.python || speechOf(read) === 'microbit' || /^\s*(?:import|from)\s+RPi\b/m.test(read.source);

// ---- What a part is called in the program

const sortOf = ({ does, load, item }: Part['on'][number]['hang']): Sort | undefined => {
  if (does[0] === 'servo') return undefined;
  const { category } = (load ?? { item }).item;
  if (does[0] === 'light' || category === 'led') return 'light';
  if (category === 'sound') return 'sound';
  return category === 'motor' || does[0] === 'motor' ? 'motor' : undefined;
};

/** Every word for the pins of a part. */
function pinsOf(part: Part, kit: Kit, read: Read): Thing[] {
  const name = nameOf(part);
  const { names } = read.desk.board;
  return part.on.map(({ spot, hang }): Thing => {
    const made = new RegExp(`^const int (\\w+) = ${escaped(spot.word)};`, 'm').exec(kit.top ?? '')?.[1];
    const words = [constantFor(read, spot.n), made, ...read.pins.names.filter((n) => n.pin === spot.n).map((n) => n.name), spot.word, String(spot.n), ...(read.python || !spot.light ? [] : Object.keys(names).filter((n) => names[n] === spot.n && n.startsWith('LED')))];
    const [code, ...also] = [...new Set(words.filter((w) => w !== undefined))];
    const sort = sortOf(hang) ?? 'switch';
    return { code: code!, also, say: part.on.length > 1 ? withLabel(name, hang.pin.label ?? hang.pin.id) : name, sort, low: hang.low, does: hang.does[0] ?? '' };
  });
}

/** A command that goes on in the next lines, ended after the first. */
function closed(line: string): string {
  const open: string[] = [];
  for (const c of line.replace(/"[^"]*"|'[^']*'/g, '').replace(/#.*/, '')) if ('([{'.includes(c)) open.unshift({ '(': ')', '[': ']', '{': '}' }[c]!);
    else if (')]}'.includes(c)) open.shift();
  return line.replace(/#(?=[^"']*$).*/, '') + open.join('');
}
/** `self.arm = PWM(Pin(15))`: only its own class can reach it. */
const isHidden = (part: Part, { python, source, pins }: Read): boolean => python && part.on.some(({ spot }) => pins.asks.some((a) => a.object && a.pins.some((p) => p.pin === spot.n) && /\bself\.\w+\s*=[^=\n]*$/.test(source.slice(0, a.at))));

/** The lines that make what an action speaks about: new ones out of the kit, or those of the program. */
function madeBy(kit: Kit, code: string, read: Read): string {
  const lines = kit.top ? [kit.top] : [];
  const known = (word: string): boolean => new RegExp(`\\b${word}\\b`).test(kit.top ?? '');
  const { object } = kit;
  const bare = object?.name.replace(/\[.*/, '');
  if (object?.there && !read.python) lines.push(`${object.of} ${object.name.replace(/\[.*/, '[9]')};`);
  for (const [, word] of code.matchAll(/(?<![\w.])(\w+)(?:\[\w*\])?\./g)) {
    if (known(word!) || (word === bare && !read.python)) continue;
    const line = new RegExp(`^[^\\S\\n]*(${word}\\s*=[^=\\n].*)$`, 'm').exec(read.source)?.[1];
    if (read.python && line) lines.push(closed(line));
  }
  return lines.join('\n');
}

/** The objects of a part. In a sketch the kit names it, in Python it is what stands in front of the dot. */
function objectsOf(part: Part, kit: Kit, made: string, pins: readonly Thing[], read: Read): Thing[] {
  const name = nameOf(part);
  if (!read.python) return kit.object ? [{ code: kit.object.name, also: [], say: name, type: kit.object.of }] : [];
  const out: Thing[] = [];
  for (const [, word, type, rest] of made.matchAll(/^(\w+)\s*=\s*(?:\w+\.)*([A-Z]\w*)\((.*)$/gm)) {
    if (type === 'I2C' || type === 'SoftI2C' || type === 'SPI' || out.some((o) => o.code === word)) continue;
    const own = pins.filter((p) => [p.code, ...p.also].some((w) => wordIn(w).test(rest!)));
    const pin = own.length === 1 ? own[0] : undefined;
    out.push({ code: word!, also: [], say: pins.length > 1 && pin ? pin.say : name, type: type!, ...(pin && { sort: pin.sort!, low: pin.low! && /^(?:Pin|PWM)$/.test(type!), does: pin.does! }) });
  }
  for (const [code, list] of kit.acts.flatMap((a) => [...(a.code ?? a.value)!.matchAll(/(?<![\w.])(\w+)\[(?:\d+|"[^"\n]*"|'[^'\n]*')\](?=\.)/g)])) {
    if (out.some((o) => o.code === code)) continue;
    const type = new RegExp(`^[^\\S\\n]*${list}\\s*=\\s*[[{][^]*?\\b([A-Z]\\w*)\\(`, 'm').exec(read.source)?.[1];
    const pin = pins.find((p) => code.includes(p.code)) ?? pins[0];
    if (type) out.push({ code: code!, also: [], say: name, type, as: `one_${out.length}`, ...(pin && { sort: pin.sort!, low: pin.low! && /^(?:Pin|PWM)$/.test(type), does: pin.does! }) });
  }
  return out;
}
/** With the names under which things are looked up. */
const looked = (code: string, things: readonly Thing[]): string => things.reduce((c, o) => (o.as ? c.replaceAll(o.code, o.as) : c), code);

// ---- Actions as kinds

const KEYS = new Map(Object.entries(ACTS).flatMap(([key, say]): [string, keyof typeof ACTS][] => (typeof say === 'function' ? [] : [[say.en, key as keyof typeof ACTS]])));
/** `Motor A: turn forwards`: the act, and which of several things it is about. */
function actOf({ say }: Act): { key?: keyof typeof ACTS; of?: Text; say: Text } {
  const whole = KEYS.get(say.en);
  if (whole) return { key: whole, say };
  const [, en, rest] = /^(.+?): (.+)$/.exec(say.en) ?? [];
  const [, tr, restTr] = /^(.+?): (.+)$/.exec(say.tr) ?? [];
  if (!rest || !restTr || en === 'read it') return { say };
  const key = KEYS.get(rest);
  return { ...(key && { key }), of: { tr: tr!, en: en! }, say: { tr: restTr, en: rest } };
}

const GIVEN: Record<string, Gives> = { bool: 'truth', String: 'text', int: 'number', long: 'number', float: 'number', double: 'number', uint16_t: 'number', uint8_t: 'number', byte: 'number' };
const SEEN = new Map<string, ReturnType<typeof known>>();
/** Looked up once: most letters that somebody writes change nothing about a part. */
function knownAs(code: string, isValue: boolean, made: string, speech: Speech): ReturnType<typeof known> {
  const key = [speech, isValue, made, code].join('\0');
  if (!SEEN.has(key)) {
    if (SEEN.size > 2000) SEEN.clear();
    SEEN.set(key, known(code, isValue ? 'value' : 'line', made, speech));
  }
  return SEEN.get(key);
}

/** The blanks of a kind with what an action has in them. */
function filled(kind: Kind, blank: string, fields: Readonly<Record<string, string>>): Kind {
  const blanks: Record<string, Blank> = { ...kind.blanks };
  for (const [name, b] of Object.entries(blanks)) {
    const text = fields[name];
    if (name === blank || text === undefined) continue;
    if (b.is === 'value' || b.is === 'typed') blanks[name] = { ...b, first: b.is === 'typed' && b.as === 'letter' ? `'${text}'` : text };
    else if (b.is === 'choice') blanks[name] = { ...b, of: [...b.of].sort((x, y) => Number(y.code === text) - Number(x.code === text)) };
  }
  return { ...kind, blanks };
}

/** On and off in the words of the part. */
function inWords(kind: Kind, blank: string, thing: Thing): Kind {
  const says = ON_PIN[kind.id];
  if (!says) return kind;
  const { sort = 'switch' } = thing;
  // `light.on()` has the word in its name.
  const at = kind.blanks?.['level'] ? 'level' : 'how';
  const level = kind.blanks?.[at];
  const isOn = (c: Choice): boolean => /^(?:(?:GPIO\.)?HIGH|1|on)$/.test(String(c.code)) !== !!thing.low;
  const say = telling((thing.low && sort === 'light' && DARK_AT[kind.id]) || sayOf(says, sort), blank);
  if (level?.is !== 'choice' || kind.id.startsWith('pulse') || !level.of.some(isOn)) return { ...kind, say };
  const words = LEVELS[sort];
  return { ...kind, say: { tr: say.tr.replace('{level}', `{${at}}`), en: say.en.replace('{level}', `{${at}}`) }, blanks: { ...kind.blanks, [at]: { ...level, of: level.of.map((c) => ({ ...c, say: isOn(c) ? words.on : words.off })).sort((x, y) => Number(isOn(y)) - Number(isOn(x))) } } };
}

const choiceFor = ({ code, also, say }: Thing): Choice => ({ code, say, ...(also.length && { also }) });
const blankFor = (text: string): Blank => (/^["']/.test(text) ? { is: 'value', of: 'text', first: text } : { is: 'value', of: 'number', first: text });

/** Kinds for everything that a part can do in this program. */
function draftsOf(part: Part, read: Read, lang: 'tr' | 'en'): Draft[] {
  // What is on a micro:bit itself has its blocks already: they are the same for every program.
  const kit = part.own === 'aboard' || isHidden(part, read) ? undefined : kitFor(part, read, lang);
  if (!kit) return [];
  const speech = speechOf(read);
  const missing = lacking(kit, read);
  const pins = pinsOf(part, kit, read);
  const made = madeBy(kit, kit.acts.map((a) => a.code ?? a.value).join('\n'), read);
  const objects = objectsOf(part, kit, made, pins, read);
  const things = [...objects, ...(byPin(read) ? pins : [])];
  const all = [made, ...objects.flatMap((o) => (o.as ? [`${o.as} = ${o.type}()`] : []))].join('\n');
  const wordOf = (code: string): Thing | undefined => things.find((t) => (t.as ?? t.code) === code || t.also.includes(code));
  const needsWith = (act?: Act): Pick<Kind, 'needs'> => {
    const include = [...(missing.include ?? []), ...(read.python ? (act?.include ?? []) : [])];
    const needs: Needs = { ...missing, ...(include.length && { include }) };
    return Object.keys(needs).length ? { needs: { [read.python ? 'python' : speech]: needs } } : {};
  };
  const out: Draft[] = [];
  /** What stands in the blanks of a new block: the white of this very display, and the pin of this part. */
  const usual: Record<string, string> = pins.length === 1 ? { pin: pins[0]!.code } : {};
  const most =String(read.python ? 65535 : 2 ** read.desk.board.chip.adcBits - 1);

  /** A kind that is there for any pin or any object, for this one. Two pins of a part share it. */
  const bind = (kind: Kind, blank: string, thing: Thing, offer: 'more' | undefined, act?: Act, fields: Readonly<Record<string, string>> = {}): void => {
    const own = inWords(kind, blank, thing);
    const same = [kind.id, own.say.en, thing.low, JSON.stringify(own.blanks?.['level'] ?? '')].join('|');
    const there = out.find((d) => d.same === same && d.blank === blank);
    if (there) return void (there.of!.some((c) => c.code === thing.code) || there.of!.push(choiceFor(thing)));
    const say: Text = { tr: own.say.tr.replace('{most}', own.blanks?.['most'] ? '{most}' : most), en: own.say.en.replace('{most}', own.blanks?.['most'] ? '{most}' : most) };
    if (fields['color']) usual['color'] ??= fields['color'];
    const { needs: _, offer: was, ...rest } = filled(own, blank, { ...usual, ...fields });
    const id = `${kind.id}${out.some((d) => d.kind.stands === kind.id) ? `-${out.length}` : ''}`;
    const shown = was === 'never' || TWICE.has(kind.id) ? 'never' : offer;
    out.push({ kind: { ...rest, say, stands: kind.id, id, group: 'parts', ...needsWith(act), ...(shown && { offer: shown }) }, part, blank, of: [choiceFor(thing)], same });
  };
  const name = nameOf(part);

  for (const act of [...kit.acts, ...(kit.object ? others(kit.object, kit.acts, new Names(read, lang)) : [])]) {
    const isMore = !kit.acts.includes(act);
    const code = (act.value ?? act.code)!;
    const { key, of, say } = actOf(act);
    const bare = code.replace(/\n[^\S\n]*\$0(?=\n)|\$0/g, '');
    const tells = act.value !== undefined ? undefined : key && TELLS[key];
    const fit = read.python && tells?.some((t) => t.own && (!t.at || t.at.test(code))) ? undefined : knownAs(looked(bare, objects), act.value !== undefined, all, speech);
    const mine = fit && Object.entries(fit.fields).flatMap(([n, f]): Parameters<typeof bind>[] => {
      const thing = wordOf(f);
      const kind = thing && (thing.type ? kindsFor(thing.type, speech).find(([k, b]) => k.id === fit.kind.id && b === n)?.[0] : ON_PIN[fit.kind.id] && fit.kind);
      return kind ? [[kind, n, thing, isMore ? 'more' : undefined, act, fit.fields]] : [];
    })[0];
    if (mine) {
      bind(...mine);
      continue;
    }
    // The words for a serial line are bound below.
    if (isMore && !key && objects.some((o) => o.code === 'Serial')) continue;
    const draft = ownKind(act, { ...(key && { key }), say, code }, read, { lang, things, name: of ? withLabel(name, of[lang]) : name, isLatch: LATCH.test(part.item.id) });
    if (out.some((d) => d.same === draft.same)) continue;
    out.push({ ...draft, part, kind: { ...draft.kind, id: `${key ?? 'act'}-${out.length}`, ...needsWith(act), ...(isMore && { offer: 'more' }) } });
  }
  // What the program can say about it beside that: the class of the object tells it, or what hangs on the pin.
  for (const o of objects) for (const [kind, blank] of kindsFor(o.type!, speech)) if (fits(kind.id, o)) bind(kind, blank, o, 'more');
  if (read.python) {
    if (byPin(read)) for (const thing of pins) for (const id of edgesFor(thing, speech)) bind(BY_ID.get(id)!, 'pin', thing, 'more');
    return out;
  }
  // `climate.begin();` is there as soon as the first block of a sensor is in the program.
  for (const o of objects) bind(BY_ID.get('part-ready')!, 'part', o, undefined);
  for (const [i, thing] of pins.entries()) {
    const { spot, hang } = part.on[i]!;
    const mode = new RegExp(`pinMode\\(${escaped(thing.code)}, (\\w+)\\)`).exec(kit.setup ?? '')?.[1];
    for (const id of idsFor(hang.does[0], thing, !!kit.object, read.desk.board.chip.pins.get(spot.n)?.pwm ?? false)) bind(BY_ID.get(id)!, 'pin', thing, 'more', undefined, mode ? { mode } : hang.does[0] === 'analog' ? { mode: 'INPUT' } : {});
  }
  return out;
}
/** With what stands in their blanks at first these say the same as another kind. They are still known in a program. */
const TWICE = new Set(['pin-by', 'strip-set-in', 'strip-all-in']);
const BY_ID = new Map(KINDS.map((k) => [k.id, k]));

/** In Python a pin is an object, and so is the power of one. What can be said about it depends on what hangs there. */
function fits(id: string, { type, does = '', sort }: Thing): boolean {
  const isIn = /^(?:button|sense|echo)$/.test(does);
  if (type === 'Pin') return !does || (/^pin-(?:on|over|by)$/.test(id) ? !isIn : isIn || id === 'pin-state');
  // A light and a button have words that say the same and say it better.
  if (/^(?:LED|Button)$/.test(type ?? '') && /^part-(?:value|active)$/.test(id)) return false;
  if (type === 'PWM') return id !== 'power-long' && (sort !== 'switch' || does === 'gate') && (id !== 'power-set' || sort !== 'sound');
  return true;
}
/** What a micro:bit, or a program with RPi.GPIO, can do with the pin of a part. */
function edgesFor({ does = '' }: Thing, speech: Speech): string[] {
  const [isIn, isOut] = [/^(?:button|sense)$/.test(does), /^(?:light|gate|motor|drive|sound)$/.test(does)];
  if (speech === 'microbit') return isIn ? ['edge-read', 'edge-pull'] : does === 'analog' ? ['edge-measure'] : isOut ? ['edge-write', 'edge-write-by', 'edge-power'] : [];
  return isIn ? ['gpio-read', 'gpio-pull', 'gpio-when'] : isOut ? ['gpio-write', 'gpio-write-by', 'gpio-use'] : [];
}
/** What a sketch can do with the pin of a part without any library. */
function idsFor(does: string | undefined, { sort }: Thing, hasLibrary: boolean, pwm: boolean): string[] {
  if (does === 'trigger') return ['pin-mode'];
  if (does === 'echo') return ['pin-mode', 'pulse-in', 'pulse-in-most'];
  if (hasLibrary) return [];
  if (/^(?:button|sense)$/.test(does ?? '')) return ['pin-read', 'pin-mode', 'interrupt-on', 'interrupt-off'];
  if (does === 'analog') return ['analog-read', 'pin-mode'];
  if (sort === 'sound') return ['tone-for', 'tone', 'tone-stop', 'pin-write', 'pin-mode'];
  if (/^(?:light|gate|motor|drive|select|sound)$/.test(does ?? '')) return ['pin-write', 'pin-toggle', 'pin-write-value', ...(pwm ? ['analog-write'] : []), 'pin-mode'];
  return [];
}

/** A kind is pushed in by two spaces, whatever its lines had before. */
function level(code: string, step: string): string {
  return code.replace(/^[ \t]+/gm, (spaces) => {
    const deep = /^ *$/.test(step) ? Math.floor(spaces.length / step.length) : spaces.length;
    return '  '.repeat(deep) + spaces.slice(deep * step.length);
  });
}

/** An action that no other kind tells. */
function ownKind(act: Act, { key, say, code }: { key?: keyof typeof ACTS; say: Text; code: string }, read: Read, { lang, things, name, isLatch }: { lang: 'tr' | 'en'; things: readonly Thing[]; name: Text; isLatch: boolean }): Omit<Draft, 'part'> {
  const isValue = act.value !== undefined;
  let text = code;
  let tell: Tell | undefined;
  const blanks: Record<string, Blank> = {};
  // Numbers and words that a person may want to change.
  const ask = key && ((isLatch && LATCHED[key]) || ASKS[key]);
  const isOn = ask && / == ((?:GPIO\.)?(?:LOW|HIGH)|[01])\b/.exec(text)?.[1];
  const own = key && (isValue ? GIVES[key] && [GIVES[key]] : TELLS[key]);
  for (const t of own ?? []) {
    const found = t.at && new RegExp(t.at, 'd').exec(text);
    if (t.at && !found) continue;
    tell = t;
    const spots = Object.entries(found?.indices?.groups ?? {}).flatMap(([n, at]) => (at ? [{ n: n.replace(/\d+$/, ''), from: at[0], to: at[1] }] : []));
    for (const { n, from, to } of spots) blanks[n] ??= blankFor(text.slice(from, to));
    for (const { n, from, to } of spots.sort((a, b) => b.from - a.from)) text = `${text.slice(0, from)}$${n}${text.slice(to)}`;
    break;
  }
  if (isOn) text = text.replace(` == ${isOn}`, ' == $state');

  const used = things.filter((t) => wordIn(t.code).test(text));
  const alone = used.length === 1 ? used[0] : undefined;
  if (alone) text = text.replace(wordIn(alone.code), '$part');
  const sentence = ask?.say ?? tell?.say ?? { tr: `{}: ${plain(say.tr)}`, en: `{}: ${plain(say.en)}` };
  const choice: Choice | undefined = alone && { ...choiceFor(alone), say: key === 'forward' || key === 'backward' ? name : alone.say };

  // The place for the lines that a person adds. In Python something has to stand there.
  let starts: string | undefined;
  const mouth = read.python ? /^([^\n]*:)\n((?: {4}[^\n]*\n?)+)\$0$/.exec(text) : /^([^\n]*\{)\n  \$0\n\}$/.exec(text);
  if (mouth) {
    starts = mouth[2] && level(mouth[2].replace(/^ {4}/gm, ''), '    ');
    text = read.python ? `${mouth[1]}\n  ...` : `${mouth[1]} ... }`;
  } else text = text.replace(/\n[^\S\n]*\$0(?=\n)|\$0/g, '');
  if (read.python && !mouth) text = level(text, '    ');
  const ways: Way[] = [text];
  if (isOn && ask) {
    const other = isOn.replace(/LOW|HIGH|[01]/, (w) => ({ LOW: 'HIGH', HIGH: 'LOW', 0: '1', 1: '0' })[w]!);
    blanks['state'] = { is: 'choice', of: [{ code: isOn, say: ask.yes }, { code: other, say: ask.no }] };
    const [low, high] = /LOW/.test(isOn) ? [isOn, other] : /HIGH/.test(isOn) ? [other, isOn] : ['0', '1'];
    const test = / == \$state/;
    const call = /(?:digitalRead\(\$part\)|\$part\.(?:value|read_digital)\(\)|GPIO\.input\(\$part\))/;
    if (alone) ways.push({ code: text.replace(test, '').replace(call, read.python ? 'not $&' : '!$&'), with: { state: low! } }, ...(isValue ? [] : [{ code: text.replace(test, ''), with: { state: high! } }]));
  }
  // `if button.is_pressed:` asks without a number.
  const question = !isOn && ask && /\$part\.\w+/;
  if (question) {
    blanks['state'] = { is: 'choice', of: [{ code: 'True', say: ask.yes }, { code: 'False', say: ask.no }] };
    ways.splice(0, 1, { code: text, with: { state: 'True' } }, { code: text.replace(question, 'not $&'), with: { state: 'False' } });
  }
  // Lines that are the same for every port are no sign of this part.
  const isCommon = things.some((t) => t.code === 'Serial') || /\bSerial\b/.test(text);
  const gives = isValue ? (ask ? 'truth' : GIVEN[act.into?.[0] ?? '']) : undefined;
  return {
    kind: {
      id: '',
      group: 'parts',
      shape: isValue ? 'value' : mouth ? 'mouth' : 'line',
      say: telling(sentence, alone ? 'part' : name),
      ...(Object.keys(blanks).length && { blanks }),
      code: { [read.python ? 'python' : 'arduino']: ways.length > 1 ? ways : text },
      ...(gives && { gives }),
      ...(starts && { starts: { python: starts } }),
      ...((text.includes('\n') && !mouth) || isCommon ? { melts: true } : {}),
    },
    ...(choice && { blank: 'part', of: [choice] }),
    same: [text, sentence.en, lang].join('|'),
  };
}

// ---- Ready pieces

const TOPIC: Record<Block['topic'], Kind['group']> = { start: 'serial', light: 'pins', sound: 'pins', display: 'pins', sense: 'pins', move: 'pins', time: 'time', radio: 'net', store: 'store', power: 'time', logic: 'control' };

/** What the program is at this moment. A ready piece looks it up when somebody wants to see or use it, because names that are taken already give it other ones. */
interface Now {
  source: string;
}
interface Woven {
  code: string;
  /** It only works before everything else. */
  atStart: boolean;
  needs: Needs;
}
function woven(block: Block, source: string, place: Place, lang: 'tr' | 'en', uid: string | undefined): Woven | undefined {
  const ready = filledBlock(source, block, {}, place, lang, uid);
  if ('wrong' in ready) return undefined;
  const { pieces, way } = ready;
  const { puts } = weave(source, pieces, way(source));
  const where = pieces.loop?.trim() ? 'loop' : 'setup';
  const code = puts.find((p) => p.where === where)?.text.trim();
  if (!code) return undefined;
  return { code: level(code, stepOf(code, place.language === 'python')), atStart: where === 'setup', needs: Object.fromEntries(puts.flatMap((p) => (p.where === where ? [] : [[p.where, p.where === 'include' ? pieces.include! : p.text]]))) as Needs };
}

/** A ready piece of program as a kind: it comes in as one and is then the blocks that it is made of. */
function readyKind(block: Block, now: Now, place: Place, lang: 'tr' | 'en', uid?: string): Kind | undefined {
  const plainly = woven(block, '', place, lang, uid);
  if (!plainly || /\$/.test(plainly.code)) return undefined;
  let last: { source: string; is: Woven } | undefined;
  const here = (): Woven => (last?.source === now.source ? last : (last = { source: now.source, is: woven(block, now.source, place, lang, uid) ?? plainly })).is;
  const speech = place.language;
  return {
    id: `ready:${block.id}${uid ? `:${uid}` : ''}`,
    group: uid ? 'parts' : TOPIC[block.topic],
    shape: 'line',
    say: READY({ tr: plain(block.title.tr), en: plain(block.title.en) }, plainly.atStart),
    get code() {
      return { [speech]: here().code };
    },
    get needs() {
      return { [speech]: here().needs };
    },
    offer: 'more',
    melts: true,
  };
}

// ---- All of them

const NONE: readonly Kind[] = [];
interface Last {
  source: string;
  lang: 'tr' | 'en';
  blocks: readonly Block[];
  kinds: readonly Kind[];
  now: Now;
  ready: Map<string, Kind | undefined>;
}
const LAST = new WeakMap<Desk, Last>();
/** Kinds that say the same are the same, so that a tree that was read with them stays good while somebody writes. */
const KEPT = new Map<string, Kind>();

/** The blocks of the parts on the desk for this program: first those on the pins, then those that have no wire yet, then what the board has itself. `blocks`: ready pieces that come along. */
export function partTiles(source: string, place: Place, lang: 'tr' | 'en', blocks: readonly Block[] = []): readonly Kind[] {
  const desk = deskOf(place);
  if (!desk) return NONE;
  const last = LAST.get(desk);
  if (last?.source === source && last.lang === lang && last.blocks === blocks) return last.kinds;
  const read = readOf(source, place);
  // While a bracket is missing nobody knows the names, so those from before stay.
  if (!read) return last?.kinds ?? NONE;
  const isOther = last?.lang !== lang || last.blocks !== blocks;
  const now = isOther ? { source } : last.now;
  now.source = source;
  const ready = isOther ? new Map<string, Kind | undefined>() : last.ready;
  const ofBlock = (block: Block, uid?: string): Kind[] => {
    const key = `${block.id} ${uid ?? ''}`;
    if (!ready.has(key)) ready.set(key, readyKind(block, now, place, lang, uid));
    return ready.get(key) ? [ready.get(key)!] : [];
  };
  const kinds = !read.python && isApp(source) ? [] : made(read, lang, blocks, ofBlock);
  const isSame = last && last.kinds.length === kinds.length && kinds.every((k, i) => k === last.kinds[i]);
  const all = isSame ? last.kinds : kinds;
  LAST.set(desk, { source, lang, blocks, kinds: all, now, ready });
  return all;
}

function made(read: Read, lang: 'tr' | 'en', blocks: readonly Block[], ofBlock: (block: Block, uid?: string) => Kind[]): Kind[] {
  const { desk } = read;
  const wired = partsOn(desk);
  const loose = waiting(read, new Set(wired.flatMap((p) => [p.uid, ...p.on.map((x) => x.hang.placed.uid)])), lang);
  const parts: (Part & { wires?: unknown })[] = [...wired, ...loose, ...ownParts(desk)].slice(0, MOST_PARTS);
  const drafts = parts.map((part) => draftsOf(part, read, lang));
  // A part can be changed for another one that the program has made ready already.
  const swaps = new Map<string, { part: Part; of: Choice }[]>();
  for (const d of drafts.flat()) if (d.of && !Object.values(d.kind.needs ?? {}).some((n) => n.setup || n.top)) swaps.set(d.same, [...(swaps.get(d.same) ?? []), ...d.of.map((of) => ({ part: d.part, of }))]);
  const out: Kind[] = [];
  const own = (kind: Kind, part: Part & { wires?: unknown }): void => void OWNER.set(kind, { uid: part.uid, item: part.item.id, name: part.wires ? { tr: LOOSE(part.name.tr, 'tr'), en: LOOSE(part.name.en, 'en') } : part.name, ...(part.placed.props && { props: part.placed.props }) });
  const keep = (kind: Kind, part: Part & { wires?: unknown }): void => {
    const key = `${part.item.id} ${JSON.stringify(kind)}`;
    let same = KEPT.get(key);
    if (!same) {
      if (KEPT.size > 4000) KEPT.clear();
      KEPT.set(key, (same = kind));
      own(kind, part);
    }
    out.push(same);
  };
  for (const [i, part] of parts.entries()) {
    for (const { kind, blank, of, same } of drafts[i]!) {
      const id = `part:${part.uid}:${kind.id}`;
      const rest = (swaps.get(same) ?? []).filter((s) => s.part !== part).map((s): Choice => ({ code: s.of.code, say: s.of.say, other: true }));
      keep(blank ? { ...kind, id, blanks: { ...kind.blanks, [blank]: { is: 'choice', of: [...of!, ...rest] } } } : { ...kind, id }, part);
    }
    for (const b of readyFor(desk, part, blocks))
      for (const kind of ofBlock(b, part.uid)) {
        own(kind, part);
        out.push(kind);
      }
  }
  return [...out, ...freeBlocks(desk, blocks).flatMap((b) => ofBlock(b))];
}

/** `LED2_PIN` is one more `LED_PIN`. */
const stemOf = (name: string): string => name.replace(/\d*(_PIN)?$/, '$1');

/**
 * Parts that have no cable yet. Their blocks choose free pins for them. Once such a block is in the program, the pin is
 * used and nothing hangs on it, and it is still the pin of that part.
 */
function waiting(read: Read, there: ReadonlySet<string>, lang: 'tr' | 'en'): ReturnType<typeof looseParts> {
  const { desk, pins } = read;
  const loose = looseParts(desk, there, pins.used);
  const open = new Set([...pins.used].filter((n) => desk.spots.get(n)?.hangs.length === 0 && !desk.spots.get(n)!.light));
  const wordsFor = (n: number): string[] => [constantFor(read, n), ...pins.asks.filter((a) => a.pins.some((p) => p.pin === n)).map((a) => a.object)].flatMap((w) => (w ? [stemOf(w)] : []));
  return loose.map((part) => {
    if (!open.size) return part;
    const [own] = looseParts({ ...desk, parts: [part] }, there, new Set([...pins.used].filter((n) => !open.has(n))));
    const mine = own?.on.filter((x) => !/^(?:sda|scl|sck|mosi|miso)$/.test(x.hang.does[0]!)).map((x) => x.spot.n) ?? [];
    if (!mine.length || !mine.every((n) => open.has(n))) return part;
    // A lamp does not take the pin of a buzzer: the program has to call it as the part would call it.
    const made = new Set([...(kitFor(part, read, lang)?.top ?? '').matchAll(/^(?:const int )?(\w+) = /gm)].map((m) => stemOf(m[1]!)));
    if (!mine.every((n) => wordsFor(n).some((w) => made.has(w)))) return part;
    for (const n of mine) open.delete(n);
    return own!;
  });
}

const FREE = new WeakMap<Desk, { from: readonly Block[]; of: Block[] }>();
/** Ready pieces that need no part. */
function freeBlocks(desk: Desk, blocks: readonly Block[]): Block[] {
  let known = FREE.get(desk);
  if (known?.from !== blocks) FREE.set(desk, (known = { from: blocks, of: blocksFor(blocks.filter((b) => !b.parts), desk.place) }));
  return known.of;
}

/** The lines that a block needs elsewhere, written where they belong in this program. */
export function weaveFor(source: string, needs: Pieces, place: Place): Change[] {
  const read = readOf(source, place);
  const python = place.language === 'python';
  const board = python ? undefined : boardOf(place.item, place.language);
  // The WiFi of an UNO R4 is in WiFiS3.h and not in WiFi.h.
  return weave(source, board ? forChip(needs, board).pieces : needs, { python, pins: new Map(), names: python || !read ? {} : read.desk.board.names, isPin: (name) => soundsLikePin(name) || !!read?.pins.names.some((n) => n.name === name), own: [], first: false }).changes;
}
