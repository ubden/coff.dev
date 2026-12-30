import { projectInPage } from '@coff/canvas';

/** The key that goes with a letter, as it is written on this computer. */
export const MOD = /Mac/.test(globalThis.navigator?.platform ?? '') ? '⌘' : 'Ctrl+';

/** A name that every system accepts as a file name. */
export const fileName = (name: string): string => name.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/\.+$/, '') || 'coff';

/** No circuit is this big; stops a damaged or hostile archive from filling the memory. */
const MOST_BYTES = 8_000_000;

/** Text of a project file. It is also taken out of a page saved by Coff.dev, and out of a zip archive as Wokwi gives its projects out. */
export async function readText(file: Blob): Promise<string> {
  const head = new Uint8Array(await file.slice(0, 4).arrayBuffer());
  if (head[0] !== 0x50 || head[1] !== 0x4b) {
    const text = await file.text();
    return projectInPage(text) ?? text;
  }
  const text = await outOfZip(file, /(^|\/)diagram\.json$/);
  if (text === undefined) throw new Error('no diagram.json');
  return text;
}

/** The Arduino program that lies next to the circuit in such an archive. */
export async function readSketch(file: Blob): Promise<string | undefined> {
  try {
    return await outOfZip(file, /(^|\/)sketch\.ino$/);
  } catch {
    return undefined;
  }
}

/** The first file with such a name. */
async function outOfZip(file: Blob, wanted: RegExp): Promise<string | undefined> {
  const data = await file.arrayBuffer();
  const view = new DataView(data);
  // The list of files is at the end, behind a comment of up to 64 KB.
  let end = data.byteLength - 22;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
  let at = view.getUint32(end + 16, true);
  for (let left = view.getUint16(end + 10, true); left > 0; left--) {
    const [method, size, name, extra, comment, start] = [view.getUint16(at + 10, true), view.getUint32(at + 20, true), view.getUint16(at + 28, true), view.getUint16(at + 30, true), view.getUint16(at + 32, true), view.getUint32(at + 42, true)];
    if (wanted.test(new TextDecoder().decode(new Uint8Array(data, at + 46, name)))) {
      const from = start + 30 + view.getUint16(start + 26, true) + view.getUint16(start + 28, true);
      const packed = new Blob([data.slice(from, from + size)]).stream();
      return limited(method === 8 ? packed.pipeThrough(new DecompressionStream('deflate-raw')) : packed);
    }
    at += 46 + name + extra + comment;
  }
  return undefined;
}

async function limited(stream: ReadableStream<Uint8Array>): Promise<string> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let text = '';
  for (let total = 0; ; ) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    if ((total += value.length) > MOST_BYTES) {
      await reader.cancel();
      throw new Error('too big');
    }
    text += decoder.decode(value, { stream: true });
  }
}

/** Hands a finished file to the user. */
export function handOver(data: Blob, name: string): void {
  const url = URL.createObjectURL(data);
  Object.assign(document.createElement('a'), { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
