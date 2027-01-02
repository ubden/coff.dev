import '../style-files.css';
import { fold, type Item, type Text } from '@coff/catalog';
import { examplesOf, factsOf, headsOf, layoutOf, withFiles, type LibraryExample, type OwnLibrary, type Placed, type Project } from '@coff/project';
import { boardOf, boardsWith, BUILT_IN, covered, LIBRARY_FOLDER, LIBRARY_KINDS, runsLinux, searchBuiltIn, shelfOf, type BuiltIn, type Language } from '@coff/sketch';
import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import type { Block, Edit } from '../code/types.ts';
import { useBlocks } from '../content.ts';
import { useExamples } from '../examples.ts';
import { bringIn, forgetLibrary, hindrance, keepLibraries, keptLibraries, lineFor, pickedLibraries, withLibraries, withoutLibrary } from '../libraries.ts';
import type { OpenFile } from '../program.ts';
import { app, edit, say, useApp, useText } from '../store.ts';
import { FILES, LIBRARY_KIND } from '../texts-files.ts';
import { SHOP } from '../texts-library.ts';
import { T } from '../texts.ts';
import { Button } from './Button.tsx';
import { FindLibrary } from './FindLibrary.tsx';
import { Icon } from './Icon.tsx';
import { SearchField } from './Shelf.tsx';

interface Props {
  project: Project;
  placed: Placed;
  item: Item;
  language: Spoken;
  /** The program of the board as it stands in the editor. */
  source: string;
  /** What to look for at once. */
  first?: string;
  onWrite: (edit: Edit) => void;
  onOpen: (file: OpenFile, line?: number, col?: number) => void;
  /** Shows the ready blocks with these words in their search. */
  onBlock: (words: string) => void;
  onClose: () => void;
}

/** Programs for the chip itself take no libraries. */
type Spoken = Exclude<Language, 'assembly' | 'compiled'>;
const LANGUAGE = { arduino: 'Arduino', python: 'MicroPython', linux: 'Python 3', microbit: 'MicroPython, micro:bit' } as const;
/** More than this helps nobody to choose. */
const FEW = 4;
const filled = (t: Text, ...words: string[]): Text => words.reduce((now, w) => ({ tr: now.tr.replace('{}', w), en: now.en.replace('{}', w) }), t);

