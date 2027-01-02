import '../style-files.css';
import { FILE_ROOM, isIdf, isZip, kindOf, mainOf, textOf as readText, unzip, withoutFolder, wrongName, type Placed, type ProgramFile } from '@coff/project';
import { LIBRARY_FOLDER, type Language, type More } from '@coff/sketch';
import type { Text } from '@coff/catalog';
import { useDeferredValue, useImperativeHandle, useMemo, useRef, useState, type ReactNode, type Ref } from 'react';
import { allFiles, asFiles, findAll, firstLines, fullName, renamed, withMore, withoutFile, type OpenFile } from '../program.ts';
import { MOD } from '../files.ts';
import { app, edit, say, useText } from '../store.ts';
import { CODE } from '../texts-code.ts';
import { isCompiled } from '../code/compiled.ts';
import { FILES } from '../texts-files.ts';
import { MACHINE } from '../texts-machine.ts';
import { TREE } from '../texts-tree.ts';
import { T } from '../texts.ts';
import { Button } from './Button.tsx';
import { Icon } from './Icon.tsx';

interface Props {
  placed: Placed;
  language: Language;
  /** A Raspberry Pi or a micro:bit. They have no boot.py. */
  linux: boolean;
  code: string;
  more: More;
  /** The file that is open. */
  open: OpenFile;
  /** Files with something wrong in them. */
  bad: ReadonlySet<OpenFile>;
  onOpen: (file: OpenFile, line?: number, col?: number) => void;
  /** Files from the computer. While nothing was written, one of them becomes the program. */
  onBring: (files: ProgramFile[]) => void;
  /** Missing: no libraries go with this language. */
  onLibraries: (() => void) | undefined;
  /** Takes a compiled program. Missing: the board cannot run one. */
  onCompiled: ((file: File) => void) | undefined;
  /** Stands beside the button of the libraries. */
  children?: ReactNode;
  /** Files whose tab was closed. They are still there. */
  closed: readonly string[];
  onCloseTab: (name: string) => void;
  /** Files that changed since the project was opened or saved. */
  changed: ReadonlySet<OpenFile>;
  /** The tree with all files stands beside the program. */
  tree: boolean;
  onTree: (open: boolean) => void;
  handle: Ref<TabsHandle>;
}

export interface TabsHandle {
  add: () => void;
  find: () => void;
}

const filled = (t: Text, word: string): Text => ({ tr: t.tr.replace('{}', word), en: t.en.replace('{}', word) });
/** Files of the other language stay with the board, but would only be in the way here. */
export const belongs = (name: string, language: Language): boolean => (language === 'python' ? !['sketch', 'source', 'header', 'assembly'].includes(kindOf(name)) : language === 'assembly' ? !['sketch', 'source', 'python'].includes(kindOf(name)) : kindOf(name) !== 'python');

