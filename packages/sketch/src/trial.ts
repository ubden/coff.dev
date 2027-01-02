import { limitOf, type Item } from '@coff/catalog';
import { Batteries, Bench, Called, giveUps, hasProgram, isFlat, isPulse, lasts, ledsOf, legsOf, lessonProject, litFrom, overloadText, pinKey, readLight, readSpice, Supply, waveOf, type Bluetooth, type Check, type End, type Hands, type Items, type Lesson, type Picture, type Range, type Solved, type Visit, type Wave } from '@coff/project';
import type { Char } from './ble.ts';
import { bytesOf, Handset, numberOf, textOf } from './ble-phone.ts';
import { Hd44780 } from './devices/text.ts';
import type { Program } from './engine.ts';
import { fromBytes, toBytes } from './lex.ts';
import { FastLines } from './fast-lines.ts';
import { lampsOn } from './lamps.ts';
import type { Exchange } from './net-ask.ts';
import { Watch } from './net-watch.ts';
import { withChips } from './own/item.ts';
import { readOff } from './read-off.ts';
import { build, Rig } from './rig.ts';
import { asText, mixed, reads, sameRows, shownOn } from './shown.ts';
import { Tap } from './tap.ts';

/** The mean of this many seconds is what somebody sees and what a meter shows. */
const BLINK_OF_AN_EYE = 0.02;
/** Seconds a phone needs to join a network, and those between two looks at a page that comes in. */
const JOINING = 0.5;
const COMES_IN = 0.01;
/** Seconds in which a device has to show up on the phone, and an answer has to come. */
const SHOWS_UP = 5;
/** Seconds between two looks at what the program prints. */
const LISTENS = 0.01;
/** The time in the world when the power comes, so that a check finds the same every day. */
const STARTS = Date.UTC(2027, 2, 14, 9, 30) / 1000;

const list = <T>(v: T | T[] | undefined): T[] => (v === undefined ? [] : Array.isArray(v) ? v : [v]);

export interface TrialOptions {
  /** Milliseconds of real time after which it gives up. */
  patience?: number;
  /** What hands do before the power comes, by the uid of the part. */
  hands?: Readonly<Record<string, Hands>> | undefined;
  /** The time in the world when the power comes, "2026-10-25T06:59:50Z". The programs are built at that moment. */
  clock?: string | undefined;
  /** Pins that somebody measures. Without a wire on them they would take no part in the circuit. */
  measured?: readonly End[];
}

/** Notes that only say how things are done here, by their name. The program is right. */
export const FACTS: ReadonlySet<string> = new Set(['time from', 'mqtt here', 'chip celsius', 'ota', 'espi setup', 'flash size', 'pigpio', 'pil font', 'usb mode', 'usb driver']);

/** The circuit of a lesson at work, with a pair of hands and eyes. */
export class Trial {
  readonly rig: Rig;
  /** What went wrong, a sentence for each. */
  readonly problems: string[] = [];
  /** What a person should know although nothing went wrong: where the time comes from, for example. */
  readonly facts: string[] = [];
  /** It took too long and was stopped. */
  late = false;
  private readonly called: Called;
  private readonly lang: 'tr' | 'en';
  private readonly until: number;
  private readonly lesson: Pick<Lesson, 'project' | 'code' | 'files' | 'language'>;
  private readonly items: Items;
  private hands = new Map<string, Hands>();
  private supply: Supply;
  private readonly touched: ReadonlySet<string>;
  private readonly batteries: Batteries;
  /** The programs of the boards, and those whose board has power. */
  private readonly programs = new Map<string, Program>();
  private readonly awake = new Set<string>();
  /** Words of notes that are no mistake now, and those of them that came. */
  private expected: string[] = [];
  private readonly came = new Set<string>();
  private pictures = new Map<string, string>();
  private readonly told = new Set<string>();
  private begun = false;
  /** Seconds since 1970 when the power comes. */
  private starts = STARTS;
  /** What was printed and no check has looked at. */
  private heard = '';
  /** The last packet that a check has looked at. */
  private packet = 0;

