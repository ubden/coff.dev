import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import type { Controller, Problem } from '@coff/sketch';
import type { Checked } from '../parts/Editor.tsx';
import type { Loaded } from '../run.ts';
import { findingsIn, fromMismatch, noted, said } from './cm-findings.ts';
import type { Place } from './types.ts';

/** Milliseconds without a change until a program is read again. */
const PAUSE = 180;
const NOTHING: Checked = { source: '', findings: [], labels: [] };

/** What the program is compared with the wires by. It is large, so it comes when the first program is shown. */
let links: typeof import('./links.ts') | undefined;

const whenIdle = (f: () => void): (() => void) => {
  if (!('requestIdleCallback' in window)) return f(), () => undefined;
  const n = requestIdleCallback(f, { timeout: 500 });
  return () => cancelIdleCallback(n);
};

/**
 * What is wrong in a program, found while the browser has nothing else to do. A check that a new letter has made out of date
 * is dropped. With `hurry` the next one does not wait, because a button has just put something right.
 */
export function useCheck(source: string, place: Place, loaded: Loaded | undefined, controller: Controller | undefined, hurry: RefObject<boolean>): Checked {
  const [read, setRead] = useState(NOTHING);
  const [wires, setWires] = useState(links);
  const first = useRef(true);
  const { item, language } = place;
  const { uid } = place.board;
  useEffect(() => {
    if (!wires) void import('./links.ts').then((m) => setWires((links = m)));
  }, [wires]);
  useEffect(() => {
    let drop = (): void => undefined;
    const check = () => {
      const findings = findingsIn(source, item, language, loaded);
      for (const m of wires?.mismatches(source, place) ?? []) if (!findings.some((f) => f.from < m.to && m.from < f.to)) findings.push(fromMismatch(m));
      findings.sort((a, b) => a.from - b.from);
      setRead({ source, findings, labels: wires?.labels(source, place) ?? [] });
    };
    const quick = first.current || hurry.current;
    first.current = false;
    hurry.current = false;
    const timer = setTimeout(() => (drop = whenIdle(check)), quick ? 0 : PAUSE);
    return () => {
      clearTimeout(timer);
      drop();
    };
  }, [source, place, item, language, loaded, wires]);

  // While it runs, a program can come to more: an endless loop, a pin that does not exist.
  const crash: Problem | undefined = loaded && controller?.problem;
  const notes = loaded ? (controller?.notes.size ?? 0) : 0;
  return useMemo(() => {
    if (read.source !== source || (!crash && !notes)) return read;
    const more = [...(crash ? [said(source, crash, 'wrong')] : []), ...noted(source, controller!.notes, read.findings, item, uid)];
    return more.length ? { ...read, findings: [...read.findings, ...more].sort((a, b) => a.from - b.from) } : read;
  }, [read, source, crash, notes, controller, item, uid]);
}