/** All libraries: those that are built in, and those that a person adds. */
export function Libraries({ project, placed, item, language, source, first = '', onWrite, onOpen, onBlock, onClose }: Props) {
  const text = useText();
  const lang = useApp((s) => s.lang);
  const box = useRef<HTMLDialogElement>(null);
  const [query, setQuery] = useState(first);
  const [open, setOpen] = useState<string>();
  const [kept, setKept] = useState<OwnLibrary[]>([]);
  const [told, setTold] = useState<{ words: Text; wrong?: true }>();
  const [files, folder] = [useRef<HTMLInputElement>(null), useRef<HTMLInputElement>(null)];
  const wanted = useDeferredValue(query);
  useEffect(() => (box.current?.showModal(), void keptLibraries().then(setKept)), []);

  const here = project.libraries ?? [];
  const kind = shelfOf(item, language);
  const found = useMemo(() => searchBuiltIn(wanted, BUILT_IN.filter((l) => l.language === kind)), [wanted, kind]);
  const mine = [...here, ...kept.filter((k) => !here.some((l) => l.name.toLowerCase() === k.name.toLowerCase()))]
    .filter((l) => !wanted.trim() || fold([l.name, factsOf(l).about, ...headsOf(l)].join(' ')).includes(fold(wanted.trim())))
    .sort((a, b) => a.name.localeCompare(b.name, lang));

  const write = (head: string) => {
    const change = bringIn(source, head, language);
    if (change) onWrite(change);
    setTold({ words: filled(change ? FILES.included : FILES.includedBefore, lineFor(head, language)) });
  };
  const keep = (l: OwnLibrary) => void keepLibraries([l]).then(keptLibraries).then(setKept);
  const add = (all: readonly OwnLibrary[], lost: readonly string[] = []) => {
    const python = shelfOf(item, 'python');
    // A library that is built in whole would only take up room.
    const ready = all.filter((l) => headsOf(l).length > 0 && covered(l, python).length === headsOf(l).length);
    const own = all.filter((l) => !ready.includes(l));
    const next = own.length ? withLibraries(app().history.now, own) : app().history.now;
    if (!next) return setTold({ words: FILES.moreRoom, wrong: true });
    if (own.length) {
      edit(next);
      void keepLibraries(own).then(keptLibraries).then(setKept);
      setOpen(`own ${own[0]!.name}`);
    }
    const partly = own.flatMap((l) => covered(l, python));
    const lines = [
      ...(own.length ? [own.length === 1 ? filled(FILES.added, own[0]!.name) : filled(FILES.addedMany, String(own.length))] : []),
      ...(ready.length ? [filled(FILES.builtInUsed, ready.map((l) => l.name).join(', '))] : []),
      ...(partly.length ? [filled(FILES.builtInPartly, partly.join(', '))] : []),
      ...(lost.length ? [filled(SHOP.lost, lost.join(', '))] : []),
    ];
    setTold({ words: { tr: lines.map((l) => l.tr).join(' '), en: lines.map((l) => l.en).join(' ') }, ...(lost.length && { wrong: true as const }) });
    // The message stands at the top, and what was fetched comes from far below.
    box.current?.scrollTo({ top: 0 });
  };
  const take = async (input: HTMLInputElement) => {
    if (!input.files?.length) return;
    const picked = await pickedLibraries(input.files);
    input.value = '';
    if (Array.isArray(picked)) add(picked);
    else setTold({ words: picked, wrong: true });
  };
  const put = (library: OwnLibrary, example: LibraryExample) => {
    const now = app().history.now;
    const { language: _, ...rest } = placed;
    edit({ ...now, items: now.items.map((i) => (i.uid === placed.uid ? withFiles({ ...rest, code: example.code, ...(library.language && { language: library.language }) }, example.files) : i)) });
    say(filled(FILES.exampleOpened, example.name));
    onOpen(undefined);
  };
  const row = (id: string, name: string, about: string, head: string, mark?: string) => (
    <button type="button" className="library-row" aria-expanded={open === id} onClick={() => setOpen(open === id ? undefined : id)}>
      <b>{name}</b>
      {mark && <em>{mark}</em>}
      <code>{head}</code>
      <span>{about}</span>
    </button>
  );
  const ready = (
    <section key="ready">
      <div className="sheet-title">
        <h3>{`${text(FILES.builtIn)} (${LANGUAGE[kind]})`}</h3>
      </div>
      {!found.length && <p className="quiet">{text(kind === 'arduino' || kind === 'python' ? SHOP.notBuiltIn : FILES.nothing)}</p>}
      {LIBRARY_KINDS.map((kind) => {
        const some = found.filter((l) => l.kind === kind);
        return (
          some.length > 0 && (
            <section key={kind} aria-label={text(LIBRARY_KIND[kind])} className="library-kind">
              <h4>{text(LIBRARY_KIND[kind])}</h4>
              <ul className="library-list">
                {some.map((l) => (
                  <li key={l.name}>
                    {row(l.name, l.name, text(l.about), l.heads.slice(0, 2).join(' '))}
                    {open === l.name && <Ready library={l} item={item} language={language} onWrite={write} onBlock={(b) => onBlock(text(b.title))} />}
                  </li>
                ))}
              </ul>
            </section>
          )
        );
      })}
    </section>
  );
  const internet = (kind === 'arduino' || kind === 'python') && <FindLibrary key="internet" query={wanted} kind={kind} here={here} onGot={add} />;
  return (
    <dialog ref={box} className="sheet libraries" aria-label={text(FILES.libraries)} onClose={onClose} onClick={(e) => e.target === box.current && box.current.close()}>
      <div className="sheet-body">
        <header>
          <h2>{text(FILES.libraries)}</h2>
          <Button look="plain" icon="close" label={text(T.close)} onClick={() => box.current?.close()} />
        </header>
        <SearchField value={query} onChange={setQuery} label={text(FILES.search)} />
        <p className={`library-told ${told?.wrong ? 'wrong' : ''}`} role="status">
          {told && (
            <>
              <Icon name={told.wrong ? 'warn' : 'good'} size={17} />
              {text(told.words)}
            </>
          )}
        </p>
        <section>
          <div className="sheet-title">
            <h3>{text(FILES.mine)}</h3>
            <div className="folder-ways">
              <Button icon="plus" label={text(FILES.addZip)} title={text(FILES.addZipHint)} onClick={() => files.current?.click()} />
              <Button icon="open" label={text(FILES.addFolder)} onClick={() => folder.current?.click()} />
            </div>
            <input ref={files} type="file" accept=".zip,.py" multiple hidden onChange={(e) => void take(e.target)} />
            <input ref={folder} type="file" webkitdirectory="" hidden onChange={(e) => void take(e.target)} />
          </div>
          {!mine.length && !wanted.trim() && <p className="quiet">{text(FILES.mineNone)}</p>}
          <ul className="library-list">
            {mine.map((l) => {
              const inside = here.find((h) => h.name.toLowerCase() === l.name.toLowerCase());
              const facts = factsOf(l);
              return (
                <li key={l.name}>
                  {row(`own ${l.name}`, l.name, facts.about ?? '', headsOf(l).slice(0, 3).join(' '), inside && text(FILES.inProject))}
                  {open === `own ${l.name}` && (
                    <Own library={l} inside={!!inside} item={item} language={language} project={project} onWrite={write} onOpen={onOpen} onExample={(e) => put(l, e)} onAdd={() => add([l])}
                      // Out of the project, but not lost.
                      onRemove={() => (edit(withoutLibrary(app().history.now, l.name)), keep(l), setTold({ words: filled(FILES.outOfProject, l.name) }))}
                      onKeep={kept.some((k) => k.name === l.name && JSON.stringify(k.files) === JSON.stringify(l.files)) ? undefined : () => (keep(l), setTold({ words: filled(FILES.keptNow, l.name) }))}
                      onForget={() => void forgetLibrary(l.name).then(() => (setKept((k) => k.filter((o) => o !== l)), setTold({ words: filled(FILES.forgotten, l.name) })))} />
                  )}
                </li>
              );
            })}
          </ul>
        </section>
        {/* Who looks for something sees first what is built in. */}
        {wanted.trim() ? [ready, internet] : [internet, ready]}
      </div>
    </dialog>
  );
}