  constructor(lesson: Pick<Lesson, 'project' | 'code' | 'files' | 'language' | 'chips' | 'others' | 'check'>, items: Items, lang: 'tr' | 'en' = 'en', { patience = Infinity, hands = {}, clock, measured = [] }: TrialOptions = {}) {
    this.touched = new Set(measured.map((end) => pinKey(...end)));
    this.lesson = lesson;
    this.hands = new Map(Object.entries(hands));
    if (clock !== undefined) this.starts = Date.parse(clock) / 1000;
    this.lang = lang;
    this.until = performance.now() + patience;
    const project = lessonProject(lesson, lang);
    this.items = items = withChips(items, project);
    this.called = new Called(project, items, lang);
    const t = this.say;
    this.supply = new Supply(project, items, undefined, this.hands);
    this.batteries = new Batteries(project, items);
    const bench = new Bench(project, items, this.hands, undefined, { fed: this.supply.fed, touched: this.touched });
    this.rig = new Rig(bench, undefined, () => this.starts + (this.rig?.bench ?? bench).time);
    if (lesson.check?.some((c) => c.packets !== undefined)) this.rig.net.watch = new Watch(this.rig.net.clock);
    for (const placed of project.items) {
      const item = items.get(placed.item);
      const wrong = item?.own?.model && readSpice(item.own.code, item.own.model.name).mistakes.find((m) => !m.note);
      if (wrong) this.problems.push(t(`${this.called.name(placed.uid)} hesaplanamıyor. Modelinin ${wrong.line}. satırı: ${wrong.text.tr}`, `${this.called.name(placed.uid)} cannot be worked out. Line ${wrong.line} of its model: ${wrong.text.en}`));
      const code = placed.code ?? lesson.code?.[lang];
      if (item?.kind !== 'board' || (!code && !hasProgram(placed))) continue;
      const files = placed.code === undefined ? lesson.files?.[lang] : placed.files;
      const { program, problem } = build(code ?? '', item, placed.code === undefined ? lesson.language : placed.language, { files, libraries: project.libraries, now: this.starts, options: placed.options });
      const name = this.called.name(placed.uid);
      if (problem) this.problems.push(t(`${name} programı kabul etmiyor. ${problem.file ? `${problem.file}, satır` : 'Satır'} ${problem.line}: ${problem.text.tr}`, `${name} does not take its program. ${problem.file ? `${problem.file}, line` : 'Line'} ${problem.line}: ${problem.text.en}`));
      else this.programs.set(placed.uid, program);
    }
  }

  /** The power comes when the first hands are where they belong: a door that is closed at the beginning must not set off the alarm. */
  private begin(): void {
    if (!this.begun) this.feed();
  }

  private readonly say = (tr: string, en: string): string => (this.lang === 'tr' ? tr : en);

  /** The part and the rest of a name such as `uno.D9`. Of a pin its name in the catalogue. */
  private partOf(name: string): [uid: string, rest: string] {
    const [uid, rest] = this.called.split(name) ?? [name, ''];
    return [uid, (rest && this.called.pin(uid, rest)?.id) || rest];
  }

  /** What the program has printed. */
  get text(): string {
    return this.rig.controllers.map((c) => c.text).join('');
  }

  hold(hands: Record<string, Hands>): void {
    const plugs = (all: ReadonlyMap<string, Hands>) => [...all].flatMap(([uid, h]) => (h.unplugged ? [uid] : [])).join();
    const before = plugs(this.hands);
    this.hands = new Map([...this.hands, ...Object.entries(hands)]);
    if (plugs(this.hands) !== before) {
      this.supply = new Supply(this.lesson.project, this.items, this.supply, this.hands);
      this.rig.move(new Bench(this.lesson.project, this.items, this.hands, this.rig.bench, { fed: this.supply.fed, touched: this.touched }));
    } else this.rig.bench.setHands(this.hands);
    this.batteries.changed(this.rig.bench.time);
    this.feed();
  }

  /** Boards on a battery follow its voltage. */
  private feed(): void {
    this.begun = true;
    // What was before counts no more.
    this.rig.bench.run(1e-6);
    this.rig.bench.look();
    this.follow(this.rig.bench.look());
  }

  private follow(seen: Solved): void {
    for (let i = 0; i < 4 && this.supply.look(seen, (uid, amps) => this.rig.bench.load(uid, amps), this.rig.doing); i++) {
      this.rig.move(new Bench(this.lesson.project, this.items, this.hands, this.rig.bench, { fed: this.supply.fed, touched: this.touched }));
      seen = this.rig.bench.look();
    }
    for (const [uid, program] of this.programs) {
      const on = this.supply.has(uid);
      if (on === this.awake.has(uid)) continue;
      this.rig.load(uid, on ? program : undefined);
      if (on) this.awake.add(uid);
      else this.awake.delete(uid);
    }
  }

  /** Lets the time go on, and looks at the end of it. */
  run(seconds: number): Solved {
    this.begin();
    const last = Math.min(seconds, BLINK_OF_AN_EYE);
    const before = Math.min(seconds - last, BLINK_OF_AN_EYE);
    this.pass(seconds - last - before);
    this.rig.bench.look();
    if (before > 0) {
      this.pass(before);
      // What a board takes from its battery follows what it does.
      this.follow(this.rig.bench.look());
    }
    this.pass(last);
    const seen = this.rig.bench.look();
    this.complain(seen);
    return seen;
  }

  /** Waits until the program has printed these texts. What comes behind them is for the next check. */
  private listen(words: readonly string[], most: number): { seen: Solved; said: string } {
    this.begin();
    const { bench } = this.rig;
    const end = bench.time + most;
    const reach = (): number => {
      let at = 0;
      for (const w of words) {
        const found = this.heard.indexOf(w, at);
        if (found < 0) return -1;
        at = found + w.length;
      }
      return at;
    };
    let at = -1;
    for (;;) {
      for (const c of this.rig.controllers) this.heard += c.news();
      at = reach();
      if (at >= 0 || this.late || bench.time >= end - 1e-9) break;
      this.pass(Math.min(LISTENS, end - bench.time));
    }
    const said = at < 0 ? this.heard : this.heard.slice(0, at);
    this.heard = at < 0 ? '' : this.heard.slice(at);
    // What the meters show is from this moment, not from the whole time.
    bench.look();
    this.pass(0.001);
    const seen = bench.look();
    this.complain(seen);
    return { seen, said };
  }

