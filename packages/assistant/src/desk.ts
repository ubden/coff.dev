import { isOwn, OWN, titleOf, type Fault, type Item, type Lang, type Text } from '@coff/catalog';
import { checkProject, nameOf, type End, type Finding, type Lesson, type Placed, type Project } from '@coff/project';
import { runsLinux, runsSketches, withChips } from '@coff/sketch';
import { change, type Change, type Stock } from './build.ts';
import { changeChip, type ChipWish } from './chip.ts';
import { chipText, guard, guardChip, programOf } from './clash.ts';
import { circuitOf, findExamples, findParts, nearParts, PROMISED, tellExamples, tellFaults, tellLibraries, type Listed, type ListedExample } from './find.ts';
import type { Photo } from './messages.ts';
import { pngOf } from './png.ts';
import { LOOKS, specsFor, WISH, WRITES, type SharedName, type Spec } from './specs.ts';
import { noPart, tellFound, tellItem, tellProject, verdict } from './tell.ts';
import { runCircuit, triesPromises, type RunDone, type RunJob } from './work.ts';
import { Wrong } from './wrong.ts';

/** The circuit in front of the person, and what the program knows about parts. The chat hands this in. */
export interface Desk {
  /** Language of the person. */
  readonly lang: Lang;
  /** The same object as long as nobody changes anything. */
  project(): Project;
  /** Puts this circuit in place of the one on the desk. `label` says in a few words what was done. */
  change(project: Project, label: Text): void;
  /** The list of the whole catalogue, `entries` of virtual:catalogue in the page. */
  readonly parts: readonly Listed[];
  item(id: string): Promise<Item | undefined>;
  examples(): Promise<readonly ListedExample[]>;
  example(id: string): Promise<Lesson | undefined>;
  faults(): Promise<Fault[]>;
  /** Runs a circuit somewhere else, so that the page goes on. Without this it runs right here. */
  run?(job: RunJob, signal: AbortSignal): Promise<RunDone>;
  /** Watches the real board on the cable. Nothing goes to the board. Without this there is none. */
  real?(how: { seconds: number; compare: boolean }, signal: AbortSignal): Promise<{ text: string; line: Text }>;
}

/** What the person says to a card. */
export interface Answer {
  yes: boolean;
  words?: string;
}

export interface PlanStep {
  title: string;
  parts?: string[];
  why?: string;
}

/** A card the person answers. Until then the model waits. */
export type Card =
  | { kind: 'plan'; title?: string; steps: PlanStep[] }
  /** `line`: what would change. `project`: the circuit with the repair, to show it. `left`: what the check still finds then. */
  | { kind: 'repair'; title: string; why: string; line: Text; project: Project; left: Finding[] }
  /** Opens the window for real boards at this board of the desk. Nothing is written by a yes: that takes a button in the window. `left`: what the check finds wrong. */
  | { kind: 'load'; title: string; why: string; board: string; what: 'save' | 'once' | 'look'; left: Finding[] };

/** What a tool may use while it works. */
export interface Hold {
  signal: AbortSignal;
  /** The circuit on the desk as the model knows it. */
  seen?: Project | undefined;
  /** Shows a card and waits for the person. */
  show(card: Card): Promise<Answer>;
}

export interface Outcome {
  /** For the model. */
  text: string;
  /** For the person, a short line. */
  line: Text;
  photos?: Photo[];
  /** The person said yes to a card, or no. */
  agreed?: boolean;
  /** The circuit on the desk is another one now. */
  changed?: boolean;
  /** The circuit on the desk that the model knows now. */
  saw?: Project;
}

export type DeskToolName = SharedName | 'read_real_board' | 'show_plan' | 'propose_repair' | 'prepare_loading';

export interface DeskTool extends Spec<DeskToolName> {
  /** What the person reads while it works. */
  busy: Text;
  run(given: Record<string, unknown>, hold: Hold): Promise<Outcome>;
}

