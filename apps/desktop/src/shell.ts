/** The window of the installed program (`src-tauri`). A page in a browser has none, and does what a page can. */
interface Tauri {
  core: {
    invoke<T>(command: string, args?: Record<string, unknown>): Promise<T>;
    Channel: new <T>() => { onmessage: (message: T) => void };
  };
  window?: { getCurrentWindow(): { setTheme(theme: 'light' | 'dark'): Promise<void> } };
}

const tauri = (): Tauri | undefined => (globalThis as { __TAURI__?: Tauri }).__TAURI__;

export const installed = (): boolean => tauri() !== undefined;

/** Calls one of the commands of `src-tauri/src/lib.rs`. */
export async function ask<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  const shell = tauri();
  if (!shell) throw new Error('This page runs in a browser.');
  return shell.core.invoke<T>(command, args);
}

/** Goes along as an argument. The command calls `heard` as often as it likes. */
export function channel<T>(heard: (message: T) => void): unknown {
  const line = new (tauri()!.core.Channel)<T>();
  line.onmessage = heard;
  return line;
}

/** The bar with the title is drawn by the system. It should look like the rest. */
export function dressWindow(look: 'light' | 'dark'): void {
  void tauri()?.window?.getCurrentWindow().setTheme(look).catch(() => undefined);
}

export interface About {
  version: string;
  os: string;
  /** The Microsoft Store updates this one. */
  store: boolean;
}

/** Links to other pages open in the browser of the person. The window itself stays on Coff.dev. */
export function openLinksOutside(page: Document): void {
  const open = (e: MouseEvent) => {
    // The right button opens the menu.
    if (e.button > 1) return;
    const link = (e.target as Element | null)?.closest?.('a');
    if (!link || !/^(https|mailto):/.test(link.href)) return;
    e.preventDefault();
    void ask('open_link', { url: link.href }).catch(() => undefined);
  };
  page.addEventListener('click', open);
  page.addEventListener('auxclick', open);
}