  private pass(seconds: number): void {
    if (this.until === Infinity) return this.drain(this.rig.run(seconds));
    const left = this.until - performance.now();
    const passed = left > 0 ? this.rig.run(seconds, left) : 0;
    this.drain(passed);
    if (passed > seconds - 1e-9 || performance.now() < this.until || this.late) return;
    this.late = true;
    this.problems.push(this.say(`Bu devrenin hesabı çok uzun sürdü ve ${this.rig.bench.time.toFixed(2).replace('.', ',')}. saniyede durduruldu`, `Working out this circuit took too long and was stopped at second ${this.rig.bench.time.toFixed(2)}`));
  }

  /** Counts what the batteries gave. */
  private drain(passed: number): void {
    if (this.batteries.all.length) this.batteries.follow(this.rig.bench, passed);
  }

  private complain(seen: Solved): void {
    const { lang, called: { name } } = this;
    const once = (tr: string, en: string, key = en, list = this.problems) => {
      if (this.told.has(key)) return;
      this.told.add(key);
      const wanted = this.expected.filter((words) => en.includes(words) || tr.includes(words));
      for (const words of wanted) this.came.add(words);
      if (!wanted.length) list.push(lang === 'tr' ? tr : en);
    };
    if (seen.short) once(`kısa devre: ${name(seen.short.uid)} ${seen.short.pin}`, `short circuit at ${name(seen.short.uid)} ${seen.short.pin}`);
    else if (!seen.settled) once('devre durulmuyor, bu yüzden hesaplanamıyor', 'the circuit does not come to rest');
    // Capacitors that fill ask a line for a lot, but only for a moment.
    for (const o of seen.overloads) if (o.kind !== 'rail' || Math.abs(seen.amps(o.uid, o.pin!)) * 1000 > o.max) once(`${name(o.uid)}: ${overloadText(o, 'tr')}`, `${name(o.uid)}: ${overloadText(o, 'en')}`, `${o.uid} ${o.kind} ${o.pin}`);
    for (const uid of this.programs.keys()) if (!this.awake.has(uid) && !this.hands.get(uid)?.unplugged) once(`${name(uid)} güç almıyor`, `${name(uid)} gets no power`);
    for (const c of this.rig.controllers) {
      if (c.problem) once(`${name(c.uid)} durdu. ${c.problem.file ? `${c.problem.file}, satır` : 'Satır'} ${c.problem.line}: ${c.problem.text.tr}`, `${name(c.uid)} stopped. ${c.problem.file ? `${c.problem.file}, line` : 'Line'} ${c.problem.line}: ${c.problem.text.en}`);
      for (const [key, n] of c.notes) once(`${name(c.uid)}, ${n.file ? `${n.file} ` : ''}satır ${n.line}: ${n.text.tr}`, `${name(c.uid)}, ${n.file ? `${n.file} ` : ''}line ${n.line}: ${n.text.en}`, undefined, FACTS.has(key) ? this.facts : this.problems);
    }
    for (const chip of this.rig.wiring.chips()) for (const { tr, en } of chip.troubles) once(`${name(chip.site.uid)}: ${tr}`, `${name(chip.site.uid)}: ${en}`);
    for (const { uid } of this.lesson.project.items)
      for (const chip of this.rig.wiring.team(uid)) {
        const { advice } = this.rig.wiring.device(chip) ?? {};
        if (advice) once(`${name(uid)}: ${advice.tr}`, `${name(uid)}: ${advice.en}`);
      }
  }

  /** The phone joins a network and opens a page there. Gives the answer, once it is all there. */
  private visit({ address, method, body, ...want }: Visit): Exchange | undefined {
    const { net, bench } = this.rig;
    const { phone } = net;
    const network = want.network === undefined ? net.usual.name : toBytes(want.network);
    const password = toBytes(want.password ?? '') || (net.points().find((p) => !p.host && p.name === network)?.password ?? '');
    if (net.standing(phone, bench.time) !== 'joined' || phone.wish?.name !== network) {
      net.joins(phone, network, password, bench.time, JOINING);
      // The board may still have to open its network.
      for (let i = 0; i < 20 && net.standing(phone, this.rig.bench.time) !== 'joined'; i++) this.pass(JOINING);
    }
    if (address === undefined) return undefined;
    const x = net.ask(phone, { address, method, body: body && toBytes(body), ...(body !== undefined && { headers: [['Content-Type', 'application/x-www-form-urlencoded']] }) }, this.rig.bench.time);
    for (let i = 0; i < 1000 && !x.look(this.rig.bench.time).done && !this.late; i++) this.pass(COMES_IN);
    return x;
  }

