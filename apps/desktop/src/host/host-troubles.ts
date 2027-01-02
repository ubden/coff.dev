import * as links from '../code/links.ts';
import { app, watch } from '../store.ts';
import { tellHost } from './host.ts';
import type { HostFile } from './host-file.ts';
import { troublesIn } from './troubles.ts';

/** Milliseconds without a change until the programs are read again. */
const PAUSE = 400;

/** Tells the editor what is wrong in the programs, each time something was changed. Gives back what to call when the files were. */
export function watchTroubles(file: HostFile): () => void {
  let [last, timer]: [string, ReturnType<typeof setTimeout> | undefined] = ['[]', undefined];
  let seen: unknown[] = [];
  const look = () => {
    const { history, items, lang } = app();
    const list = troublesIn(history.now, items, file.places, file.there.others, links, lang);
    const words = JSON.stringify(list);
    if (words === last) return;
    last = words;
    tellHost({ type: 'troubles', list });
  };
  const changed = () => {
    const { history, items, lang } = app();
    const now = [history.now, items, lang, file.there];
    if (now.every((x, i) => x === seen[i])) return;
    seen = now;
    clearTimeout(timer);
    timer = setTimeout(look, PAUSE);
  };
  watch(changed);
  changed();
  return changed;
}
