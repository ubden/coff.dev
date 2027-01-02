import type { Toy, ToyEvents, ToyFloor, Toys } from './toys.ts';

type Three = readonly [x: number, y: number, z: number];

/** How far the eye looks down, and where the light comes from. */
const DOWN = (38 * Math.PI) / 180;
const [SIN, COS] = [Math.sin(DOWN), Math.cos(DOWN)];
const LIGHT: Three = [-0.35, -0.45, 0.82];
const RAD = Math.PI / 180;

/** The place of a point on the picture, and how far away it is. */
const seenAt = ([x, y, z]: Three): Three => [x, -(y * SIN + z * COS), y * COS - z * SIN];

/** A side of a shape as it is drawn: its corners on the picture and how much light falls on it. */
interface Side {
  ring: [number, number][];
  light: number;
}

/** The sides of a shape that the eye sees. */
export function sidesOf(toy: Toy): Side[] {
  const [w, d, h] = toy.size;
  const [ct, st, cl, sl] = [Math.cos(toy.turned * RAD), Math.sin(toy.turned * RAD), Math.cos(toy.tilted * RAD), Math.sin(toy.tilted * RAD)];
  // First its right end goes up, then it is turned.
  const way = ([x, y, z]: Three): Three => {
    const [a, c] = [x * cl - z * sl, x * sl + z * cl];
    return [a * ct - y * st, a * st + y * ct, c];
  };
  const spot = (p: Three): Three => {
    const [a, b, c] = way(p);
    return [toy.x + a, toy.y + b, toy.z + h / 2 + c];
  };
  const edges = toy.kind === 'box' ? 4 : 28;
  const corner = (i: number): [number, number] => {
    if (toy.kind === 'box') return [[-w / 2, w / 2, w / 2, -w / 2][i % 4]!, [-d / 2, -d / 2, d / 2, d / 2][i % 4]!];
    const a = (i / edges) * 2 * Math.PI;
    return [(w / 2) * Math.cos(a), (d / 2) * Math.sin(a)];
  };
  const sides: { out: Three; points: Three[] }[] = [];
  const ring = Array.from({ length: edges }, (_, i) => corner(i));
  sides.push({ out: [0, 0, 1], points: ring.map(([x, y]) => [x, y, h / 2]) }, { out: [0, 0, -1], points: ring.map(([x, y]) => [x, y, -h / 2]) });
  ring.forEach(([x, y], i) => {
    const [u, v] = ring[(i + 1) % edges]!;
    const long = Math.hypot(u - x, v - y) || 1;
    sides.push({ out: [(v - y) / long, (x - u) / long, 0], points: [[x, y, -h / 2], [u, v, -h / 2], [u, v, h / 2], [x, y, h / 2]] });
  });
  return sides.flatMap(({ out, points }) => {
    const [a, b, c] = way(out);
    // The eye looks away from the viewer and down.
    if (b * COS - c * SIN >= -1e-6) return [];
    const light = 0.55 + 0.45 * Math.max(0, a * LIGHT[0] + b * LIGHT[1] + c * LIGHT[2]);
    return [{ light, ring: points.map((p): [number, number] => { const [x, y] = seenAt(spot(p)); return [x, y]; }) }];
  });
}

/** The same color with more or less light on it. */
const shaded = (color: string, light: number): string => `rgb(${[1, 3, 5].map((i) => Math.round(Math.min(255, Number.parseInt(color.slice(i, i + 2), 16) * light))).join(' ')})`;

/** A world that a person has written, for a computer without 3D graphics. */
export class FlatToys implements Toys {
  readonly canvas = document.createElement('canvas');
  private readonly host: HTMLElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly end = new AbortController();
  private floor: ToyFloor = { width: 1000, depth: 700, color: '#ffffff' };
  private toys: ReadonlyMap<number, Toy> = new Map();
  private middle: [number, number] = [500, -200];
  private scale = 0.4;
  private waiting = 0;
  /** What can be clicked, the nearest last. */
  private drawn: { id: number; path: Path2D }[] = [];

  constructor(host: HTMLElement, events: ToyEvents) {
    this.host = host;
    this.ctx = this.canvas.getContext('2d')!;
    this.canvas.style.cssText = 'display:block;touch-action:none;outline:none';
    host.append(this.canvas);
    const { signal } = this.end;
    const size = new ResizeObserver(() => this.fit());
    size.observe(host);
    signal.addEventListener('abort', () => size.disconnect());
    let from: [number, number] | undefined;
    this.canvas.addEventListener('pointerdown', (e) => void (from = e.button ? undefined : [e.clientX, e.clientY]), { signal });
    this.canvas.addEventListener('pointermove', (e) => {
      if (!from || !e.buttons) return;
      this.middle = [this.middle[0] - e.movementX / this.scale, this.middle[1] - e.movementY / this.scale];
      this.invalidate();
    }, { signal });
    this.canvas.addEventListener('pointerup', (e) => {
      if (!from || Math.hypot(e.clientX - from[0], e.clientY - from[1]) > 5) return;
      const box = this.canvas.getBoundingClientRect();
      const sharp = this.canvas.width / box.width;
      const hit = this.drawn.findLast(({ path }) => this.ctx.isPointInPath(path, (e.clientX - box.left) * sharp, (e.clientY - box.top) * sharp));
      events.pick(hit?.id ?? null);
    }, { signal });
    this.canvas.addEventListener('wheel', (e) => (e.preventDefault(), this.zoomBy(Math.exp(-e.deltaY / 600))), { signal, passive: false });
    this.fit();
  }