  /** What went over the air since the last check. */
  private packets(wanted: readonly string[], bad: (what: string) => void): void {
    const { watch } = this.rig.net;
    if (!watch) return;
    const rows = watch.list.filter((p) => p.n > this.packet).map((p) => p.say().map((words) => `${p.kind} ${words}`));
    this.packet = Math.max(this.packet, ...watch.list.map((p) => p.n));
    const mine = [...new Set(rows.map(([tr, en]) => this.say(tr!, en!)))].slice(-12).join(' | ');
    for (const words of wanted) if (!rows.some((row) => row.some((r) => r.includes(words)))) bad(this.say(`"${words}" paketi havada görülmedi. Görülenler: ${mine || 'hiçbiri'}`, `no packet "${words}" went over the air. There were: ${mine || 'none'}`));
  }

  private get handset(): Handset {
    return (this.phone ??= new Handset(this.rig.net.air, () => this.rig.bench.time));
  }
  private phone: Handset | undefined;
  /** Lets the time go on until this is true. */
  private wait(seconds: number, done: () => boolean): boolean {
    const end = this.rig.bench.time + seconds;
    while (!done() && this.rig.bench.time < end && !this.late) this.pass(COMES_IN);
    return done();
  }
  /** What a person does on the phone with a device that has Bluetooth LE. */
  private bluetooth({ away, beacon, leave, connect, hear, write }: Bluetooth, bad: (what: string) => void): void {
    const { handset, say: t } = this;
    if (away !== undefined) handset.air.away = away;
    if (beacon !== undefined) handset.call(beacon);
    if (leave) {
      handset.leave();
      this.wait(0.1, () => false);
    }
    if (connect !== undefined && !(handset.state === 'joined' && handset.to?.name === connect)) {
      handset.search(true);
      const one = () => handset.list.find((n) => n.name === connect && n.open);
      if (!this.wait(SHOWS_UP, () => !!one())) {
        const names = handset.list.map((n) => n.name ?? n.mac).join(', ');
        return bad(t(`telefon "${connect}" adında bir Bluetooth cihazı bulamadı. Buldukları: ${names || 'hiçbiri'}`, `the phone found no Bluetooth device named "${connect}". It found: ${names || 'none'}`));
      }
      handset.connect(one()!.mac);
      if (!this.wait(SHOWS_UP, () => handset.state === 'joined')) return bad(t(`telefon "${connect}" cihazına bağlanamadı`, `the phone could not connect to "${connect}"`));
    }
    for (const uuid of list(hear)) this.ask(uuid, bad, (c, done) => handset.hear(c, true, done), ['değişiklikleri bildirmiyor', 'does not tell of changes']);
    for (const [uuid, value] of Object.entries(write ?? {}))
      this.ask(uuid, bad, (c, done) => handset.write(c, Array.isArray(value) ? value : bytesOf(`${value}`, typeof value === 'number' ? 'number' : 'text') ?? [], done), ['yazılamıyor', 'cannot be written']);
  }
  /** Does something with a value of the device, waits, and tells whether it has worked. */
  private ask(uuid: string, bad: (what: string) => void, does: (c: Char, done: (worked: boolean) => void) => void, [tr, en]: [tr: string, en: string]): boolean {
    const c = this.valueOf(uuid, bad);
    if (!c) return false;
    let worked: boolean | undefined;
    does(c, (w) => (worked = w));
    this.wait(SHOWS_UP, () => worked !== undefined);
    if (!worked) bad(this.say(`Bluetooth değeri ${uuid} ${tr}`, `the Bluetooth value ${uuid} ${en}`));
    return !!worked;
  }
  private valueOf(uuid: string, bad: (what: string) => void): Char | undefined {
    const { handset, say: t } = this;
    if (handset.state !== 'joined') return void bad(t('telefon Bluetooth ile hiçbir cihaza bağlı değil', 'the phone is not connected to any device over Bluetooth'));
    const c = handset.find(uuid);
    if (!c) bad(t(`"${handset.to?.name}" cihazında ${uuid} değeri yok`, `"${handset.to?.name}" has no value ${uuid}`));
    return c;
  }
  /** What stands in a value: the last one that came if the phone hears of its changes, or else what the device answers now. */
  private value(uuid: string, want: string | Range, bad: (what: string) => void): void {
    const { handset, say: t } = this;
    const c = this.valueOf(uuid, bad);
    if (!c) return;
    if (!handset.hearing.has(c) && !this.ask(uuid, bad, (what, done) => handset.read(what, (bytes) => done(!!bytes)), ['okunamıyor', 'cannot be read'])) return;
    const known = handset.known.get(c);
    if (!known) return bad(t(`Bluetooth değeri ${uuid} için telefona hiç haber gelmedi`, `the phone was never told of a change of the Bluetooth value ${uuid}`));
    const { bytes } = known;
    const words = textOf(bytes);
    const is = words !== undefined && words !== '' ? JSON.stringify(words) : bytes.length ? `[${bytes.join(', ')}]` : t('boş', 'empty');
    if (typeof want === 'string') {
      if (!words?.includes(want)) bad(t(`Bluetooth değeri ${uuid} "${want}" olmalı, ama ${is}`, `the Bluetooth value ${uuid} is ${is}, not "${want}"`));
      return;
    }
    // A number can stand there in letters or in bytes.
    const n = numberOf(bytes, want[0] < 0);
    const numbers = [words?.trim() ? Number(words) : NaN, n ?? NaN];
    if (numbers.some((n) => n >= want[0] && n <= want[1])) return;
    // A single byte that happens to be a letter is meant as a number, a word is not.
    const what = n === undefined || !Number.isNaN(numbers[0]) || (words && bytes.length > 1) ? is : words ? `${n} (${is})` : `${n}`;
    bad(t(`Bluetooth değeri ${uuid}: ${what}, ${want[0]} ile ${want[1]} arasında olmalı`, `the Bluetooth value ${uuid} is ${what}, not from ${want[0]} to ${want[1]}`));
  }

