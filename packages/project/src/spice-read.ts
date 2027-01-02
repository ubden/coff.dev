import type { Text } from '@coff/catalog';
import type { Mistake } from './own-json.ts';
import { bipolarModel, channelModel, channelTroubles, diodeModel, KELVIN, LISTS, MORE_THAN_0, NOT_BELOW_0, powerModel, type BipolarModel, type DiodeModel, type FieldModel, type Params } from './spice-devices.ts';
import { formulaOf, linesOf, rowsOf, SPICE_ROOM, SpiceError, spiceNumber, spotOf, table, wordsIn, type Formula, type Names, type Row, type Word } from './spice-text.ts';

// Files with .model and .subckt lines. What a file offers is listed first; then one of its models is read down to parts
// with two to four legs that the circuit can work out. What is not known is named at its line, and then nothing is worked out.

export type SpiceKind = 'diode' | 'npn' | 'pnp' | 'nmos' | 'pmos' | 'circuit';
export interface Offered {
  name: string;
  kind: SpiceKind;
  /** Its legs in the order of the file. */
  legs: string[];
  line: number;
}

/** Places in the list of nodes: first the legs, then those inside, and for each source one more for its current. */
type Node = number;
export type SpicePart =
  | { as: 'resistor'; at: readonly [Node, Node]; ohms: number }
  | { as: 'capacitor'; at: readonly [Node, Node]; farads: number }
  | { as: 'coil'; at: readonly [Node, Node]; henries: number; ohms: number }
  | { as: 'diode'; at: readonly [anode: Node, cathode: Node]; model: DiodeModel }
  | { as: 'bipolar'; at: readonly [collector: Node, base: Node, emitter: Node]; model: BipolarModel }
  | { as: 'field'; at: readonly [drain: Node, gate: Node, source: Node, bulk: Node]; model: FieldModel }
  /** Holds these volts between its ends. `current`: the node that stands for its current. */
  | { as: 'volts'; at: readonly [Node, Node]; current: Node; looks: readonly Node[]; volts: Formula }
  /** Lets this current pass from the first end to the second. */
  | { as: 'amps'; at: readonly [Node, Node]; looks: readonly Node[]; amps: Formula };

export interface Spice {
  name: string;
  kind: SpiceKind;
  legs: string[];
  /** How many nodes there are besides the legs. */
  inner: number;
  /** The node that the language calls 0. */
  ground?: Node;
  parts: SpicePart[];
}
export interface ReadSpice {
  /** Missing while something is wrong. */
  spice?: Spice;
  mistakes: Mistake[];
}

interface ModelRow {
  row: Row;
  name: string;
  type: string;
  words: Word[];
  base?: string;
}
interface Circuit {
  row: Row;
  name: string;
  legs: string[];
  usual: [name: string, value: Word][];
  rows: Row[];
  inside: Scope;
  last: number;
}
interface Scope {
  models: Map<string, ModelRow>;
  circuits: Map<string, Circuit>;
  values: Map<string, { word: Word; row: Row }>;
  funcs: Map<string, { args: string[]; body: string; row: Row }>;
  /** Lines that fetch another file. */
  others: Row[];
  above?: Scope;
}

const KINDS: Readonly<Record<string, SpiceKind>> = { d: 'diode', npn: 'npn', pnp: 'pnp', nmos: 'nmos', pmos: 'pmos', vdmos: 'nmos' };
const LEGS: Readonly<Record<Exclude<SpiceKind, 'circuit'>, string[]>> = { diode: ['A', 'K'], npn: ['C', 'B', 'E'], pnp: ['C', 'B', 'E'], nmos: ['D', 'G', 'S'], pmos: ['D', 'G', 'S'] };
/** Kinds of models that belong to a resistor, a capacitor or a coil. */
const PLAIN: Readonly<Record<string, string>> = { res: 'r', r: 'r', cap: 'c', c: 'c', ind: 'l', l: 'l' };

const scope = (above?: Scope): Scope => ({ models: new Map(), circuits: new Map(), values: new Map(), funcs: new Map(), others: [], ...(above && { above }) });
const word = (w: Word | undefined): string => (w?.kind === 'word' ? w.text : '');
const low = (w: Word | undefined): string => word(w).toLowerCase();

function modelRow(row: Row): ModelRow {
  const words = wordsIn(row);
  const [, name, type] = words;
  const base = /^ako:(.+)$/i.exec(word(type))?.[1];
  const at = base ? 3 : 2;
  const kind = low(words[at]);
  if (!word(name) || (!kind && !base)) throw new SpiceError(row, 0, row.text.length, '.model satırı şöyle yazılır: .model AD D(IS=1n RS=0.5)', 'A .model line is written like this: .model NAME D(IS=1n RS=0.5)');
  return { row, name: word(name), type: kind, words: words.slice(at + 1).filter((w) => w.kind !== '(' && w.kind !== ')'), ...(base && { base: base.toLowerCase() }) };
}

/** Pairs like `a=1 b={2*x}`, and the words that stand alone. */
function pairsOf(words: readonly Word[], row: Row): { pairs: [Word, Word][]; alone: Word[] } {
  const [pairs, alone]: [[Word, Word][], Word[]] = [[], []];
  for (let i = 0; i < words.length; i++) {
    const w = words[i]!;
    if (words[i + 1]?.kind !== '=') {
      if (w.kind === '=') throw new SpiceError(row, w.at, 1, 'Burada eşittir işaretinden önce bir ad eksik.', 'A name is missing before this equals sign.');
      alone.push(w);
      continue;
    }
    const v = words[i + 2];
    if (w.kind !== 'word' || !v || (v.kind !== 'word' && v.kind !== 'formula')) throw new SpiceError(row, w.at, w.text.length, `${w.text} için bir değer eksik.`, `The value of ${w.text} is missing.`);
    pairs.push([w, v]);
    i += 2;
  }
  return { pairs, alone };
}

