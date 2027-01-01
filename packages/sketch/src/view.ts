// What the camera of a board sees: small drawn scenes, each one different a moment later, so that programs notice movement in them.

export interface Picture {
  width: number;
  height: number;
  /** Red, green and blue of each dot, row by row. */
  rgb: Uint8Array;
}

type Color = readonly [number, number, number];

/** The scenes in the order of the sense `view`. 0 is what there is while nobody does anything. */
export const VIEWS = ['room', 'somebody', 'cat', 'red ball', 'green ball', 'line', 'dark'] as const;
export type View = (typeof VIEWS)[number];

/** Paints in units that do not depend on the size: 400 across and 300 down, cut off at the sides where the picture has another shape. */
class Paint {
  readonly rgb: Uint8Array;
  private readonly unit: number;
  private readonly left: number;
  private readonly top: number;
  readonly width: number;
  readonly height: number;
  constructor(width: number, height: number) {
    [this.width, this.height] = [width, height];
    this.rgb = new Uint8Array(width * height * 3);
    this.unit = Math.max(width / 400, height / 300);
    this.left = (width - 400 * this.unit) / 2;
    this.top = (height - 300 * this.unit) / 2;
  }

  /** Each row from `from` to `to`, with the dots between the two ends that `ends` gives for its height. */
  private rows(from: number, to: number, color: Color, ends: (y: number) => readonly [number, number] | undefined): void {
    const first = Math.max(0, Math.round(this.top + from * this.unit));
    const last = Math.min(this.height, Math.round(this.top + to * this.unit));
    for (let y = first; y < last; y++) {
      const span = ends((y + 0.5 - this.top) / this.unit);
      if (!span) continue;
      const a = Math.max(0, Math.round(this.left + span[0] * this.unit));
      const b = Math.min(this.width, Math.round(this.left + span[1] * this.unit));
      for (let i = (y * this.width + a) * 3, end = (y * this.width + b) * 3; i < end; i += 3) [this.rgb[i], this.rgb[i + 1], this.rgb[i + 2]] = color as [number, number, number];
    }
  }

  box = (x: number, y: number, w: number, h: number, color: Color): void => this.rows(y, y + h, color, () => [x, x + w]);

  oval = (x: number, y: number, rx: number, ry: number, color: Color): void =>
    this.rows(y - ry, y + ry, color, (at) => {
      const half = 1 - ((at - y) / ry) ** 2;
      return half > 0 ? [x - rx * Math.sqrt(half), x + rx * Math.sqrt(half)] : undefined;
    });

  /** A shape without dents. */
  shape = (points: readonly (readonly [number, number])[], color: Color): void =>
    this.rows(Math.min(...points.map((p) => p[1])), Math.max(...points.map((p) => p[1])), color, (at) => {
      const cuts = points.flatMap((p, i) => {
        const q = points[(i + 1) % points.length]!;
        return p[1] <= at !== q[1] <= at ? [p[0] + ((at - p[1]) / (q[1] - p[1])) * (q[0] - p[0])] : [];
      });
      return cuts.length ? [Math.min(...cuts), Math.max(...cuts)] : undefined;
    });
}

const SKIN: Color = [232, 184, 148];
const HAIR: Color = [70, 46, 34];

function room(p: Paint, seconds: number): void {
  p.box(-400, -300, 1200, 520, [214, 205, 188]);
  p.box(-400, 220, 1200, 400, [158, 116, 78]);
  p.box(-400, 214, 1200, 7, [240, 236, 226]);
  // A window with a cloud that takes a minute to pass.
  p.box(38, 36, 112, 102, [248, 248, 244]);
  p.box(44, 42, 100, 90, [120, 184, 236]);
  const cloud = 44 + ((seconds / 60) % 1) * 64;
  p.oval(cloud + 14, 74, 14, 8, [246, 250, 252]);
  p.oval(cloud + 24, 70, 12, 9, [246, 250, 252]);
  p.box(92, 42, 4, 90, [248, 248, 244]);
  // A picture on the wall.
  p.box(252, 52, 84, 60, [92, 66, 44]);
  p.box(257, 57, 74, 50, [236, 226, 200]);
  p.shape([[262, 104], [286, 70], [310, 104]], [96, 138, 96]);
  p.oval(316, 72, 7, 7, [238, 176, 62]);
  // A small table with a plant on it.
  p.box(300, 178, 86, 8, [122, 84, 54]);
  p.box(308, 186, 7, 58, [104, 70, 44]);
  p.box(371, 186, 7, 58, [104, 70, 44]);
  p.shape([[330, 154], [358, 154], [354, 178], [334, 178]], [196, 98, 62]);
  for (const [x, y] of [[332, 140], [344, 130], [356, 140]] as const) p.oval(x, y, 10, 17, [70, 130, 74]);
}