  /** How often each key that writes nothing was pressed on the computers, by its name. */
  private strokes = new Map<string, number>();
  private pressed(): Map<string, number> {
    const count = new Map<string, number>();
    for (const { computer } of this.rig.controllers) for (const [name, times] of computer?.counts ?? []) count.set(name, (count.get(name) ?? 0) + times);
    return count;
  }
  /** What stands on the computers that the boards are plugged into, as their keyboards and mice. */
  private computer(check: Check, bad: (what: string) => void): void {
    const t = this.say;
    const hosts = this.rig.controllers.flatMap((c) => c.computer ?? []);
    const now = this.pressed();
    const page = hosts.map((h) => h.text).join('\n');
    for (const words of list(check.typed))
      if (!page.includes(words) && (now.get(words) ?? 0) <= (this.strokes.get(words) ?? 0))
        bad(t(`bilgisayarda "${words}" yok. Yazılanlar: ${JSON.stringify(page.slice(-300))}, tuşlar: ${[...now.keys()].join(', ') || '-'}`, `"${words}" is not on the computer. Written: ${JSON.stringify(page.slice(-300))}, keys: ${[...now.keys()].join(', ') || '-'}`));
    for (const [what, [least, most]] of Object.entries(check.pointer ?? {})) {
      const [host] = hosts;
      const is = host && { x: host.pointer[0], y: host.pointer[1], ...host.clicks, wheel: host.wheel }[what];
      if (is === undefined || !(is >= least && is <= most)) bad(t(`fare: ${what} ${is ?? '-'}, ${least} ile ${most} arasında olmalı`, `mouse: ${what} is ${is ?? '-'}, it should be from ${least} to ${most}`));
    }
  }