/** The files of a program in the order of the Arduino IDE, with what can be done to them. */
export function FileTabs({ placed, language, linux, code, more, open, bad, onOpen, onBring, onLibraries, onCompiled, closed, onCloseTab, changed, tree, onTree, handle, children }: Props) {
  const text = useText();
  const { uid } = placed;
  const [asking, setAsking] = useState<'add' | 'rename'>();
  const [seeking, setSeeking] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useImperativeHandle(handle, () => ({ add: () => setAsking('add'), find: () => setSeeking(true) }));
  /** Whoever works with the keyboard goes on at the button that opened the form. */
  const back = (row: string) => box.current?.querySelector<HTMLElement>(`${row} > [aria-expanded="true"]`)?.focus();
  const names = (placed.files ?? []).map((f) => f.name).filter((n) => belongs(n, language));
  const foreign = open?.startsWith(LIBRARY_FOLDER) ? open : undefined;
  const own = open !== undefined && !foreign ? open : undefined;

  const remove = (name: string) => {
    const file = placed.files?.find((f) => f.name === name);
    if (!file) return;
    onOpen(undefined);
    // The button goes away with the file.
    box.current?.querySelector<HTMLElement>('.file-tab')?.focus();
    edit(withoutFile(app().history.now, uid, name));
    const { id } = app();
    say(filled(FILES.removed, name), {
      label: T.undo,
      run: () => {
        say(null);
        if (app().id !== id) return;
        edit(withMore(app().history.now, uid, [file]));
        onOpen(name);
      },
    });
  };
  const tab = (name: OpenFile, label: string, title?: string) => (
    <span key={label} className="file-tab-box" data-open={name === open || undefined} onAuxClick={(e) => e.button === 1 && name !== undefined && (e.preventDefault(), onCloseTab(name))}>
      <button type="button" className="file-tab" aria-current={name === open ? 'true' : undefined} title={title} onClick={() => (setAsking(undefined), onOpen(name))} onKeyDown={(e) => e.key === 'F2' && name === own && name !== undefined && setAsking('rename')} onDoubleClick={() => name !== undefined && name === own && setAsking('rename')}>
        {label}
        {bad.has(name) && <i className="file-bad" role="img" aria-label={text(TREE.broken)} title={text(TREE.broken)} />}
        {changed.has(name) && <i className="file-changed" role="img" aria-label={text(TREE.changed)} title={text(TREE.changed)} />}
      </button>
      {name !== undefined && <Button look="plain" icon="close" label={text(filled(TREE.closeTab, label))} onClick={() => onCloseTab(name)} />}
    </span>
  );
  return (
    <div className="code-files" ref={box}>
      <nav aria-label={text(FILES.files)}>
        {(names.length > 0 || tree) && <Button look="plain" icon="tree" label={text(tree ? TREE.hide : TREE.show)} aria-pressed={tree} onClick={() => onTree(!tree)} />}
        <div className="file-row">
          {tab(undefined, mainOf(language, isIdf(code, placed.files)), text(FILES.main))}
          {names.filter((n) => n === open || !closed.includes(n)).map((n) => tab(n, n))}
          {foreign && tab(foreign, foreign.slice(LIBRARY_FOLDER.length), text(FILES.library))}
          {own && !tree && <Button look="plain" icon="pen" label={`${text(FILES.rename)} (F2)`} aria-expanded={asking === 'rename'} onClick={() => setAsking(asking === 'rename' ? undefined : 'rename')} />}
          {own && !tree && <Button look="plain" icon="trash" label={text(filled(FILES.remove, own))} onClick={() => remove(own)} />}
          <Button look="plain" icon="plus" label={text(FILES.add)} aria-expanded={asking === 'add'} onClick={() => setAsking(asking === 'add' ? undefined : 'add')} />
        </div>
        {names.length > 0 && <Button look="plain" icon="search" label={text(FILES.findAll)} aria-expanded={seeking} onClick={() => setSeeking(!seeking)} />}
        {children}
        {onLibraries && (
          <button type="button" className="file-libraries" title={text(FILES.librariesHint)} onClick={onLibraries}>
            <Icon name="book" />
            <span>{text(FILES.libraries)}</span>
          </button>
        )}
      </nav>
      {asking && (asking === 'add' || own) && (
        <NameForm
          key={asking}
          start={asking === 'rename' ? own! : ''}
          linux={linux}
          others={(placed.files ?? []).map((f) => f.name).filter((n) => asking === 'add' || n !== own)}
          language={language}
          onBring={asking === 'add' ? onBring : undefined}
          onCompiled={onCompiled}
          onClose={() => (back('.file-row'), setAsking(undefined))}
          onName={(name) => {
            back('.file-row');
            setAsking(undefined);
            if (asking === 'rename') {
              if (name !== own) edit(renamed(app().history.now, uid, own!, name));
              return onOpen(name);
            }
            addFile(placed, name, onOpen);
          }}
        />
      )}
      {seeking && <FindFiles code={code} more={language === 'assembly' ? { files: more.files } : more} language={language} onOpen={onOpen} onClose={() => (back('nav'), setSeeking(false))} />}
    </div>
  );
}

/** Puts a new file beside the program and opens it at its first empty line. */
export function addFile(placed: Placed, name: string, onOpen: Props['onOpen']): void {
  if ((placed.files?.length ?? 0) >= FILE_ROOM.files) return say(FILES.tooMany);
  const first = firstLines(name, placed.files);
  edit(withMore(app().history.now, placed.uid, [{ name, text: first }]));
  onOpen(name, first.split('\n').length);
}

function NameForm({ start, others, language, linux, onName, onBring, onCompiled, onClose }: { start: string; others: readonly string[]; language: Language; linux: boolean; onName: (name: string) => void; onBring: ((files: ProgramFile[]) => void) | undefined; onCompiled: Props['onCompiled']; onClose: () => void }) {
  const text = useText();
  const [python, chip] = [language === 'python', language === 'assembly'];
  const [typed, setTyped] = useState(start);
  const [wrong, setWrong] = useState<Text>();
  const input = useRef<HTMLInputElement>(null);
  const take = async (files: readonly File[]) => {
    const made = onCompiled && files.find((f) => isCompiled(f.name));
    if (made) return onClose(), onCompiled(made);
    const found = await takePicked(files);
    if (!found.length) return;
    onClose();
    onBring!(found);
  };
  return (
    <form
      className="file-form"
      onKeyDown={(e) => e.key === 'Escape' && (e.stopPropagation(), onClose())}
      onSubmit={(e) => {
        e.preventDefault();
        const name = fullName(typed, python, start || (chip ? '.S' : ''));
        const bad = wrongName(name, language, others);
        setWrong(bad);
        if (!bad) onName(name);
      }}
    >
      <div>
        <input autoFocus value={typed} aria-label={text(FILES.name)} aria-invalid={!!wrong} placeholder={python ? text(FILES.sample) : chip ? 'music.S' : 'Lamp.h'} spellCheck={false} autoCapitalize="off" autoComplete="off" onChange={(e) => (setTyped(e.target.value), setWrong(undefined))} />
        <button type="submit" className="button main">
          <span>{text(start ? FILES.save : FILES.create)}</span>
        </button>
        {onBring && <Button icon="open" label={text(FILES.fromComputer)} onClick={() => input.current?.click()} />}
        <Button look="plain" icon="close" label={text(FILES.cancel)} onClick={onClose} />
        {onBring && <input ref={input} type="file" multiple hidden onChange={(e) => (void take([...(e.target.files ?? [])]), (e.target.value = ''))} />}
      </div>
      {wrong ? (
        <p role="alert" className="file-wrong">
          {text(wrong)}
        </p>
      ) : (
        <p>{start ? kindOf(start) === 'header' && text(FILES.renameHint) : `${text(linux ? FILES.addHintLinux : python ? FILES.addHintPython : chip ? MACHINE.addHint : FILES.addHint)} ${text(FILES.jumpHint).replace('{}', MOD.replace('+', ''))}`}</p>
      )}
    </form>
  );
}

