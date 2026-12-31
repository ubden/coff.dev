import { Trouble } from './trouble.ts';

/** Waits for something, but not after the person stopped it and not longer than `most` milliseconds. */
export function soon<T>(work: Promise<T>, signal: AbortSignal | undefined, most = Infinity): Promise<T> {
  return new Promise((yes, no) => {
    const stop = () => no(new Trouble('stopped'));
    if (signal?.aborted) {
      // Nobody waits for it any more, also not for its failure.
      work.catch(() => undefined);
      return stop();
    }
    const timer = most < Infinity ? setTimeout(() => no(new Trouble('cut')), most) : undefined;
    signal?.addEventListener('abort', stop, { once: true });
    void work.then(yes, no).finally(() => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', stop);
    });
  });
}

/**
 * The events of a stream, as text. The pieces may be cut anywhere, also inside a letter or between \r and \n.
 * `quiet`: milliseconds without a sign of life after which the line counts as dead.
 */
export async function* events(body: ReadableStream<Uint8Array>, signal?: AbortSignal, quiet?: number): AsyncGenerator<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let left = '';
  let data: string[] = [];
  try {
    for (;;) {
      const { done, value } = await soon(reader.read(), signal, quiet);
      if (done) {
        // Not everybody sends an empty line behind the last event.
        if (left.startsWith('data:')) data.push(left.slice(left[5] === ' ' ? 6 : 5).trimEnd());
        if (data.length) yield data.join('\n');
        return;
      }
      left += decoder.decode(value, { stream: true });
      const lines = left.split(/\r\n|\n|\r(?!$)/);
      left = lines.pop()!;
      for (const line of lines) {
        if (line.startsWith('data:')) data.push(line.slice(line[5] === ' ' ? 6 : 5));
        else if (!line && data.length) {
          const whole = data.join('\n');
          data = [];
          yield whole;
        }
      }
    }
  } catch (e) {
    throw e instanceof Trouble ? e : new Trouble(signal?.aborted ? 'stopped' : 'cut');
  } finally {
    // Whoever stops in the middle does not pay for the rest.
    void reader.cancel().catch(() => undefined);
  }
}