function somebody(p: Paint, seconds: number): void {
  const x = 196 + 46 * Math.sin(seconds * 0.9);
  const step = 9 * Math.sin(seconds * 6);
  p.box(x - 20 + step, 214, 16, 66, [52, 66, 104]);
  p.box(x + 4 - step, 214, 16, 66, [52, 66, 104]);
  p.box(x - 40, 132, 12, 66, [188, 58, 54]);
  p.box(x + 28, 132, 12, 66, [188, 58, 54]);
  p.oval(x - 34, 202, 7, 8, SKIN);
  p.oval(x + 34, 202, 7, 8, SKIN);
  p.shape([[x - 32, 126], [x + 32, 126], [x + 24, 218], [x - 24, 218]], [210, 66, 60]);
  p.box(x - 8, 112, 16, 18, SKIN);
  p.oval(x, 80, 29, 34, HAIR);
  p.oval(x, 90, 25, 30, SKIN);
  for (const side of [-10, 10]) {
    p.oval(x + side, 86, 5, 3.6, [250, 250, 250]);
    p.oval(x + side + 2 * Math.cos(seconds * 0.9), 86, 2.4, 3, [40, 34, 30]);
  }
  p.oval(x, 105, 9, 3, [176, 72, 70]);
}

function cat(p: Paint, seconds: number): void {
  const fur: Color = [92, 88, 92];
  const x = 190;
  const tail = 12 * Math.sin(seconds * 2.4);
  p.shape([[x + 34, 252], [x + 78 + tail, 196], [x + 88 + tail, 200], [x + 46, 266]], fur);
  p.oval(x, 236, 46, 40, fur);
  p.oval(x, 246, 24, 28, [214, 210, 206]);
  p.shape([[x - 30, 190], [x - 26, 150], [x - 4, 174]], fur);
  p.shape([[x + 30, 190], [x + 26, 150], [x + 4, 174]], fur);
  p.oval(x, 192, 33, 28, fur);
  // It blinks now and then.
  const open = seconds % 4 < 3.8 ? 6 : 1;
  for (const side of [-13, 13]) {
    p.oval(x + side, 188, 7, open, [180, 206, 84]);
    p.oval(x + side, 188, 2, open, [20, 20, 20]);
  }
  p.shape([[x - 4, 199], [x + 4, 199], [x, 205]], [226, 140, 140]);
}

function ball(p: Paint, seconds: number, color: Color): void {
  const x = 200 + 110 * Math.sin(seconds * 1.1);
  p.oval(x, 264, 30, 6, [120, 86, 58]);
  p.oval(x, 234, 32, 32, color);
  p.oval(x - 11, 222, 8, 7, color.map((c) => c + (255 - c) * 0.6) as unknown as Color);
}

/** Looked at from a robot: a dark line on a light floor, further away at the top. */
function line(p: Paint, seconds: number): void {
  p.box(-400, -300, 1200, 1200, [226, 224, 216]);
  for (let y = 0; y < 300; y += 3) {
    const near = y / 300;
    const x = 200 + 70 * Math.sin(seconds * 0.7 + (1 - near) * 2.2);
    p.box(x - 9 - 16 * near, y, 18 + 32 * near, 3, [26, 26, 28]);
  }
}

