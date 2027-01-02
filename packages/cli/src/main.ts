import { libraryLines, lineOf, PROMISED, tellExamples, tellFindings, tellItem, tellReport, Wrong, type Report } from '@coff/assistant';
import type { Item, Lang } from '@coff/catalog';
import { checkProject, tellCircuit, withFiles, type Finding, type OwnLibrary } from '@coff/project';
import { boardOf, covered, runsLinux, runsSketches, searchBuiltIn, shelfOf, speaksChip, speaksPython } from '@coff/sketch';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { inWords, readLibrary, readSource, withLibraries } from './folder.ts';
import { init, put, sendBack } from './init.ts';
import { serve } from './mcp.ts';
import { isScenario, open, openScenario, read, type Opened } from './open.ts';
import { Shelf } from './shelf.ts';
import { draw, examples } from './tools.ts';
import { work } from './work.ts';

/** What the command gives back to the shell. */
export const EXIT = { good: 0, wrong: 1, misuse: 2, late: 3 } as const;

const HELP = {
  en: `coff: circuits and their programs without a window

  coff check <circuit...>          looks for mistakes in the wiring
  coff run <circuit>               switches the power on and tells what happens
      --for <seconds>              how long it runs (1)
      --program [board=]<file>     takes the program from an .ino or .py file, or from a folder with all its files;
                                   for AVR boards also .S or .asm, and compiled .hex, .elf or .bin
      --library <zip or folder>    adds a library that is not built in (more than once is fine)
      --send <text>                types this into the serial window
      --expect <text>              fails unless the program prints this (more than once is fine)
      --reject <text>              fails if the program prints this
      --measure <part.pin>         measures volts, current and frequency
      --vcd <file>                 records the measured pins for a logic analyser
  coff test [file or folder...]    runs tests from *.check.json files, or the promises of an example
                                   (a *.test.yaml of Wokwi next to its diagram.json works too)
      --update                     writes the pictures of displays anew
  coff tell <circuit>              the circuit in words
  coff draw <circuit> <file>       a drawing as .svg, or as an .html page that shows where each pin goes
  coff find <words>                searches the catalogue
  coff part <id>                   pins, limits and wiring of a part
  coff boards | libraries | examples
  coff init <folder>               a folder for git with a circuit, a program, a test and a workflow
      --board <id> | --from <circuit>
  coff export <circuit> <to>       the circuit as a project of Wokwi, in a folder or a .zip file
  coff mcp [folder]                lets an assistant build and run circuits in this folder (Model Context Protocol)

A circuit is a .coff file, the folder of a project, a page saved by Coff.dev, a diagram.json of Wokwi or example:<name>.
Everywhere: --lang tr|en, --json, --limit <seconds of real time> (60)
Exit codes: 0 all right, 1 something is wrong with the circuit, 2 wrong use, 3 it took too long
`,
  tr: `coff: penceresiz devre ve program çalıştırma

  coff check <devre...>            bağlantı hatalarını arar
  coff run <devre>                 güç verir ve ne olduğunu anlatır
      --for <saniye>               ne kadar çalışsın (1)
      --program [kart=]<dosya>     programı bir .ino ya da .py dosyasından ya da bütün dosyalarıyla bir klasörden alır;
                                   AVR kartlarında .S, .asm ve derlenmiş .hex, .elf, .bin de olur
      --library <zip ya da klasör> hazır gelmeyen bir kütüphaneyi ekler (birden çok olabilir)
      --send <yazı>                seri porta bunu yazar
      --expect <yazı>              program bunu yazmazsa hata verir (birden çok olabilir)
      --reject <yazı>              program bunu yazarsa hata verir
      --measure <parça.pin>        gerilimi, akımı ve sıklığı ölçer
      --vcd <dosya>                ölçülen pinleri mantık analizörü için kaydeder
  coff test [dosya ya da klasör...]  *.check.json dosyalarındaki sınamaları ya da bir örneğin sözlerini dener
                                   (diagram.json yanındaki Wokwi *.test.yaml dosyaları da olur)
      --update                     ekran resimlerini yeniden yazar
  coff tell <devre>                devreyi yazıyla anlatır
  coff draw <devre> <dosya>        .svg çizim ya da pinlerin nereye gittiğini gösteren .html sayfa
  coff find <sözcükler>            katalogda arar
  coff part <ad>                   bir parçanın pinleri, sınırları ve bağlantısı
  coff boards | libraries | examples
  coff init <klasör>               git için devre, program, sınama ve iş akışı olan bir klasör
      --board <kart> | --from <devre>
  coff export <devre> <yer>        devreyi Wokwi projesi olarak bir klasöre ya da .zip dosyasına yazar
  coff mcp [klasör]                bir yapay zekâ yardımcısının bu klasörde devre kurup çalıştırmasını sağlar (MCP)

Devre: .coff dosyası, bir projenin klasörü, Coff.dev'in kaydettiği sayfa, Wokwi'nin diagram.json dosyası ya da example:<ad>.
Her yerde: --lang tr|en, --json, --limit <gerçek saniye> (60)
Çıkış kodları: 0 sorun yok, 1 devrede sorun var, 2 yanlış kullanım, 3 çok uzun sürdü
`,
};

