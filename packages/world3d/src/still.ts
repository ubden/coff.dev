import type { Look } from '@coff/canvas';
import type { Items, Project } from '@coff/project';
import { blockOf, fenceOf, fitRobot, Life, placeFor, radians, rayAt, type Body, type Place } from '@coff/robot';
import * as THREE from 'three';
import { Floor } from './floor.ts';

/** Where a picture is taken from. */
interface View {
  /** Millimetres above the floor that it looks at, and the radius of what has to be in it. */
  up: number;
  radius: number;
  /** Degrees around the robot, 0 is straight in front of it. The first side without a wall in between is taken. */
  round: readonly number[];
  /** Degrees above the floor. */
  above: number;
  /** Millimetres that it looks ahead and to the left of the robot. */
  ahead?: number;
  aside?: number;
}

const ROLLS: View = { up: 48, radius: 132, round: [38, -38, 142, -142], above: 27, ahead: 14 };
const VIEWS: Partial<Record<Body, View>> = {
  balance: { up: 82, radius: 118, round: [35, -35], above: 16 },
  biped: { up: 92, radius: 118, round: [28, -28], above: 12 },
  legs: { up: 42, radius: 150, round: [40, -40], above: 24 },
  arm: { up: 90, radius: 178, round: [52, -52], above: 24, ahead: 10 },
  turret: { up: 80, radius: 150, round: [48, -48], above: 20, ahead: -12 },
  hand: { up: 128, radius: 158, round: [18, -18], above: 14, aside: -50 },
  belt: { up: 42, radius: 205, round: [-62], above: 30 },
  plotter: { up: 24, radius: 210, round: [-60], above: 38 },
  drone: { up: 36, radius: 140, round: [35, -35], above: 26 },
};

/** A dark room is a little lighter in its picture, or nobody would see the robot. In lux. */
const DUSK = 130;
/** The longest side of the drawings on the parts and on the floor. They are drawn for a scene as large as the window, and most of the time would go into them. */
const LONGEST = { part: 420, floor: 1100 } as const;

/** One robot after the other on its floor, each as a still picture. The scene itself is never seen. */
export class Still extends Floor {
  constructor(width: number, height: number) {
    const host = document.createElement('div');
    host.setAttribute('aria-hidden', 'true');
    host.style.cssText = `position:fixed;left:${-2 * width}px;top:0;width:${width}px;height:${height}px;pointer-events:none`;
    document.body.append(host);
    try {
      super(host, { pick: () => undefined, move: () => undefined, draw: () => undefined });
    } catch (e) {
      host.remove();
      throw e;
    }
  }

  /** Undefined for a circuit that moves nothing. The canvas belongs to the caller. */
  async picture(project: Project, items: Items, look: Look): Promise<HTMLCanvasElement | undefined> {
    const fit = fitRobot(project, items);
    if (!fit) return undefined;
    const place = placeFor(project.drive);
    const life = new Life(fit, place);
    this.setLook(look);
    this.setLife(life, null);
    // The mark of the start would only lie under the robot.
    this.show(project, items, fit, { ...place, start: [-1000, -1000, 0], lux: Math.max(DUSK, place.lux) }, null);
    this.tidy();
    this.aim(life, place, VIEWS[fit.body] ?? ROLLS);
    await this.renderer.compileAsync(this.scene, this.camera);
    this.renderNow();
    if (this.renderer.getContext().isContextLost()) throw new Error('The graphics card has gone');
    const from = this.renderer.domElement;
    const to = document.createElement('canvas');
    [to.width, to.height] = [from.width, from.height];
    // The scene keeps its pixels only until this task ends.
    to.getContext('2d')!.drawImage(from, 0, 0);
    return to;
  }

  /** What helps in a scene that moves is only in the way here, and all drawings become as small as a card needs them. */
  private tidy(): void {
    this.scene.traverse((o) => {
      if (o.userData.eye) o.visible = false;
      if (!(o instanceof THREE.Mesh)) return;
      for (const m of [o.material].flat() as THREE.MeshStandardMaterial[]) {
        const from = m.map?.image as HTMLCanvasElement | undefined;
        if (!from?.width) continue;
        const scale = (o.geometry instanceof THREE.PlaneGeometry ? LONGEST.floor : LONGEST.part) / Math.max(from.width, from.height);
        if (scale >= 1) continue;
        const to = document.createElement('canvas');
        [to.width, to.height] = [Math.round(from.width * scale), Math.round(from.height * scale)];
        const ctx = to.getContext('2d')!;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(from, 0, 0, to.width, to.height);
        m.map!.image = to;
        m.map!.needsUpdate = true;
      }
    });
  }

  private aim(life: Life, place: Place, { up, radius, round, above, ahead = 0, aside = 0 }: View): void {
    const { x, y, a } = life.robot.pose;
    const rise = Math.tan(radians(above));
    const walls = [...place.walls, ...(place.open ? [] : fenceOf(place))].map((w) => ({ block: blockOf(w), tall: w.tall }));
    const free = (side: number): boolean =>
      walls.every(({ block, tall }) => {
        const hit = rayAt(block, x, y, Math.cos(a + radians(side)), Math.sin(a + radians(side)));
        return !hit || up / 2 + hit.distance * rise > tall;
      });
    const way = a + radians(round.find(free) ?? round[0]!);
    const middle = new THREE.Vector3(x + ahead * Math.cos(a) - aside * Math.sin(a), up + life.robot.z, -y - ahead * Math.sin(a) - aside * Math.cos(a));
    this.shine(middle, radius * 1.8);
    this.frameBall(middle, radius, new THREE.Vector3(Math.cos(way), rise, -Math.sin(way)));
  }

  /** The camera only moves for a picture. */
  override fit(): void {}

  /** Drawn when a picture is asked for, and never by itself. */
  protected override invalidate(): void {}

  override destroy(): void {
    super.destroy();
    this.host.remove();
  }
}