  /** Does what a check says and tells what is not as it promises. */
  check(check: Check, name = 'the check'): void {
    const t = this.say;
    const bad = (what: string) => this.problems.push(`${name}: ${what}`);
    const partOf = (name: string) => this.partOf(name);
    const uidOf = (name: string) => partOf(name)[0];
    if (check.clock !== undefined) this.starts = Date.parse(check.clock) / 1000 - this.rig.bench.time;
    // A finger goes to a pin by any of its names, `esp.GPIO4` or `esp.D4`.
    // The logo of a micro:bit feels a touch too, and it is no pin.
    const inside = (uid: string, name: string) => this.items.get(this.lesson.project.items.find((i) => i.uid === uid)?.item ?? '')?.internal?.find((id) => id === name);
    const touch = (uid: string, pins: string[]) => pins.map((name) => this.called.pin(uid, name)?.id ?? inside(uid, name) ?? (bad(t(`${uid} üzerinde ${name} pini yok`, `${uid} has no pin ${name}`)), name));
    if (check.hold) this.hold(Object.fromEntries(Object.entries(check.hold).map(([name, hands]) => [uidOf(name), hands.touched ? { ...hands, touched: touch(uidOf(name), hands.touched) } : hands])));
    this.begin();
    if (check.send !== undefined) for (const c of this.rig.controllers) c.send(check.send);
    const { bench, wiring } = this.rig;
    // Nobody listens to the fast lines unless somebody wants to see them.
    if (check.reads || check.climbs) wiring.tap ??= new Tap();
    const watched = Object.keys(check.hertz ?? {});
    const trace = watched.length ? bench.record(watched.map(partOf)) : undefined;
    const from = bench.time;
    this.expected = list(check.noted);
    this.came.clear();
    const page = check.visit && this.visit(check.visit);
    if (check.bluetooth) this.bluetooth(check.bluetooth, bad);
    const waited = check.until && this.listen(check.until, check.run);
    const seen = waited?.seen ?? this.run(check.run);
    bench.stopRecording();
    for (const words of this.expected) if (!this.came.has(words)) bad(t(`"${words}" uyarısı gelmedi`, `there was no note with "${words}"`));
    this.expected = [];
    if (page) {
      const body = fromBytes(page.reader.body);
      if (page.trouble) bad(t(`telefon ${check.visit!.address} adresinden sayfa alamadı (${page.trouble})`, `the phone got no page from ${check.visit!.address} (${page.trouble})`));
      else for (const words of list(check.page)) if (!body.includes(words)) bad(t(`"${words}" sayfada yok: ${JSON.stringify(body.slice(0, 300))}`, `"${words}" is not on the page: ${JSON.stringify(body.slice(0, 300))}`));
    }

    for (const [uuid, want] of Object.entries(check.values ?? {})) this.value(uuid, want, bad);
    this.packets(list(check.packets), bad);

    const said = waited?.said ?? this.heard + this.rig.controllers.map((c) => c.news()).join('');
    if (!waited) this.heard = '';
    let at = 0;
    const missing = waited && check.until!.find((words) => {
      const found = said.indexOf(words, at);
      if (found >= 0) at = found + words.length;
      return found < 0;
    });
    if (missing !== undefined) bad(t(`"${missing}" ${check.run} saniye içinde yazılmadı. Yazdıkları: ${JSON.stringify(said.slice(-300))}`, `"${missing}" was not printed within ${check.run} seconds. It printed: ${JSON.stringify(said.slice(-300))}`));
    at = 0;
    for (const words of list(check.said)) {
      const found = said.indexOf(words, at);
      if (found < 0) bad(t(`"${words}" ${said.includes(words) ? 'bu sırada ' : ''}yazılmadı. Yazdıkları: ${JSON.stringify(said.slice(-300))}`, `"${words}" was not printed${said.includes(words) ? ' in this place' : ''}. It printed: ${JSON.stringify(said.slice(-300))}`));
      else at = found + words.length;
    }
    for (const words of list(check.unsaid)) if (said.includes(words)) bad(t(`"${words}" yazıldı`, `"${words}" was printed`));
    if (check.typed || check.pointer) this.computer(check, bad);
    this.strokes = this.pressed();

    const within = (what: string, value: number | undefined, [least, most]: Range, unit: string) => {
      if (value === undefined || !(value >= least && value <= most)) {
        const is = value === undefined ? undefined : Number(value.toPrecision(4));
        const tr = (n: number) => `${n}`.replace('.', ',');
        // A number that stands for a part says nothing to a person.
        what = what.replace(/^i\d+(?=\.|$)/, (uid) => this.called.name(uid));
        bad(t(`${what} ${is === undefined ? 'ölçülemiyor' : `${tr(is)}${unit}`}, ${tr(least)} ile ${tr(most)}${unit} arasında olmalı`, `${what} ${is === undefined ? 'cannot be measured, it should be' : `is ${is}${unit}, not`} from ${least} to ${most}${unit}`));
      }
    };
    for (const [name, want] of Object.entries(check.lit ?? {})) this.light(name, want, seen, bad);
    for (const [name, range] of Object.entries(check.volts ?? {})) within(name, seen.volts(...partOf(name)) ?? this.alone(...partOf(name)), range, ' V');
    for (const [name, range] of Object.entries(check.milliamps ?? {})) within(name, seen.amps(...partOf(name)) * 1000, range, ' mA');
    watched.forEach((name, i) => within(name, hertzOf(waveOf(trace!, (k) => trace!.volts(i, k), from, bench.time)), check.hertz![name]!, ' Hz'));
    for (const [name, want] of Object.entries(check.reads ?? {})) this.edges(partOf(name), name, list(want), from, bad);
    for (const [name, range] of Object.entries(check.climbs ?? {})) {
      const { climbs } = this.look(partOf(name), from) ?? {};
      within(name, climbs === undefined ? undefined : climbs * 1e6, range, ' µs');
    }
    for (const [name, range] of Object.entries(check.lasts ?? {})) {
      const uid = uidOf(name);
      const battery = this.batteries.all.find((b) => b.uid === uid);
      if (!battery) bad(t(`${name} ne kadar dayanacağı bilinen bir pil değil`, `${name} is no battery of which it is known how long it lasts`));
      else within(name, lasts(battery.kind, 0, this.batteries.amps(uid), giveUps(this.lesson.project, this.items, uid, seen)).seconds / 3600, range, t(' saat', ' hours'));
    }
    for (const [uid, range] of Object.entries(check.degrees ?? {})) within(uid, bench.turn(uidOf(uid))?.shows, range, '°');
    for (const [uid, range] of Object.entries(check.rpm ?? {})) within(uid, bench.turn(uidOf(uid))?.perMinute, range, t(' devir/dakika', ' turns a minute'));
    for (const [uid, want] of Object.entries(check.pulled ?? {})) {
      const is = bench.pulled(uidOf(uid));
      if (is === undefined) bad(t(`${uid} röle ya da solenoid değil`, `${uid} is neither a relay nor a solenoid`));
      else if (is !== want) bad(want ? t(`${uid} çekmiyor`, `${uid} does not pull`) : t(`${uid} hâlâ çekiyor`, `${uid} still pulls`));
    }
    for (const [uid, range] of Object.entries(check.sounds ?? {})) {
      const hertz = bench.sound(uidOf(uid))?.hertz;
      if (range) within(uid, hertz, range, ' Hz');
      else if (hertz !== undefined) bad(t(`${uid} susmuyor, ${Math.round(hertz)} Hz ses veriyor`, `${uid} is not silent, it sounds at ${Math.round(hertz)} Hz`));
    }
    for (const [all, there] of [[check.shows, true], [check.hides, false]] as const)
      for (const [uid, words] of Object.entries(all ?? {})) {
        const letters = wiring.device(uidOf(uid))?.written();
        const device = wiring.device(uidOf(uid));
        if (!letters) bad(t(`${uid} üstünde yazı yok`, `${uid} shows no letters`));
        else if (there && device instanceof Hd44780 && !device.clear) bad(t(`${uid} üstündeki yazı görünmüyor, kontrast ayarlı değil`, `the text on ${uid} cannot be seen, its contrast is not set`));
        else
          for (const w of list(words)) {
            if (letters.some((l) => l.includes(w)) === there) continue;
            const on = JSON.stringify(letters);
            bad(there ? t(`"${w}" ${uid} üstünde yazmıyor: ${on}`, `"${w}" does not stand on ${uid}: ${on}`) : t(`"${w}" ${uid} üstünde hâlâ yazıyor: ${on}`, `"${w}" still stands on ${uid}: ${on}`));
          }
      }
    for (const [name, want] of Object.entries(check.shown ?? {})) this.shown(name, want, seen, bad);
    for (const [uid, range] of Object.entries(check.drawn ?? {})) within(t(`${uid} üstündeki çizim`, `the picture on ${uid}`), drawnOn(wiring.picture(uidOf(uid))), range, '%');
    const changed = new Map((check.changed ?? []).map((name) => [uidOf(name), name]));
    for (const { uid } of this.lesson.project.items) {
      const print = printOf(wiring.picture(uid));
      const name = changed.get(uid);
      if (name !== undefined && (print === undefined || print === this.pictures.get(uid))) bad(print === undefined ? t(`${name} bir şey göstermiyor`, `${name} shows nothing`) : t(`${name} öncekiyle aynı şeyi gösteriyor`, `${name} shows the same as before`));
      if (print !== undefined) this.pictures.set(uid, print);
    }
  }

