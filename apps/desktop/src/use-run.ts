import type { AllHands, PinSource } from '@coff/project';
import { useEffect, useReducer, useRef } from 'react';
import { Run } from './run.ts';

/**
 * The circuit that runs while the power is on. After that the display of an e-paper still shows its picture, `rest`,
 * and boards and cards keep what they stored until another `desk` comes.
 */
export function useRun(desk: string, on: boolean, project: Run['project'], items: Run['items'], hands: AllHands): { run: Run | null; rest: PinSource | null } {
  const [, show] = useReducer((n: number) => n + 1, 0);
  const run = useRef<Run>(null);
  const last = useRef<{ run: Run; rest: PinSource | null }>(null);
  const here = useRef(desk);
  if (here.current !== desk) {
    here.current = desk;
    run.current?.stop();
    run.current = last.current = null;
  }
  if (!on) {
    if (run.current) {
      run.current.stop();
      last.current = { run: run.current, rest: run.current.rest ?? null };
      run.current = null;
    }
  } else if (run.current) run.current.follow(project, items, hands);
  else run.current = new Run(project, items, hands, show, last.current?.run);
  useEffect(() => {
    // While somebody works on the app, React takes a new screen down once and puts it back. The run has to start again then.
    if (on && !run.current) show();
    return () => {
      run.current?.stop();
      run.current = null;
    };
  }, []);
  return { run: run.current, rest: run.current ? null : (last.current?.rest ?? null) };
}
