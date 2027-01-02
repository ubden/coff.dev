import { bytesLike, CIRCUIT_FILE, FILE_ROOM, plain as folderName, textsOf, writeProject, ZIP_ROOM } from '@coff/project';
import * as vscode from 'vscode';
import { Link, Newer, plain, type Disk } from './link.ts';
import { pageFor } from './page.ts';
import type { FromPage, Look, ToPage, Trouble } from './talk.ts';

const EDITOR = 'coff.circuit';
/** Milliseconds: a program that writes a file does so in several steps. */
const PAUSE = 80;

const turkish = vscode.env.language.toLowerCase().startsWith('tr');
const t = (tr: string, en: string): string => (turkish ? tr : en);

const look = (): Look => ([vscode.ColorThemeKind.Light, vscode.ColorThemeKind.HighContrastLight].includes(vscode.window.activeColorTheme.kind) ? 'light' : 'dark');
const nameOf = (uri: vscode.Uri): string => uri.path.slice(uri.path.lastIndexOf('/') + 1);
const openDocument = (uri: vscode.Uri): vscode.TextDocument | undefined => vscode.workspace.textDocuments.find((d) => !d.isClosed && d.uri.toString() === uri.toString());

/** The folder of a circuit, through the editor: it may lie on another computer. */
export class Folder implements Disk {
  private readonly root: vscode.Uri;
  /** Texts of files that did not change since. */
  private readonly read = new Map<string, { size: number; mtime: number; text: string | undefined }>();

  constructor(root: vscode.Uri) {
    this.root = root;
  }

  at(name: string): vscode.Uri {
    return vscode.Uri.joinPath(this.root, ...name.split('/'));
  }

  /** What stands in an open editor and not on the disk. */
  private unsaved(name: string): vscode.TextDocument | undefined {
    const open = openDocument(this.at(name));
    // One without changes may be older than the disk for a moment.
    return open?.isDirty || open?.isUntitled ? open : undefined;
  }

  async text(name: string): Promise<string | undefined> {
    return this.unsaved(name)?.getText() ?? (await this.onDisk(name));
  }

  private async onDisk(name: string): Promise<string | undefined> {
    try {
      const { size, mtime } = await vscode.workspace.fs.stat(this.at(name));
      const was = this.read.get(name);
      if (was && was.size === size && was.mtime === mtime) return was.text;
      // A long recording or a picture in the folder of a program.
      const text = size > FILE_ROOM.file * 3 ? undefined : textsOf([{ name, data: await vscode.workspace.fs.readFile(this.at(name)) }])[0]?.text;
      // Some disks count in steps of two seconds, and it may be written again in the same step.
      if (Date.now() - mtime > 3000) this.read.set(name, { size, mtime, text });
      else this.read.delete(name);
      return text;
    } catch {
      this.read.delete(name);
      return undefined;
    }
  }

  async list(folder: string): Promise<string[]> {
    const out: string[] = [];
    const look = async (path: string): Promise<void> => {
      let inside: [string, vscode.FileType][];
      try {
        inside = await vscode.workspace.fs.readDirectory(this.at(path));
      } catch {
        return;
      }
      for (const [name, type] of inside) {
        if (name.startsWith('.') || out.length >= ZIP_ROOM.entries) continue;
        if (type & vscode.FileType.Directory) {
          // A link may lead round in a circle.
          if (!(type & vscode.FileType.SymbolicLink) && !/^(node_modules|build|__pycache__)$/i.test(name)) await look(`${path}/${name}`);
        } else if (type & vscode.FileType.File) out.push(`${path}/${name}`);
      }
    };
    await look(folder);
    return out;
  }

  async beside(): Promise<string[]> {
    try {
      return (await vscode.workspace.fs.readDirectory(this.root)).map(([name]) => name);
    } catch {
      return [];
    }
  }

  async write(name: string, text: string, was: string | undefined): Promise<void> {
    const uri = this.at(name);
    const open = this.unsaved(name);
    if (open) {
      if (plain(open.getText()) !== was) throw new Newer();
      // The person has not saved it yet. It stays like that, with the new text.
      const edit = new vscode.WorkspaceEdit();
      const { from, to, words } = difference(was.split('\n'), text.split('\n'));
      edit.replace(uri, new vscode.Range(new vscode.Position(...from), new vscode.Position(...to)), words.join(open.getText().includes('\r\n') ? '\r\n' : '\n'));
      if (!(await vscode.workspace.applyEdit(edit))) throw new Error('refused');
      return;
    }
    const before = await vscode.workspace.fs.readFile(uri).then(
      (data) => data,
      () => undefined,
    );
    const there = before && textsOf([{ name, data: before }])[0]?.text;
    if (before && there === undefined) throw new Error('no text');
    // Somebody may have begun to type while it was read.
    if ((there === undefined ? undefined : plain(there)) !== was || this.unsaved(name)) throw new Newer();
    this.read.delete(name);
    await vscode.workspace.fs.writeFile(uri, bytesLike(before, text));
  }