  /** What a lead at this pin sees of the fast lines. */
  private look(end: readonly [string, string], from: number): ReturnType<typeof readOff> {
    const { bench, controllers, wiring } = this.rig;
    const lines = new FastLines(() => ({ bench, high: (uid) => controllers.find((c) => c.uid === uid)?.board.chip.volts }));
    return readOff(lines, wiring.tap?.messages ?? [], [end[0], end[1]], from, bench.time);
  }
  private edges(end: readonly [string, string], name: string, want: string[], from: number, bad: (what: string) => void): void {
    const t = this.say;
    const words = this.look(end, from)?.words;
    if (!words) return bad(t(`${name} hattında okunacak bir ileti yok`, `there is no message to read at ${name}`));
    let at = 0;
    for (const w of want) {
      const found = words.indexOf(w, at);
      if (found < 0) return bad(t(`${name} hattından "${w}" okunmuyor. Okunan: ${words.slice(0, 300)}`, `"${w}" cannot be read at ${name}. It reads: ${words.slice(0, 300)}`));
      at = found + w.length;
    }
  }

  /** Volts that a program wants at a pin of its board without a wire. The circuit knows nothing of those. */
  private alone(uid: string, pin: string): number | undefined {
    const hand = this.rig.controllers.find((c) => c.uid === uid)?.hands.get(pin);
    const item = this.items.get(this.lesson.project.items.find((i) => i.uid === uid)?.item ?? '');
    const at = item?.pins.find((p) => p.id === pin);
    if (!hand || !item || !at) return undefined;
    const logic = limitOf(item, 'logicVolts', { pin: at })?.value ?? 5;
    if (isPulse(hand)) return logic * hand.duty;
    if (isFlat(hand)) return hand.volts;
    return hand === 'high' || hand === 'up' ? logic : 0;
  }

  /** Digits, or the picture on a field of lights. */
  private shown(name: string, want: string | string[], seen: Solved, bad: (what: string) => void): void {
    const t = this.say;
    const [uid] = this.partOf(name);
    const placed = this.lesson.project.items.find((i) => i.uid === uid);
    const item = this.items.get(placed?.item ?? '');
    const is = placed && item && shownOn(this.rig, placed, item, seen);
    if (typeof want === 'string' ? !is?.digits : !is?.rows) return bad(typeof want === 'string' ? t(`${name} üstünde rakam yok`, `${name} has no digits`) : t(`${name} bir ışık matrisi değil`, `${name} is no field of lights`));
    if (typeof want === 'string') {
      if (!reads(is!, want)) bad(t(`${name} "${asText(is!)}" gösteriyor, "${want}" olmalı`, `${name} shows "${asText(is!)}", not "${want}"`));
    } else if (!sameRows(is!.rows!, want)) bad(t(`${name} başka bir resim gösteriyor: ${JSON.stringify(is!.rows)}`, `${name} shows another picture: ${JSON.stringify(is!.rows)}`));
  }

