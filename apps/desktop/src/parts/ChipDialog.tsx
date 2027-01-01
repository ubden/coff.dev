import '../style-chips.css';
import { CHIP_FILE, chipName, type NamedChip } from '@coff/project';
import { titleOf, type Text } from '@coff/catalog';
import { ownItem } from '@coff/sketch';
import { useEffect, useMemo, useRef, useState } from 'react';
import { chipsIn } from '../chip-file.ts';
import { pinWords } from '../chip-items.ts';
import { CHIP_TEMPLATES, chipFrom } from '../chip-templates.ts';
import { dropChip, keepChip, keepNew, saveChip, useChips } from '../own-chips.ts';
import { app, useApp, useText } from '../store.ts';
import { CHIPS } from '../texts-chips.ts';
import { T } from '../texts.ts';
import { Button } from './Button.tsx';
import { ChipThumb } from './ChipPicture.tsx';
import { Icon } from './Icon.tsx';
import type { Chosen } from './Shelf.tsx';

/** Where a chip of one's own begins: an example, one of "My chips", or a file. */
export function ChipDialog({ onTake, onClose }: { onTake: (pick: Chosen) => void; onClose: () => void }) {
  const text = useText();
  const lang = useApp((s) => s.lang);
  const { mine } = useChips();
  const box = useRef<HTMLDialogElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const [side, setSide] = useState<'templates' | 'mine'>('templates');
  /** What happened, and the way back. It stands in this window because nothing outside of it can be reached. */
  const [said, setSaid] = useState<{ words: Text; good?: boolean; back?: NamedChip }>();
  const templates = useMemo(() => CHIP_TEMPLATES.map((template) => ({ template, chip: chipFrom(template, lang) })), [lang]);
  useEffect(() => box.current?.showModal(), []);

  const take = (chip: NamedChip, open: boolean) => {
    onTake({ id: '', own: chip, open });
    box.current?.close();
  };
  const bring = async (from: File | undefined) => {
    if (!from) return;
    const all = await chipsIn(from);
    if (!Array.isArray(all)) return setSaid({ words: all });
    if (all.length === 1) return take(all[0]!, true);
    if (!keepNew(all)) return setSaid({ words: CHIPS.notKept });
    setSide('mine');
    setSaid({ good: true, words: { tr: CHIPS.opened.tr.replace('{}', String(all.length)), en: CHIPS.opened.en.replace('{}', String(all.length)) } });
  };
  const tab = (to: typeof side, words: string) => (
    <button type="button" aria-pressed={side === to} onClick={() => (setSide(to), setSaid(undefined))}>
      {words}
    </button>
  );
  return (
    <dialog ref={box} className="sheet chip-dialog" aria-label={text(CHIPS.make)} onClose={onClose} onClick={(e) => e.target === box.current && box.current.close()}>
      <div className="sheet-body">
        <header>
          <h2>{text(CHIPS.make)}</h2>
          <Button look="plain" icon="close" label={text(T.close)} onClick={() => box.current?.close()} />
        </header>
        <p className="lead">{text(CHIPS.makeText)}</p>
        <div className="chip-ways">
          <div className="switch" role="group" aria-label={text(CHIPS.make)}>
            {tab('templates', text(CHIPS.templates))}
            {tab('mine', mine.length ? `${text(CHIPS.mine)} (${mine.length})` : text(CHIPS.mine))}
          </div>
          <Button icon="open" label={text(CHIPS.fromFile)} title={text(CHIPS.fromFileHint)} onClick={() => file.current?.click()} />
          <input
            ref={file}
            type="file"
            accept={`${CHIP_FILE},.zip`}
            hidden
            onChange={(e) => {
              const [f] = e.target.files ?? [];
              e.target.value = '';
              void bring(f);
            }}
          />
        </div>
        {said && (
          <p className={`note chip-said ${said.good ? 'good' : 'caution'}`} role="status">
            <Icon name={said.good ? 'good' : 'warn'} />
            <span>{text(said.words)}</span>
            {said.back && (
              <button type="button" onClick={() => (keepChip(said.back!), setSaid(undefined))}>
                {text(T.undo)}
              </button>
            )}
          </p>
        )}
        {side === 'templates' ? (
          <ul className="chip-choices">
            {templates.map(({ template, chip }) => (
              <li key={template.id}>
                {/* The name must not be that of another chip here or in "My chips", or keeping it would write over that one. */}
                <button type="button" onClick={() => take({ name: chipName(template.id, [...Object.keys(app().history.now.chips ?? {}), ...mine.map((c) => c.name)]), chip }, true)}>
                  <ChipThumb named={{ name: template.id, chip }} width={120} height={84} />
                  <strong>{text(template.title)}</strong>
                  <span>{text(template.note)}</span>
                </button>
              </li>
            ))}
          </ul>
        ) : mine.length ? (
          <>
            <p className="quiet">{text(CHIPS.mineText)}</p>
            <ul className="chip-choices mine">
              {mine.map((c) => {
                const { item } = ownItem(c.name, c.chip);
                const title = item ? text(titleOf(item)) : c.name;
                return (
                  <li key={c.name}>
                    <button type="button" title={text(CHIPS.use)} onClick={() => take(c, false)}>
                      <ChipThumb named={c} width={120} height={84} />
                      <strong>{title}</strong>
                      <span>{item && pinWords(item)}</span>
                    </button>
                    <div>
                      <Button look="plain" icon="save" label={`${title}: ${text(CHIPS.asFile)}`} onClick={() => saveChip(c)} />
                      <Button look="plain" icon="trash" label={`${title}: ${text(CHIPS.drop)}`} onClick={() => dropChip(c.name) && setSaid({ good: true, words: CHIPS.dropped, back: c })} />
                    </div>
                  </li>
                );
              })}
            </ul>
          </>
        ) : (
          <p className="quiet chip-none">{text(CHIPS.mineEmpty)}</p>
        )}
      </div>
    </dialog>
  );
}
