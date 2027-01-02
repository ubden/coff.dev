import { useEffect, useRef, useState } from 'react';
import { MOD } from '../files.ts';
import { Button } from '../parts/Button.tsx';
import { Icon, type IconName } from '../parts/Icon.tsx';
import { Popup } from '../parts/Popup.tsx';
import { useText } from '../store.ts';
import { T } from '../texts.ts';
import { HELP, KEYS_HELP, TILES } from './texts-tiles.ts';

type Do = (() => unknown) | undefined;
interface Props {
  isNarrow: boolean;
  /** The chosen block and its place. */
  words: string;
  /** What letting go would do, while something is carried. */
  carried: string | undefined;
  zoom: number;
  onZoom: (by: -1 | 1) => void;
  onFit: () => void;
  onAdd: Do;
  /** What can be done with the chosen block. */
  act: { double: Do; remove: Do; note: Do; aside: Do; fold: Do; isFolded: boolean; stop: Do; isStop: boolean; show: Do; asText: Do; keep: Do } | undefined;
}

/** The row below the blocks: what is chosen, what can be done with it, and how large everything is. */
export function TilesBar({ isNarrow, words, carried, zoom, onZoom, onFit, onAdd, act }: Props) {
  const text = useText();
  const [isHelp, setHelp] = useState(false);
  const more: [IconName, { tr: string; en: string }, Do][] = act
    ? [
        ['to', TILES.put, act.aside],
        [act.isFolded ? 'down' : 'up', act.isFolded ? TILES.unfold : TILES.fold, act.fold],
        ['stop', act.isStop ? TILES.unstop : TILES.stop, act.stop],
        ['code', TILES.show, act.show],
        ['letters', TILES.asText, act.asText],
        ['save', TILES.keep, act.keep],
      ]
    : [];
  const size: [IconName, { tr: string; en: string }, () => void][] = [
    ['minus', TILES.smaller, () => onZoom(-1)],
    ['plus', TILES.bigger, () => onZoom(1)],
    ['fit', TILES.fit, onFit],
  ];
  return (
    <div className="tiles-bar">
      {isNarrow && onAdd && <Button look="main" icon="plus" label={text(TILES.add)} onClick={() => onAdd()} />}
      <p className="tiles-place" title={words}>
        {carried ?? words}
      </p>
      <div className="tiles-acts" role="group" aria-label={text(TILES.actions)}>
        {act && (
          <>
            {act.note && <Button look="plain" icon="pen" label={text(TILES.note)} onClick={act.note} />}
            <Button look="plain" icon="copy" label={`${text(TILES.double)} (${MOD}D)`} onClick={act.double} />
            <Button look="plain" icon="trash" label={`${text(TILES.remove)} (Delete)`} onClick={act.remove} />
          </>
        )}
        {(act || isNarrow) && (
          <Popup icon="menu" label={text(act ? TILES.moreDo : TILES.size)}>
            {(close) => (
              <div className="tiles-more">
                {/* One step larger is seldom enough, so the list stays. */}
                {[...more.filter(([, , run]) => run), ...(isNarrow ? size : [])].map(([icon, label, run]) => (
                  <button key={label.en} type="button" className="fill-row" onClick={() => (icon !== 'plus' && icon !== 'minus' && close(), run!())}>
                    <Icon name={icon} />
                    {text(label)}
                  </button>
                ))}
              </div>
            )}
          </Popup>
        )}
      </div>
      <div className="tiles-size">
        {!isNarrow && size.map(([icon, label, run]) => <Button key={label.en} look="plain" icon={icon} label={`${text(label)}${icon === 'fit' ? '' : ` (${Math.round(zoom * 100)}%)`}`} onClick={run} />)}
        <Button look="plain" icon="info" label={text(TILES.help)} aria-haspopup="dialog" onClick={() => setHelp(true)} />
      </div>
      {isHelp && <Help onClose={() => setHelp(false)} />}
    </div>
  );
}

function Help({ onClose }: { onClose: () => void }) {
  const text = useText();
  const box = useRef<HTMLDialogElement>(null);
  useEffect(() => box.current!.showModal(), []);
  return (
    <dialog ref={box} className="sheet tiles-help" aria-label={text(TILES.help)} onClose={onClose} onClick={(e) => e.target === box.current && box.current.close()}>
      <header>
        <h2>{text(TILES.help)}</h2>
        <Button look="plain" icon="close" label={text(T.close)} onClick={() => box.current!.close()} />
      </header>
      {HELP.map((h) => (
        <section key={h.title.en}>
          <h3>{text(h.title)}</h3>
          <p>{text(h.text)}</p>
        </section>
      ))}
      <h3>{text(TILES.keys)}</h3>
      <dl>
        {KEYS_HELP.map((k) => (
          <div key={k.text.en}>
            <dt>
              {k.keys.map((x) => (
                <kbd key={x}>{x.replace('{MOD}', MOD.replace(/\+$/, ''))}</kbd>
              ))}
            </dt>
            <dd>{text(k.text)}</dd>
          </div>
        ))}
      </dl>
    </dialog>
  );
}
