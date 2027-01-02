import type { Items, Project, Scene } from '@coff/project';
import { siteSuiting, type SceneLife, type Worker } from '@coff/robot';

/** What becomes undefined is as the place has it at first. */
export type SceneChange = { [K in keyof Scene]?: Scene[K] | undefined };

export const sceneWith = (scene: Scene | undefined, change: SceneChange): Scene =>
  Object.fromEntries(Object.entries({ place: 'garage', ...scene, ...change }).filter(([, v]) => v !== undefined)) as unknown as Scene;

/** A circuit is either a robot or works in a place. What it was before is put aside, so that it comes back when somebody changes their mind. */
export function swapWorld({ drive, scene, ...rest }: Project, items: Items, aside: Pick<Project, 'drive' | 'scene'>, to: 'drive' | 'scene'): Project {
  if (to === 'scene') {
    if (drive) aside.drive = drive;
    return { ...rest, scene: scene ?? aside.scene ?? { place: siteSuiting(rest, items).id } };
  }
  if (scene) aside.scene = scene;
  return { ...rest, ...((drive ?? aside.drive) && { drive: (drive ?? aside.drive)! }) };
}

/** The part in the words of a job: which relay or light of it. */
export const hiredOf = (w: Worker, flipped?: true): { uid: string; no?: number; flipped?: true } => ({ uid: w.uid, ...(w.no !== undefined && { no: w.no }), ...(flipped && { flipped }) });

/** The jobs after one of them went to a part. Whatever it did before, nobody does any more, and the others stay where they are. */
export function jobsWith(given: Scene['jobs'], crew: SceneLife['crew'], job: string, w: Worker | null): NonNullable<Scene['jobs']> {
  const jobs: NonNullable<Scene['jobs']> = { ...given };
  for (const [id, other] of crew) {
    if (w && other.uid === w.uid && (other.no ?? 0) === (w.no ?? 0)) jobs[id] = null;
    else if (jobs[id] === undefined) jobs[id] = hiredOf(other, other.flipped);
  }
  jobs[job] = w && hiredOf(w);
  return jobs;
}