function Heads({ heads, language, onWrite }: { heads: readonly string[]; language: Spoken; onWrite: (head: string) => void }) {
  const text = useText();
  const list = (some: readonly string[]) => (
    <ul className="library-heads">
      {some.map((h) => (
        <li key={h}>
          <code>{lineFor(h, language)}</code>
          <Button label={text(FILES.writeInclude)} title={text(FILES.writeIncludeHint).replace('{}', lineFor(h, language))} onClick={() => onWrite(h)} />
        </li>
      ))}
    </ul>
  );
  // The usual ones come first. Some libraries have twenty of them.
  if (heads.length <= FEW + 1) return list(heads);
  return (
    <>
      {list(heads.slice(0, FEW))}
      <details>
        <summary>{text(FILES.moreHeads).replace('{}', String(heads.length - FEW))}</summary>
        {list(heads.slice(FEW))}
      </details>
    </>
  );
}

/** A library that is built in: how a program gets it, on which boards, and where it can be seen at work. */
function Ready({ library, item, language, onWrite, onBlock }: { library: BuiltIn; item: Item; language: Spoken; onWrite: (head: string) => void; onBlock: (block: Block) => void }) {
  const text = useText();
  const examples = useExamples();
  const blocks = useBlocks();
  const boards = boardsWith(library);
  const no = useMemo(() => hindrance(library.heads.slice(0, 1), item, language), [library, item, language]);
  const family = boardOf(item, language)?.chip.family;
  // To an Arduino program the micro:bit is one of many boards, and the library itself says that it needs this one.
  const here = !no && (!library.chips || !family || library.chips.includes(family) || library.chips.includes('microbit'));
  const names = new Set(library.heads.map((h) => (language === 'python' ? h.split('.')[0]! : h)));
  const linux = runsLinux(item);
  const circuits = (examples ?? []).filter((e) => (e.language === 'python') === (language === 'python') && (e.brain === 'pi') === linux && e.libraries.some((l) => names.has(l))).sort((a, b) => a.parts.length - b.parts.length || a.order - b.order).slice(0, FEW);
  // The ready blocks are for small boards.
  const ready = linux ? [] : blocks.filter((b) => b[language]?.en.include?.some((h) => names.has(language === 'python' ? h.split('.')[0]! : h))).slice(0, FEW);
  return (
    <div className="library-more">
      {!here ? <p className="library-no">{`${text(FILES.notHere)}${no ? ` ${text(no.text)}` : ''}`}</p> : <Heads heads={library.heads} language={language} onWrite={onWrite} />}
      <p>{boards ? text(FILES.forBoards).replace('{}', text(boards)) : text(language === 'python' ? FILES.allPython : FILES.all)}</p>
      {ready.length > 0 && (
        <div className="library-seen">
          <h5>{text(FILES.blocks)}</h5>
          {ready.map((b) => (
            <button key={b.id} type="button" className="chip" onClick={() => onBlock(b)}>
              {text(b.title)}
            </button>
          ))}
        </div>
      )}
      {circuits.length > 0 && (
        <div className="library-seen">
          <h5>{text(FILES.circuits)}</h5>
          {circuits.map((e) => (
            <a key={e.id} className="chip" href={`#/lessons/${e.id}`}>
              {text(e.title)}
            </a>
          ))}
        </div>
      )}
    </div>
  );
}

