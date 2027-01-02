import type { Look } from '@coff/canvas';
import type { Items, Project } from '@coff/project';
import { drawingsDone } from './parts/CircuitThumb.tsx';
import type { SceneStill } from '../../../packages/world3d/src/scenes/still.ts';
import type { Still } from '../../../packages/world3d/src/still.ts';

/** Size of a picture in CSS pixels. The cards are a little narrower or wider; the robot stands in the middle. */
const SIZE = [400, 182] as const;
/** The scene goes when nobody has asked for a picture for this long: it holds a good part of the graphics card. */
const IDLE = 6000;
/** So long after the last touch, key or scroll the person counts as looking. One picture takes the program some tenths of a second. */
const CALM = 220;

let stirred = 0;
for (const event of ['scroll', 'wheel', 'pointerdown', 'keydown'] as const) window.addEventListener(event, () => (stirred = performance.now()), { capture: true, passive: true });
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
async function calm(): Promise<void> {
  await drawingsDone();
  for (let left; (left = stirred + CALM - performance.now()) > 0; ) await wait(left);
}

/** Without a graphics card the scene would take seconds and keep the whole program waiting. */
let able: boolean | undefined;
let failures = 0;
const canDraw = (): boolean => (able ??= !!document.createElement('canvas').getContext('webgl2', { failIfMajorPerformanceCaveat: true }));

let scene: Promise<Still | SceneStill> | undefined;
/** Whether the scene draws everyday places. Only one of the two is there at a time. */
let places = false;
let idle = 0;
function open(place: boolean): Promise<Still | SceneStill> {
  clearTimeout(idle);
  if (place !== places) close();
  places = place;
  return (scene ??= place ? import('../../../packages/world3d/src/scenes/still.ts').then((m) => new m.SceneStill(...SIZE)) : import('../../../packages/world3d/src/still.ts').then((m) => new m.Still(...SIZE)));
}
function close(): void {
  void scene?.then((s) => s.destroy(), () => undefined);
  scene = undefined;
}

/** Addresses of the pictures drawn or read so far, by look and lesson. */
const there = new Map<string, string>();
const keyOf = (id: string, look: Look) => `${look} ${id}`;
export const pictureThere = (id: string, look: Look): string | undefined => there.get(keyOf(id, look));

let line: Promise<unknown> = Promise.resolve();

/** A still picture of the robot of a lesson or of its place, one after the other. Undefined when nobody waits for it any more or it cannot be drawn. */
export function pictureOf(id: string, look: Look, project: Project, items: Items, wanted: () => boolean): Promise<string | undefined> {
  const next = line.then(async () => {
    const key = keyOf(id, look);
    const known = there.get(key);
    if (known || !wanted()) return known;
    const kept = await fromStore(key);
    if (kept) return show(key, kept);
    if (!canDraw()) return undefined;
    await calm();
    if (!wanted()) return undefined;
    try {
      const canvas = await (await open(!!project.scene)).picture(project, items, look);
      const blob = canvas && (await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/webp', 0.9)));
      if (!blob) return undefined;
      void toStore(key, blob);
      return show(key, blob);
    } catch {
      // This robot cannot be drawn, or the graphics card gave up. The drawing of the circuit is still there.
      if (++failures > 2) able = false;
      close();
      return undefined;
    } finally {
      idle = window.setTimeout(close, IDLE);
    }
  });
  line = next;
  return next;
}

function show(key: string, blob: Blob): string {
  const url = URL.createObjectURL(blob);
  there.set(key, url);
  return url;
}

// What was drawn once is kept for the next start. Parts, robots and lessons only change with the program, and with them
// the name of its file, so the pictures of another program are thrown away. While it is being worked on nothing is kept.
const BUILD = import.meta.env.PROD ? import.meta.url : undefined;
/** Some 15 kB each. */
const MOST = 600;
/** A slow disk must not hold the pictures up: after this long they are drawn without what it has. */
const PATIENCE = 800;
let patience: Promise<unknown> | undefined;

let store: Promise<IDBDatabase | undefined> | undefined;
const openStore = (): Promise<IDBDatabase | undefined> =>
  (store ??= new Promise((done) => {
    if (!BUILD) return done(undefined);
    try {
      const asked = indexedDB.open('coff-pictures', 1);
      asked.onupgradeneeded = () => asked.result.createObjectStore('robots');
      asked.onerror = asked.onblocked = () => done(undefined);
      asked.onsuccess = () => {
        const db = asked.result;
        const robots = db.transaction('robots', 'readwrite').objectStore('robots');
        const [build, count] = [robots.get('build'), robots.count()];
        robots.transaction.oncomplete = () => done(db);
        robots.transaction.onabort = () => done(undefined);
        count.onsuccess = () => {
          if (build.result === BUILD && count.result < MOST) return;
          robots.clear();
          robots.put(BUILD, 'build');
        };
      };
    } catch {
      // Some browsers forbid it in a private window.
      done(undefined);
    }
  }));

async function fromStore(key: string): Promise<Blob | undefined> {
  // Once it is open it comes first in the race, however long ago the time ran out.
  const db = await Promise.race([openStore(), (patience ??= wait(PATIENCE)).then(() => undefined)]);
  return db && new Promise((done) => {
    const asked = db.transaction('robots').objectStore('robots').get(key);
    asked.onsuccess = () => done(asked.result instanceof Blob ? asked.result : undefined);
    asked.onerror = () => done(undefined);
  });
}

async function toStore(key: string, blob: Blob): Promise<void> {
  const db = await openStore();
  // A full disk only means that it is drawn again.
  db?.transaction('robots', 'readwrite').objectStore('robots').put(blob, key);
}
