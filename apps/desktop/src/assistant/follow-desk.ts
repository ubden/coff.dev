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

/** Nobody asks before a window is closed. Whoever goes there leaves the page before, or uses the keys: what still waits is written then. */
export function writeInTime(): void {
  const leave = () => void follow.flush();
  window.addEventListener('blur', leave);
  window.addEventListener('pagehide', leave);
  document.addEventListener('visibilitychange', leave);
  document.documentElement.addEventListener('mouseleave', leave);
  window.addEventListener('keydown', (e) => (e.ctrlKey || e.metaKey || e.altKey) && leave(), true);
}
