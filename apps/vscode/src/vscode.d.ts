// As much of the programming interface of VS Code as this extension uses, written down from its documentation.
declare module 'vscode' {
  export interface Disposable {
    dispose(): unknown;
  }
  export class Uri {
    readonly path: string;
    static joinPath(base: Uri, ...parts: string[]): Uri;
    toString(): string;
  }
  export class Position {
    constructor(line: number, character: number);
  }
  export class Range {
    constructor(start: Position, end: Position);
  }
  export class RelativePattern {
    constructor(base: Uri, pattern: string);
  }
  export class WorkspaceEdit {
    replace(uri: Uri, range: Range, text: string): void;
  }
  export enum FileType {
    Unknown = 0,
    File = 1,
    Directory = 2,
    SymbolicLink = 64,
  }
  export enum DiagnosticSeverity {
    Error = 0,
    Warning = 1,
  }
  export class Diagnostic {
    constructor(range: Range, message: string, severity?: DiagnosticSeverity);
    source?: string;
  }
  export enum ColorThemeKind {
    Light = 1,
    Dark = 2,
    HighContrast = 3,
    HighContrastLight = 4,
  }
  export type Event<T> = (listener: (e: T) => unknown) => Disposable;
  export interface TextDocument {
    readonly uri: Uri;
    readonly isDirty: boolean;
    readonly isClosed: boolean;
    readonly isUntitled: boolean;
    getText(): string;
  }
  export interface Webview {
    options: { enableScripts?: boolean; localResourceRoots?: readonly Uri[] };
    html: string;
    readonly cspSource: string;
    readonly onDidReceiveMessage: Event<unknown>;
    asWebviewUri(local: Uri): Uri;
    postMessage(message: unknown): PromiseLike<boolean>;
  }
  export interface WebviewPanel {
    readonly webview: Webview;
    readonly onDidDispose: Event<void>;
  }
  export interface CustomTextEditorProvider {
    resolveCustomTextEditor(document: TextDocument, panel: WebviewPanel): PromiseLike<void> | void;
  }
  export interface ExtensionContext {
    readonly extensionUri: Uri;
    readonly subscriptions: Disposable[];
  }
  export interface DiagnosticCollection extends Disposable {
    set(uri: Uri, diagnostics: readonly Diagnostic[]): void;
    delete(uri: Uri): void;
  }
  export namespace env {
    const language: string;
  }
  export namespace languages {
    function createDiagnosticCollection(name: string): DiagnosticCollection;
  }
  export namespace commands {
    function registerCommand(command: string, run: (...args: never[]) => unknown): Disposable;
    function executeCommand(command: string, ...args: unknown[]): PromiseLike<unknown>;
  }
  export namespace window {
    const activeColorTheme: { readonly kind: ColorThemeKind };
    const onDidChangeActiveColorTheme: Event<{ readonly kind: ColorThemeKind }>;
    function registerCustomEditorProvider(type: string, provider: CustomTextEditorProvider, options: { webviewOptions?: { retainContextWhenHidden?: boolean }; supportsMultipleEditorsPerDocument?: boolean }): Disposable;
    function showInputBox(options: { title?: string; prompt?: string; value?: string; validateInput?(value: string): string | undefined }): PromiseLike<string | undefined>;
    function showOpenDialog(options: { title?: string; openLabel?: string; canSelectFiles?: boolean; canSelectFolders?: boolean }): PromiseLike<Uri[] | undefined>;
    function showSaveDialog(options: { defaultUri?: Uri }): PromiseLike<Uri | undefined>;
    function showErrorMessage(message: string): PromiseLike<unknown>;
    function showWarningMessage(message: string, ...answers: string[]): PromiseLike<string | undefined>;
  }
  export namespace workspace {
    const fs: {
      readFile(uri: Uri): PromiseLike<Uint8Array>;
      writeFile(uri: Uri, content: Uint8Array): PromiseLike<void>;
      readDirectory(uri: Uri): PromiseLike<[string, FileType][]>;
      stat(uri: Uri): PromiseLike<{ type: FileType; size: number; mtime: number }>;
      delete(uri: Uri, options?: { useTrash?: boolean }): PromiseLike<void>;
    };
    const workspaceFolders: readonly { readonly uri: Uri; readonly name: string }[] | undefined;
    const textDocuments: readonly TextDocument[];
    const onDidChangeTextDocument: Event<{ readonly document: TextDocument }>;
    const onDidOpenTextDocument: Event<TextDocument>;
    const onDidSaveTextDocument: Event<TextDocument>;
    const onDidCloseTextDocument: Event<TextDocument>;
    function applyEdit(edit: WorkspaceEdit): PromiseLike<boolean>;
    function createFileSystemWatcher(pattern: RelativePattern): Disposable & { readonly onDidChange: Event<Uri>; readonly onDidCreate: Event<Uri>; readonly onDidDelete: Event<Uri> };
  }
}
