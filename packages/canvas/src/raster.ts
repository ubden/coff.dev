import { BLEED, lookOf, paintItem, paintTurning, type Item, type PropValues, type Turning } from '@coff/catalog';
import type { Picture as ScreenDots } from '@coff/project';
import { CanvasSource, Sprite, Texture } from 'pixi.js';

/** Pixels per millimetre in which drawings are kept. Pixi scales between two steps. */
const STEPS = [2, 4, 8, 16, 32] as const;
const MAX_SIDE = 4096;
/** Pixels kept in total before the oldest pictures are thrown away; four bytes each. */
const BUDGET = 48_000_000;

interface Picture {
  texture: Texture;
  pixels: number;
  used: number;
}

export const pictureKey = (item: Item, props: PropValues | undefined): string => (props ? `${lookOf(item)} ${JSON.stringify(props)}` : lookOf(item));

/** Keeps drawings as pictures in a few sizes, so moving and zooming only move finished pictures. */
export class Pictures {
  private readonly held = new Map<string, Picture>();
  private pixels = 0;
  private clock = 0;

  /** Smallest step that is sharp at this zoom and still fits into a texture. */
  step(item: Item, pixelsPerMm: number): number {
    const side = Math.max(item.size[0], item.size[1]) + 2 * BLEED;
    let best: number = STEPS[0];
    for (const s of STEPS) {
      if (s * side > MAX_SIDE) break;
      best = s;
      if (s >= pixelsPerMm * 0.95) break;
    }
    return best;
  }

  has(item: Item, props: PropValues | undefined, step: number): boolean {
    return this.held.has(`${step} ${pictureKey(item, props)}`);
  }

  get(item: Item, props: PropValues | undefined, step: number): Texture {
    return this.keep(`${step} ${pictureKey(item, props)}`, () => paintItem(item, props, step, true));
  }

  /** One of the pieces of an item that turn, with its axis in the middle. */
  piece(item: Item, props: PropValues | undefined, i: number, turning: Turning, step: number): Texture {
    return this.keep(`${step} ${i} ${pictureKey(item, props)}`, () => paintTurning(turning, step));
  }

  private keep(key: string, paint: () => HTMLCanvasElement): Texture {
    let p = this.held.get(key);
    if (!p) {
      const canvas = paint();
      const texture = new Texture({ source: new CanvasSource({ resource: canvas, autoGenerateMipmaps: true, scaleMode: 'linear' }) });
      p = { texture, pixels: canvas.width * canvas.height, used: 0 };
      this.held.set(key, p);
      this.pixels += p.pixels;
    }
    p.used = ++this.clock;
    return p.texture;
  }

  /** Frees pictures that are not on screen, oldest first. */
  trim(inUse: ReadonlySet<Texture>): void {
    if (this.pixels <= BUDGET) return;
    const old = [...this.held].filter(([, p]) => !inUse.has(p.texture)).sort((a, b) => a[1].used - b[1].used);
    for (const [key, p] of old) {
      if (this.pixels <= BUDGET) break;
      this.held.delete(key);
      this.pixels -= p.pixels;
      p.texture.destroy(true);
    }
  }

  destroy(): void {
    for (const p of this.held.values()) p.texture.destroy(true);
    this.held.clear();
    this.pixels = 0;
  }
}

/** What a display shows, laid over its glass. Dots stay sharp up close and melt into each other from afar. */
export class ScreenPicture {
  readonly sprite = new Sprite();
  private readonly size: readonly [number, number];
  private readonly unit: number;
  private canvas: HTMLCanvasElement | undefined;
  private seen: ScreenDots | undefined;
  private version = -1;

  /** `size`: millimetres, `unit`: units of the scene for each of them. */
  constructor(size: readonly [number, number], unit: number) {
    this.size = size;
    this.unit = unit;
    this.sprite.anchor.set(0.5);
    this.sprite.visible = false;
  }

  /** Undefined: the display is dark. */
  show(dots: ScreenDots | undefined): void {
    this.sprite.visible = !!dots;
    if (!dots || (dots === this.seen && dots.version === this.version)) return;
    if (!this.canvas || this.canvas.width !== dots.width || this.canvas.height !== dots.height) {
      this.canvas = document.createElement('canvas');
      [this.canvas.width, this.canvas.height] = [dots.width, dots.height];
      if (this.sprite.texture !== Texture.EMPTY) this.sprite.texture.destroy(true);
      this.sprite.texture = new Texture({ source: new CanvasSource({ resource: this.canvas, autoGenerateMipmaps: true, magFilter: 'nearest', minFilter: 'linear', mipmapFilter: 'linear' }) });
      [this.sprite.width, this.sprite.height] = [this.size[0] * this.unit, this.size[1] * this.unit];
    }
    [this.seen, this.version] = [dots, dots.version];
    this.canvas.getContext('2d')!.putImageData(new ImageData(dots.pixels as Uint8ClampedArray<ArrayBuffer>, dots.width, dots.height), 0, 0);
    this.sprite.texture.source.update();
    this.sprite.texture.source.updateMipmaps();
  }

  destroy(): void {
    if (this.canvas) this.sprite.texture.destroy(true);
    this.sprite.destroy();
  }
}
