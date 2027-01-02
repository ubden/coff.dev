import type { FromPage, Start, ToPage } from '../../../vscode/src/talk.ts';

// Coff.dev as a window inside of a code editor: the extension for VS Code in apps/vscode.

interface Editor {
  postMessage(message: FromPage): void;
}

const start = (globalThis as { coffHost?: Start }).coffHost;
/** An editor gives this out only once. */
const editor: Editor | undefined = start && (globalThis as { acquireVsCodeApi?: () => Editor }).acquireVsCodeApi?.();

/** What the editor told when it opened this window. Undefined: this is the program or a page of its own. */
export const host: Start | undefined = editor && start;

export const tellHost = (message: FromPage): void => editor?.postMessage(message);

export function hearHost(heard: (message: ToPage) => void): void {
  window.addEventListener('message', ({ data, origin }) => {
    // The pages on the phone of a circuit can send messages too, but they are shut in and have no address.
    if (origin !== window.origin) return;
    if (typeof (data as ToPage | null)?.type === 'string') heard(data as ToPage);
  });
}
