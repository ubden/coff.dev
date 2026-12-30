import { useEffect, useRef, useState } from 'react';

/** At most this share of the time of the computer goes into working something out again and again. */
const SHARE = 0.06;

/**
 * Something that takes long to work out. It is worked out again when `wanted` changes, but never so often that the
 * drawing would falter; the last answer stays until then. Nothing is wanted: ''.
 */
export function useAnswer<T>(wanted: string, work: () => T): T | undefined {
  const [answer, setAnswer] = useState<T>();
  const known = useRef('');
  const due = useRef(0);
  useEffect(() => {
    if (wanted === known.current) return;
    if (!wanted) {
      known.current = '';
      return setAnswer(undefined);
    }
    const timer = setTimeout(() => {
      const start = performance.now();
      const next = work();
      setAnswer(() => next);
      known.current = wanted;
      due.current = performance.now() + (performance.now() - start) / SHARE;
    }, Math.max(0, due.current - performance.now()));
    return () => clearTimeout(timer);
  });
  return wanted ? answer : undefined;
}
