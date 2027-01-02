import '../style-chips.css';
import { fold, OWN, titleOf } from '@coff/catalog';
import { ownItem } from '@coff/sketch';
import type { PointerEvent } from 'react';
import { pinWords } from '../chip-items.ts';
import { askChip, chipKey, useChips } from '../own-chips.ts';
import { openModel } from '../own-models.ts';
import { useApp, useText } from '../store.ts';
import { CHIPS } from '../texts-chips.ts';
import { MODELS } from '../texts-models.ts';
import { ChipThumb } from './ChipPicture.tsx';
import { Icon } from './Icon.tsx';
import type { Chosen } from './Shelf.tsx';

/** Chips of one's own at the top of the shelf: those of this project, then those that are kept on this computer. */
export function OwnShelf({ query, shown, drag, onPick }: { query: string; /** The kind of parts that was chosen goes with them. */ shown: boolean; drag: (pick: Chosen) => (down: PointerEvent<HTMLButtonElement>) => void; onPick: (pick: Chosen) => void }) {
  const text = useText();
  const lang = useApp((s) => s.lang);
  const chips = useApp((s) => s.history.now.chips) ?? {};
  const { mine } = useChips();
  const words = fold(query).split(/\s+/).filter(Boolean);
  const all = [...Object.entries(chips).map(([name, chip]) => ({ id: OWN + name, own: { name, chip } })), ...mine.filter((c) => !Object.hasOwn(chips, c.name)).map((own) => ({ id: OWN + own.name, own }))]
    .map((pick) => ({ pick, item: ownItem(pick.own.name, pick.own.chip).item }))
    .filter(({ pick, item }) => {
      const said = fold([pick.own.name, item && titleOf(item)[lang], CHIPS.mine.tr, CHIPS.mine.en].join(' '));
      return item && words.every((w) => said.includes(w));
    });
  // Somebody who looks for a chip that is not there may want to write it.
  const make = shown && (!words.length || words.every((w) => fold(`${CHIPS.make.tr} ${CHIPS.make.en} çip chip`).includes(w)));
  const model = shown && (!words.length || words.every((w) => fold(`${MODELS.make.tr} ${MODELS.make.en} spice .model .subckt transistör`).includes(w)));
  if (!make && !model && !(shown && all.length)) return null;
  return (
    <div className="own-shelf">
      {make && (
        <button type="button" className="own-make" title={text(CHIPS.makeText)} onClick={() => askChip(true)}>
          <Icon name="chip" />
          {text(CHIPS.make)}
        </button>
      )}
      {model && (
        <button type="button" className="own-make" title={text(MODELS.makeText)} onClick={() => openModel()}>
          <Icon name="open" />
          {text(MODELS.make)}
        </button>
      )}
      {shown && all.length > 0 && (
        <>
          <h3>{text(CHIPS.mine)}</h3>
          {all.map(({ pick, item }) => (
            <button key={chipKey(pick.own)} type="button" className="shelf-item" title={pinWords(item!)} onPointerDown={drag(pick)} onClick={() => onPick(pick)}>
              <ChipThumb named={pick.own} width={96} height={84} />
              <span>{text(titleOf(item!))}</span>
            </button>
          ))}
        </>
      )}
    </div>
  );
}