const OPTIONS = {
  help: { type: 'boolean', short: 'h' },
  version: { type: 'boolean' },
  lang: { type: 'string' },
  json: { type: 'boolean' },
  limit: { type: 'string' },
  for: { type: 'string' },
  program: { type: 'string', multiple: true },
  library: { type: 'string', multiple: true },
  send: { type: 'string' },
  expect: { type: 'string', multiple: true },
  reject: { type: 'string', multiple: true },
  measure: { type: 'string', multiple: true },
  vcd: { type: 'string' },
  update: { type: 'boolean' },
  board: { type: 'string' },
  from: { type: 'string' },
  light: { type: 'boolean' },
} as const;

/** A test file: a circuit, where its programs are, and what has to happen. */
interface TestFile {
  circuit?: unknown;
  program?: unknown;
  /** Archives or folders. */
  libraries?: unknown;
  check?: unknown;
  seconds?: unknown;
}

const shelf = new Shelf();

const TEST = /\.check\.json$/;
/** Other files that end in .yaml have nothing to do with circuits, so in a folder only these count, and only next to a diagram. */
const THEIRS = /\.test\.ya?ml$/;
/** Folders in which nobody keeps tests of their own. */
const SKIPPED = new Set(['node_modules', '.git', 'dist', 'build']);

const testsIn = (path: string): string[] =>
  readdirSync(path, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? (SKIPPED.has(e.name) ? [] : testsIn(join(path, e.name))) : TEST.test(e.name) || (THEIRS.test(e.name) && existsSync(join(path, 'diagram.json'))) ? [join(path, e.name)] : [])).sort();

