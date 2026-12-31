import { useEffect, useState } from 'react';
import { entries } from 'virtual:catalogue';
import { listed, type Listed } from './find-lessons.ts';

export const known = new Map(entries.map((e) => [e.id, e]));

let all: Listed[] | undefined;
const loadExamples = async (): Promise<Listed[]> => (all ??= (await import('virtual:examples')).examples.map((e) => listed(e, known)));

/** All examples in the suggested order, without their circuits. They are there at once when somebody comes back. */
export function useExamples(): Listed[] | undefined {
  const [examples, setExamples] = useState(all);
  useEffect(() => {
    let gone = false;
    void loadExamples().then((e) => !gone && setExamples(e));
    return () => {
      gone = true;
    };
  }, []);
  return examples;
}
