import type { Text } from '@coff/catalog';
import type { Items } from '@coff/project';
import { useState, type RefObject } from 'react';
import { MOD } from '../files.ts';
import { redoStep, undoStep, useApp, useText } from '../store.ts';
import { M } from '../texts-menu.ts';
import { T } from '../texts.ts';
import { Button } from './Button.tsx';
import type { EditorHandle } from './Editor.tsx';
import { filledWith, Steps, toldOf, type Told } from './Steps.tsx';

/** What can be undone and done again in the editor that was used last. */
export interface CanStep {
  undo: boolean;
  redo: boolean;
}

/** Undo and redo of the text that is open, and the list of its steps with those of the files of the program. */
export function TextSteps({ editor, can, items }: { editor: () => EditorHandle | null; can: CanStep; items: Items }) {
  const text = useText();
  const program = useApp((s) => s.history.program);
  const files = program.past.length + program.future.length > 0;
  /** Looked up when somebody is about to press the button. */
  const [words, setWords] = useState<{ undo?: Text | undefined; redo?: Text | undefined }>({});
  const look = () => {
    const told = editor()?.told(1);
    setWords({ undo: told?.past[0], redo: told?.future[0] });
  };
  const title = (what: 'undo' | 'redo', key: string) => `${words[what] ? text(filledWith(what === 'undo' ? M.willUndo : M.willRedo, words[what])) : text(T[what])} (${MOD}${key})`;
  const go = (by: number) => {
    const e = editor();
    for (let i = 0; i < Math.abs(by); i++) by < 0 ? e?.undo() : e?.redo();
  };
  const tell = (): Told[] => [
    { title: M.stepsText, ...(editor()?.told() ?? { past: [], future: [] }), onGo: go },
    ...(files ? [{ title: M.stepsFiles, ...toldOf(program, items), onGo: (by: number) => (by < 0 ? undoStep('program', -by) : redoStep('program', by)) }] : []),
  ];
  return (
    <span className="text-steps" onPointerEnter={look} onFocus={look}>
      <Button look="plain" icon="undo" label={title('undo', 'Z')} disabled={!can.undo} onClick={() => (editor()?.undo(), look())} />
      <Button look="plain" icon="redo" label={title('redo', 'Y')} disabled={!can.redo} onClick={() => (editor()?.redo(), look())} />
      <Steps tell={tell} disabled={!can.undo && !can.redo && !files} />
    </span>
  );
}

export type EditorRef = RefObject<EditorHandle | null>;
