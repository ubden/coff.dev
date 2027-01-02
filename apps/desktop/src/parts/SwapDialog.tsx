import '../style-swap.css';
import { titleOf, type Text } from '@coff/catalog';
import { nameOf, type Items, type Project } from '@coff/project';
import { useEffect, useMemo, useRef, useState } from 'react';
import { entries } from 'virtual:catalogue';
import { useItem, useApp, useText } from '../store.ts';
import { planSwap } from '../swap.ts';
import { SWAP } from '../texts-swap.ts';
import { T } from '../texts.ts';
import { Button } from './Button.tsx';
import { CircuitThumb } from './CircuitThumb.tsx';
import { Icon } from './Icon.tsx';
import { useNumber } from './numbers.ts';
import { SearchField, searchEntries } from './Shelf.tsx';
import { Thumb } from './Thumb.tsx';

/** Boards that most people want next stand first. */
const FIRST = ['espressif/esp32-devkitc-v4', 'espressif/esp32-s3-devkitc-1', 'raspberry-pi/pico-w', 'arduino/uno-r3', 'arduino/uno-r4-wifi', 'arduino/nano', 'arduino/mega-2560-rev3', 'wemos/d1-mini', 'seeed/xiao-esp32s3'];
const RESISTOR = 'generic/resistor';

