import { createContext, runInContext } from 'node:vm';
import type { Cell, OpenCell } from '../src/worlds/cell.ts';

/**
 * Stands in for the frame and its worker: runs the program of a world in an empty room of its own. Like the real one it
 * hears and says only words, and it stops a program that takes too long. `later`: answers wait until somebody lets them
 * out, as on a slow computer. `patience`: milliseconds, many of them, because this computer may be busy with other tests.
 */
export function pretended(later?: (() => void)[], patience = 10_000): OpenCell {
  return (program, heard) => {
    let open = true;
    const last = program.split('\n').length;
    const tell = (words: string) => void (later ? later.push(() => open && heard(words)) : open && heard(words));
    const room = createContext({}) as Record<string, unknown>;
    runInContext('globalThis.self = globalThis; self.postMessage = (w) => self.out(w); self.addEventListener = () => {};', room);
    // Lines of what stands around the program are not its own.
    room.out = (words: string) => tell(words.replace(/"lines":\[([\d,]*)\]/, (_, all: string) => `"lines":[${all.split(',').filter((l) => l && +l <= last).join()}]`));
    let wrong: string | undefined;
    const attempt = (does: () => void) => {
      try {
        does();
      } catch (e) {
        const { code, message, stack } = e as Error & { code?: string };
        wrong = JSON.stringify({ why: code === 'ERR_SCRIPT_EXECUTION_TIMEOUT' ? 'slow' : 'own', words: [message], lines: [Number(/world\.js:(\d+)/.exec(String(stack))?.[1] ?? 0)] });
      }
    };
    attempt(() => runInContext(program, room, { filename: 'world.js', timeout: patience }));
    return {
      send(words) {
        room.words = words;
        if (!wrong) attempt(() => runInContext('self.onmessage({ data: self.words })', room, { timeout: patience }));
        if (!wrong) return;
        tell(wrong);
        open = !!later && open;
      },
      close: () => void (open = false),
    } satisfies Cell;
  };
}