  destroy(): void {
    this.end.abort();
    cancelAnimationFrame(this.waiting);
    this.canvas.remove();
  }

  setLook(): void {}
  setSaving(): void {}

  show(floor: ToyFloor, toys: ReadonlyMap<number, Toy>): void {
    const other = floor.width !== this.floor.width || floor.depth !== this.floor.depth || (!this.toys.size && toys.size);
    [this.floor, this.toys] = [floor, toys];
    if (other) this.fit();
    this.invalidate();
  }

  zoomBy(factor: number): void {
    this.scale = Math.max(0.01, Math.min(20, this.scale * factor));
    this.invalidate();
  }

  fit(): void {
    const { clientWidth: w, clientHeight: h } = this.host;
    if (!w || !h) return;
    const sharp = Math.min(2, window.devicePixelRatio || 1);
    [this.canvas.width, this.canvas.height] = [Math.round(w * sharp), Math.round(h * sharp)];
    [this.canvas.style.width, this.canvas.style.height] = [`${w}px`, `${h}px`];
    const { width, depth } = this.floor;
    // Room for what stands at the far edge, and for something tall, but not for a moon far above.
    const tops = [...this.toys.values()].flatMap(({ seen, y, z, size }) => (seen && z + size[2] < 2 * Math.max(width, depth) ? [(y + size[1] / 2) * SIN + (z + size[2]) * COS] : []));
    const high = Math.max(depth * SIN + 0.35 * width, ...tops);
    this.scale = Math.min(w / (width * 1.1), h / (high * 1.1));
    this.middle = [width / 2, -high / 2];
    this.invalidate();
  }

  private invalidate(): void {
    this.waiting ||= requestAnimationFrame(() => {
      this.waiting = 0;
      this.renderNow();
    });
  }

  renderNow(): void {
    const { ctx, canvas } = this;
    const sharp = canvas.width / Math.max(1, this.host.clientWidth);
    const s = this.scale * sharp;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const put = (x: number, y: number): [number, number] => [canvas.width / 2 + (x - this.middle[0]) * s, canvas.height / 2 + (y - this.middle[1]) * s];
    const pathOf = (ring: readonly (readonly [number, number])[]) => {
      const path = new Path2D();
      ring.forEach(([x, y], i) => (i ? path.lineTo(...put(x, y)) : path.moveTo(...put(x, y))));
      path.closePath();
      return path;
    };
    const { width, depth, color } = this.floor;
    ctx.fillStyle = shaded(color, 0.93);
    ctx.fill(pathOf(([[0, 0, 0], [width, 0, 0], [width, depth, 0], [0, depth, 0]] as const).map((p) => seenAt(p)).map(([x, y]) => [x, y])));
    this.drawn = [];
    ctx.lineJoin = 'round';
    ctx.lineWidth = sharp;
    const far = (t: Toy) => seenAt([t.x, t.y, t.z + t.size[2] / 2])[2];
    for (const toy of [...this.toys.values()].filter((t) => t.seen).sort((a, b) => far(b) - far(a))) {
      const [x, y] = put(...(seenAt([toy.x, toy.y, toy.z + toy.size[2] / 2]).slice(0, 2) as [number, number]));
      const whole = new Path2D();
      if (toy.kind === 'label') {
        ctx.font = `600 ${toy.size[2] * 0.75 * s}px system-ui, sans-serif`;
        [ctx.textAlign, ctx.textBaseline] = ['center', 'middle'];
        ctx.strokeStyle = 'rgba(12,18,22,.75)';
        ctx.lineWidth = Math.max(2, toy.size[2] * 0.1 * s);
        ctx.strokeText(toy.text, x, y);
        ctx.fillStyle = toy.color;
        ctx.fillText(toy.text, x, y);
        ctx.lineWidth = sharp;
        const half = ctx.measureText(toy.text).width / 2;
        whole.rect(x - half, y - (toy.size[2] * s) / 2, 2 * half, toy.size[2] * s);
      } else if (toy.kind === 'ball') {
        const r = (toy.size[0] / 2) * s;
        whole.arc(x, y, r, 0, 2 * Math.PI);
        const shine = ctx.createRadialGradient(x - r * 0.35, y - r * 0.4, r * 0.1, x, y, r);
        shine.addColorStop(0, shaded(toy.color, 1 + 0.25 * (1 - toy.glow)));
        shine.addColorStop(1, shaded(toy.color, 0.6 + 0.4 * toy.glow));
        ctx.fillStyle = shine;
        ctx.fill(whole);
      } else
        for (const { ring, light } of sidesOf(toy)) {
          const path = pathOf(ring);
          ctx.fillStyle = ctx.strokeStyle = shaded(toy.color, light + (1 - light) * toy.glow);
          ctx.fill(path);
          ctx.stroke(path);
          whole.addPath(path);
        }
      if (toy.glow > 0) {
        const r = Math.max(toy.size[0], toy.size[2]) * 1.6 * s;
        const halo = ctx.createRadialGradient(x, y, 0, x, y, r);
        halo.addColorStop(0, `${toy.color}${Math.round(toy.glow * 110).toString(16).padStart(2, '0')}`);
        halo.addColorStop(1, `${toy.color}00`);
        ctx.fillStyle = halo;
        ctx.fillRect(x - r, y - r, 2 * r, 2 * r);
      }
      this.drawn.push({ id: toy.id, path: whole });
    }
  }
}
