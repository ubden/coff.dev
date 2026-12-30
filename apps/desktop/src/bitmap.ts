/** Pictures as the program of a board needs them. */

export interface Picture {
  width: number;
  height: number;
  /** Red, green, blue and alpha, one byte each. */
  data: Uint8ClampedArray;
}

export interface MonoOptions {
  /** 0 to 255; brighter points light up. */
  threshold: number;
  /** Fakes grey with a pattern of points. */
  dither: boolean;
  invert: boolean;
}

/** Which points of a screen with one colour are lit. Clear parts of the picture stay dark. */
export function toMono(p: Picture, { threshold, dither, invert }: MonoOptions): boolean[] {
  const { width: w, height: h, data } = p;
  const light = Float32Array.from({ length: w * h }, (_, i) => ((data[i * 4]! * 0.299 + data[i * 4 + 1]! * 0.587 + data[i * 4 + 2]! * 0.114) * data[i * 4 + 3]!) / 255);
  if (invert) for (let i = 0; i < light.length; i++) light[i] = ((255 - light[i]!) * data[i * 4 + 3]!) / 255;
  return Array.from(light, (_, i) => {
    const on = light[i]! >= threshold;
    if (dither) {
      // Floyd and Steinberg: what one point is off is passed on to the ones that come next.
      const off = light[i]! - (on ? 255 : 0);
      const x = i % w;
      if (x + 1 < w) light[i + 1]! += (off * 7) / 16;
      if (i + w < light.length) {
        if (x > 0) light[i + w - 1]! += (off * 3) / 16;
        light[i + w]! += (off * 5) / 16;
        if (x + 1 < w) light[i + w + 1]! += off / 16;
      }
    }
    return on;
  });
}

/** Rows of bytes, the highest bit on the left, as `drawBitmap` of Adafruit GFX and U8g2's `drawBitmap` read them. */
export function packMono(points: readonly boolean[], width: number): Uint8Array {
  const row = Math.ceil(width / 8);
  const out = new Uint8Array(row * (points.length / width));
  points.forEach((on, i) => {
    const x = i % width;
    if (on) out[Math.floor(i / width) * row + (x >> 3)]! |= 0x80 >> (x & 7);
  });
  return out;
}

/** 16 bit colour, five bits red, six green, five blue. Clear parts turn black. */
export function pack565({ data }: Picture): Uint16Array {
  return Uint16Array.from({ length: data.length / 4 }, (_, i) => {
    const a = data[i * 4 + 3]! / 255;
    const [r, g, b] = [data[i * 4]! * a, data[i * 4 + 1]! * a, data[i * 4 + 2]! * a];
    return ((Math.round(r) >> 3) << 11) | ((Math.round(g) >> 2) << 5) | (Math.round(b) >> 3);
  });
}

/** Colour a screen shows for a 16 bit value. */
export const from565 = (v: number): [number, number, number] => [Math.round(((v >> 11) * 255) / 31), Math.round((((v >> 5) & 63) * 255) / 63), Math.round(((v & 31) * 255) / 31)];

/** The picture as an array for an Arduino program. */
export function toCode(values: Uint8Array | Uint16Array, name: string, width: number, height: number): string {
  const digits = values.BYTES_PER_ELEMENT * 2;
  const perLine = digits === 2 ? 16 : 12;
  const lines: string[] = [];
  for (let i = 0; i < values.length; i += perLine) lines.push(`  ${Array.from(values.subarray(i, i + perLine), (v) => `0x${v.toString(16).padStart(digits, '0')}`).join(', ')}`);
  return `// ${width} x ${height}, ${values.byteLength} bytes\nconst ${digits === 2 ? 'uint8_t' : 'uint16_t'} ${name}[] PROGMEM = {\n${lines.join(',\n')}\n};\n`;
}
