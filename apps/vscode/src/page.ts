import type { Start } from './talk.ts';

/**
 * In a page inside of an editor every file comes from another address, and a worker can neither start from there nor
 * load anything. So the page fetches the program and hands it to a worker that waits for it.
 */
const WORKERS = `{
const Own = Worker;
const FIRST = URL.createObjectURL(new Blob([\`const held = [];
const hold = (e) => (e.stopImmediatePropagation(), held.push(e.data));
addEventListener('message', async (e) => {
  e.stopImmediatePropagation();
  addEventListener('message', hold);
  try {
    await import(URL.createObjectURL(new Blob([e.data], { type: 'text/javascript' })));
  } finally {
    removeEventListener('message', hold);
  }
  for (const data of held) dispatchEvent(new MessageEvent('message', { data }));
}, { once: true });\`], { type: 'text/javascript' }));
globalThis.Worker = class extends Own {
  constructor(address, options) {
    const from = String(address);
    const own = from.startsWith('blob:');
    super(own ? from : FIRST, own ? options : { ...options, type: 'module' });
    if (own) return;
    const fail = () => this.dispatchEvent(new ErrorEvent('error', { message: 'The worker could not be loaded.' }));
    const loaded = fetch(from).then((r) => (r.ok ? r.text() : Promise.reject())).then((program) => super.postMessage(program));
    loaded.catch(fail);
    this.postMessage = (...message) => void loaded.then(() => super.postMessage(...message), () => undefined);
  }
};
}`;

/**
 * The page of Coff.dev for a window inside of the editor. `html`: its index.html. `from`: where its other files are.
 * `allowed`: the addresses that the editor gives its files.
 */
export function pageFor(html: string, from: string, allowed: string, start: Start): string {
  const may = {
    'default-src': "'none'",
    // The circuit is drawn with functions that are made while it runs, and the phone in the circuit shows pages that programs have written.
    'script-src': `${allowed} blob: 'unsafe-inline' 'unsafe-eval'`,
    'worker-src': 'blob:',
    'style-src': `${allowed} 'unsafe-inline'`,
    'font-src': `${allowed} data:`,
    'img-src': `${allowed} blob: data: https:`,
    'media-src': `${allowed} blob: data:`,
    'connect-src': `${allowed} blob: data: https: wss: http://localhost:* http://127.0.0.1:*`,
    'frame-src': "'none'",
  };
  const rules = Object.entries(may).map(([what, where]) => `${what} ${where}`).join('; ');
  // A text that ends a script would end it here too.
  const data = JSON.stringify(start).replace(/</g, '\\u003c');
  const first = `<meta http-equiv="Content-Security-Policy" content="${rules.replace(/"/g, '&quot;')}" />
    <script>${WORKERS}
globalThis.coffHost = ${data};
document.documentElement.lang = coffHost.lang;
if (coffHost.look === 'light') document.documentElement.dataset.look = 'light';
history.replaceState(null, '', '#/desk');</script>`;
  return html
    .replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/, '')
    .replace(/<script>[\s\S]*?<\/script>/, '')
    .replace(/(src|href)="\.\//g, (_, what: string) => `${what}="${from}/`)
    .replace('<head>', () => `<head>\n    ${first}`);
}