/** `lamp`: how much light the lamp of the board gives, 0 to 1. Only the dark scene needs it. */
export function look(view: View, seconds: number, width: number, height: number, lamp = 0): Picture {
  const p = new Paint(width, height);
  if (view === 'line') line(p, seconds);
  else room(p, seconds);
  if (view === 'somebody') somebody(p, seconds);
  if (view === 'cat') cat(p, seconds);
  if (view === 'red ball') ball(p, seconds, [214, 38, 34]);
  if (view === 'green ball') ball(p, seconds, [44, 168, 66]);
  if (view === 'dark') {
    const share = 0.035 + 0.75 * Math.min(1, Math.max(0, lamp));
    p.rgb.forEach((v, i) => (p.rgb[i] = v * share));
  }
  return { width, height, rgb: p.rgb };
}

/** A picture that somebody holds before the camera fills the whole frame; what does not fit is cut off at the sides. */
export function fit(from: Picture, width: number, height: number): Picture {
  const scale = Math.min(from.width / width, from.height / height);
  const [left, top] = [(from.width - width * scale) / 2, (from.height - height * scale) / 2];
  const rgb = new Uint8Array(width * height * 3);
  for (let y = 0, i = 0; y < height; y++) {
    const row = Math.floor(top + (y + 0.5) * scale) * from.width;
    for (let x = 0; x < width; x++) {
      const at = (row + Math.floor(left + (x + 0.5) * scale)) * 3;
      rgb[i++] = from.rgb[at]!;
      rgb[i++] = from.rgb[at + 1]!;
      rgb[i++] = from.rgb[at + 2]!;
    }
  }
  return { width, height, rgb };
}

/** The settings of a sensor that change how its picture looks, as its library counts them. */
export interface Looks {
  brightness: number;
  contrast: number;
  saturation: number;
  effect: number;
  mirror: boolean;
  flip: boolean;
  bars: boolean;
}

/** Negative, grey, and tints of red, green, blue and brown, in the order of `set_special_effect`. */
const TINTS: readonly (readonly [number, number, number] | undefined)[] = [undefined, undefined, [1, 1, 1], [1.3, 0.75, 0.75], [0.75, 1.25, 0.75], [0.75, 0.8, 1.35], [1.2, 1, 0.72]];
const BARS: readonly Color[] = [[255, 255, 255], [255, 255, 0], [0, 255, 255], [0, 255, 0], [255, 0, 255], [255, 0, 0], [0, 0, 255], [0, 0, 0]];

/** The picture with the settings of the sensor. Changes it where it is. */
export function dress(picture: Picture, s: Looks): Picture {
  const { width, height, rgb } = picture;
  if (s.bars) for (let y = 0, i = 0; y < height; y++) for (let x = 0; x < width; x++, i += 3) rgb.set(BARS[Math.floor((x * 8) / width)]!, i);
  const tint = TINTS[s.effect];
  const [more, high, vivid] = [s.brightness * 24, 1 + s.contrast * 0.2, 1 + s.saturation * 0.3];
  if (tint || s.effect === 1 || s.brightness || s.contrast || s.saturation) {
    const level = Uint8ClampedArray.from({ length: 256 }, (_, v) => (v - 128) * high + 128 + more);
    const put = new Uint8ClampedArray(1);
    for (let i = 0; i < rgb.length; i += 3) {
      const gray = 0.299 * rgb[i]! + 0.587 * rgb[i + 1]! + 0.114 * rgb[i + 2]!;
      for (let c = 0; c < 3; c++) {
        put[0] = tint ? gray * tint[c]! : gray + (rgb[i + c]! - gray) * vivid;
        const v = level[put[0]!]!;
        rgb[i + c] = s.effect === 1 ? 255 - v : v;
      }
    }
  }
  const swap = (a: number, b: number): void => {
    for (let c = 0; c < 3; c++) [rgb[a + c], rgb[b + c]] = [rgb[b + c]!, rgb[a + c]!];
  };
  if (s.mirror) for (let y = 0; y < height; y++) for (let x = 0; x < width >> 1; x++) swap((y * width + x) * 3, (y * width + width - 1 - x) * 3);
  if (s.flip) for (let y = 0; y < height >> 1; y++) for (let x = 0; x < width; x++) swap((y * width + x) * 3, ((height - 1 - y) * width + x) * 3);
  return picture;
}
