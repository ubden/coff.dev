import type { Look } from '@coff/canvas';
import type { Items, Project } from '@coff/project';
import { SceneLife } from '@coff/robot';
import { Diorama } from './diorama.ts';

/** The hour in every picture. Most of a place that is dark could not be seen in a small card. */
const HOUR = 10.5;
/** A card is twice as wide as it is high, and so is a place. */
const CLOSER = 1.2;

/** One everyday place after the other, each as a still picture. The scene itself is never seen. */
export class SceneStill extends Diorama {
  constructor(width: number, height: number) {
    const host = document.createElement('div');
    host.setAttribute('aria-hidden', 'true');
    host.style.cssText = `position:fixed;left:${-2 * width}px;top:0;width:${width}px;height:${height}px;pointer-events:none`;
    document.body.append(host);
    const nothing = () => undefined;
    try {
      super(host, { pick: nothing, move: nothing, give: nothing, over: nothing, hold: () => ({ move: nothing, up: nothing }) });
    } catch (e) {
      host.remove();
      throw e;
    }
  }

  /** Undefined for a circuit without a place. The canvas belongs to the caller. */
  async picture(project: Project, items: Items, look: Look): Promise<HTMLCanvasElement | undefined> {
    if (!project.scene) return undefined;
    const day: Project = { ...project, scene: { ...project.scene, set: { ...project.scene.set, hour: HOUR } } };
    this.setLook(look);
    this.show(day, items);
    this.setLife(new SceneLife(day, items), null);
    this.fit();
    this.zoomBy(CLOSER);
    await this.renderer.compileAsync(this.scene, this.camera);
    this.renderNow();
    if (this.renderer.getContext().isContextLost()) throw new Error('The graphics card has gone');
    const to = document.createElement('canvas');
    [to.width, to.height] = [this.canvas.width, this.canvas.height];
    // The scene keeps its pixels only until this task ends.
    to.getContext('2d')!.drawImage(this.canvas, 0, 0);
    return to;
  }

  /** Drawn when a picture is asked for, and never by itself. */
  protected override invalidate(): void {}

  override destroy(): void {
    super.destroy();
    this.host.remove();
  }
}
