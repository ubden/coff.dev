import { BLEED, paintItem, type Item, type PropValues } from '@coff/catalog';
import { CanvasSource, Texture } from 'pixi.js';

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

export const pictureKey = (item: Item, props: PropValues | undefined): string => (props ? `${item.id} ${JSON.stringify(props)}` : item.id);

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
    const key = `${step} ${pictureKey(item, props)}`;
    let p = this.held.get(key);
    if (!p) {
      const canvas = paintItem(item, props, step);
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
