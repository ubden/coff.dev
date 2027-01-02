import type * as THREE from 'three';
import { SoftPicture } from './picture.ts';

/** Points of the picture for one of the page, while something moves. A slow computer gets the later ones. */
const STEPS = [1, 0.85, 0.7, 0.55] as const;
/** Milliseconds that a picture may take, as the mean of the last ones. */
const SLOW = 60;
/** After this long without a change the same picture comes once more, with as many points as the screen has. */
const REST = 400;
/** That may take this long and not more. */
const LONG = 350;

/** Stands in for the renderer of the library on a computer without 3D graphics. Only what `Stage` and its scenes ask of one is there. */
export class SoftPainter {
  readonly domElement = document.createElement('canvas');
  readonly shadowMap = { enabled: true, type: 0 as THREE.ShadowMapType, autoUpdate: false, needsUpdate: true };
  toneMapping: THREE.ToneMapping = 0;
  toneMappingExposure = 1;
  /** When the next picture may come: between two of them the simulation needs its time. */
  free = 0;
  private readonly picture = new SoftPicture();
  private readonly ctx = this.domElement.getContext('2d')!;
  private step = 0;
  private sharp = 2;
  private size: readonly [number, number] = [1, 1];
  private waiting: ReturnType<typeof setTimeout> | undefined;
  /** Milliseconds of the last pictures, and of the last whole one for each step of `ratio` squared. */
  private mean = SLOW / 3;
  private cost = 100;

  /** Only for a scene that stands still. Twice as many points as the screen has make its edges smooth. */
  setPixelRatio(ratio: number): void {
    this.sharp = Math.max(2, ratio);
  }

  setSize(w: number, h: number): void {
    this.size = [w, h];
    this.shape(STEPS[this.step]!);
    [this.domElement.style.width, this.domElement.style.height] = [`${w}px`, `${h}px`];
  }

  private shape(ratio: number): void {
    const { domElement: canvas } = this;
    const [w, h] = this.size.map((v) => Math.max(1, Math.round(v * ratio))) as [number, number];
    // A canvas that is given a size is empty, even when it had that one.
    if (canvas.width !== w || canvas.height !== h) [canvas.width, canvas.height] = [w, h];
  }

  /** `fine`: as sharp as it can be, for a picture that is saved. */
  render(scene: THREE.Scene, camera: THREE.PerspectiveCamera, fine = false): void {
    clearTimeout(this.waiting);
    const { step, sharp } = this;
    const { took, whole } = this.draw(scene, camera, fine ? sharp : STEPS[step]!);
    if (fine) return;
    this.free = performance.now() + took / 2;
    if (whole) this.cost = took / STEPS[step]! ** 2;
    // The first pictures are slow on every computer. They alone must not decide.
    this.mean += (took - this.mean) / 8;
    const change = this.mean > SLOW && step < STEPS.length - 1 ? 1 : step && this.mean * (STEPS[step - 1]! / STEPS[step]!) ** 2 < 0.6 * SLOW ? -1 : 0;
    this.step += change;
    this.mean *= (STEPS[this.step]! / STEPS[step]!) ** 2;
    const best = Math.min(sharp, Math.sqrt(LONG / this.cost));
    if (best > STEPS[step]! * 1.1) this.waiting = setTimeout(() => this.draw(scene, camera, best), REST);
  }

  /** How long it took, and whether everything had to be drawn. */
  private draw(scene: THREE.Scene, camera: THREE.PerspectiveCamera, ratio: number): { took: number; whole: boolean } {
    const start = performance.now();
    const { picture, domElement: canvas } = this;
    this.shape(ratio);
    picture.exposure = this.toneMappingExposure;
    picture.shadows = this.shadowMap.enabled;
    picture.moved ||= this.shadowMap.needsUpdate;
    this.shadowMap.needsUpdate = false;
    picture.resize(canvas.width, canvas.height);
    const whole = picture.render(scene, camera);
    this.ctx.putImageData(new ImageData(picture.out as Uint8ClampedArray<ArrayBuffer>, picture.w, picture.h), 0, 0);
    return { took: performance.now() - start, whole };
  }

  /** There is nothing to prepare. */
  async compileAsync(): Promise<void> {}

  copyTextureToTexture(_from: THREE.Texture, to: THREE.Texture): void {
    to.needsUpdate = true;
  }

  getContext(): { isContextLost(): boolean } {
    return { isContextLost: () => false };
  }

  forceContextLoss(): void {}

  dispose(): void {
    clearTimeout(this.waiting);
  }
}