/** Puts programs from files onto the boards of a circuit: `blink.ino` where there is one board, `uno=blink.ino` for more. */
function withPrograms(opened: Opened, files: readonly [board: string | undefined, path: string][], lang: Lang, libraries: readonly OwnLibrary[] = []): Opened {
  const t = (tr: string, en: string) => (lang === 'tr' ? tr : en);
  const boards = opened.project.items.filter((p) => runsSketches(opened.items.get(p.item)!));
  const all = new Map(files.map(([word, path]) => {
    const board = word === undefined ? (boards.length === 1 ? boards[0] : undefined) : boards.find((p) => p.uid === word || p.name === word || p.item === word);
    if (!board) throw new Wrong(t(`program hangi karta? Kartlar: ${boards.map((b) => b.uid).join(', ') || 'yok'}`, `which board is the program for? Boards: ${boards.map((b) => b.uid).join(', ') || 'none'}`));
    const { language: _, ...rest } = board;
    const { code, files, language } = readSource(path, lang);
    if (runsLinux(opened.items.get(board.item)) && language !== 'python') throw new Wrong(t(`${board.item} Arduino programı çalıştırmaz. Python 3 ile yazılmış bir .py dosyası ya da içinde main.py olan bir klasör ver`, `${board.item} runs no Arduino programs. Give it a .py file with Python 3, or a folder with a main.py`));
    return [board, withFiles({ ...rest, code, ...(language && { language }) }, files)];
  }));
  const speaks = [...all.values(), ...boards].find((p) => p.language === 'python');
  const ready = libraries.flatMap((l) => covered(l, speaks && shelfOf(opened.items.get(speaks.item)!, 'python')));
  const notes = ready.length ? [...opened.notes, t(`hazır geldiği için hazır olanı kullanıldı: ${ready.join(', ')}`, `built in already, so the built-in one is used: ${ready.join(', ')}`)] : opened.notes;
  return { ...opened, notes, project: withLibraries({ ...opened.project, items: opened.project.items.map((p) => all.get(p) ?? p) }, libraries) };
}

/** Marks in the list of changes on GitHub, where the log is easily missed. */
const escape = (s: string) => s.replaceAll('%', '%25').replaceAll('\r', '%0D').replaceAll('\n', '%0A');
const mark = (file: string, words: string[]): string[] => (process.env.GITHUB_ACTIONS === 'true' ? words.map((w) => `::error file=${escape(file).replaceAll(':', '%3A').replaceAll(',', '%2C')}::${escape(w)}`) : []);

/** Without the live objects that only the program itself needs. */
const plain = ({ trial: _, called: __, vcd: ___, ...report }: ReturnType<typeof work>): Report => report;

/** What was left out while reading, where there is something. */
const told = ({ notes }: { notes: readonly string[] }): { notes?: readonly string[] } => (notes.length ? { notes } : {});

