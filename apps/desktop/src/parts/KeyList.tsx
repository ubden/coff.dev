import { useEffect, useRef, useState } from 'react';
import { MOD } from '../files.ts';
import { MENUS } from '../menu-list.ts';
import { useText } from '../store.ts';
import { M } from '../texts-menu.ts';
import { KEYS, T } from '../texts.ts';
import '../style-menu.css';
import { Button } from './Button.tsx';

let open: (() => void) | undefined;
/** Shows all keys in a window. */
export const openKeys = (): void => open?.();

/** Every command that has a key, in the order of the menu, and what the keys do on the desk besides. */
export function KeyList() {
  const text = useText();
  const [shown, setShown] = useState(false);
  const box = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    open = () => setShown(true);
    return () => void (open = undefined);
  }, []);
  useEffect(() => {
    if (shown) box.current?.showModal();
  }, [shown]);
  if (!shown) return null;
  const groups = MENUS.map((m) => ({ title: m.label, keys: m.groups.flat().flatMap((e) => (e.key ? [[e.key, e.label] as const] : [])) })).filter((g) => g.keys.length);
  const named = new Set(groups.flatMap((g) => g.keys.map(([key]) => key)));
  const rest = KEYS.filter(([key]) => !named.has(key));
  return (
    <dialog ref={box} className="key-window" aria-label={text(M.keys)} onClose={() => setShown(false)} onClick={(e) => e.target === box.current && box.current.close()}>
      <header>
        <h2>{text(M.keys)}</h2>
        <Button look="plain" icon="close" label={text(T.close)} onClick={() => box.current?.close()} />
      </header>
      <div>
        {[...groups, { title: M.circuit, keys: rest }].map((g, i) => (
          <section key={i}>
            <h3>{text(g.title)}</h3>
            <dl className="keys">
              {g.keys.map(([key, what]) => (
                <div key={key}>
                  <dt>
                    <kbd>{key.replaceAll('Mod+', MOD)}</kbd>
                  </dt>
                  <dd>{text(what)}</dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
    </dialog>
  );
}
