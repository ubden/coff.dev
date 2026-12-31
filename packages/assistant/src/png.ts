import type { Picture } from '@coff/project';

export type Dots = Pick<Picture, 'width' | 'height' | 'pixels'>;

/** The longest side a small display grows to, so that its dots can be seen, and how much a dot grows at most. */
const [SIDE, MOST] = [512, 8];

/** How many dots each dot of a display becomes. */
export const enlarge = ({ width, height }: Dots): number => Math.max(1, Math.min(MOST, Math.floor(SIDE / Math.max(width, height))));

const HEAD = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

const SUMS = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let i = 0; i < 8; i++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});

function chunk(kind: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(data.length + 12);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  out.set([...kind].map((c) => c.charCodeAt(0)), 4);
  out.set(data, 8);
  let sum = 0xffffffff;
  for (let i = 4; i < data.length + 8; i++) sum = SUMS[(sum ^ out[i]!) & 255]! ^ (sum >>> 8);
  view.setUint32(data.length + 8, ~sum >>> 0);
  return out;
}

const all = async (stream: ReadableStream<Uint8Array>): Promise<Uint8Array> => new Uint8Array(await new Response(stream as ReadableStream<Uint8Array<ArrayBuffer>>).arrayBuffer());

/** The picture on a display as a PNG in base64, for a model that sees. Works in a page and in a worker, where there is no zlib. */
export async function pngOf(dots: Dots): Promise<string> {
  const { width, height, pixels } = dots;
  const times = enlarge(dots);
  const row = 1 + width * times * 4;
  const lines = new Uint8Array(row * height * times);
  for (let y = 0; y < height; y++) {
    const start = y * times * row;
    for (let x = 0; x < width * times; x++) {
      const from = (y * width + Math.floor(x / times)) * 4;
      for (let c = 0; c < 4; c++) lines[start + 1 + x * 4 + c] = pixels[from + c]!;
    }
    for (let i = 1; i < times; i++) lines.copyWithin(start + i * row, start, start + row);
  }
  const head = new Uint8Array(13);
  const view = new DataView(head.buffer);
  view.setUint32(0, width * times);
  view.setUint32(4, height * times);
  head.set([8, 6, 0, 0, 0], 8);
  const packed = await all(new Blob([lines]).stream().pipeThrough(new CompressionStream('deflate')));
  let text = '';
  for (const part of [Uint8Array.from(HEAD), chunk('IHDR', head), chunk('IDAT', packed), chunk('IEND', new Uint8Array(0))]) for (const byte of part) text += String.fromCharCode(byte);
  return btoa(text);
}
