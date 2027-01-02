import type { Item, Text } from '@coff/catalog';
import type { CardFile, Placed } from '@coff/project';
import { keepsWhat } from '@coff/sketch';
import { useState } from 'react';
import { emptyKept, fillKept, setKeeps } from '../kept.ts';
import type { Run } from '../run.ts';
import { useText } from '../store.ts';
import { CARD } from '../texts-card.ts';
import { D } from '../texts-desk.ts';
import { counted } from '../texts-share.ts';
import { Button } from './Button.tsx';
import { Icon } from './Icon.tsx';
import '../style-desk.css';

const WHAT = { board: D.keepBoard, card: D.keepCard, memory: D.keepMemory, clock: D.keepClock };
const SHOWN = 8;

/** `memory/001000` in words. Files keep their own name. */
function nameOfKept({ name }: CardFile): Text | string {
  const [folder, ...rest] = name.split('/');
  const last = rest.join('/');
  const piece = (t: Text): Text => ({ tr: t.tr.replace('{}', last), en: t.en.replace('{}', last) });
  if (!last) return name === 'values.json' ? D.names.values : name === 'clock.json' ? D.names.clock : name;
  return folder === 'eeprom' ? D.names.eeprom : folder === 'memory' ? piece(D.names.memory) : folder === 'flash' ? piece(D.names.flash) : ['littlefs', 'spiffs', 'python'].includes(folder!) ? last : name;
}

/** Whether what a program writes is still there tomorrow: the switch, what is kept, and a way to empty it. */
export function KeepSwitch({ placed, item, run }: { placed: Placed; item: Item; run: Run | null }) {
  const text = useText();
  /** What was thrown away a moment ago. */
  const [gone, setGone] = useState<ReturnType<typeof emptyKept>>();
  const what = keepsWhat(item);
  if (!what) return null;
  const card = placed.stored ?? [];
  // The card in the slot of a board stands below what the board itself keeps.
  const files = what === 'card' ? card : [...(placed.kept ?? []), ...(what === 'board' ? card : [])];
  const over = placed.keeps && run ? (run.saved(placed.uid)?.over ?? 0) : 0;
  const say = (f: CardFile) => {
    const words = what === 'board' && card.includes(f) ? { tr: D.names.card.tr.replace('{}', f.name), en: D.names.card.en.replace('{}', f.name) } : nameOfKept(f);
    return typeof words === 'string' ? words : text(words);
  };
  return (
    <section className="keeps">
      <label>
        <input type="checkbox" role="switch" checked={!!placed.keeps} onChange={(e) => (setKeeps(placed.uid, e.target.checked), setGone(undefined))} />
        <span>{text(D.keep)}</span>
      </label>
      <p className="quiet">{text(WHAT[what])}</p>
      {placed.keeps && !files.length && !gone && <p className="quiet">{text(D.keptNone)}</p>}
      {gone && (
        <p className="quiet" role="status">
          {text(D.emptied)} <Button label={text(CARD.back)} onClick={() => (fillKept(run, placed.uid, gone), setGone(undefined))} />
        </p>
      )}
      {(placed.keeps || (what !== 'card' && files.length > 0)) && files.length > 0 && (
        <>
          <p>{text(counted(files.length, D.kept))}</p>
          <ul>
            {files.slice(0, SHOWN).map((f) => (
              <li key={f.name}>{say(f)}</li>
            ))}
            {files.length > SHOWN && <li>{text(D.keptMore).replace('{}', String(files.length - SHOWN))}</li>}
          </ul>
          <Button icon="trash" label={text(D.empty)} onClick={() => setGone(emptyKept(run, placed.uid))} />
        </>
      )}
      {over > 0 && (
        <p className="note caution" role="alert">
          <Icon name="warn" />
          <span>{text(counted(over, D.keptOver))}</span>
        </p>
      )}
    </section>
  );
}
