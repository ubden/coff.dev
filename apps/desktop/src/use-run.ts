import type { AllHands } from '@coff/project';
import { useEffect, useReducer, useRef } from 'react';
import { Run } from './run.ts';

/** The circuit that runs while the power is on. */
export function useRun(on: boolean, project: Run['project'], items: Run['items'], hands: AllHands): Run | null {
  const [, show] = useReducer((n: number) => n + 1, 0);
  const run = useRef<Run>(null);
  if (!on) {
    run.current?.stop();
    run.current = null;
  } else if (run.current) run.current.follow(project, items, hands);
  else run.current = new Run(project, items, hands, show);
  useEffect(() => () => run.current?.stop(), []);
  return run.current;
}
