import { Trouble, Wrong, type RunDone, type RunJob } from '@coff/assistant';
import type { RunReply } from './run.worker.ts';

/** Runs a circuit in a worker of its own. This is the `run` of a `Desk`. When it is stopped, the worker is gone at once. */
export const runAside = (job: RunJob, signal: AbortSignal): Promise<RunDone> =>
  new Promise<RunDone>((yes, no) => {
    if (signal.aborted) return no(new Trouble('stopped'));
    const worker = new Worker(new URL('./run.worker.ts', import.meta.url), { type: 'module' });
    const over = () => {
      worker.terminate();
      signal.removeEventListener('abort', stop);
    };
    const stop = () => {
      over();
      no(new Trouble('stopped'));
    };
    signal.addEventListener('abort', stop, { once: true });
    worker.onmessage = ({ data }: MessageEvent<RunReply>) => {
      over();
      if ('done' in data) yes(data.done);
      else no('wrong' in data ? new Wrong(data.wrong) : new Error(data.broken));
    };
    worker.onerror = (e) => {
      over();
      no(new Error(e.message || 'the circuit could not run'));
    };
    worker.postMessage(job);
  });