export async function main(words: string[], say: (text: string) => void = (text) => void process.stdout.write(`${text}\n`), complain: (text: string) => void = (text) => void process.stderr.write(`${text}\n`)): Promise<number> {
  let lang: Lang = /^tr\b/i.test(process.env.LC_ALL ?? process.env.LANG ?? Intl.DateTimeFormat().resolvedOptions().locale) ? 'tr' : 'en';
  const t = (tr: string, en: string) => (lang === 'tr' ? tr : en);
  try {
    let parsed;
    try {
      parsed = parseArgs({ args: words, options: OPTIONS, allowPositionals: true });
    } catch (e) {
      throw new Wrong((e as Error).message);
    }
    const { values: v, positionals: [task, ...rest] } = parsed;
    if (v.lang !== undefined && v.lang !== 'tr' && v.lang !== 'en') throw new Wrong('--lang tr | en');
    if (v.lang) lang = v.lang;
    const version = (JSON.parse(readFileSync(shelf.file('apps/desktop/package.json'), 'utf8')) as { version: string }).version;
    if (v.version) return say(version), EXIT.good;
    if (v.help || task === undefined || task === 'help') return say(HELP[lang]), task === undefined && !v.help ? EXIT.misuse : EXIT.good;

    const seconds = (text: string | undefined, name: string): number | undefined => {
      const n = text === undefined ? undefined : Number(text);
      if (n !== undefined && !(n >= 0 && Number.isFinite(n))) throw new Wrong(t(`${name} bir sayı olmalı`, `${name} has to be a number`));
      return n;
    };
    const patience = (seconds(v.limit, '--limit') ?? 60) * 1000;
    const need = (tr: string, en: string): string => rest[0] ?? (() => { throw new Wrong(`coff ${task} ${t(tr, en)}`); })();
    /** The files that were written. */
    const wrote = (files: readonly string[], notes: readonly string[] = []) => {
      if (v.json) return say(JSON.stringify({ files, ...told({ notes }) }, null, 1));
      for (const note of notes) complain(note);
      for (const file of files) say(file);
    };
    const added = async (paths: readonly string[] = []): Promise<OwnLibrary[]> => (await Promise.all(paths.map((p) => readLibrary(p, lang)))).flat();
    const items = (list: Item[]) => (v.json ? say(JSON.stringify(list.map(({ id, kind, brand, name, title, category, summary, chip }) => ({ id, kind, brand, name, title, category, summary, chip })), null, 1)) : list.forEach((i) => say(lineOf(i, lang))));

    switch (task) {
      case 'check': {
        need('<devre...>', '<circuit...>');
        let code: number = EXIT.good;
        const all: { file: string; findings: Finding[]; notes?: readonly string[] }[] = [];
        for (const file of rest) {
          const opened = open(file, shelf, lang);
          const findings = checkProject(opened.project, opened.items);
          // A note does not stop anything from working.
          const bad = findings.filter((f) => f.level !== 'info');
          if (bad.length) code = EXIT.wrong;
          all.push({ file, findings, ...told(opened) });
          if (v.json) continue;
          for (const note of opened.notes) complain(note);
          say(`${bad.length ? '✗' : '✓'} ${file}`);
          for (const line of tellFindings(findings, lang)) say(`    ${line}`);
          for (const line of mark(file, tellFindings(bad, lang))) say(line);
        }
        if (v.json) say(JSON.stringify(all, null, 1));
        return code;
      }
      case 'run': {
        const file = need('<devre>', '<circuit>');
        const opened = withPrograms(open(file, shelf, lang), (v.program ?? []).map((p) => (/^([^=]+)=(.+)$/.exec(p)?.slice(1) as [string, string] | undefined) ?? [undefined, p]), lang, await added(v.library));
        const done = work(opened, { lang, seconds: seconds(v.for, '--for') ?? 1, steps: [], send: v.send, measure: v.measure, vcd: v.vcd, patience });
        const printed = done.printed.map((p) => p.text).join('');
        for (const w of v.expect ?? []) if (!printed.includes(w)) done.problems.push(t(`"${w}" yazılmadı`, `"${w}" was not printed`));
        for (const w of v.reject ?? []) if (printed.includes(w)) done.problems.push(t(`"${w}" yazıldı`, `"${w}" was printed`));
        done.good &&= !done.problems.length;
        if (!v.json) for (const note of opened.notes) complain(note);
        say(v.json ? JSON.stringify({ ...plain(done), ...told(opened) }, null, 1) : tellReport(done, lang));
        if (!v.json) for (const line of mark(file, done.problems)) say(line);
        return done.late ? EXIT.late : done.good ? EXIT.good : EXIT.wrong;
      }
      case 'test': {
        const files = (rest.length ? rest : ['.']).flatMap((path) => (!path.startsWith('example:') && statSync(path, { throwIfNoEntry: false })?.isDirectory() ? testsIn(path) : [path]));
        if (!files.length) throw new Wrong(t('*.check.json dosyası yok', 'there is no *.check.json file'));
        let code: number = EXIT.good;
        const all: ({ file: string; notes?: readonly string[] } & Report)[] = [];
        for (const file of files) {
          let opened: Opened;
          let steps: unknown;
          let after: number | undefined;
          if (TEST.test(file)) {
            let data: TestFile;
            try {
              data = JSON.parse(read(file, lang)) as TestFile;
            } catch (e) {
              throw e instanceof Wrong ? e : new Wrong(`${file}: ${(e as Error).message}`);
            }
            if (typeof data?.circuit !== 'string') throw new Wrong(t(`${file}: "circuit" devre dosyasının adı olmalı`, `${file}: "circuit" has to be the name of a circuit file`));
            const near = (path: string) => resolve(dirname(file), path);
            const words = (v: unknown): v is string[] => Array.isArray(v) && v.every((w) => typeof w === 'string');
            if (data.program !== undefined && typeof data.program !== 'string' && (typeof data.program !== 'object' || Array.isArray(data.program) || !words(Object.values(data.program ?? [0])))) throw new Wrong(t(`${file}: "program" bir dosyanın adı ya da { "kart": "dosya" } olmalı`, `${file}: "program" has to be the name of a file or { "board": "file" }`));
            if (data.libraries !== undefined && !words(data.libraries)) throw new Wrong(t(`${file}: "libraries" dosya adlarının listesi olmalı`, `${file}: "libraries" has to be a list of file names`));
            if (Array.isArray(data.check) && !data.check.length) throw new Wrong(t(`${file}: "check" boş, denenecek bir şey yok`, `${file}: "check" is empty, there is nothing to try`));
            const programs = typeof data.program === 'string' ? [[undefined, near(data.program)] as [undefined, string]] : Object.entries((data.program ?? {}) as Record<string, string>).map(([board, path]): [string, string] => [board, near(path)]);
            opened = withPrograms(open(data.circuit.startsWith('example:') ? data.circuit : near(data.circuit), shelf, lang, data.check ? lang : PROMISED), programs, lang, await added([...(v.library ?? []), ...(data.libraries ?? []).map(near)]));
            steps = data.check ?? opened.check ?? [{ run: 1 }];
            after = typeof data.seconds === 'number' ? data.seconds : undefined;
          } else {
            opened = isScenario(file) ? openScenario(file, shelf, lang) : open(file, shelf, lang, PROMISED);
            steps = opened.check ?? [{ run: 1 }];
          }
          if (!v.json) for (const note of opened.notes) complain(note);
          const findings = checkProject(opened.project, opened.items).filter((f) => f.level !== 'info');
          let done: ReturnType<typeof work>;
          try {
            done = work(opened, { lang, steps, seconds: after, patience, folder: dirname(file), update: v.update });
          } catch (e) {
            throw e instanceof Wrong ? new Wrong(e.message.split('\n').map((line) => `${file}: ${line}`).join('\n')) : e;
          }
          done.problems.unshift(...tellFindings(findings, lang));
          done.good &&= !done.problems.length;
          if (done.late) code = EXIT.late;
          else if (!done.good && code === EXIT.good) code = EXIT.wrong;
          const shown = relative('.', file) || file;
          all.push({ file: shown, ...plain(done), ...told(opened) });
          if (v.json) continue;
          say(`${done.good ? '✓' : '✗'} ${file.startsWith('example:') ? file : shown} (${t(`devrede ${done.seconds} s, ${done.took} s sürdü`.replaceAll('.', ','), `${done.seconds} s in the circuit, took ${done.took} s`)})`);
          if (done.good) continue;
          const lines = [...done.problems, ...done.steps.flatMap((s) => s.problems.map((p) => `${s.name}: ${p}`))];
          for (const line of lines) say(`    ${line}`);
          for (const line of mark(shown, lines)) say(line);
        }
        if (v.json) say(JSON.stringify(all, null, 1));
        else if (files.length > 1) say(t(`${files.length} sınamadan ${all.filter((r) => r.good).length} tanesi geçti`, `${all.filter((r) => r.good).length} of ${files.length} tests passed`));
        return code;
      }
      case 'tell': {
        const { project, items: known, notes } = open(need('<devre>', '<circuit>'), shelf, lang);
        const words = tellCircuit(project, known, lang).replace(/\n## [^\n]*\n$/, '');
        if (!v.json) for (const note of notes) complain(note);
        say(v.json ? JSON.stringify({ text: words, ...told({ notes }) }, null, 1) : words);
        return EXIT.good;
      }
      case 'draw': {
        const usage = ['<devre> <dosya.svg ya da dosya.html>', '<circuit> <file.svg or file.html>'] as const;
        const [circuit, to] = [need(...usage), rest[1]];
        if (!to || !/\.(svg|html?)$/i.test(to)) throw new Wrong(`coff draw ${t(...usage)}`);
        const opened = open(circuit, shelf, lang);
        draw(opened, to, lang, !v.light);
        wrote([to], opened.notes);
        return EXIT.good;
      }
      case 'find': {
        const { found, instead } = shelf.search([need('<sözcükler>', '<words>'), ...rest.slice(1)].join(' '), { lang });
        if (instead && !v.json) complain(t(`yazdığın bulunamadı, "${instead}" için bulunanlar:`, `what you typed was not found, results for "${instead}":`));
        items(found);
        return found.length ? EXIT.good : EXIT.wrong;
      }
      case 'part': {
        const id = need('<ad>', '<id>');
        const item = shelf.get(id);
        const near = item ? [] : shelf.near(id, lang);
        if (!item) throw new Wrong(t(`katalogda "${id}" yok${near.length ? `. Benzerleri: ${near.join(', ')}` : ''}`, `the catalogue has no "${id}"${near.length ? `. Like it: ${near.join(', ')}` : ''}`));
        say(v.json ? JSON.stringify(item, null, 1) : tellItem(item, lang));
        return EXIT.good;
      }
      case 'boards': {
        const boards = shelf.all.filter(runsSketches);
        if (v.json) say(JSON.stringify(boards.map((i) => ({ id: i.id, chip: i.chip, family: boardOf(i)!.chip.family, python: speaksPython(i), assembly: speaksChip(boardOf(i)) })), null, 1));
        else for (const i of boards) say(`${i.id}  ${i.chip}${runsLinux(i) ? ', Python 3' : speaksPython(i) ? ', MicroPython' : ''}${speaksChip(boardOf(i)) ? ', assembly' : ''}`);
        return EXIT.good;
      }
      case 'libraries': {
        const found = searchBuiltIn(rest.join(' '));
        say(v.json ? JSON.stringify(found.map(({ name, heads, about, language, chips }) => ({ name, heads, about: about[lang], language, ...(chips && { chips }) })), null, 1) : libraryLines(found, lang).join('\n') || t('Böyle bir kütüphane hazır gelmiyor. Kendininkini "--library" ile ekleyebilirsin.', 'No such library is built in. You can add your own with "--library".'));
        return found.length ? EXIT.good : EXIT.wrong;
      }
      case 'examples': {
        const list = examples(shelf, lang);
        if (v.json) say(JSON.stringify(list.map(({ id, title, summary }) => ({ id, title, summary })), null, 1));
        else say(tellExamples({ found: list }, lang));
        return EXIT.good;
      }
      case 'init': {
        const { files, notes } = init(need('<klasör>', '<folder>'), { from: v.from, board: v.board }, shelf, lang);
        wrote(files.map((file) => join(rest[0]!, file)), notes);
        return EXIT.good;
      }
      case 'export': {
        const usage = ['<devre> <klasör ya da dosya.zip>', '<circuit> <folder or file.zip>'] as const;
        const [circuit, to] = [need(...usage), rest[1]];
        if (!to) throw new Wrong(`coff export ${t(...usage)}`);
        const opened = open(circuit, shelf, lang);
        const { files, notes } = sendBack(opened);
        wrote(put(files, to, lang), [...opened.notes, ...notes.map((n) => n[lang])]);
        return EXIT.good;
      }
      case 'mcp':
        await serve(shelf, rest[0] ?? '.', lang, version);
        return EXIT.good;
      default:
        throw new Wrong(t(`"${task}" diye bir komut yok. "coff help" hepsini gösterir`, `there is no command "${task}". "coff help" shows all of them`));
    }
  } catch (e) {
    // A disk that is full, a folder in which nobody may write: no mistake of this program.
    if (!(e instanceof Wrong) && !(e as NodeJS.ErrnoException).syscall) throw e;
    complain(e instanceof Wrong ? e.message : inWords(e as NodeJS.ErrnoException, lang));
    return EXIT.misuse;
  }
}