const same = (a: End, b: End) => a[0] === b[0] && a[1] === b[1];

/** What a change did, in a line for the person. */
export function tellChange(before: Project, after: Project): Text {
  const old = new Map(before.items.map((p) => [p.uid, p]));
  const now = new Set(after.items.map((p) => p.uid));
  const put = after.items.filter((p) => !old.has(p.uid));
  const gone = before.items.filter((p) => !now.has(p.uid)).length;
  const wrote = after.items.filter((p) => programOf(p).trim() && programOf(p) !== programOf(old.get(p.uid) ?? {})).length;
  const bare = ({ code: _, files: __, ...rest }: Placed) => JSON.stringify(rest);
  const other = after.items.filter((p) => old.has(p.uid) && bare(p) !== bare(old.get(p.uid)!)).length;
  const has = (project: Project, w: Project['wires'][number]) => project.wires.some((x) => (same(x.from, w.from) && same(x.to, w.to)) || (same(x.from, w.to) && same(x.to, w.from)));
  const chips = Object.keys(after.chips ?? {}).filter((n) => chipText(after, n) !== chipText(before, n)).length;
  const less = Object.keys(before.chips ?? {}).filter((n) => chipText(after, n) === undefined).length;
  const drawn = after.wires.filter((w) => !has(before, w)).length;
  const cut = before.wires.filter((w) => !has(after, w)).length;
  const many = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;
  const said = [
    chips && [chips === 1 ? 'bir çip yazdı' : `${chips} çip yazdı`, chips === 1 ? 'wrote a chip' : `wrote ${chips} chips`],
    less && [less === 1 ? 'bir çipi kaldırdı' : `${less} çipi kaldırdı`, less === 1 ? 'took a chip away' : `took ${less} chips away`],
    put.length && [`${put.length} parça koydu`, `placed ${many(put.length, 'part')}`],
    drawn && [`${drawn} kablo çekti`, `drew ${many(drawn, 'wire')}`],
    wrote && [wrote === 1 ? 'programı yazdı' : `${wrote} program yazdı`, wrote === 1 ? 'wrote the program' : `wrote ${wrote} programs`],
    other && [`${other} parçayı değiştirdi`, `changed ${many(other, 'part')}`],
    gone && [`${gone} parçayı kaldırdı`, `took ${many(gone, 'part')} away`],
    cut && [`${cut} kabloyu söktü`, `took ${many(cut, 'wire')} away`],
    before.name !== after.name && ['devreye ad verdi', 'named the circuit'],
  ].filter((x) => !!x);
  if (!said.length) return { tr: 'Hiçbir şeyi değiştirmedi', en: 'Changed nothing' };
  const line = (i: 0 | 1, lang: Lang) => {
    const all = said.map((x) => x[i]!).join(', ');
    return all[0]!.toLocaleUpperCase(lang) + all.slice(1);
  };
  return { tr: line(0, 'tr'), en: line(1, 'en') };
}

/** Examples in one answer. All of them would fill the memory of a small model. */
const EXAMPLES = 40;

const EXAMPLE = /^example:([a-z0-9-]+)$/;

