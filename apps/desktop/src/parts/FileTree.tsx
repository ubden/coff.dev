import '../style-tree.css';
import type { Text } from '@coff/catalog';
import { isBuilt, mainOf, wrongName, type Placed } from '@coff/project';
import type { Language } from '@coff/sketch';
import { useEffect, useMemo, useRef, useState } from 'react';
import { folderOf, foldersOf, moved, noFolder, noMove, rowsOf, withoutPath, type Row } from '../file-tree.ts';
import { MOD } from '../files.ts';
import { fullName, withMore, type OpenFile } from '../program.ts';
import { app, edit, say, useText } from '../store.ts';
import { FILES } from '../texts-files.ts';
import { TREE } from '../texts-tree.ts';
import { T } from '../texts.ts';
import { Button } from './Button.tsx';
import { Icon } from './Icon.tsx';

interface Props {
  placed: Placed;
  /** Names of the files in the order of the tabs. */
  names: readonly string[];
  language: Language;
  /** It is a project of ESP-IDF, which has folders of its own. */
  idf: boolean;
  open: OpenFile;
  bad: ReadonlySet<OpenFile>;
  changed: ReadonlySet<OpenFile>;
  onOpen: (file: OpenFile) => void;
  /** Makes a file with its first lines. */
  onAdd: (name: string) => void;
  onClose: () => void;
}

const fill = (t: Text, ...words: string[]): Text => words.reduce<Text>((all, w, i) => ({ tr: all.tr.replace(words.length > 1 ? `{${i}}` : '{}', w), en: all.en.replace(words.length > 1 ? `{${i}}` : '{}', w) }), t);
const keys = (t: Text): Text => ({ tr: t.tr.replaceAll('Mod+', MOD), en: t.en.replaceAll('Mod+', MOD) });
/** The row of the program itself. It cannot be moved, and no file has such a name. */
const MAIN = '';
const DRAG = 'application/x-coff-file';

/** Empty folders of a board live as long as the window. */
const bare = new Map<string, readonly string[]>();

