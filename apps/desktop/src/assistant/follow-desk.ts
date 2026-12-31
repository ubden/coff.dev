import { writeProject } from '@coff/project';
import { app, circuitIn, edit, openProject } from '../store.ts';
import { Follower } from './follow.ts';
import { lock } from './lock.ts';

/** The file that the desk follows, on whichever page the person is. */
export const follow = new Follower({
  id: () => app().id,
  project: () => app().history.now,
  load: circuitIn,
  // The same file opened again is the same project.
  open: (project) => {
    const text = writeProject(project);
    return openProject(project, app().recent.find((r) => writeProject(r.project) === text)?.id);
  },
  put: (project) => edit(project),
});

// Whoever locks the assistant does not want a file that goes on by itself either, on whichever page this window is.
lock.subscribe(() => lock.now && follow.stop());
