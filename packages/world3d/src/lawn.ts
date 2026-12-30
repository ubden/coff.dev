import { PATCH, type Cover, type Place } from '@coff/robot';
import { canvasPlane, lay, type Plane } from './ground.ts';

/** Pixels of the picture for a millimetre. */
const FINE = 0.5;

/** The dust or the grass on a floor. What a robot has cleared is gone from the picture. */
export class Lawn {
  readonly plane: Plane = canvasPlane();
  private cover: Cover | undefined;
  private gone = 0;

  constructor() {
    this.plane.mesh.material.transparent = true;
    this.plane.mesh.visible = false;
  }

  show(cover: Cover | undefined, place: Place): boolean {
    this.plane.mesh.visible = !!cover;
    if (!cover) return false;
    const { canvas, mesh } = this.plane;
    const ctx = canvas.getContext('2d')!;
    if (cover !== this.cover) {
      lay(this.plane, place, () => 0, FINE, 0.4);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      strew(ctx, canvas.width, canvas.height, place.cover === 'grass');
      ctx.globalCompositeOperation = 'destination-out';
      ctx.setTransform(FINE, 0, 0, -FINE, 0, canvas.height);
      ctx.lineCap = ctx.lineJoin = 'round';
      for (const { points, closed, width } of place.stripes) {
        ctx.lineWidth = width + 10;
        ctx.beginPath();
        points.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
        if (closed) ctx.closePath();
        ctx.stroke();
      }
      this.cover = cover;
      this.gone = 0;
    } else if (cover.cleared.length === this.gone) return false;
    for (let i = this.gone; i < cover.cleared.length; i++) {
      ctx.beginPath();
      ctx.arc(...cover.at(cover.cleared[i]!), PATCH * 0.85, 0, Math.PI * 2);
      ctx.fill();
    }
    this.gone = cover.cleared.length;
    mesh.material.map!.needsUpdate = true;
    return true;
  }

  dispose(): void {
    const { mesh } = this.plane;
    mesh.geometry.dispose();
    mesh.material.map?.dispose();
    mesh.material.dispose();
  }
}

/** Blades of grass, or crumbs in grey dust. The same picture each time. */
function strew(ctx: CanvasRenderingContext2D, w: number, h: number, grass: boolean): void {
  let seed = 7;
  const chance = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  ctx.globalCompositeOperation = 'source-over';
  ctx.fillStyle = grass ? '#4f8a3c' : 'rgba(122,112,98,.5)';
  ctx.fillRect(0, 0, w, h);
  const count = (w * h) / (grass ? 14 : 40);
  for (let i = 0; i < count; i++) {
    const [x, y, c] = [chance() * w, chance() * h, chance()];
    if (grass) {
      ctx.strokeStyle = c < 0.5 ? 'rgba(38,84,30,.55)' : 'rgba(132,182,92,.5)';
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + (chance() - 0.5) * 4, y - 3 - chance() * 4);
      ctx.stroke();
    } else {
      ctx.fillStyle = c < 0.55 ? 'rgba(84,76,66,.45)' : c < 0.96 ? 'rgba(214,206,192,.4)' : 'rgba(150,94,44,.85)';
      const r = 0.5 + chance() * (c < 0.96 ? 1 : 1.6);
      ctx.fillRect(x, y, r * 1.6, r * 1.6);
    }
  }
}
