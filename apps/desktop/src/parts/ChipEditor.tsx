import type { ChipWord } from '@coff/sketch';
import { useEffect, useImperativeHandle, useLayoutEffect, useRef, type Ref } from 'react';
import { openChipEditor, type ChipPen } from '../code/cm-chip.ts';
import type { Finding } from '../code/cm-findings.ts';
import { say, useApp } from '../store.ts';
import { CHIPS } from '../texts-chips.ts';

export interface ChipEditorHandle {
  go: (line: number, col: number) => void;
  /** Tells about the last letters at once. */
  flush: () => string;
  undo: () => void;
  redo: () => void;
  search: () => void;
}

interface Props {
  /** Under this name its undo steps are found again. */
  name: string;
  value: string;
  /** The program, or else the description. */
  program: boolean;
  label: string;
  onChange: (text: string) => void;
  findings: { source: string; list: readonly Finding[] };
  onHelp: (word: ChipWord | undefined) => void;
  onSteps: (undo: boolean, redo: boolean) => void;
  handle: Ref<ChipEditorHandle>;
}

/** One of the two files of a chip as it is written. It is loaded when somebody opens a chip for the first time. */
export default function ChipEditor(props: Props) {
  const { name, value, program, label, findings, handle } = props;
  const lang = useApp((s) => s.lang);
  const host = useRef<HTMLDivElement>(null);
  const pen = useRef<ChipPen>(null);
  const latest = useRef(props);
  latest.current = props;

  // Another file gets its own editor before the text below is set, or its text would land in the one that is leaving.
  useLayoutEffect(() => {
    const now = () => latest.current;
    const made = openChipEditor(host.current!, {
      key: name,
      value: now().value,
      program,
      lang,
      label,
      changed: (text) => now().name === name && now().onChange(text),
      help: (word) => now().onHelp(word),
      steps: (undo, redo) => now().onSteps(undo, redo),
      full: (letters) => say({ tr: CHIPS.tooLong.tr.replace('{}', letters.toLocaleString('tr')), en: CHIPS.tooLong.en.replace('{}', letters.toLocaleString('en')) }),
    });
    pen.current = made;
    return () => {
      made.close();
      pen.current = null;
    };
  }, [name, lang]);
  useLayoutEffect(() => pen.current?.set(value), [value]);
  useEffect(() => pen.current?.mark(findings.source, findings.list), [findings, name, lang]);
  useImperativeHandle(handle, () => ({
    go: (line, col) => pen.current?.go(line, col),
    flush: () => pen.current?.flush() ?? latest.current.value,
    undo: () => pen.current?.undo(),
    redo: () => pen.current?.redo(),
    search: () => pen.current?.search(),
  }));
  return <div className="editor" ref={host} />;
}