  private light(name: string, want: boolean | string, seen: Solved, bad: (what: string) => void): void {
    const t = this.say;
    // The lights of a strip have numbers, and so do pins.
    const [uid, light] = this.called.split(name) ?? [name, ''];
    const [, rest] = this.partOf(name);
    const placed = this.lesson.project.items.find((i) => i.uid === uid);
    const item = this.items.get(placed?.item ?? '');
    const device = light ? this.rig.wiring.device(uid) : undefined;
    const asleep = device ? undefined : this.rig.wiring.part(uid);
    const glow = device?.light(light) ?? device?.light(rest) ?? (light && (asleep?.light(light) ?? asleep?.light(rest)) ? { level: 0 } : undefined);
    const through = glow ? undefined : readLight((key) => seen.light(uid, key), rest || (seen.light(uid, 'A') === undefined ? '' : 'A')) ?? readLight((key) => seen.light(uid, key), anodeOf(item, seen, uid) ?? 'A');
    const amps = through?.amps;
    const lamps = glow || amps !== undefined || !placed || !item ? undefined : lampsOn(this.rig, placed, item, seen);
    if (lamps && lamps.size > 1 && !rest) return bad(t(`${name} üstünde birkaç ışık var, birini seç: ${[...lamps.keys()].map((pin) => `${name}.${pin}`).join(', ')}`, `${name} has several lights, name one of them: ${[...lamps.keys()].map((pin) => `${name}.${pin}`).join(', ')}`));
    const lamp = lamps?.get(rest || [...lamps.keys()][0]!);
    if (!glow && amps === undefined && lamp === undefined) return bad(t(`${name} bir ışık değil`, `${name} is no light`));
    const on = lamp ?? (glow ? glow.level > 0.01 : amps! > litFrom(item));
    if (typeof want === 'boolean') {
      if (on !== want) bad(on ? t(`${name} yanıyor`, `${name} is on`) : t(`${name} sönük`, `${name} is off`));
    } else {
      const [is, goal] = [glow?.color ?? (through?.parts ? mixed(through.parts) : -1), Number.parseInt(want.slice(1), 16)];
      const far = Math.max(...[16, 8, 0].map((s) => Math.abs(((is >> s) & 255) - ((goal >> s) & 255))));
      if (is < 0 || !on || far > 60) {
        const color = is < 0 || !on ? undefined : `#${is.toString(16).padStart(6, '0')}`;
        bad(t(`${name} ${color ?? 'sönük'}, ${want} olmalı`, `${name} is ${color ?? 'off'}, not ${want}`));
      }
    }
  }
}

/** The leg by which the light of a part with a single one is known. */
function anodeOf(item: Item | undefined, seen: Solved, uid: string): string | undefined {
  if (!item) return undefined;
  for (const pair of ledsOf(item)) for (const pin of legsOf(item, pair)) if (seen.light(uid, pin) !== undefined) return pin;
  return undefined;
}

/** Waves in a second. Two of them are enough to tell, however slow they are. */
const hertzOf = (wave: Wave | undefined): number => wave?.hertz ?? (wave?.rises.length === 2 ? 1 / (wave.rises[1]! - wave.rises[0]!) : 0);

/** Percent of the dots that do not have the color most of them have. */
function drawnOn(picture: Picture | undefined): number | undefined {
  if (!picture) return undefined;
  const colors = new Map<number, number>();
  const { pixels } = picture;
  for (let i = 0; i < pixels.length; i += 4) {
    // A dark dot of a display that shines by itself is one without any color: only its fourth number says so.
    const color = (pixels[i]! << 24) | (pixels[i + 1]! << 16) | (pixels[i + 2]! << 8) | pixels[i + 3]!;
    colors.set(color, (colors.get(color) ?? 0) + 1);
  }
  return 100 * (1 - Math.max(...colors.values()) / (pixels.length / 4));
}

function printOf(picture: Picture | undefined): string | undefined {
  if (!picture) return undefined;
  let hash = 0;
  for (const p of picture.pixels) hash = (hash * 31 + p) | 0;
  return `${picture.width}x${picture.height} ${hash}`;
}

/** Runs the finished circuit of a lesson through everything it promises. Empty: it does all of it, and nothing on the way was wrong. */
export function tryLesson(lesson: Pick<Lesson, 'project' | 'code' | 'language' | 'check'>, items: Items, lang?: 'tr' | 'en'): string[] {
  const trial = new Trial(lesson, items, lang, { clock: lesson.check?.[0]?.clock });
  if (!trial.problems.length) (lesson.check ?? [{ run: 0.4 }]).forEach((c, i) => trial.check(c, `check ${i + 1}`));
  return trial.problems;
}