  async remove(name: string): Promise<void> {
    const parts = name.split('/');
    // Behind a link lies something that other programs may need too.
    for (let i = 1; i <= parts.length; i++) if ((await vscode.workspace.fs.stat(this.at(parts.slice(0, i).join('/')))).type & vscode.FileType.SymbolicLink) return;
    try {
      await vscode.workspace.fs.delete(this.at(name), { useTrash: true });
    } catch {
      void this.ask(name);
    }
  }

  /** On another computer there is no recycle bin. Nothing goes for good without a yes. */
  private async ask(name: string): Promise<void> {
    const yes = t('Kalıcı sil', 'Delete for good');
    const answer = await vscode.window.showWarningMessage(t(`${name} artık devrenin parçası değil, ama burada çöp kutusu yok.`, `${name} is no part of the circuit any more, but there is no recycle bin here.`), yes);
    if (answer === yes) await this.unmake(name);
  }

  async unmake(name: string): Promise<void> {
    await vscode.workspace.fs.delete(this.at(name));
  }
}

/** The lines in which two texts differ, so that the cursor of the person stays where it is. */
export function difference(old: readonly string[], now: readonly string[]): { from: [line: number, column: number]; to: [line: number, column: number]; words: readonly string[] } {
  let [top, end] = [0, 0];
  const least = Math.min(old.length, now.length);
  while (top < least - 1 && old[top] === now[top]) top++;
  while (end < least - top - 1 && old.at(-1 - end) === now.at(-1 - end)) end++;
  const last = old.length - end - 1;
  return { from: [top, 0], to: [last, old[last]!.length], words: now.slice(top, now.length - end) };
}

class Circuits implements vscode.CustomTextEditorProvider {
  private readonly app: vscode.Uri;

  constructor(extension: vscode.Uri) {
    this.app = vscode.Uri.joinPath(extension, 'app');
  }

  async resolveCustomTextEditor({ uri }: vscode.TextDocument, { webview, onDidDispose }: vscode.WebviewPanel): Promise<void> {
    const root = vscode.Uri.joinPath(uri, '..');
    const main = nameOf(uri);
    const folder = new Folder(root);
    let gone = false;
    const post = (message: ToPage): void => void (gone || webview.postMessage(message));
    // A new file that somebody made in the Explorer. Anything else that is no circuit stays as it is.
    const now = await folder.text(main);
    if (now?.trim() === '') await folder.write(main, empty(''), plain(now)).catch(() => undefined);
    const link = new Link(main, folder, post);
    const troubles = vscode.languages.createDiagnosticCollection('coff');
    const over: vscode.Disposable[] = [troubles];

    let timer: ReturnType<typeof setTimeout> | undefined;
    const inside = `${root.toString().replace(/\/$/, '')}/`;
    const changed = (at: vscode.Uri): void => {
      const name = at.toString();
      if (!name.startsWith(inside) || !link.mine(decodeURIComponent(name.slice(inside.length)))) return;
      clearTimeout(timer);
      timer = setTimeout(() => void link.changed(), PAUSE);
    };
    const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(root, main === CIRCUIT_FILE ? '**/*' : '*'));
    over.push(
      watcher,
      watcher.onDidChange(changed),
      watcher.onDidCreate(changed),
      watcher.onDidDelete(changed),
      // Texts that were not saved before VS Code was started again.
      vscode.workspace.onDidOpenTextDocument((d) => changed(d.uri)),
      vscode.workspace.onDidChangeTextDocument((e) => changed(e.document.uri)),
      vscode.workspace.onDidSaveTextDocument((d) => changed(d.uri)),
      vscode.workspace.onDidCloseTextDocument((d) => changed(d.uri)),
      vscode.window.onDidChangeActiveColorTheme(() => post({ type: 'look', look: look() })),
      webview.onDidReceiveMessage((raw) => {
        const message = raw as FromPage;
        if (message.type === 'troubles') show(troubles, folder, message.list);
        else if (message.type === 'save') void save(root, message.name, message.bytes);
        else void link.hear(message);
      }),
    );
    onDidDispose(() => {
      gone = true;
      clearTimeout(timer);
      for (const one of over) one.dispose();
    });

