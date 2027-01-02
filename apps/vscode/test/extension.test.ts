import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Newer } from '../src/link.ts';

/** As much of VS Code as the folder of a circuit needs: files in the memory and open texts. */
const code = vi.hoisted(() => {
  const files = new Map<string, { data: Uint8Array; mtime: number; type?: number }>();
  const open: { uri: { path: string }; isDirty: boolean; isUntitled: boolean; isClosed: boolean; text: string; getText(): string }[] = [];
  const state = { reads: 0, trash: true, answer: undefined as string | undefined, asked: [] as string[] };
  class Uri {
    readonly path: string;
    constructor(path: string) {
      this.path = path;
    }
    static joinPath = (base: Uri, ...parts: string[]) => new Uri([base.path, ...parts].join('/'));
    toString = () => this.path;
  }
  const at = (uri: Uri) => files.get(uri.path) ?? (() => { throw new Error('not there'); })();
  class WorkspaceEdit {
    edits: [Uri, { a: number[]; b: number[] }, string][] = [];
    replace = (...edit: [Uri, { a: number[]; b: number[] }, string]) => void this.edits.push(edit);
  }
  return {
    files, open, state, Uri, WorkspaceEdit,
    Position: class { line: number; column: number; constructor(line: number, column: number) { [this.line, this.column] = [line, column]; } },
    Range: class { a: number[]; b: number[]; constructor(a: { line: number; column: number }, b: { line: number; column: number }) { [this.a, this.b] = [[a.line, a.column], [b.line, b.column]]; } },
    FileType: { File: 1, Directory: 2, SymbolicLink: 64 },
    DiagnosticSeverity: {}, ColorThemeKind: {}, env: { language: 'en' }, languages: {}, commands: {},
    window: { activeColorTheme: {}, showWarningMessage: async (text: string) => (state.asked.push(text), state.answer) },
    workspace: {
      textDocuments: open,
      fs: {
        stat: async (uri: Uri) => { const { data, mtime, type = 1 } = at(uri); return { type, size: data.length, mtime }; },
        readFile: async (uri: Uri) => (state.reads++, at(uri).data),
        writeFile: async (uri: Uri, data: Uint8Array) => void files.set(uri.path, { data, mtime: Date.now() }),
        delete: async (uri: Uri, options?: { useTrash?: boolean }) => { if (options?.useTrash && !state.trash) throw new Error('no trash'); files.delete(uri.path); },
      },
      applyEdit: async ({ edits }: WorkspaceEdit) => {
        for (const [uri, { a, b }, text] of edits) {
          const doc = open.find((d) => d.uri.path === uri.path)!;
          const lines = doc.text.split(/\r?\n/);
          const end = doc.text.includes('\r\n') ? '\r\n' : '\n';
          doc.text = [...lines.slice(0, a[0]), lines[a[0]!]!.slice(0, a[1]) + text + lines[b[0]!]!.slice(b[1]), ...lines.slice(b[0]! + 1)].join(end);
        }
        return true;
      },
    },
  };
});
vi.mock('vscode', () => code);
const { difference, Folder } = await import('../src/extension.ts');

const bytes = (...parts: (string | number[])[]) => new Uint8Array(parts.flatMap((p) => (typeof p === 'string' ? [...new TextEncoder().encode(p)] : p)));
const OLD = Date.now() - 60_000;
const put = (name: string, data: Uint8Array, more: { mtime?: number; type?: number } = {}) => void code.files.set(`/c/${name}`, { data, mtime: OLD, ...more });
const has = (name: string) => code.files.get(`/c/${name}`)?.data;
const typing = (name: string, text: string) => void code.open.push({ uri: new code.Uri(`/c/${name}`), isDirty: true, isUntitled: false, isClosed: false, text, getText() { return this.text; } });
const folder = () => new Folder(new code.Uri('/c') as never);

beforeEach(() => {
  code.files.clear();
  code.open.length = 0;
  Object.assign(code.state, { reads: 0, trash: true, answer: undefined, asked: [] });
});