/** The files of a program as a tree: open, move, rename, add folders. With the mouse and with the keyboard. */
export function FileTree({ placed, names, language, idf, open, bad, changed, onOpen, onAdd, onClose }: Props) {
  const text = useText();
  const { uid } = placed;
  const key = `${app().id}.${uid}`;
  const [empty, setEmptyNow] = useState(bare.get(key) ?? []);
  const setEmpty = (folders: readonly string[]) => (bare.set(key, folders), setEmptyNow(folders));
  const [shut, setShut] = useState<ReadonlySet<string>>(new Set());
  const [at, setAt] = useState(open && names.includes(open) ? open : MAIN);
  const [cut, setCut] = useState<string>();
  const [over, setOver] = useState<string>();
  const [asking, setAsking] = useState<{ what: 'file' | 'folder' | 'rename'; path: string }>();
  const [wrong, setWrong] = useState<Text>();
  const box = useRef<HTMLDivElement>(null);
  const python = language === 'python';
  const ending = language === 'assembly' ? '.S' : '';
  const why = idf ? TREE.notBuiltIdf : TREE.notBuiltWhy;
  const main: Row = { path: MAIN, name: mainOf(language, idf), depth: 0, folder: false };
  const rows = [main, ...rowsOf(names, empty, shut)];
  const folders = useMemo(() => foldersOf(names, empty), [names, empty]);
  const row = rows.find((r) => r.path === at) ?? main;
  /** Where something new goes: into the folder that is chosen, or beside the chosen file. */
  const into = row.folder ? row.path : folderOf(row.path);

  useEffect(() => {
    if (open === undefined || names.includes(open)) setAt(open ?? MAIN);
  }, [open]);
  const focus = (path: string) => {
    setAt(path);
    requestAnimationFrame(() => [...(box.current?.querySelectorAll<HTMLElement>('[role="treeitem"]') ?? [])].find((r) => r.dataset.path === path)?.focus());
  };
  const fold = (folder: string, closed = !shut.has(folder)) => {
    const next = new Set(shut);
    if (closed) next.add(folder);
    else next.delete(folder);
    setShut(next);
  };
  const all = () => (app().history.now.items.find((i) => i.uid === uid)?.files ?? []).map((f) => f.name);

  /** The same thing under another name. Empty folders are only names here. */
  const put = (from: string, to: string): Text | undefined => {
    if (from === to) return undefined;
    const files = all();
    const no = noMove(files, from, to, language) ?? (!files.some((n) => n === from || n.startsWith(`${from}/`)) && (to.startsWith(`${from}/`) || folders.includes(to)) ? TREE.folderThere : undefined);
    if (no) return no;
    const next = moved(app().history.now, uid, from, to);
    if (next !== app().history.now) edit(next);
    setEmpty(empty.map((f) => (f === from || f.startsWith(`${from}/`) ? to + f.slice(from.length) : f)));
    if (open !== undefined && (open === from || open.startsWith(`${from}/`))) onOpen(to + open.slice(from.length));
    focus(to);
    return undefined;
  };
  const moveInto = (path: string, folder: string) => {
    setCut(undefined);
    setOver(undefined);
    const to = `${folder ? `${folder}/` : ''}${path.split('/').at(-1)!}`;
    if (!path || to === path) return;
    const no = put(path, to);
    say(no ?? (!python && !isBuilt(to, idf) ? why : fill(TREE.movedTo, path.split('/').at(-1)!, folder || text(TREE.top))));
    if (!no && folder) fold(folder, false);
  };
  const remove = ({ path, folder }: Row) => {
    if (!path) return;
    const was = app().history.now;
    const files = was.items.find((i) => i.uid === uid)?.files;
    setEmpty(empty.filter((f) => f !== path && !f.startsWith(`${path}/`)));
    const next = withoutPath(was, uid, path);
    if (open !== undefined && (open === path || open.startsWith(`${path}/`))) onOpen(undefined);
    focus(MAIN);
    if (folder && next.items.find((i) => i.uid === uid)?.files?.length === files?.length) return;
    edit(next);
    const { id } = app();
    say(fill(FILES.removed, path), {
      label: T.undo,
      run: () => {
        say(null);
        if (app().id !== id) return;
        // Only what was deleted. The others may have changed since.
        const left = new Set(next.items.find((i) => i.uid === uid)?.files?.map((f) => f.name));
        edit(withMore(app().history.now, uid, files?.filter((f) => !left.has(f.name)) ?? []));
      },
    });
  };
  const ask = (what: 'file' | 'folder' | 'rename', path = into) => (setWrong(undefined), setAsking({ what, path }));
  const named = (typed: string): void => {
    const { what, path } = asking!;
    const clean = typed.trim().replaceAll('\\', '/').replace(/^\/+|\/+$/g, '').normalize('NFC');
    const beside = what === 'rename' ? folderOf(path) : path;
    const from = `${beside ? `${beside}/` : ''}${clean}`;
    if (what === 'rename') {
      const isFile = all().includes(path);
      const no = put(path, isFile ? fullName(from, python, path) : from);
      return no ? setWrong(no) : setAsking(undefined);
    }
    if (what === 'file') {
      const name = fullName(from, python, ending);
      const no = wrongName(name, language, all());
      if (no) return setWrong(no);
      setAsking(undefined);
      return onAdd(name);
    }
    const no = noFolder(all(), clean && from, language);
    if (no || folders.includes(from) || all().includes(from)) return setWrong(no ?? TREE.folderThere);
    setAsking(undefined);
    setEmpty([...empty, from]);
    focus(from);
  };

  const onKey = (e: React.KeyboardEvent) => {
    const i = rows.indexOf(row);
    const mod = e.ctrlKey || e.metaKey;
    const go = (to: Row | undefined) => to && focus(to.path);
    if (mod && e.key.toLowerCase() === 'x') {
      if (!row.path) return;
      setCut(row.path);
      say(keys(fill(TREE.cut, row.name)));
    } else if (mod && e.key.toLowerCase() === 'v') {
      if (cut === undefined) return;
      moveInto(cut, into);
    } else if (mod || e.altKey) return;
    else if (e.key === 'ArrowDown') go(rows[i + 1]);
    else if (e.key === 'ArrowUp') go(rows[i - 1]);
    else if (e.key === 'Home') go(rows[0]);
    else if (e.key === 'End') go(rows.at(-1));
    else if (e.key === 'ArrowRight') row.folder && (row.open ? go(rows[i + 1]?.depth === row.depth + 1 ? rows[i + 1] : undefined) : fold(row.path, false));
    else if (e.key === 'ArrowLeft') row.folder && row.open && !row.empty ? fold(row.path, true) : folderOf(row.path) && focus(folderOf(row.path));
    else if (e.key === 'Enter' || e.key === ' ') row.folder ? fold(row.path) : onOpen(row.path || undefined);
    else if (e.key === 'F2') row.path && ask('rename', row.path);
    else if (e.key === 'Delete') remove(row);
    else if (e.key === 'Escape' && cut !== undefined) (setCut(undefined), say(null));
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  const dropOn = (folder: string) => ({
    onDragOver: (e: React.DragEvent) => {
      if (!e.dataTransfer.types.includes(DRAG)) return;
      e.preventDefault();
      e.stopPropagation();
      setOver(folder);
    },
    onDrop: (e: React.DragEvent) => {
      const path = e.dataTransfer.getData(DRAG);
      if (!path) return;
      e.preventDefault();
      e.stopPropagation();
      moveInto(path, folder);
    },
  });
  return (
    <div className="file-tree" ref={box} onDragLeave={(e) => !box.current?.contains(e.relatedTarget as Node | null) && setOver(undefined)} onDragEnd={() => setOver(undefined)}>
      <header>
        <Button look="plain" icon="plus" label={text(TREE.newFile)} onClick={() => ask('file')} />
        <Button look="plain" icon="folder" label={text(TREE.newFolder)} onClick={() => ask('folder')} />
        {row.path && <Button look="plain" icon="pen" label={`${text(fill(TREE.renameThis, row.name))} (F2)`} onClick={() => ask('rename', row.path)} />}
        {row.path && <Button look="plain" icon="trash" label={text(fill(row.folder ? TREE.removeFolder : FILES.remove, row.name))} onClick={() => remove(row)} />}
        <span className="gap" />
        <Button look="plain" icon="close" label={text(TREE.hide)} onClick={onClose} />
      </header>
      {asking && (
        <form
          className="tree-form"
          onKeyDown={(e) => e.key === 'Escape' && (e.stopPropagation(), setAsking(undefined), focus(row.path))}
          onSubmit={(e) => {
            e.preventDefault();
            named(new FormData(e.currentTarget).get('name') as string);
          }}
        >
          <input key={`${asking.what}${asking.path}`} autoFocus name="name" defaultValue={asking.what === 'rename' ? asking.path.split('/').at(-1) : ''} aria-label={text(asking.what === 'folder' ? TREE.folderName : FILES.name)} aria-invalid={!!wrong} placeholder={asking.what === 'folder' ? text(TREE.sampleFolder) : python ? text(FILES.sample) : 'Lamp.h'} spellCheck={false} autoCapitalize="off" autoComplete="off" onChange={() => setWrong(undefined)} />
          <Button type="submit" label={text(asking.what === 'rename' ? FILES.save : FILES.create)} />
          {wrong ? (
            <p role="alert" className="file-wrong">
              {text(wrong)}
            </p>
          ) : (
            asking.what === 'folder' && <p>{text(TREE.folderHint)}</p>
          )}
        </form>
      )}
      <ul role="tree" aria-label={text(FILES.files)} onKeyDown={onKey} {...dropOn('')} className={over === '' ? 'over' : undefined}>
        {rows.map((r) => (
          <li
            key={`${r.folder}${r.path}`}
            role="treeitem"
            data-path={r.path}
            aria-level={r.depth + 1}
            aria-selected={r.path === at}
            aria-current={!r.folder && (r.path || undefined) === open ? 'true' : undefined}
            {...(r.folder && { 'aria-expanded': r.open })}
            tabIndex={r.path === at ? 0 : -1}
            className={`${over && over === (r.folder ? r.path : folderOf(r.path)) ? 'over' : ''} ${cut !== undefined && cut === r.path ? 'cut' : ''}`}
            style={{ paddingLeft: 8 + r.depth * 16 }}
            draggable={!!r.path}
            onDragStart={(e) => (e.stopPropagation(), e.dataTransfer.setData(DRAG, r.path), (e.dataTransfer.effectAllowed = 'move'))}
            {...dropOn(r.folder ? r.path : folderOf(r.path))}
            onClick={() => (setAt(r.path), r.folder ? fold(r.path) : onOpen(r.path || undefined))}
          >
            {r.folder ? <Icon name="down" size={14} /> : <i className="tree-gap" />}
            <span>{r.name}</span>
            {r.empty && <em>{text(TREE.emptyFolder)}</em>}
            {!r.folder && !python && !isBuilt(r.path, idf) && <em title={text(why)}>{text(TREE.notBuilt)}</em>}
            {!r.folder && bad.has(r.path || undefined) && <i className="file-bad" role="img" aria-label={text(TREE.broken)} title={text(TREE.broken)} />}
            {!r.folder && changed.has(r.path || undefined) && <i className="file-changed" role="img" aria-label={text(TREE.changed)} title={text(TREE.changed)} />}
          </li>
        ))}
      </ul>
      {row.path && folders.length > 0 && (
        <label className="tree-move">
          <span>{text(TREE.moveTo)}</span>
          <select value="?" onChange={(e) => moveInto(row.path, e.target.value)}>
            <option value="?" disabled>
              {folderOf(row.path) || text(TREE.top)}
            </option>
            {['', ...folders].filter((f) => f !== folderOf(row.path) && f !== row.path && !f.startsWith(`${row.path}/`)).map((f) => (
              <option key={f} value={f}>
                {f || text(TREE.top)}
              </option>
            ))}
          </select>
        </label>
      )}
      <p className="tree-hint">{text(keys(TREE.hint))}</p>
    </div>
  );
}
