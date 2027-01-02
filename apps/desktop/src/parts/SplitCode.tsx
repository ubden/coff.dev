import '../style-tree.css';
import { isIdf, mainOf } from '@coff/project';
import { LIBRARY_FOLDER, type Controller } from '@coff/sketch';
import { useRef, type Ref } from 'react';
import type { Place } from '../code/types.ts';
import { useCheck } from '../code/use-check.ts';
import type { OpenFile } from '../program.ts';
import type { Loaded } from '../run.ts';
import { useText } from '../store.ts';
import { TREE } from '../texts-tree.ts';
import { panelsNow, setPanels } from '../panels.ts';
import { Button } from './Button.tsx';
import { Divider } from './Divider.tsx';
import Editor, { type EditorHandle } from './Editor.tsx';

interface Props {
  /** The board, the circuit, and the file that is shown. */
  place: Place;
  /** Files that could stand here. */
  files: readonly OpenFile[];
  name: string;
  value: string;
  letters: number;
  loaded: Loaded | undefined;
  controller: Controller | undefined;
  here: number | undefined;
  handle: Ref<EditorHandle>;
  onChange: (code: string) => void;
  onJump: (source: string, at: number) => boolean;
  onStops: (lines: readonly number[]) => void;
  onSteps: (undo: boolean, redo: boolean) => void;
  onPick: (file: OpenFile) => void;
  settle: (line: number) => number | undefined;
  onClose: () => void;
}

/** A second file of the same board, beside or below the first one. */
export default function SplitCode({ place, files, name, value, letters, loaded, controller, here, handle, onChange, onJump, onStops, onSteps, onPick, settle, onClose }: Props) {
  const text = useText();
  const hurry = useRef(false);
  const checked = useCheck(value, place, loaded, controller, hurry);
  const box = useRef<HTMLElement>(null);
  const moveTo = (x: number) => {
    const { left } = box.current!.parentElement!.querySelector(':scope > .editor')!.getBoundingClientRect();
    setPanels({ split: Math.max(0.2, Math.min(0.8, (x - left) / (box.current!.getBoundingClientRect().right - left))) });
  };
  return (
    <section className="code-side" aria-label={text(TREE.second)} ref={box}>
      <Divider way="x" className="split" label={text(TREE.border)} value={panelsNow().split * 100} onDrag={moveTo} onStep={(way) => setPanels({ split: Math.max(0.2, Math.min(0.8, panelsNow().split + way * 0.03)) })} onReset={() => setPanels({ split: 0.5 })} />
      <header>
        <select aria-label={text(TREE.second)} value={place.file ?? ''} onChange={(e) => onPick(e.target.value || undefined)}>
          {files.map((f) => (
            <option key={f ?? ''} value={f ?? ''}>
              {f?.replace(LIBRARY_FOLDER, '') ?? mainOf(place.language, isIdf(place.board.code ?? '', place.board.files))}
            </option>
          ))}
        </select>
        <Button look="plain" icon="close" label={text(TREE.closeSplit)} onClick={onClose} />
      </header>
      <Editor handle={handle} name={name} value={value} place={place} letters={letters} checked={checked} here={here} onChange={onChange} onJump={onJump} settle={settle} onStops={onStops} onSteps={onSteps} onHelp={() => undefined} onShow={() => undefined} onRepaired={() => (hurry.current = true)} onBusy={() => undefined} />
    </section>
  );
}