describe('the files of a circuit in VS Code', () => {
  it('are written the way they were: ends of lines, the mark at the start, letters of another time', async () => {
    const f = folder();
    put('crlf.ino', bytes([0xef, 0xbb, 0xbf], 'a\r\nb\r\n'));
    await f.write('crlf.ino', 'a\nc\n', 'a\nb\n');
    expect(has('crlf.ino')).toEqual(bytes([0xef, 0xbb, 0xbf], 'a\r\nc\r\n'));
    // A Chinese comment from an old editor. Nobody can know that, but it stays what it was.
    const chinese = [0xce, 0xc2, 0xb6, 0xc8];
    put('gbk.ino', bytes('// ', chinese, '\nint a;\n'));
    const was = (await f.text('gbk.ino'))!;
    await f.write('gbk.ino', was.replace('int a;', 'int b;'), was);
    expect(has('gbk.ino')).toEqual(bytes('// ', chinese, '\nint b;\n'));
    // A letter that the old form does not have.
    put('turkce.ino', bytes('// s', [0xfd], 'cakl', [0xfd], 'k\n'));
    await f.write('turkce.ino', '// sıcaklık → 5\n', '// sıcaklık\n');
    expect(new TextDecoder().decode(has('turkce.ino'))).toBe('// sıcaklık → 5\n');
  });

  it('are not written over when they are something else by now', async () => {
    const f = folder();
    put('a.ino', bytes('new'));
    await expect(f.write('a.ino', 'mine', 'old')).rejects.toThrow(Newer);
    await expect(f.write('a.ino', 'mine', undefined)).rejects.toThrow(Newer);
    await expect(f.write('gone.ino', 'mine', 'old')).rejects.toThrow(Newer);
    put('picture.h', bytes([0x89, 0, 1, 2]));
    await expect(f.write('picture.h', 'mine', undefined)).rejects.toThrow('no text');
    typing('a.ino', 'typed');
    await expect(f.write('a.ino', 'mine', 'new')).rejects.toThrow(Newer);
    expect(code.open[0]!.text).toBe('typed');
    expect(has('a.ino')).toEqual(bytes('new'));
  });

  it('get the new text where somebody has not saved yet, in the lines that changed', async () => {
    typing('a.ino', 'one\r\ntwo\r\nthree');
    const f = folder();
    await f.write('a.ino', 'one\n2\n2.5\nthree', 'one\ntwo\nthree');
    expect(code.open[0]!.text).toBe('one\r\n2\r\n2.5\r\nthree');
  });

  it('are read once, as long as nobody changes them', async () => {
    const f = folder();
    put('a.ino', bytes('a'));
    expect([await f.text('a.ino'), await f.text('a.ino'), code.state.reads]).toEqual(['a', 'a', 1]);
    put('a.ino', bytes('b'), { mtime: OLD + 1 });
    expect(await f.text('a.ino')).toBe('b');
    // Written a moment ago: the clock of the disk may not show the next change.
    put('a.ino', bytes('c'), { mtime: Date.now() });
    expect(await f.text('a.ino')).toBe('c');
    put('a.ino', bytes('d'), { mtime: code.files.get('/c/a.ino')!.mtime });
    expect(await f.text('a.ino')).toBe('d');
    put('long.wav', new Uint8Array(5_000_000));
    const { reads } = code.state;
    expect(await f.text('long.wav')).toBeUndefined();
    expect(code.state.reads).toBe(reads);
  });

  it('go to the recycle bin, and never through a link', async () => {
    const f = folder();
    put('chips', bytes(), { type: 2 | 64 });
    put('chips/a', bytes(), { type: 2 });
    put('chips/a/chip.c', bytes('mine'));
    await f.remove('chips/a/chip.c');
    expect(has('chips/a/chip.c')).toBeDefined();
    put('chips', bytes(), { type: 2 });
    await f.remove('chips/a/chip.c');
    expect(has('chips/a/chip.c')).toBeUndefined();
    expect(code.state.asked).toEqual([]);
  });

  it('stay on a computer without a recycle bin until somebody says yes', async () => {
    const f = folder();
    code.state.trash = false;
    put('uno', bytes(), { type: 2 });
    put('uno/Lamp.h', bytes('x'));
    await f.remove('uno/Lamp.h');
    await vi.waitFor(() => expect(code.state.asked).toHaveLength(1));
    expect(has('uno/Lamp.h')).toBeDefined();
    code.state.answer = 'Delete for good';
    await f.remove('uno/Lamp.h');
    await vi.waitFor(() => expect(has('uno/Lamp.h')).toBeUndefined());
  });
});

describe('the lines in which two texts differ', () => {
  const change = (a: string, b: string) => {
    const old = a.split('\n');
    const { from, to, words } = difference(old, b.split('\n'));
    return { text: [...old.slice(0, from[0]), old[from[0]]!.slice(0, from[1]) + words.join('\n') + old[to[0]]!.slice(to[1]), ...old.slice(to[0] + 1)].join('\n'), lines: to[0] - from[0] + 1 };
  };
  it.each([['', 'a'], ['a', ''], ['a\nb\nc', 'a\nc'], ['a\nc', 'a\nb\nc'], ['a\na\na', 'a\na'], ['a\na', 'a\na\na'], ['x\ny', 'x\ny\n'], ['x\ny\n', 'x\ny'], ['a\nb\nc\nd', 'a\nB\nc\nd'], ['a\nb', 'c\nd\ne']])('make %j into %j', (a, b) => {
    expect(change(a, b).text).toBe(b);
  });
  it('are only those', () => expect(change('a\nb\nc\nd', 'a\nB\nc\nd').lines).toBe(1));
});
