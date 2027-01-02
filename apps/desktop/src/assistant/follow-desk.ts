import { writeProject } from '@coff/project';
import { host } from '../host/host.ts';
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
    return openProject(project, host?.id ?? app().recent.find((r) => writeProject(r.project) === text)?.id);
  },
  // What somebody types in the editor around this window comes letter by letter. It is one step.
  put: (project, apart) => edit(project, host && !apart ? 'host' : ''),
});

// Whoever locks the assistant does not want a file that goes on by itself either, on whichever page this window is.
// The editor around this window is no assistant.
lock.subscribe(() => lock.now && !host && follow.stop());