interface OwnProps {
  library: OwnLibrary;
  /** It is in the project that is open. */
  inside: boolean;
  project: Project;
  item: Item;
  language: Spoken;
  onWrite: (head: string) => void;
  onOpen: Props['onOpen'];
  onExample: (example: LibraryExample) => void;
  onAdd: () => void;
  onRemove: () => void;
  /** Left out: this one is in the list already. */
  onKeep?: (() => void) | undefined;
  onForget: () => void;
}

/** A library that a person added: does it work here, its examples, and whether it belongs to the project. */
function Own({ library, inside, project, item, language, onWrite, onOpen, onExample, onAdd, onRemove, onKeep, onForget }: OwnProps) {
  const text = useText();
  const heads = headsOf(library);
  const speaks = library.language ?? 'arduino';
  const { version } = factsOf(library);
  const fits = speaks === language;
  const no = useMemo(() => (fits ? hindrance(heads, item, language, [library, ...(project.libraries ?? []).filter((l) => l.name !== library.name)]) : undefined), [library, project.libraries, item, language]);
  const examples = examplesOf(library);
  const { headers, sources } = layoutOf(library);
  const first = headers[0] ?? sources[0];
  return (
    <div className="library-more">
      {!fits ? <p>{text(FILES.other).replace('{}', LANGUAGE[speaks])}</p> : inside && (!no || no.partly) && <Heads heads={heads} language={language} onWrite={onWrite} />}
      {no && (
        <p className="library-no">
          {no.file ? `${text(no.partly ? FILES.cannotReadPart : FILES.cannotRead).replace('{}', no.file.replace(LIBRARY_FOLDER, '')).replace('{}', String(no.line))} ${text(no.text)}` : text(no.text)}
          {inside && no.file && <Button label={text(FILES.toFile)} onClick={() => onOpen(no.file, no.line, no.col)} />}
        </p>
      )}
      {version && <p>{text(FILES.version).replace('{}', version)}</p>}
      <div className="folder-ways">
        {inside ? <Button icon="close" label={text(FILES.fromProject)} onClick={onRemove} /> : <Button look="main" icon="plus" label={text(FILES.toProject)} onClick={onAdd} />}
        {inside && fits && first && <Button icon="code" label={text(FILES.source)} onClick={() => onOpen(`${LIBRARY_FOLDER}${library.name}/${first}`)} />}
        {inside && onKeep && <Button icon="save" label={text(FILES.keep)} title={text(FILES.keepHint)} onClick={onKeep} />}
        {!inside && <Button icon="trash" label={text(FILES.forget)} onClick={onForget} />}
      </div>
      {inside && examples.length > 0 && (
        <div className="library-examples">
          <h5>{text(FILES.examples)}</h5>
          <ul>
            {examples.map((e) => (
              <li key={e.name}>
                <span>{e.name}</span>
                <Button label={text(FILES.openExample)} onClick={() => onExample(e)} />
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