/** Texts out of files and archives that a person picked. */
export async function readPicked(files: readonly File[]): Promise<{ found: ProgramFile[]; lost: string[] }> {
  const found: { name: string; text: string }[] = [];
  const lost: string[] = [];
  for (const f of files.slice(0, FILE_ROOM.files)) {
    try {
      if (f.size > FILE_ROOM.all) throw new Error('too big');
      const data = new Uint8Array(await f.arrayBuffer());
      // An archive of a sketch has its folder around it.
      const loose = isZip(data) ? withoutFolder(await unzip(data, (n) => kindOf(n) !== 'other'), /\.(ino|py|h|cpp|s|asm)$/i) : [{ name: f.name.normalize('NFC'), data }];
      for (const l of loose) {
        const text = l.data.length <= FILE_ROOM.file * 3 ? readText(l.data, kindOf(l.name) !== 'other') : undefined;
        if (text === undefined || text.length > FILE_ROOM.file) lost.push(l.name);
        else found.push({ name: l.name, text });
      }
    } catch {
      lost.push(f.name);
    }
  }
  const good = asFiles(found);
  return { found: good, lost: [...lost, ...found.filter((f) => !good.some((g) => g.name === f.name)).map((f) => f.name)] };
}

/** The same, and says which ones cannot be used. */
export async function takePicked(files: readonly File[]): Promise<ProgramFile[]> {
  const { found, lost } = await readPicked(files);
  if (lost.length) say(filled(FILES.notText, lost.slice(0, 5).join(', ')));
  return found;
}

const MOST = 200;

/** Searches all files of the program at once. */
function FindFiles({ code, more, language, onOpen, onClose }: { code: string; more: More; language: Language; onOpen: Props['onOpen']; onClose: () => void }) {
  const text = useText();
  const [typed, setTyped] = useState(() => getSelection()?.toString().split('\n')[0]!.slice(0, 80) ?? '');
  const [exact, setExact] = useState(false);
  const words = useDeferredValue(typed);
  const files = useMemo(() => allFiles(code, more, language === 'python').filter((f) => f.file === undefined || belongs(f.file, language)), [code, more.files, more.libraries, language]);
  const hits = useMemo(() => findAll(files, words, exact, MOST), [files, words, exact]);
  const name = (file: OpenFile) => file?.replace(LIBRARY_FOLDER, '') ?? mainOf(language, isIdf(code, more.files));
  return (
    <div className="file-find" role="search" onKeyDown={(e) => e.key === 'Escape' && (e.stopPropagation(), onClose())}>
      <div>
        <input autoFocus value={typed} type="search" aria-label={text(FILES.findAll)} placeholder={text(FILES.findAll)} spellCheck={false} onChange={(e) => setTyped(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && hits[0] && onOpen(hits[0].file, hits[0].line, hits[0].from + 1)} />
        <button type="button" aria-pressed={exact} title={text(CODE.exact)} aria-label={text(CODE.exact)} onClick={() => setExact(!exact)}>
          Aa
        </button>
        <span role="status">{!words ? '' : !hits.length ? text(FILES.foundNone) : hits.length === 1 ? text(FILES.foundOne) : text(hits.length === MOST ? FILES.foundMost : FILES.found).replace('{}', String(hits.length))}</span>
        <Button look="plain" icon="close" label={text(T.close)} onClick={onClose} />
      </div>
      {hits.length > 0 && (
        <ul>
          {hits.map((h, i) => (
            <li key={i}>
              <button type="button" onClick={() => onOpen(h.file, h.line, h.from + 1)}>
                <b>
                  {name(h.file)}:{h.line}
                </b>
                <code>
                  {h.text.slice(Math.max(0, h.from - 40), h.from).trimStart()}
                  <mark>{h.text.slice(h.from, h.from + h.length)}</mark>
                  {h.text.slice(h.from + h.length, h.from + h.length + 80)}
                </code>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
