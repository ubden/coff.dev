import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import type { Controller, Problem } from '@coff/sketch';
import type { Checked } from '../parts/Editor.tsx';
import { moreOf, textOf, type OpenFile } from '../program.ts';
import type { Loaded } from '../run.ts';
import { findingsIn, fromMismatch, inOrder, noted, said, type Finding } from './cm-findings.ts';
import type { Place } from './types.ts';
import { wholeOf } from './whole.ts';
import { forChip } from './written.ts';

/** Milliseconds without a change until a program is read again. */
const PAUSE = 180;
const NOTHING: Checked = { source: '', findings: [], labels: [], others: [] };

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
      const { board, file, project } = place;
      const findings = findingsIn(source, item, language, loaded, undefined, { code: board.code ?? source, more: moreOf(project, board), file });
      // In assembly pins are bits of registers, so there is nothing to compare with the wires.
      const known = forChip(language) ? undefined : wires;
      const whole = wholeOf(source, place);
      for (const m of known?.mismatches(whole.text, place) ?? []) {
        const [a, b] = [whole.split(m.from), whole.split(m.to)];
        if (a.file !== b.file || findings.some((f) => f.file === a.file && f.from < b.at && a.at < f.to)) continue;
        const f = fromMismatch({ ...m, from: a.at, to: b.at });
        findings.push({ ...f, fixes: f.fixes.flatMap((x) => {
          const own = whole.editOf(x.edit);
          return own && own.file === a.file ? [{ ...x, edit: own.edit }] : [];
        }), ...(a.file !== undefined && { file: a.file }) });
      }
      const labels = (known?.labels(whole.text, place) ?? []).flatMap((l) => (whole.split(l.at).file === file ? [{ ...l, at: whole.split(l.at).at }] : []));
      setRead({ source, labels, ...parted(findings, file) });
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
    const { board, file, project } = place;
    const textIn = (f: OpenFile): string => (f === file ? source : f === undefined ? (board.code ?? '') : (textOf(f, moreOf(project, board)) ?? ''));
    const known = [...read.findings, ...read.others];
    const more = [...(crash ? [said(textIn(crash.file), crash, 'wrong')] : []), ...noted(source, controller!.notes, known, item, uid, textIn, language)];
    return more.length ? { ...read, ...parted([...known, ...more], file) } : read;
  }, [read, source, crash, notes, controller, item, uid, place]);
}

/** Those of the open file are marked in it, the others only stand in the list. */
const parted = (all: Finding[], file: OpenFile): Pick<Checked, 'findings' | 'others'> => ({ findings: all.filter((f) => f.file === file).sort((a, b) => a.from - b.from), others: all.filter((f) => f.file !== file).sort(inOrder) });