    webview.options = { enableScripts: true, localResourceRoots: [this.app] };
    const html = new TextDecoder().decode(await vscode.workspace.fs.readFile(vscode.Uri.joinPath(this.app, 'index.html')));
    webview.html = pageFor(html, webview.asWebviewUri(this.app).toString(), webview.cspSource, { id: idOf(uri.toString()), name: main, lang: turkish ? 'tr' : 'en', look: look() });
  }
}

/** Under this name the window keeps what belongs to a circuit but is not in its file: open tabs, stops, films. */
function idOf(address: string): string {
  let sum = 0xcbf29ce484222325n;
  for (const b of new TextEncoder().encode(address)) sum = ((sum ^ BigInt(b)) * 0x100000001b3n) & 0xffffffffffffffffn;
  return sum.toString(16).padStart(16, '0');
}

function show(to: vscode.DiagnosticCollection, folder: Folder, list: readonly Trouble[]): void {
  const files = new Map<string, vscode.Diagnostic[]>();
  for (const { file, from, to: end, level, text } of list) {
    const one = new vscode.Diagnostic(new vscode.Range(new vscode.Position(...from), new vscode.Position(...end)), text, level === 'wrong' ? vscode.DiagnosticSeverity.Error : vscode.DiagnosticSeverity.Warning);
    one.source = 'Coff.dev';
    files.set(file, [...(files.get(file) ?? []), one]);
  }
  for (const file of shown.get(to) ?? []) if (!files.has(file)) to.delete(folder.at(file));
  for (const [file, all] of files) to.set(folder.at(file), all);
  shown.set(to, [...files.keys()]);
}
const shown = new WeakMap<vscode.DiagnosticCollection, string[]>();

async function save(root: vscode.Uri, name: string, bytes: Uint8Array): Promise<void> {
  const to = await vscode.window.showSaveDialog({ defaultUri: vscode.Uri.joinPath(root, name.replace(/[\\/:*?"<>|]/g, '-')) });
  if (!to) return;
  try {
    await vscode.workspace.fs.writeFile(to, bytes);
  } catch {
    void vscode.window.showErrorMessage(t('Dosya yazılamadı.', 'The file could not be written.'));
  }
}

const exists = async (uri: vscode.Uri): Promise<boolean> => {
  try {
    await vscode.workspace.fs.stat(uri);
    return true;
  } catch {
    return false;
  }
};

const empty = (name: string): string => writeProject({ format: 1, name, items: [], wires: [] });

/** Makes a folder with an empty circuit and opens it. `beside`: the folder that was clicked on. */
async function begin(beside?: vscode.Uri): Promise<void> {
  const title = t('Yeni devre', 'New circuit');
  const folder = beside ?? vscode.workspace.workspaceFolders?.[0]?.uri ?? (await vscode.window.showOpenDialog({ title, openLabel: t('Buraya koy', 'Put it here'), canSelectFiles: false, canSelectFolders: true }))?.[0];
  if (!folder) return;
  const name = await vscode.window.showInputBox({
    title,
    prompt: t('Devrenin adı. Bu adla bir klasör açılır.', 'Name of the circuit. A folder with this name is made.'),
    value: t('devrem', 'my-circuit'),
    validateInput: (typed) => (folderName(typed) ? undefined : t('En az bir harf ya da rakam yaz.', 'Write at least one letter or digit.')),
  });
  if (!name) return;
  const circuit = vscode.Uri.joinPath(folder, folderName(name), CIRCUIT_FILE);
  // Nothing is written over what is there. It is opened.
  if (!(await exists(circuit))) await vscode.workspace.fs.writeFile(circuit, new TextEncoder().encode(empty(name.trim())));
  await vscode.commands.executeCommand('vscode.openWith', circuit, EDITOR);
}

export function activate({ extensionUri, subscriptions }: vscode.ExtensionContext): void {
  subscriptions.push(
    vscode.window.registerCustomEditorProvider(EDITOR, new Circuits(extensionUri), { webviewOptions: { retainContextWhenHidden: true }, supportsMultipleEditorsPerDocument: false }),
    vscode.commands.registerCommand('coff.new', begin),
    // The window has a use of its own for some keys. Without this VS Code would act on them too.
    vscode.commands.registerCommand('coff.inside', () => undefined),
  );
}
