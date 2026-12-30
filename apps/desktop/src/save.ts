import { ask, installed } from './shell.ts';
import { say } from './store.ts';
import { T } from './texts.ts';

/** Hands a finished file to the user. The installed program asks where it should go, a browser puts it with the downloads. */
export function handOver(data: Blob, name: string): void {
  if (installed()) {
    void data
      .arrayBuffer()
      .then((bytes) => ask('save_file', { name, bytes: Array.from(new Uint8Array(bytes)) }))
      .catch(() => say(T.notWritten));
    return;
  }
  const url = URL.createObjectURL(data);
  Object.assign(document.createElement('a'), { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
