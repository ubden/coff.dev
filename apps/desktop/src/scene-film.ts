/** Whatever draws itself onto a canvas. */
export interface Filmed {
  readonly canvas: HTMLCanvasElement;
  /** `fine`: for a picture that is saved. */
  renderNow(fine?: boolean): void;
}

/** A film is never longer than this, in seconds. */
export const LONGEST = 30;
/** Points from left to right, pictures a second and bits a second of a film. */
const WIDEST = 1280;
const RATE = 30;
const BITS = 3_000_000;
/** A film that opens everywhere comes first. */
const KINDS = [['video/mp4;codecs=avc1.42E01F', 'mp4'], ['video/webm;codecs=vp9', 'webm'], ['video/webm', 'webm']] as const;

const kindOf = () => (typeof MediaRecorder === 'function' && 'captureStream' in HTMLCanvasElement.prototype ? KINDS.find(([kind]) => MediaRecorder.isTypeSupported(kind)) : undefined);
export const canFilm = (): boolean => !!kindOf();

/** The colour of the page. The scene itself has nothing behind it. */
const behind = (): string => getComputedStyle(document.documentElement).getPropertyValue('--deep').trim() || '#14232a';

/** Draws the scene and the page behind it onto another canvas. */
function copy(scene: Filmed, to: HTMLCanvasElement, fine = false): void {
  const ctx = to.getContext('2d')!;
  ctx.fillStyle = behind();
  ctx.fillRect(0, 0, to.width, to.height);
  // What a graphics card has drawn is only there until the end of this task.
  scene.renderNow(fine);
  ctx.drawImage(scene.canvas, 0, 0, to.width, to.height);
}

export function pictureOf(scene: Filmed): Promise<Blob | null> {
  // Only now is it clear how many points it has.
  scene.renderNow(true);
  const canvas = Object.assign(document.createElement('canvas'), { width: scene.canvas.width, height: scene.canvas.height });
  copy(scene, canvas, true);
  return new Promise((done) => canvas.toBlob(done, 'image/png'));
}

/** Films a scene until somebody stops it or the time is over. */
export class SceneFilm {
  /** The film and the ending of its name. Nothing when it could not be made. */
  readonly done: Promise<{ film: Blob; ending: string } | undefined>;
  private readonly recorder: MediaRecorder;
  private frame = 0;
  private drawn = 0;

  /** `tell`: how many seconds there are so far. */
  constructor(scene: Filmed, tell: (seconds: number) => void) {
    const [kind, ending] = kindOf()!;
    const share = Math.min(1, WIDEST / scene.canvas.width);
    // Films are made of squares with an even number of points.
    const even = (v: number) => Math.max(2, 2 * Math.round((v * share) / 2));
    const canvas = Object.assign(document.createElement('canvas'), { width: even(scene.canvas.width), height: even(scene.canvas.height) });
    copy(scene, canvas);
    const stream = canvas.captureStream(RATE);
    this.recorder = new MediaRecorder(stream, { mimeType: kind, videoBitsPerSecond: BITS });
    const pieces: Blob[] = [];
    this.recorder.ondataavailable = ({ data }) => data.size && pieces.push(data);
    this.done = new Promise((done) => {
      const end = (good: boolean) => {
        cancelAnimationFrame(this.frame);
        for (const track of stream.getTracks()) track.stop();
        done(good && pieces.length ? { film: new Blob(pieces, { type: kind.split(';')[0]! }), ending } : undefined);
      };
      this.recorder.onstop = () => end(true);
      this.recorder.onerror = () => end(false);
    });
    const start = performance.now();
    const look = (at: number) => {
      this.frame = requestAnimationFrame(look);
      if (at - this.drawn < 1000 / RATE - 4) return;
      this.drawn = at;
      copy(scene, canvas);
      const seconds = (performance.now() - start) / 1000;
      tell(Math.floor(seconds));
      if (seconds >= LONGEST) this.stop();
    };
    this.recorder.start(1000);
    this.frame = requestAnimationFrame(look);
  }

  stop(): void {
    if (this.recorder.state !== 'inactive') this.recorder.stop();
  }
}