/** Puts another board in the place of one, after showing what becomes of the wires and the program. */
export function SwapDialog({ project, items, uid, onSwap, onClose }: { project: Project; items: Items; uid: string; onSwap: (next: Project) => void; onClose: () => void }) {
  const text = useText();
  const number = useNumber();
  const lang = useApp((s) => s.lang);
  const box = useRef<HTMLDialogElement>(null);
  const old = project.items.find((i) => i.uid === uid)!;
  const boards = entries.filter((e) => e.kind === 'board' && e.id !== old.item);
  const [query, setQuery] = useState('');
  const [chosen, setChosen] = useState(() => (items.get(old.item)?.chip?.startsWith('ESP32') ? 'arduino/uno-r3' : FIRST[0]!));
  const rank = (id: string) => (FIRST.includes(id) ? FIRST.indexOf(id) : FIRST.length);
  const list = useMemo(() => {
    const found = query.trim() ? new Set(searchEntries(query, null, lang).map((e) => e.id)) : undefined;
    return boards.filter((b) => !found || found.has(b.id)).sort((a, b) => rank(a.id) - rank(b.id) || `${a.brand} ${a.name}`.localeCompare(`${b.brand} ${b.name}`, lang));
  }, [query, lang, old.item]);
  const to = useItem(chosen);
  const resistor = useItem(RESISTOR);
  const plan = useMemo(() => (to && resistor ? planSwap(project, items, uid, to, lang, resistor) : undefined), [project, uid, to, resistor, lang]);
  const scroll = useRef<HTMLDivElement>(null);

  useEffect(() => box.current?.showModal(), []);
  useEffect(() => {
    if (scroll.current) scroll.current.scrollTop = 0;
  }, [chosen]);

  const fill = (words: Text, values: Record<string, string>) => text(words).replace(/\{(\w+)\}/g, (_, k: string) => values[k] ?? '');
  const ohms = (n: number) => (n >= 1000 ? `${number(n / 1000)} kΩ` : `${number(n)} Ω`);
  const partName = (id: string) => {
    const placed = project.items.find((i) => i.uid === id);
    const item = placed && items.get(placed.item);
    return item ? text(nameOf(placed, item)) : id;
  };
  const own = to?.limits.logicVolts?.value;
  const todo = plan ? plan.lost.length + plan.left.length + plan.fresh.length + (plan.problem ? 1 : 0) : 0;

  return (
    <dialog ref={box} className="sheet swap" aria-label={text(SWAP.title)} onClose={onClose} onClick={(e) => e.target === box.current && box.current.close()}>
      <div className="swap-body">
        <header>
          <h2>{text(SWAP.title)}</h2>
          <Button look="plain" icon="close" label={text(T.close)} onClick={() => box.current?.close()} />
        </header>
        <section className="swap-boards">
          <SearchField value={query} onChange={setQuery} label={text(SWAP.search)} />
          {list.length ? (
            <ul>
              {list.map((b) => (
                <li key={b.id}>
                  <button type="button" aria-pressed={b.id === chosen} onClick={() => setChosen(b.id)}>
                    <Thumb id={b.id} width={74} height={46} />
                    <span>
                      <strong>{text(titleOf(b))}</strong>
                      <span>{[b.brand, b.chip].filter(Boolean).join(', ')}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="quiet">{text(SWAP.none)}</p>
          )}
        </section>
        <section className="swap-plan" aria-live="polite">
          <div className="swap-scroll" ref={scroll}>
            {plan && (
              <>
                <CircuitThumb project={plan.project} width={640} height={250} />
                {plan.silent ? (
                  <p className="note">
                    <Icon name="warn" />
                    <span>{text(SWAP[plan.silent])}</span>
                  </p>
                ) : plan.problem ? (
                  <p className="note">
                    <Icon name="warn" />
                    <span>{text(SWAP.stops)}</span>
                  </p>
                ) : (
                  // With lines left to change it is not ready yet.
                  plan.left.length === 0 && (
                    <p className="note good">
                      <Icon name="good" />
                      <span>{text(old.code === undefined ? SWAP.intro : SWAP.runs)}</span>
                    </p>
                  )
                )}
                {todo > 0 && (
                  <>
                    <h3>{text(SWAP.look)}</h3>
                    <ul className="findings">
                      {plan.problem && <Row level="danger" title={text(SWAP.line).replace('{}', String(plan.problem.line)) + (plan.problem.file ? ` (${plan.problem.file})` : '')} words={text(plan.problem.text)} />}
                      {plan.left
                        .filter((l) => l.line !== plan.problem?.line || l.file !== plan.problem.file)
                        .map((l) => (
                          <Row key={`${l.file}${l.line}${l.text.en}`} level="caution" title={text(SWAP.line).replace('{}', String(l.line)) + (l.file ? ` (${l.file})` : '')} words={text(l.text)} />
                        ))}
                      {plan.lost.map((l) => (
                        <Row key={l.pin} level="caution" title={l.pin} words={fill(l.why === 'supply' ? SWAP.lostSupply : SWAP.lostPin, { pin: l.pin, volts: number(l.volts ?? 0) })} />
                      ))}
                      {plan.fresh.map((f) => (
                        <Row key={f.rule + f.text.en} level={f.level === 'danger' ? 'danger' : 'caution'} title={text(f.title)} words={text(f.text)} />
                      ))}
                    </ul>
                  </>
                )}
                {(plan.divided.length > 0 || plan.calmed.length > 0) && (
                  <>
                    <h3>{text(SWAP.added)}</h3>
                    {plan.calmed.length > 0 && own !== undefined && <p>{fill(SWAP.calmed, { volts: number(own) })}</p>}
                    {plan.divided.map((d) => (
                      <p key={d.pin}>{fill(SWAP.divided, { part: partName(d.part[0]), volts: number(d.volts), a: ohms(d.ohms[0]), b: ohms(d.ohms[1]), pin: d.pin, to: number(d.to) })}</p>
                    ))}
                  </>
                )}
                <h3>{text(SWAP.moves)}</h3>
                {plan.moves.length ? (
                  <ul className="swap-moves">
                    {plan.moves.map((m) => (
                      <li key={m.from}>
                        <span>{m.part ? text(m.part) : ''}</span>
                        <span>
                          <code>{m.from}</code>
                          <Icon name="to" />
                          <code>{m.to}</code>
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="quiet">{text(SWAP.noMoves)}</p>
                )}
                {plan.moves.length > 0 && plan.same > 0 && <p className="quiet swap-same">{text(plan.same === 1 ? SWAP.sameOne : SWAP.same).replace('{}', String(plan.same))}</p>}
              </>
            )}
          </div>
          <div className="swap-go">
            <Button
              look="main"
              icon="swap"
              label={text(SWAP.go)}
              disabled={!plan || plan.silent === 'python' || plan.silent === 'chip'}
              onClick={() => {
                onSwap(plan!.project);
                box.current?.close();
              }}
            />
            <p className="quiet">{text(SWAP.back)}</p>
          </div>
        </section>
      </div>
    </dialog>
  );
}

function Row({ level, title, words }: { level: 'danger' | 'caution'; title: string; words: string }) {
  return (
    <li>
      <div className={`finding ${level}`}>
        <Icon name={level === 'danger' ? 'danger' : 'warn'} />
        <span>
          <strong>{title}</strong>
          {words}
        </span>
      </div>
    </li>
  );
}