/** Sorts the lines of a file. Mistakes in lines that nobody asked for do not matter here. */
function sorted(text: string): Scope {
  const top = scope();
  const open: Circuit[] = [];
  let here = top;
  for (const row of rowsOf(text)) {
    const first = /^\S+/.exec(row.text)![0].toLowerCase();
    if (first === '.subckt' || first === '.macro') {
      const words = wordsIn(row).slice(1);
      const from = words.findIndex((w, i) => /^(params?:?|optional:?)$/i.test(word(w)) || words[i + 1]?.kind === '=' || w.kind === '=');
      const names = (from < 0 ? words : words.slice(0, from)).map(word).filter((w) => w !== '');
      const rest = from < 0 ? [] : words.slice(from).filter((w) => !/^(params?:?|optional:?)$/i.test(word(w)) && word(w) !== ':');
      const circuit: Circuit = { row, name: names[0] ?? '', legs: names.slice(1), usual: pairsOf(rest, row).pairs.map(([n, v]) => [n.text.toLowerCase(), v]), rows: [], inside: scope(here), last: row.last };
      here.circuits.set(circuit.name.toLowerCase(), circuit);
      open.push(circuit);
      here = circuit.inside;
      if (open.length > SPICE_ROOM.deep) throw new SpiceError(row, 0, 7, 'Çok fazla .subckt iç içe.', 'Too many .subckt inside of each other.');
    } else if (first === '.ends' || first === '.eom') {
      const done = open.pop();
      if (done) done.last = row.last;
      here = open.at(-1)?.inside ?? top;
    } else if (first === '.model') {
      const model = modelRow(row);
      here.models.set(model.name.toLowerCase(), model);
    } else if (first === '.param' || first === '.params' || first === '.parameter') {
      for (const [name, value] of pairsOf(wordsIn(row).slice(1), row).pairs) here.values.set(name.text.toLowerCase(), { word: value, row });
    } else if (first === '.func' || first === '.function') {
      const m = /^\S+\s+([A-Za-z_]\w*)\s*\(([^()]*)\)\s*=?\s*(.+)$/.exec(row.text);
      if (!m) throw new SpiceError(row, 0, row.text.length, '.func satırı şöyle yazılır: .func iki(x) {2*x}', 'A .func line is written like this: .func twice(x) {2*x}');
      here.funcs.set(m[1]!.toLowerCase(), { args: m[2]!.split(',').map((a) => a.trim().toLowerCase()).filter(Boolean), body: m[3]!.trim().replace(/^([{'"])(.*)[}'"]$/, '$2'), row });
    } else if (/^\.(lib|inc|include)$/.test(first)) here.others.push(row);
    else open.at(-1)?.rows.push(row);
  }
  const left = open.at(-1);
  if (left) throw new SpiceError(left.row, 0, 7, `${left.name} için .ends satırı eksik.`, `The line .ends of ${left.name} is missing.`);
  return top;
}

const mistakeOf = (e: SpiceError): Mistake => ({ ...spotOf(e.row, e.at, e.length), text: e.words });
const NOWHERE = { line: 1, col: 1, length: 1 };
const SEALED: Mistake = { ...NOWHERE, text: { tr: 'Bu dosya şifrelenmiş. Yalnız üreticinin kendi programı onu açabilir. Üreticide şifresiz bir model ara.', en: 'This file is encrypted. Only the program that the maker wrote it for can open it. Look for a plain model of the maker.' } };
const sealed = (text: string): boolean => /\$CDNENCSTART|^[ \t]*\*[ \t]*(begin encryption|ltspice encrypted)/im.test(text);

/** The models in a file that can be a part, in the order of the file. */
export function spiceFile(text: string): { found: Offered[]; mistake?: Mistake } {
  if (sealed(text)) return { found: [], mistake: SEALED };
  try {
    const top = sorted(text);
    const found: Offered[] = [];
    for (const m of top.models.values()) {
      const type = typeOf(m, top)?.type ?? '';
      const kind = KINDS[type];
      if (kind) found.push({ name: m.name, kind: type === 'vdmos' ? channelOf(m, top) : kind, legs: LEGS[kind as 'diode'], line: m.row.from[0]!.line });
    }
    for (const c of top.circuits.values()) found.push({ name: c.name, kind: 'circuit', legs: c.legs, line: c.row.from[0]!.line });
    found.sort((a, b) => a.line - b.line);
    if (found.length) return { found: found.slice(0, SPICE_ROOM.found) };
    const other = [...top.models.values()][0];
    if (other) throw new SpiceError(other.row, 0, other.row.text.length, `${other.type.toUpperCase()} türündeki modeller desteklenmiyor. Desteklenenler: D, NPN, PNP, NMOS, PMOS, VDMOS ve .subckt.`, `Models of the type ${other.type.toUpperCase()} are not supported. Supported are D, NPN, PNP, NMOS, PMOS, VDMOS and .subckt.`);
    return { found: [], mistake: { ...NOWHERE, text: { tr: 'Burada .model ya da .subckt satırı yok. Üreticinin SPICE modelini olduğu gibi yapıştır.', en: 'There is no .model and no .subckt line here. Paste the SPICE model of the maker as it is.' } } };
  } catch (e) {
    if (!(e instanceof SpiceError)) throw e;
    return { found: [], mistake: mistakeOf(e) };
  }
}

function typeOf(m: ModelRow, here: Scope, deep = 0): ModelRow | undefined {
  if (!m.base) return m;
  const base = modelIn(here, m.base);
  return base && deep < 8 ? typeOf(base, here, deep + 1) : undefined;
}
const channelOf = (m: ModelRow, here: Scope): SpiceKind => ([m, ...(m.base ? [modelIn(here, m.base)] : [])].some((r) => r?.words.some((w) => low(w) === 'pchan')) ? 'pmos' : 'nmos');
const modelIn = (from: Scope | undefined, name: string): ModelRow | undefined => (from ? (from.models.get(name) ?? modelIn(from.above, name)) : undefined);

/** Only those lines of a file that one of its models needs, so that a project does not have to carry all the others. */
export function cutSpice(text: string, name: string): string {
  const top = sorted(text);
  const lines = linesOf(text);
  const taken = new Set<number>();
  const add = (row: Row, last = row.last) => {
    for (let l = row.from[0]!.line; l <= last; l++) taken.add(l);
  };
  const seen = new Set<string>();
  const mentioned = (words: readonly string[]) => {
    for (const w of words) {
      const key = w.toLowerCase();
      if (seen.has(key)) continue;
      const [model, circuit, value, func] = [top.models.get(key), top.circuits.get(key), top.values.get(key), top.funcs.get(key)];
      if (!model && !circuit && !value && !func) continue;
      seen.add(key);
      if (model) (add(model.row), mentioned(wordsOf(model.row.text)));
      if (circuit) (add(circuit.row, circuit.last), mentioned(lines.slice(circuit.row.from[0]!.line - 1, circuit.last).filter((l) => !/^\s*\*/.test(l)).flatMap(wordsOf)));
      if (value) (add(value.row), mentioned(wordsOf(value.row.text)));
      if (func) (add(func.row), mentioned(wordsOf(func.row.text)));
    }
  };
  mentioned([name]);
  return `${[...taken].sort((a, b) => a - b).map((l) => lines[l - 1]!.trimEnd()).join('\n')}\n`;
}
const wordsOf = (line: string): string[] => line.split(/[\s,(){}='"+*/:?<>&|!^-]+|(?<=^|\s)ako:/i).filter(Boolean);

const known = new Map<string, ReadSpice>();

/** Reads one model of a text. The same text gives the same answer without reading it again. */
export function readSpice(text: string, name: string, celsius = 27): ReadSpice {
  const key = `${name}\0${celsius}\0${text}`;
  let read = known.get(key);
  if (!read) {
    read = new Reader(celsius).read(text, name);
    if (known.size > 40) known.delete(known.keys().next().value!);
    known.set(key, read);
  }
  return read;
}

/** Where the lines of a circuit are being read: its nodes, and what its parameters are. */
interface Place {
  circuit: Circuit;
  nodes: Map<string, Node>;
  /** What was given to it where it is used. */
  given: Map<string, number>;
  worked: Map<string, number | 'busy'>;
  sources: Map<string, Node>;
  above?: Place;
}

class Reader {
  private readonly mistakes = new Map<string, Mistake>();
  private readonly parts: SpicePart[] = [];
  private readonly celsius: number;
  private nodes = 0;
  private ground: Node | undefined;
  private work = 0;
  private top: Scope = scope();

  constructor(celsius: number) {
    this.celsius = celsius;
  }

  read(text: string, name: string): ReadSpice {
    if (sealed(text)) return { mistakes: [SEALED] };
    let made: Omit<Spice, 'inner' | 'parts' | 'ground'> | undefined;
    try {
      this.top = sorted(text);
      const key = name.toLowerCase();
      const circuit = this.top.circuits.get(key);
      const model = this.top.models.get(key);
      if (circuit) made = this.circuit(circuit);
      else if (model) made = this.single(model);
      else this.say({ ...NOWHERE, text: { tr: `${name} adında bir model burada yok.`, en: `There is no model with the name ${name} here.` } });
    } catch (e) {
      if (!(e instanceof SpiceError)) throw e;
      this.say(mistakeOf(e));
    }
    const mistakes = [...this.mistakes.values()].sort((a, b) => a.line - b.line || a.col - b.col);
    if (!made || mistakes.some((m) => !m.note)) return { mistakes };
    return { spice: { ...made, inner: this.nodes - made.legs.length, parts: this.parts, ...(this.ground !== undefined && { ground: this.ground }) }, mistakes };
  }

  private say(m: Mistake): void {
    this.mistakes.set(`${m.line} ${m.col} ${m.text.en}`, m);
  }
  private bad(row: Row, at: Word | undefined, tr: string, en: string): void {
    this.say({ ...spotOf(row, at?.at ?? 0, at?.text.length ?? row.text.length), text: { tr, en } });
  }
  private hint(row: Row, at: Word | undefined, text: Text): void {
    this.say({ ...spotOf(row, at?.at ?? 0, at?.text.length ?? row.text.length), text, note: true });
  }

  private single(m: ModelRow): Omit<Spice, 'inner' | 'parts' | 'ground'> | undefined {
    const type = typeOf(m, this.top)?.type ?? '';
    const kind = type === 'vdmos' ? channelOf(m, this.top) : KINDS[type];
    if (!kind || kind === 'circuit') return void this.unknownType(m, type);
    this.nodes = LEGS[kind].length;
    const place: Place = { circuit: { row: m.row, name: m.name, legs: [], usual: [], rows: [], inside: this.top, last: 0 }, nodes: new Map(), given: new Map(), worked: new Map(), sources: new Map() };
    if (kind === 'diode') this.parts.push({ as: 'diode', at: [0, 1], model: diodeModel(this.params(m, 'diode', place), this.celsius) });
    else if (kind === 'npn' || kind === 'pnp') this.parts.push({ as: 'bipolar', at: [0, 1, 2], model: bipolarModel(this.params(m, 'bipolar', place), kind === 'pnp', this.celsius) });
    else this.field(m, type, place, [0, 1, 2, 2], {}, 1);
    return { name: m.name, kind, legs: LEGS[kind] };
  }
  private unknownType(m: ModelRow, type: string): void {
    this.bad(m.row, undefined, `${m.name}: ${type ? `${type.toUpperCase()} türündeki modeller desteklenmiyor.` : `${m.base} adındaki model bulunamadı.`}`, `${m.name}: ${type ? `models of the type ${type.toUpperCase()} are not supported.` : `the model ${m.base} was not found.`}`);
  }

  private field(m: ModelRow, type: string, place: Place, at: readonly [Node, Node, Node, Node], size: Record<string, number>, count: number): void {
    if (type === 'vdmos') {
      const params = this.params(m, 'power', place);
      this.parts.push({ as: 'field', at, model: powerModel(params, channelOf(m, this.top) === 'pmos', this.celsius, count) });
      return;
    }
    const params = this.params(m, 'channel', place);
    const troubles = channelTroubles(params, size);
    for (const t of troubles) this.bad(m.row, m.words.find((w) => low(w) === t.name), t.tr, t.en);
    if (!troubles.length) this.parts.push({ as: 'field', at, model: channelModel(params, type === 'pmos', size, this.celsius, count) });
  }

  /** The numbers of a .model line. Each one that is not known is named. */
  private params(m: ModelRow, list: keyof typeof LISTS, place: Place): Params {
    const { used, later, says, only = {} } = LISTS[list];
    const out: Record<string, number> = {};
    const base = m.base === undefined ? undefined : modelIn(place.circuit.inside, m.base);
    if (base) Object.assign(out, this.params(base, list, place));
    const { pairs, alone } = pairsOf(m.words, m.row);
    const slow: Word[] = [];
    for (const [name, value] of pairs) {
      const key = name.text.toLowerCase();
      if (says.includes(key)) continue;
      if (later.includes(key)) {
        slow.push(name);
        continue;
      }
      const v = this.number(value, m.row, place);
      if (Object.hasOwn(only, key)) {
        if (v !== only[key] && !Number.isNaN(only[key])) this.bad(m.row, name, `${name.text} desteklenmiyor. Bu model onsuz başka bir şey söylerdi, bu yüzden hesaplanmıyor.`, `${name.text} is not supported. Without it the model would say something else, so it is not worked out.`);
      } else if (key === 'level' && list !== 'channel' && v !== 1) this.bad(m.row, name, `LEVEL=${v} desteklenmiyor. Bu tür modellerde yalnız 1 hesaplanır.`, `LEVEL=${v} is not supported. Only 1 is worked out for models of this kind.`);
      else if (MORE_THAN_0.has(key) && !(v > 0)) this.bad(m.row, name, `${name.text} sıfırdan büyük olmalı.`, `${name.text} has to be more than zero.`);
      else if (NOT_BELOW_0.has(key) && !(v >= 0)) this.bad(m.row, name, `${name.text} sıfırdan küçük olamaz.`, `${name.text} cannot be below zero.`);
      else if (['tnom', 'tref', 't_measured'].includes(key) && !(v > -KELVIN)) this.bad(m.row, name, `${name.text}=${v} kadar soğuk bir şey yoktur.`, `Nothing is as cold as ${name.text}=${v}.`);
      else if (used.includes(key)) out[key] = v;
      else this.bad(m.row, name, `${name.text} burada bilinmiyor. Ne yaptığı bilinmeden model hesaplanmaz. Önemli değilse satırdan sil.`, `${name.text} is not known here. The model is not worked out without knowing what it does. Take it out of the line if it does not matter.`);
    }
    for (const w of alone) if (!/^(nchan|pchan|dev|lot|\d+(\.\d+)?%|,)$/i.test(w.text) && !(w.kind === 'word' && spiceNumber(w.text) !== undefined && /^(dev|lot)/i.test(m.row.text.slice(0, w.at).trimEnd().split(/\s+/).at(-1)!))) this.bad(m.row, w, `"${w.text}" burada bilinmiyor.`, `"${w.text}" is not known here.`);
    if (slow.length) this.hint(m.row, slow[0], { tr: `Hesaba katılmayan: ${slow.map((w) => w.text).join(', ')}. Bunlar parçanın ne kadar hızlı olduğunu ya da gürültüsünü söyler. Burada parça hemen yanıt verir.`, en: `Not counted: ${slow.map((w) => w.text).join(', ')}. They tell how fast the part is, or how much it hisses. Here the part answers at once.` });
    if (out['bv'] && out['ibv'] === undefined && list !== 'bipolar') this.hint(m.row, pairs.find(([n]) => n.text.toLowerCase() === 'bv')?.[0], { tr: 'IBV verilmemiş. Delinme akımı 1e-10 A sayılır; bazı programlar 1 mA sayar.', en: 'IBV is missing. The current at the breakdown counts as 1e-10 A; some programs take 1 mA.' });
    return out;
  }

  /** The number that a word or a formula stands for. */
  private number(value: Word, row: Row, place: Place, nested = 0): number {
    const plain = value.kind === 'word' ? spiceNumber(value.text) : undefined;
    if (plain !== undefined) return plain;
    const v = formulaOf(value.text, this.names(place), row, value.at, nested).f([]);
    if (!Number.isFinite(v)) throw new SpiceError(row, value.at, value.text.length, 'Bu formülden bir sayı çıkmıyor.', 'This formula does not give a number.');
    return v;
  }

  private names(place: Place, looks?: Node[]): Names {
    const look = (n: Node): number => (looks!.includes(n) ? looks!.indexOf(n) : looks!.push(n) - 1);
    return {
      value: (name, nested) => this.value(name, place, nested),
      func: (name) => funcIn(place.circuit.inside, name),
      ...(looks && {
        volts: (a, b) => [look(this.node(a, place)), b === undefined ? undefined : look(this.node(b, place))] as const,
        amps: (source) => {
          const at = place.sources.get(source);
          return at === undefined ? undefined : look(at);
        },
      }),
      work: () => ++this.work < SPICE_ROOM.work,
    };
  }

  /** A parameter: what was given where the circuit is used, otherwise what its own lines say, otherwise what stands outside. */
  private value(name: string, place: Place, nested: number): number | undefined {
    if (name === 'temp' || name === 'temper') return this.celsius;
    if (name === 'vt') return (1.380649e-23 * (this.celsius + 273.15)) / 1.602176634e-19;
    if (name === 'pi') return Math.PI;
    if (name === 'e') return Math.E;
    const given = place.given.get(name);
    if (given !== undefined) return given;
    const done = place.worked.get(name);
    if (typeof done === 'number') return done;
    const usual = place.circuit.usual.find(([n]) => n === name);
    const own = usual ? { word: usual[1], row: place.circuit.row } : valueIn(place.circuit.inside, name);
    if (!own) return undefined;
    if (done === 'busy') throw new SpiceError(own.row, own.word.at, own.word.text.length, `${name} kendi kendine bağlı.`, `${name} depends on itself.`);
    place.worked.set(name, 'busy');
    try {
      const v = this.number(own.word, own.row, place, nested);
      place.worked.set(name, v);
      return v;
    } finally {
      // After a mistake the next line that uses it shall hear of the same one.
      if (place.worked.get(name) === 'busy') place.worked.delete(name);
    }
  }

  private node(name: string, place: Place): Node {
    const key = name.toLowerCase();
    const old = place.nodes.get(key);
    if (old !== undefined) return old;
    if (key === '0' || key === 'gnd') return (this.ground ??= this.nodes++);
    const made = this.nodes++;
    place.nodes.set(key, made);
    return made;
  }

  private circuit(c: Circuit): Omit<Spice, 'inner' | 'parts' | 'ground'> | undefined {
    if (!c.legs.length || c.legs.length > SPICE_ROOM.legs || new Set(c.legs.map((l) => l.toLowerCase())).size < c.legs.length) return void this.bad(c.row, undefined, `${c.name}: bacakların her biri bir kez yazılmalı, en çok ${SPICE_ROOM.legs} tane olabilir.`, `${c.name}: each leg has to be named once, and there can be ${SPICE_ROOM.legs} at most.`);
    this.nodes = c.legs.length;
    this.fill({ circuit: c, nodes: new Map(c.legs.map((l, i) => [l.toLowerCase(), i])), given: new Map(), worked: new Map(), sources: new Map() }, 0);
    return { name: c.name, kind: 'circuit', legs: c.legs };
  }

  private fill(place: Place, deep: number): void {
    const { rows } = place.circuit;
    // The current through a source can be read in a line before the one that names it.
    for (const row of rows) {
      const name = /^\S+/.exec(row.text)![0].toLowerCase();
      if (/^[veh]/.test(name) || (name[0] === 'b' && /(^|\s)v\s*=/i.test(row.text))) place.sources.set(name, this.nodes++);
    }
    for (const row of rows) {
      // One mistake in each line is enough, but all the lines with one are named.
      if (this.mistakes.size > 60 || this.work >= SPICE_ROOM.work) return;
      try {
        if (this.parts.length > SPICE_ROOM.devices || this.nodes > SPICE_ROOM.nodes) throw new SpiceError(row, 0, 1, `Bu model çok büyük. En çok ${SPICE_ROOM.devices} parçası olabilir.`, `This model is too large. It can have ${SPICE_ROOM.devices} parts at most.`);
        this.line(row, place, deep);
      } catch (e) {
        if (!(e instanceof SpiceError)) throw e;
        this.say(mistakeOf(e));
      }
    }
  }

  private line(row: Row, place: Place, deep: number): void {
    const words = wordsIn(row);
    const name = low(words[0]);
    const needs = (tr: string, en: string): never => {
      throw new SpiceError(row, 0, row.text.length, tr, en);
    };
    const nodes = (count: number): Node[] => {
      const all = words.filter((w) => w.kind === 'word' || w.kind === 'formula').slice(1, count + 1);
      if (all.length < count || all.some((w) => w.kind !== 'word')) needs('Bu satırda bir bacak eksik.', 'A leg is missing in this line.');
      return all.map((w) => this.node(w.text, place));
    };
    /** What stands behind the legs. */
    const after = (count: number) => pairsOf(words.slice(count + 1), row);
    const num = (w: Word) => this.number(w, row, place);
    const only = (pairs: readonly [Word, Word][], names: readonly string[]): Map<string, number> => {
      const out = new Map<string, number>();
      for (const [n, v] of pairs) {
        if (names.includes(n.text.toLowerCase())) out.set(n.text.toLowerCase(), num(v));
        else this.bad(row, n, `${n.text} burada desteklenmiyor.`, `${n.text} is not supported here.`);
      }
      return out;
    };
    const two = (): [Node, Node] => nodes(2) as [Node, Node];

    if (name.startsWith('.')) return void this.bad(row, words[0], `${name} satırı bir modelin içinde desteklenmiyor.`, `The line ${name} is not supported inside of a model.`);
    switch (name[0]) {
      case 'r':
      case 'c':
      case 'l': {
        const at = two();
        const { pairs, alone } = after(2);
        const own = pairs.find(([n]) => n.text.toLowerCase() === name[0]);
        const extra = only(pairs.filter((p) => p !== own), name[0] === 'l' ? ['rser', 'tc1', 'tc2'] : ['tc1', 'tc2', 'tc']);
        const model = alone.map((w) => (w.kind === 'word' && spiceNumber(w.text) === undefined ? modelIn(place.circuit.inside, w.text.toLowerCase()) : undefined)).find((m) => m);
        const value = own?.[1] ?? alone.find((w) => !model || low(w) !== model.name.toLowerCase());
        let factor = 1;
        if (model) {
          if (PLAIN[model.type] !== name[0]) return this.unknownType(model, model.type);
          for (const [n, v] of pairsOf(model.words, model.row).pairs) {
            const key = n.text.toLowerCase();
            if (key === name[0]) factor *= this.number(v, model.row, place);
            else if (key === 'tc1' || key === 'tc2') extra.set(key, this.number(v, model.row, place));
            else if (!/^(tnom|t_measured)$/.test(key)) this.bad(model.row, n, `${n.text} burada desteklenmiyor.`, `${n.text} is not supported here.`);
          }
        }
        if (!value && !model) needs('Bu satırda değer eksik.', 'The value is missing in this line.');
        for (const w of alone) if (w !== value && !(model && low(w) === model.name.toLowerCase())) this.bad(row, w, `"${w.text}" burada anlaşılmıyor.`, `"${w.text}" cannot be understood here.`);
        const warm = this.celsius - 27;
        factor *= 1 + (extra.get('tc1') ?? extra.get('tc') ?? 0) * warm + (extra.get('tc2') ?? 0) * warm ** 2;
        if (name[0] === 'r') {
          // A resistance that depends on a voltage is a current that does.
          const looks: Node[] = [];
          const ohms = value ? (value.kind === 'word' && spiceNumber(value.text) !== undefined ? { f: () => num(value), fixed: true, cost: 1 } : formulaOf(value.text, this.names(place, looks), row, value.at)) : { f: () => 1, fixed: true, cost: 1 };
          if (ohms.fixed) return void this.parts.push({ as: 'resistor', at, ohms: factor * ohms.f([]) });
          const from = looks.length;
          return void this.parts.push({ as: 'amps', at, looks: [...looks, ...at], amps: (v) => (v[from]! - v[from + 1]!) / Math.max(1e-6, factor * ohms.f(v)) });
        }
        const size = factor * (value ? num(value) : 1);
        if (!(size >= 0)) needs('Bu değer sıfırdan küçük olamaz.', 'This value cannot be below zero.');
        if (name[0] === 'c') return void (size > 0 && this.parts.push({ as: 'capacitor', at, farads: size }));
        return void this.parts.push(size > 0 ? { as: 'coil', at, henries: size, ohms: extra.get('rser') ?? 1e-3 } : { as: 'resistor', at, ohms: 1e-3 });
      }
      case 'd':
      case 'q':
      case 'm': {
        const few = name[0] === 'd' ? 2 : 3;
        const plain = words.slice(1).filter((w) => w.kind === 'word');
        // A fourth leg, the substrate or the bulk, can be left out.
        const at = [few, few + 1].find((i) => plain[i] && modelIn(place.circuit.inside, low(plain[i])) && !(name[0] === 'd' && i > 2));
        if (at === undefined) return void this.missing(row, plain.slice(few).find((w) => spiceNumber(w.text) === undefined) ?? plain.at(-1), place);
        const model = modelIn(place.circuit.inside, low(plain[at]))!;
        const type = typeOf(model, place.circuit.inside)?.type ?? '';
        const legs = plain.slice(0, at).map((w) => this.node(w.text, place));
        const { pairs, alone } = pairsOf(words.slice(words.indexOf(plain[at]!) + 1), row);
        const sizes = only(pairs, name[0] === 'm' ? ['l', 'w', 'ad', 'as', 'pd', 'ps', 'nrd', 'nrs', 'm'] : ['area', 'm']);
        const areas = alone.filter((w) => !/^off$/i.test(w.text) && w.kind !== '(' && w.kind !== ')');
        const area = (areas[0] ? num(areas[0]) : 1) * (sizes.get('area') ?? 1) * (sizes.get('m') ?? 1);
        if (!(area > 0)) needs('Alan sıfırdan büyük olmalı.', 'The area has to be more than zero.');
        if (name[0] === 'd' && type === 'd') return void this.parts.push({ as: 'diode', at: legs as [Node, Node], model: diodeModel(this.params(model, 'diode', place), this.celsius, area) });
        if (name[0] === 'q' && (type === 'npn' || type === 'pnp')) return void this.parts.push({ as: 'bipolar', at: legs.slice(0, 3) as [Node, Node, Node], model: bipolarModel(this.params(model, 'bipolar', place), type === 'pnp', this.celsius, area) });
        if (name[0] === 'm' && ['nmos', 'pmos', 'vdmos'].includes(type)) return this.field(model, type, place, [legs[0]!, legs[1]!, legs[2]!, legs[3] ?? legs[2]!], Object.fromEntries(sizes), sizes.get('m') ?? 1);
        return this.unknownType(model, type);
      }
      case 'v':
      case 'i': {
        const at = two();
        const rest = words.slice(3).filter((w) => w.kind === 'word' || w.kind === 'formula');
        const moving = rest.find((w) => /^(pulse|sin|sine|exp|pwl|sffm|pat|wavefile|am|noise|trnoise|trrandom)$/i.test(w.text));
        if (moving) return void this.bad(row, moving, `${moving.text.toUpperCase()} desteklenmiyor: kendi kendine değişen kaynaklar bir modelin içinde olamaz.`, `${moving.text.toUpperCase()} is not supported: a model cannot have sources inside that change by themselves.`);
        const dc = rest.findIndex((w) => /^dc$/i.test(w.text));
        const ac = rest.findIndex((w) => /^ac$/i.test(w.text));
        const own = rest[dc >= 0 ? dc + 1 : 0];
        const v = own && !(ac >= 0 && rest.indexOf(own) >= ac) ? num(own) : 0;
        const odd = words.find((w, i) => i > 2 && w.kind === '=');
        if (odd) return void this.bad(row, odd, 'Bu kaynakta ek ayarlar desteklenmiyor.', 'More settings of this source are not supported.');
        return this.source(name, at, [], () => v, place);
      }
      case 'e':
      case 'g':
      case 'f':
      case 'h':
        return this.controlled(row, words, name, two(), place);
      case 'b': {
        const at = two();
        const m = /(^|\s)([vi])\s*=\s*/i.exec(row.text.slice(words[2]!.at + words[2]!.text.length));
        if (!m) return needs('Bu satır şöyle yazılır: B1 a b V={2*V(c,d)} ya da B1 a b I={V(c,d)/100}', 'This line is written like this: B1 a b V={2*V(c,d)} or B1 a b I={V(c,d)/100}');
        const from = words[2]!.at + words[2]!.text.length + m.index + m[0].length;
        const looks: Node[] = [];
        const { f } = formulaOf(row.text.slice(from), this.names(place, looks), row, from);
        return this.source(m[2]!.toLowerCase() === 'v' ? name : undefined, at, looks, f, place);
      }
      case 'x': {
        const params = words.findIndex((w, i) => i > 0 && (/^params?:?$/i.test(word(w)) || words[i + 1]?.kind === '='));
        const all = (params < 0 ? words : words.slice(0, params)).filter((w) => w.kind === 'word').slice(1);
        const used = all.at(-1);
        const circuit = used && circuitIn(place.circuit.inside, low(used));
        if (!circuit) return void this.missing(row, used, place);
        if (deep >= SPICE_ROOM.deep) return needs(`${circuit.name} kendi kendini içeriyor.`, `${circuit.name} has itself inside.`);
        if (circuit.legs.length !== all.length - 1) return needs(`${circuit.name} için ${circuit.legs.length} bacak gerekir, burada ${all.length - 1} tane var.`, `${circuit.name} needs ${circuit.legs.length} legs, there are ${all.length - 1} here.`);
        const legs = new Map(circuit.legs.map((l, i) => [l.toLowerCase(), this.node(all[i]!.text, place)]));
        const { pairs } = pairsOf(params < 0 ? [] : words.slice(params).filter((w) => !/^(params?:?|:)$/i.test(word(w))), row);
        const given = new Map(pairs.map(([n, v]) => [n.text.toLowerCase(), num(v)] as const));
        for (const [n] of pairs) {
          const key = n.text.toLowerCase();
          if (circuit.usual.some(([u]) => u === key) || circuit.rows.some((r) => wordsOf(r.text.toLowerCase()).includes(key)) || circuit.inside.values.has(key)) continue;
          // Everywhere else M= means so many of them side by side.
          if (key === 'm' && given.get(key) !== 1) this.bad(row, n, `${n.text} burada desteklenmiyor. Yan yana duran her devre için ayrı bir X satırı yaz.`, `${n.text} is not supported here. Write an X line of its own for each circuit that stands beside the others.`);
          else if (key !== 'm') this.hint(row, n, { tr: `${circuit.name} içinde ${n.text} diye bir değer yok. Bu yüzden bir şey değiştirmez.`, en: `${circuit.name} has no value with the name ${n.text}. So it changes nothing.` });
        }
        return this.fill({ circuit, nodes: legs, given, worked: new Map(), sources: new Map(), above: place }, deep + 1);
      }
      default: {
        const what: Record<string, Text> = {
          s: { tr: 'Gerilimle açılan anahtar (S)', en: 'A switch that a voltage closes (S)' },
          w: { tr: 'Akımla açılan anahtar (W)', en: 'A switch that a current closes (W)' },
          j: { tr: 'JFET (J)', en: 'A JFET (J)' },
          k: { tr: 'Birbirine bağlı bobinler (K)', en: 'Coils that act on each other (K)' },
          t: { tr: 'İletim hattı (T)', en: 'A transmission line (T)' },
          o: { tr: 'Kayıplı hat (O)', en: 'A line with losses (O)' },
          z: { tr: 'MESFET ya da IGBT (Z)', en: 'A MESFET or IGBT (Z)' },
          a: { tr: 'Özel işlev parçası (A)', en: 'A special function (A)' },
          u: { tr: 'Dijital parça (U)', en: 'A digital part (U)' },
        };
        const t = what[name[0] ?? ''] ?? { tr: `"${words[0]?.text}" ile başlayan satır`, en: `A line that begins with "${words[0]?.text}"` };
        return void this.bad(row, undefined, `${t.tr} desteklenmiyor. Desteklenenler: R, C, L, D, Q, M, V, I, E, F, G, H, B ve X.`, `${t.en} is not supported. Supported are R, C, L, D, Q, M, V, I, E, F, G, H, B and X.`);
      }
    }
  }

  /** A model or a circuit that the file does not have. */
  private missing(row: Row, name: Word | undefined, place: Place): void {
    if (!name) return this.bad(row, undefined, 'Bu satırda modelin adı eksik.', 'The name of the model is missing in this line.');
    const other = othersIn(place.circuit.inside);
    this.bad(row, name, `${name.text} bu metinde yok.${other ? ` Model başka bir dosyadan geliyor: ${other.text}. O dosyayı da buraya ekle.` : ' Onun .model ya da .subckt satırlarını da ekle.'}`, `${name.text} is not in this text.${other ? ` It comes from another file: ${other.text}. Add that file here too.` : ' Add its .model or .subckt lines as well.'}`);
  }

  private source(name: string | undefined, at: readonly [Node, Node], looks: readonly Node[], f: Formula, place: Place): void {
    if (name !== undefined && name[0] !== 'i') this.parts.push({ as: 'volts', at, current: place.sources.get(name)!, looks, volts: f });
    else this.parts.push({ as: 'amps', at, looks, amps: f });
  }

  /** E and G look at a voltage, F and H at a current. What they do with it is a factor, a polynomial, a table or a formula. */
  private controlled(row: Row, words: readonly Word[], name: string, at: readonly [Node, Node], place: Place): void {
    const volts = name[0] === 'e' || name[0] === 'h';
    const byVolts = name[0] === 'e' || name[0] === 'g';
    const rest = words.slice(3);
    const give = (looks: readonly Node[], f: Formula) => this.source(volts ? name : undefined, at, looks, f, place);
    const first = low(rest[0]);
    if (/^(laplace|freq|chebyshev|foster|and|nand|or|nor|pwl|vcr|delay)$/.test(first)) return this.bad(row, rest[0], `${rest[0]!.text.toUpperCase()} desteklenmiyor.`, `${rest[0]!.text.toUpperCase()} is not supported.`);
    if (/^(value|vol|cur)$/.test(first)) {
      const own = rest.find((w) => w.kind === 'formula');
      if (!own) return this.bad(row, rest[0], 'Formül süslü parantez içinde olmalı: VALUE={…}', 'The formula has to stand in curly brackets: VALUE={…}');
      const looks: Node[] = [];
      return give(looks, formulaOf(own.text, this.names(place, looks), row, own.at).f);
    }
    if (first === 'table') {
      const own = rest.find((w) => w.kind === 'formula');
      const points = own ? rest.slice(rest.indexOf(own) + 1).filter((w) => w.kind === 'word' || w.kind === 'formula').map((w) => this.number(w, row, place)) : [];
      if (!own || points.length < 2 || points.length % 2) return this.bad(row, rest[0], 'Tablo şöyle yazılır: TABLE {V(a,b)} = (0,0) (1,5)', 'A table is written like this: TABLE {V(a,b)} = (0,0) (1,5)');
      const looks: Node[] = [];
      const x = formulaOf(own.text, this.names(place, looks), row, own.at).f;
      return give(looks, (v) => table(x(v), points));
    }
    const look = (looks: Node[], list: readonly Word[]): ((v: readonly number[]) => number) => {
      const put = (n: Node) => looks.push(n) - 1;
      if (byVolts) {
        const [a, b] = list.map((w) => put(this.node(w.text, place)));
        return (v) => v[a!]! - v[b!]!;
      }
      const from = place.sources.get(list[0]!.text.toLowerCase());
      if (from === undefined) throw new SpiceError(row, list[0]!.at, list[0]!.text.length, `${list[0]!.text} adında bir gerilim kaynağı yok.`, `There is no voltage source with the name ${list[0]!.text}.`);
      const a = put(from);
      return (v) => v[a]!;
    };
    const each = byVolts ? 2 : 1;
    const plain = rest.filter((w) => w.kind === 'word' || w.kind === 'formula');
    const odd = rest.find((w) => w.kind === '=');
    if (odd) return this.bad(row, odd, 'Bu kaynakta ek ayarlar desteklenmiyor.', 'More settings of this source are not supported.');
    if (first === 'poly') {
      const count = Number(plain[1]?.text);
      const [controls, factors] = [plain.slice(2, 2 + count * each), plain.slice(2 + count * each).map((w) => this.number(w, row, place))];
      if (!(count >= 1 && count <= 20) || controls.length < count * each || !factors.length) return this.bad(row, rest[0], 'POLY satırı eksik: önce baktığı yerler, sonra katsayılar gelir.', 'The POLY line is not complete: first the places it looks at, then the factors.');
      const looks: Node[] = [];
      const inputs = Array.from({ length: count }, (_, i) => look(looks, controls.slice(i * each, (i + 1) * each)));
      // With a single factor it is that of the first power, as the language has it.
      const all = count === 1 && factors.length === 1 ? [0, factors[0]!] : factors;
      if (count > 1 && all.length > 1 + count + (count * (count + 1)) / 2) return this.bad(row, rest[0], 'POLY en çok ikinci dereceye kadar desteklenir.', 'POLY is supported up to the second power.');
      return give(looks, (v) => {
        const x = inputs.map((f) => f(v));
        if (count === 1) return all.reduceRight((sum, k) => sum * x[0]! + k, 0);
        let sum = all[0]!;
        let k = 1;
        for (const a of x) sum += (all[k++] ?? 0) * a;
        for (let i = 0; i < count && k < all.length; i++) for (let j = i; j < count; j++) sum += (all[k++] ?? 0) * x[i]! * x[j]!;
        return sum;
      });
    }
    if (plain.length !== each + 1) return this.bad(row, undefined, byVolts ? 'Bu satır şöyle yazılır: E1 a b c d 10' : 'Bu satır şöyle yazılır: F1 a b V1 10', byVolts ? 'This line is written like this: E1 a b c d 10' : 'This line is written like this: F1 a b V1 10');
    const looks: Node[] = [];
    const input = look(looks, plain.slice(0, each));
    const gain = this.number(plain[each]!, row, place);
    give(looks, (v) => gain * input(v));
  }
}

const circuitIn = (from: Scope | undefined, name: string): Circuit | undefined => (from ? (from.circuits.get(name) ?? circuitIn(from.above, name)) : undefined);
const valueIn = (from: Scope | undefined, name: string): { word: Word; row: Row } | undefined => (from ? (from.values.get(name) ?? valueIn(from.above, name)) : undefined);
const funcIn = (from: Scope | undefined, name: string): { args: string[]; body: string } | undefined => (from ? (from.funcs.get(name) ?? funcIn(from.above, name)) : undefined);
const othersIn = (from: Scope | undefined): Row | undefined => (from ? (from.others[0] ?? othersIn(from.above)) : undefined);