/** All tools of the chat. Which of them a conversation has is up to its role. */
export function deskTools(desk: Desk): Record<DeskToolName, DeskTool> {
  const specs = specsFor('desk');
  const tool = (name: SharedName, tr: string, en: string, run: DeskTool['run']): DeskTool => ({ ...specs[name], busy: { tr, en }, run });

  const load = async (ids: Iterable<string>): Promise<Map<string, Item>> => {
    const found = await Promise.all([...new Set(ids)].map(desk.item));
    return new Map(found.flatMap((item) => (item ? [[item.id, item] as const] : [])));
  };
  const known = new Map(desk.parts.map((p) => [p.id, p]));
  /** The circuit on the desk or an example, with its items. */
  const get = async (file: unknown, words: Lang = desk.lang) => {
    if (file === undefined) {
      const project = desk.project();
      return { project, items: withChips(await load(project.items.map((p) => p.item)), project), check: undefined };
    }
    const id = EXAMPLE.exec(String(file))?.[1];
    const lesson = id === undefined ? undefined : await desk.example(id);
    if (!lesson) throw new Wrong(`there is no example "${String(file)}". find_examples tells the ids; leave "file" out for the circuit on the desk`);
    const project = circuitOf(lesson, (p) => runsSketches(known.get(p.item) ?? { kind: 'part' }), words);
    return { project, items: withChips(await load(project.items.map((p) => p.item)), project), check: lesson.check };
  };
  /** Programs on the desk that the model read or wrote itself, and the chips of the project as `own/<name>`. */
  const programs = new Map<string, string>();
  const learn = (project: Project, uids: Iterable<string> = project.items.map((p) => p.uid)) => {
    for (const uid of uids) programs.set(uid, programOf(project.items.find((p) => p.uid === uid) ?? {}));
  };
  const learnChips = (project: Project, names: Iterable<string> = Object.keys(project.chips ?? {})) => {
    for (const name of names) programs.set(OWN + name, chipText(project, name) ?? '');
  };
  /** The circuit on the desk with its items and those with these ids. The person may move things while they are loading, so it begins anew until nothing did. */
  const still = async (named: readonly string[] = []) => {
    for (let tries = 0; ; tries++) {
      const before = desk.project();
      const items = withChips(await load([...before.items.map((p) => p.item), ...named]), before);
      if (desk.project() === before || tries > 8) return { before, items };
    }
  };
  /** The circuit on the desk as it would be after a change. */
  const afterwards = async (wish: Change, seen: Project | undefined) => {
    const { before, items } = await still(Object.values(wish.parts ?? {}).flatMap((p) => (typeof p === 'string' ? p : (p.part ?? []))));
    const stock: Stock = { get: (id) => items.get(id), take: (ids) => new Map([...new Set(ids)].flatMap((id) => (items.has(id) ? [[id, items.get(id)!] as const] : []))), near: (id, lang) => nearParts(desk.parts, id, lang) };
    guard(wish, seen, before, programs, items, desk.lang);
    return { before, after: change(before, wish, stock, desk.lang), items };
  };
  const put = async (wish: Change, seen: Project | undefined) => {
    const { before, after, items } = await afterwards(wish, seen);
    const line = tellChange(before, after);
    const changed = JSON.stringify(before) !== JSON.stringify(after);
    if (changed) desk.change(after, line);
    learn(after, after.items.filter((p) => programOf(p) !== programOf(before.items.find((q) => q.uid === p.uid) ?? {})).map((p) => p.uid));
    return { line, changed, saw: after, text: `On the desk now: ${after.items.length} parts, ${after.wires.length} wires.\n${verdict(after, items, desk.lang)}` };
  };

  return {
    find_parts: tool('find_parts', 'Parça arıyor', 'Searching for parts', async ({ words, kind, limit }) => {
      const some = findParts(desk.parts, words as string, { lang: desk.lang, kind: kind as Item['kind'] | undefined });
      return { text: tellFound(some, Number(limit ?? 15), desk.lang), line: { tr: `“${words as string}” aradı, ${some.found.length} sonuç`, en: `Searched for “${words as string}”, ${some.found.length} found` } };
    }),
    describe_part: tool('describe_part', 'Bir parçaya bakıyor', 'Looking at a part', async ({ id }) => {
      const item = isOwn(id as string) ? withChips(new Map(), desk.project()).get(id as string) : await desk.item(id as string);
      if (!item) throw new Wrong(noPart(id as string, nearParts(desk.parts, id as string, desk.lang)));
      const { tr, en } = titleOf(item);
      return { text: tellItem(item, desk.lang), line: { tr: `Pinlerine ve sınırlarına baktı: ${tr}`, en: `Looked at the pins and limits: ${en}` } };
    }),
    read_circuit: tool('read_circuit', 'Devreyi okuyor', 'Reading the circuit', async ({ file }) => {
      const { project, items } = await get(file);
      if (file !== undefined) return { text: tellProject(project, items, desk.lang), line: { tr: 'Bir örneği okudu', en: 'Read an example' } };
      learn(project);
      learnChips(project);
      if (!project.items.length && !project.chips) return { text: 'The desk is empty.', line: { tr: 'Masaya baktı, boş', en: 'Looked at the desk, it is empty' }, saw: project };
      return { text: tellProject(project, items, desk.lang), line: { tr: 'Devreyi okudu', en: 'Read the circuit' }, saw: project };
    }),
    write_circuit: tool('write_circuit', 'Devreyi kuruyor', 'Building the circuit', (wish, { seen }) => put(wish as Change, seen)),
    write_chip: tool('write_chip', 'Bir çip yazıyor', 'Writing a chip', async (given, { seen }) => {
      const wish = given as unknown as ChipWish;
      const { before, items } = await still();
      guardChip(wish, seen, before, programs, items, desk.lang);
      const { project: after, told } = changeChip(before, wish, desk.lang);
      const line = tellChange(before, after);
      const changed = JSON.stringify(before) !== JSON.stringify(after);
      if (changed) desk.change(after, line);
      learnChips(after, [wish.name]);
      return { line, changed, saw: after, text: told.join('\n') };
    }),
    check_circuit: tool('check_circuit', 'Bağlantılara bakıyor', 'Checking the connections', async ({ file }) => {
      const { project, items } = await get(file);
      const found = checkProject(project, items).filter((f) => f.level !== 'info').length;
      return { text: verdict(project, items, desk.lang), line: found ? { tr: `Bağlantılara baktı, ${found} sorun buldu`, en: `Checked the connections and found ${found} ${found === 1 ? 'problem' : 'problems'}` } : { tr: 'Bağlantılara baktı, sorun yok', en: 'Checked the connections, no problem' } };
    }),
    run_circuit: tool('run_circuit', 'Devreyi çalıştırıyor', 'Running the circuit', async ({ file, ...how }, { signal }) => {
      const { project, items, check } = await get(file, triesPromises(how) ? PROMISED : desk.lang);
      if (!project.items.length) throw new Wrong('the desk is empty, there is nothing to run');
      const job: RunJob = { ...how, project, items: [...items.values()], check, lang: desk.lang };
      const done = desk.run ? await desk.run(job, signal) : runCircuit(job);
      const seconds = (lang: Lang) => done.seconds.toLocaleString(lang === 'tr' ? 'tr-TR' : 'en-US', { maximumSignificantDigits: 3 });
      const sees = (lang: Lang) => (done.sees ? `: ${done.sees[lang]}` : '');
      return {
        text: done.text,
        line: done.good ? { tr: `${seconds('tr')} saniye çalıştırdı, sorun yok${sees('tr')}`, en: `Ran it for ${seconds('en')} seconds, all right${sees('en')}` } : { tr: `${seconds('tr')} saniye çalıştırdı, sorun var`, en: `Ran it for ${seconds('en')} seconds, something is wrong` },
        ...(done.displays.length && { photos: await Promise.all(done.displays.map(async (d): Promise<Photo> => ({ type: 'image/png', data: await pngOf(d) }))) }),
      };
    }),
    find_examples: tool('find_examples', 'Örneklerde arıyor', 'Searching the examples', async ({ words }) => {
      const some = findExamples(await desk.examples(), String(words ?? ''));
      return { text: tellExamples(some, desk.lang, EXAMPLES), line: { tr: `Örneklere baktı, ${some.found.length} sonuç`, en: `Looked at the examples, ${some.found.length} found` } };
    }),
    explain_error: tool('explain_error', 'Hata sözlüğüne bakıyor', 'Looking the error up', async ({ message }) => ({ text: tellFaults(await desk.faults(), message as string, desk.lang), line: { tr: 'Hata sözlüğüne baktı', en: 'Looked the error up' } })),
    list_libraries: tool('list_libraries', 'Kütüphanelere bakıyor', 'Looking at the libraries', async ({ words }) => ({ text: tellLibraries(desk.parts, desk.lang, String(words ?? '').trim()), line: { tr: 'Kütüphanelere baktı', en: 'Looked at the libraries' } })),
    read_real_board: {
      name: 'read_real_board',
      title: 'Look at the real board',
      description: 'Watches the real board that the person has connected by cable or WiFi, and tells what its pins do: outputs, inputs, measured voltages, and what its program writes. It also names a wire that cannot be where the drawing has it. With compare the same program runs in the simulation beside it, and you learn pin by pin where the two differ. It only looks; nothing is sent to the board. Use it when the person says that the real circuit does not do what the one on the desk does, or after a program was loaded. Ask the person to press a button or turn a knob while you watch, if that matters',
      inputSchema: {
        type: 'object',
        properties: {
          seconds: { type: 'number', minimum: 0, maximum: 20, default: 5, description: 'How long to watch' },
          compare: { type: 'boolean', default: false, description: 'Run the program on the desk in the simulation for as long, and tell the differences' },
        },
        additionalProperties: false,
      },
      annotations: LOOKS,
      busy: { tr: 'Gerçek kartına bakıyor', en: 'Looking at your real board' },
      async run({ seconds, compare }, { signal }) {
        if (!desk.real) return { text: 'No real board can be connected here.', line: { tr: 'Bağlı bir kart bulamadı', en: 'Found no connected board' } };
        return desk.real({ seconds: (seconds as number | undefined) ?? 5, compare: compare === true }, signal);
      },
    },
    show_plan: {
      name: 'show_plan',
      title: 'Show a plan',
      description: 'Shows the person a plan as a card and waits for the answer. Use it before you build something with more than a few parts, and always when the person asked for a plan. Look the parts up first, so that every part in it exists. Three to seven steps, in the language of the person.',
      inputSchema: {
        type: 'object',
        properties: {
          title: { type: 'string', description: 'What will be built' },
          steps: {
            type: 'array',
            minItems: 1,
            maxItems: 12,
            items: {
              type: 'object',
              properties: { title: { type: 'string', description: 'What is done, in a few words' }, parts: { type: 'array', items: { type: 'string' }, description: 'Names of the parts of this step' }, why: { type: 'string', description: 'What it is good for, one short sentence' } },
              required: ['title'],
              additionalProperties: false,
            },
          },
        },
        required: ['steps'],
        additionalProperties: false,
      },
      annotations: LOOKS,
      busy: { tr: 'Plan hazırladı', en: 'Made a plan' },
      async run(given, { show }) {
        const { yes, words } = await show({ kind: 'plan', ...(given as { title?: string; steps: PlanStep[] }) });
        const said = words?.trim() ? ` In the words of the person: ${words.trim()}` : '';
        return yes
          ? { text: `The person said yes to the plan. Build it now.${said}`, line: { tr: 'Planı kabul ettin', en: 'You said yes to the plan' }, agreed: true }
          : { text: `The person said no to the plan, so nothing may be built.${said || ' Ask what should be different.'}`, line: { tr: 'Planı kabul etmedin', en: 'You said no to the plan' }, agreed: false };
      },
    },
    propose_repair: {
      name: 'propose_repair',
      title: 'Propose a repair',
      description: `Shows the person a repair of the circuit on the desk as a card. It is only carried out when they say yes. Use it once you know the cause; one repair at a time, as small as possible. It takes the same fields as a change to a circuit: ${specs.write_circuit.description.slice(specs.write_circuit.description.indexOf('What is not named'))}`,
      inputSchema: {
        type: 'object',
        properties: { title: { type: 'string', description: 'What is repaired, in a few words, in the language of the person' }, why: { type: 'string', description: 'The cause, in one or two simple sentences' }, ...WISH },
        required: ['title', 'why'],
        additionalProperties: false,
      },
      annotations: WRITES,
      busy: { tr: 'Bir onarım öneriyor', en: 'Proposing a repair' },
      async run({ title, why, ...rest }, { show, seen }) {
        const wish = rest as Change;
        const { before, after, items } = await afterwards(wish, seen);
        if (JSON.stringify(before) === JSON.stringify(after)) throw new Wrong('this changes nothing');
        const left = checkProject(after, items).filter((f) => f.level !== 'info');
        const { yes, words } = await show({ kind: 'repair', title: title as string, why: why as string, line: tellChange(before, after), project: after, left });
        const said = words?.trim() ? ` In the words of the person: ${words.trim()}` : '';
        if (!yes) return { text: `The person did not take the repair. The circuit is as it was.${said}`, line: { tr: 'Onarımı almadın', en: 'You did not take the repair' } };
        // The desk may look different by now, so the change is worked out once more. The person said yes to what the card showed.
        const done = await put(wish, before);
        return { ...done, text: `The person took the repair.${said} ${done.text}`, agreed: true };
      },
    },
    prepare_loading: {
      name: 'prepare_loading',
      title: 'Prepare the loading onto a real board',
      description: 'Shows the person a card. With yes the program opens its window for real boards, with this board chosen. Nothing is written to a board by that: the person presses the button in the window. You never see the window. Use it when the circuit is checked and the program was run.',
      inputSchema: {
        type: 'object',
        properties: {
          board: { type: 'string', maxLength: 200, description: 'Short name of the board on the desk, such as uno. Can be left out if there is only one' },
          what: { enum: ['save', 'once', 'look'], default: 'save', description: 'save: the program stays on the board. once: it runs without being stored, MicroPython only. look: only see what is on the board' },
          why: { type: 'string', description: 'What goes onto the board and what gets lost there, in one or two simple sentences, in the language of the person' },
        },
        required: ['why'],
        additionalProperties: false,
      },
      annotations: LOOKS,
      busy: { tr: 'Yüklemeyi hazırlıyor', en: 'Preparing the loading' },
      async run({ board, what, why }, { show }) {
        const project = desk.project();
        const items = withChips(await load(project.items.map((p) => p.item)), project);
        const named = project.items.filter((p) => (board === undefined ? runsSketches(items.get(p.item) ?? { kind: 'part' }) : p.uid === board));
        const [placed] = named;
        const item = placed && items.get(placed.item);
        if (!placed || !item) throw new Wrong(board === undefined ? 'there is no board with a program on the desk' : `there is no "${String(board)}" on the desk; read_circuit tells the short names`);
        if (named.length > 1) throw new Wrong(`there are several boards on the desk, name one of them in "board": ${named.map((p) => p.uid).join(', ')}`);
        if (runsLinux(item)) throw new Wrong('this board is a computer of its own, nothing is loaded onto it from here. The person copies the program and runs it on the board itself, for example with Thonny');
        if (!runsSketches(item)) throw new Wrong(`${placed.uid} is no board that runs a program`);
        const left = checkProject(project, items).filter((f) => f.level !== 'info');
        const { yes, words } = await show({ kind: 'load', title: nameOf(placed, item)[desk.lang], why: why as string, board: placed.uid, what: (what as 'save' | undefined) ?? 'save', left });
        const said = words?.trim() ? ` In the words of the person: ${words.trim()}` : '';
        return yes
          ? { text: `The window for real boards is open. Nothing is written yet, and you do not see what happens there. Tell in a few words what the person does in it, and ask for the words of the window if something goes wrong.${said}`, line: { tr: 'Karta yükleme penceresini açtın', en: 'You opened the window for real boards' }, agreed: true }
          : { text: `The person did not open the window.${said || ' Ask what is missing.'}`, line: { tr: 'Karta yükleme penceresini açmadın', en: 'You did not open the window for real boards' } };
      },
    },
  };
}
