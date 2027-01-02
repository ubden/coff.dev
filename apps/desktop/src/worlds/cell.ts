import prelude from './prelude.js?raw';

/** Where the program of a world runs. It takes words and gives words, and nothing else gets in or out. */
export interface Cell {
  send(words: string): void;
  close(): void;
}
/** Starts a program. `heard` gets what it says. */
export type OpenCell = (program: string, heard: (words: string) => void) => Cell;

/** Milliseconds until a program that gives no answer is stopped. The first one has to start and to build its world. */
export const PATIENCE = { first: 5000, step: 1500 } as const;
/** It is counted in slices. While the computer sleeps or the page is busy, time goes by in one piece, and that is no fault of the program. */
const SLICE = 250;
/** Milliseconds until the page gives up on a frame that says nothing at all. */
export const SILENCE = 20_000;
/** So long may one answer be, in letters. */
const ROOM = 300_000;

// In strict mode a wrong name or a wrong field is a mistake with a line number, and not silence.
const BEFORE = `'use strict';\n${prelude}\n`;
/** Lines that stand before the first one of the person. */
export const LINES_BEFORE = BEFORE.split('\n').length - 1;
export const wholeProgram = (code: string): string => `${BEFORE}${code}\n`;

// The frame has no address of its own, so it cannot reach the page, its storage or its files. Its rules forbid every
// connection, and the worker in it keeps them. The worker can be stopped even while it runs in a ring, a frame cannot.
export const KEEPER = `
addEventListener('message', (first) => {
  const port = first.ports[0];
  if (!port) return;
  // Questions that the worker still has to answer. The clock counts for the oldest of them.
  let open = 0, timer, worker;
  const end = (why, words, lines) => {
    clearInterval(timer);
    worker && worker.terminate();
    worker = undefined;
    port.postMessage(JSON.stringify({ why, words: words || [], lines: lines || [] }));
  };
  const watch = (most) => {
    clearInterval(timer);
    timer = open ? setInterval(() => (most -= ${SLICE}) > 0 || end('slow'), ${SLICE}) : 0;
  };
  try {
    worker = new Worker(URL.createObjectURL(new Blob([first.data.program], { type: 'text/javascript' })));
  } catch {
    return end('noWorker');
  }
  worker.onmessage = ({ data }) => {
    if (!worker || !open) return;
    open--;
    if (typeof data !== 'string' || data.length > ${ROOM}) return end('big');
    watch(${PATIENCE.step});
    port.postMessage(data);
  };
  worker.onerror = (e) => {
    e.preventDefault();
    // A browser that lets no worker start here says so with an event without words.
    if (worker) e.message ? end('own', [String(e.message).replace(/^Uncaught /, '').slice(0, 200)], [e.lineno]) : end('noWorker');
  };
  let started = false;
  port.onmessage = ({ data }) => {
    if (!worker) return;
    if (!open++) watch(started ? ${PATIENCE.step} : ${PATIENCE.first});
    started = true;
    worker.postMessage(data);
  };
}, { once: true });`;
const RULES = "default-src 'none'; script-src 'unsafe-inline' blob:; worker-src blob:";
const PAGE = `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${RULES}"><script>${KEEPER}</script>`;

/** Runs it in a worker of a frame that nobody sees. */
export const openFrame: OpenCell = (program, heard) => {
  const frame = document.createElement('iframe');
  frame.setAttribute('sandbox', 'allow-scripts');
  frame.referrerPolicy = 'no-referrer';
  frame.tabIndex = -1;
  frame.setAttribute('aria-hidden', 'true');
  frame.style.cssText = 'position:absolute;width:0;height:0;border:0;visibility:hidden';
  const { port1: port, port2: theirs } = new MessageChannel();
  const silent = setTimeout(() => heard(JSON.stringify({ why: 'noWorker', words: [], lines: [] })), SILENCE);
  port.onmessage = ({ data }) => {
    clearTimeout(silent);
    if (typeof data === 'string') heard(data);
  };
  frame.addEventListener('load', () => frame.contentWindow?.postMessage({ program }, '*', [theirs]), { once: true });
  frame.srcdoc = PAGE;
  document.body.append(frame);
  return {
    send: (words) => port.postMessage(words),
    close() {
      clearTimeout(silent);
      port.close();
      frame.remove();
    },
  };
};
