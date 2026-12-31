import { runCircuit, Wrong, type RunDone, type RunJob } from '@coff/assistant';

/** What comes back: the run, or what is wrong with the request. */
export type RunReply = { done: RunDone } | { wrong: string } | { broken: string };

// A circuit can take seconds to work out. Here it does not hold up the page, and it can be stopped in the middle.
self.onmessage = ({ data }: MessageEvent<RunJob>) => {
  let reply: RunReply;
  try {
    reply = { done: runCircuit(data) };
  } catch (e) {
    reply = e instanceof Wrong ? { wrong: e.message } : { broken: (e as Error).message };
  }
  self.postMessage(reply);
};
