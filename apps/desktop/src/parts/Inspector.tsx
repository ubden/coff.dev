import type { Target } from '@coff/canvas';
import { brandOf, titleOf, type Item } from '@coff/catalog';
import { buildNets, checkProject, fitPart, freshId, nameOf, pinKey, powerBudget, snap, turnItem, WIRE_COLORS, withoutItem, type End, type Items, type Placed, type Project, type Wire } from '@coff/project';
import { WIRE_TONES } from '@coff/canvas';
import { useMemo } from 'react';
import { app, edit, go, useApp, useText } from '../store.ts';
import { FIT, T } from '../texts.ts';
import { Button } from './Button.tsx';
import { Icon } from './Icon.tsx';
import { LimitTable, PinFacts, PropFields, useNumber } from './Pins.tsx';

interface Props {
  project: Project;
  items: Items;
  picked: Target | null;
  onPick: (t: Target | null) => void;
  onPoint: (pins: End[]) => void;
  onWire: (from: End) => void;
}

/** Right side of the desk: what is picked, or how the circuit is doing. */
export function Inspector(props: Props) {
  const { project, items, picked } = props;
  const uid = picked && 'uid' in picked ? picked.uid : undefined;
  const placed = project.items.find((i) => i.uid === uid);
  const item = placed && items.get(placed.item);
  const wire = picked?.type === 'wire' ? project.wires.find((w) => w.id === picked.id) : undefined;

  return (
    <aside className="inspector" aria-live="polite">
      {wire ? (
        <WireCard {...props} wire={wire} />
      ) : placed && item && picked?.type === 'pin' ? (
        <PinCard {...props} placed={placed} item={item} pin={picked.pin} />
      ) : placed && item && picked?.type === 'symbol' ? (
        <SymbolCard {...props} placed={placed} item={item} id={picked.id} />
      ) : placed && item ? (
        <ItemCard {...props} placed={placed} item={item} />
      ) : (
        <CircuitCard {...props} />
      )}
    </aside>
  );
}

function Head({ over, title, onClose }: { over?: string | undefined; title: string; onClose?: () => void }) {
  const text = useText();
  return (
    <header className="card-head">
      <div>
        {over && <p>{over}</p>}
        <h2>{title}</h2>
      </div>
      {onClose && <Button look="plain" icon="close" label={text(T.close)} onClick={onClose} />}
    </header>
  );
}

function CircuitCard({ project, items, onPoint, onPick }: Props) {
  const text = useText();
  const number = useNumber();
  const findings = useMemo(() => checkProject(project, items), [project, items]);
  const budget = useMemo(() => powerBudget(project, items), [project, items]);
  return (
    <>
      <Head title={text(T.circuit)} />
      {!project.wires.length && !findings.length ? (
        <p className="quiet">{text(T.circuitEmpty)}</p>
      ) : findings.length ? (
        <>
          <h3>{text(T.problems)}</h3>
          <ul className="findings">
            {findings.map((f) => (
              <li key={f.rule + f.text.en}>
                <button
                  type="button"
                  className={`finding ${f.level}`}
                  onPointerEnter={() => onPoint(f.pins)}
                  onPointerLeave={() => onPoint([])}
                  onFocus={() => onPoint(f.pins)}
                  onBlur={() => onPoint([])}
                  onClick={() => {
                    const [first] = f.pins;
                    if (first) onPick({ type: 'pin', uid: first[0], pin: first[1] });
                  }}
                >
                  <Icon name={f.level === 'danger' ? 'danger' : f.level === 'caution' ? 'warn' : 'info'} />
                  <span>
                    <strong>{text(f.title)}</strong>
                    {text(f.text)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p className="note good">
          <Icon name="good" />
          <span>
            <strong>{text(T.circuitGood)}</strong> {text(T.circuitGoodText)}
          </span>
        </p>
      )}
      {budget.length > 0 && (
        <>
          <h3>{text(T.power)}</h3>
          {budget.map((b) => (
            <div key={b.uid + b.pin} className="budget">
              <p>
                {text(b.name)} <code>{b.pin}</code> <strong>{number(b.total)} mA</strong> {text(T.draws)}
                {b.max === undefined ? <em>{text(T.powerLimitUnknown)}</em> : <em>{`${text(T.of)} ${number(b.max)} mA`}</em>}
              </p>
              {b.max !== undefined && <meter min={0} max={b.max} high={b.max * 0.8} optimum={0} value={Math.min(b.total, b.max)} aria-label={text(T.power)} />}
              {b.unknown > 0 && <p className="quiet">{`${text(T.powerUnknown)}: ${b.unknown}`}</p>}
            </div>
          ))}
        </>
      )}
      {project.items.length > 0 && (
        <>
          <h3>{text(T.onDesk)}</h3>
          <ul className="links">
            {project.items.map((placed) => {
              const item = items.get(placed.item);
              return (
                item && (
                  <li key={placed.uid}>
                    <button type="button" onClick={() => onPick({ type: 'item', uid: placed.uid })}>
                      {text(nameOf(placed, item))}
                    </button>
                  </li>
                )
              );
            })}
          </ul>
        </>
      )}
      <p className="quiet foot">{text(T.noSimulation)}</p>
    </>
  );
}

function PinCard({ project, items, placed, item, pin: id, onPick, onWire }: Props & { placed: Placed; item: Item; pin: string }) {
  const text = useText();
  const nets = useMemo(() => buildNets(project, items), [project, items]);
  const pin = item.pins.find((p) => p.id === id);
  if (!pin) return null;
  const others = (nets.of(placed.uid, id)?.contacts ?? []).filter((c) => pinKey(c.placed.uid, c.pin.id) !== pinKey(placed.uid, id) && c.item.category !== 'breadboard');
  return (
    <>
      <Head over={text(nameOf(placed, item))} title={pin.id} onClose={() => onPick(null)} />
      <PinFacts item={item} pin={pin} />
      <h3>{text(T.connectedTo)}</h3>
      {others.length ? (
        <ul className="links">
          {others.slice(0, 12).map((c) => (
            <li key={pinKey(c.placed.uid, c.pin.id)}>
              <button type="button" onClick={() => onPick({ type: 'pin', uid: c.placed.uid, pin: c.pin.id })}>
                {text(nameOf(c.placed, c.item))} <code>{c.pin.id}</code>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="quiet">{text(T.notConnected)}</p>
      )}
      <div className="actions">
        <Button look="main" icon="wire" label={text(T.drawWire)} onClick={() => onWire([placed.uid, id])} />
      </div>
    </>
  );
}

function SymbolCard({ placed, item, id, onPick }: Props & { placed: Placed; item: Item; id: string }) {
  const text = useText();
  const shape = item.drawing.find((s) => s.id === id);
  if (!shape?.title || !shape.info) return null;
  return (
    <>
      <Head over={text(nameOf(placed, item))} title={text(shape.title)} onClose={() => onPick(null)} />
      <p>{text(shape.info)}</p>
      <div className="actions">
        <Button icon="chip" label={text(nameOf(placed, item))} onClick={() => onPick({ type: 'item', uid: placed.uid })} />
      </div>
    </>
  );
}

function ItemCard(props: Props & { placed: Placed; item: Item }) {
  const { project, items, placed, item, onPick, onPoint } = props;
  const text = useText();
  const change = (next: Partial<Placed>, group = '') => edit({ ...project, items: project.items.map((i) => (i.uid === placed.uid ? { ...i, ...next } : i)) }, group);
  const rename = (name: string) => {
    const { name: _, ...rest } = placed;
    edit({ ...project, items: project.items.map((i) => (i.uid === placed.uid ? (name ? { ...rest, name } : rest) : i)) }, `${placed.uid}.name`);
  };
  return (
    <>
      <Head over={brandOf(item)} title={text(nameOf(placed, item))} onClose={() => onPick(null)} />
      <p className="lead">{text(item.summary)}</p>
      <div className="actions">
        <Button icon="turn" label={text(T.turn)} onClick={() => edit(turnItem(project, items, placed.uid))} />
        <Button icon="copy" label={text(T.copy)} onClick={() => onPick({ type: 'item', uid: duplicate(project, placed, item) })} />
        <Button icon="trash" label={text(T.remove)} onClick={() => (edit(withoutItem(project, placed.uid)), onPick(null))} />
      </div>
      {item.kind === 'part' && item.category !== 'breadboard' && <AutoWire project={project} items={items} placed={placed} item={item} />}
      {item.props && (
        <>
          <h3>{text(T.settings)}</h3>
          <PropFields props={item.props} values={placed.props ?? {}} onChange={(name, value) => change({ props: { ...placed.props, [name]: value } }, `${placed.uid}.${name}`)} />
        </>
      )}
      {!!item.guide?.length && (
        <>
          <h3>{text(T.wiring)}</h3>
          <Guide item={item} onPoint={(pins) => onPoint(pins.map((p) => [placed.uid, p]))} />
        </>
      )}
      {item.category !== 'breadboard' && (
        <>
          <h3>{text(T.pins)}</h3>
          <div className="pin-buttons">
            {item.pins.map((p) => (
              <button key={p.id} type="button" onPointerEnter={() => onPoint([[placed.uid, p.id]])} onPointerLeave={() => onPoint([])} onClick={() => onPick({ type: 'pin', uid: placed.uid, pin: p.id })}>
                {p.id}
              </button>
            ))}
          </div>
        </>
      )}
      <details>
        <summary>{text(T.details)}</summary>
        <label className="field">
          <span>{text(T.name)}</span>
          <input type="text" value={placed.name ?? ''} placeholder={text(titleOf(item))} onChange={(e) => rename(e.target.value)} />
        </label>
        <LimitTable item={item} props={placed.props} />
      </details>
      <div className="actions">
        <Button icon="book" label={text(T.open)} onClick={() => go({ screen: 'item', id: item.id })} />
      </div>
    </>
  );
}

export function Guide({ item, onPoint }: { item: Item; onPoint: (pins: string[]) => void }) {
  const text = useText();
  return (
    <ol className="guide" onPointerLeave={() => onPoint([])}>
      {item.guide!.map((s) => (
        <li key={s.text.en} onPointerEnter={() => onPoint(s.pins ?? [])}>
          {text(s.text)}
        </li>
      ))}
    </ol>
  );
}

/** Offers to wire a part to the board on the desk, but only when nothing is needed in between. */
function AutoWire({ project, items, placed, item }: { project: Project; items: Items; placed: Placed; item: Item }) {
  const text = useText();
  const board = project.items.find((i) => items.get(i.item)?.kind === 'board');
  const boardItem = board && items.get(board.item);
  const nets = useMemo(() => buildNets(project, items), [project, items]);
  if (!board || !boardItem) return null;
  const busy = new Set(boardItem.pins.filter((p) => nets.of(board.uid, p.id)).map((p) => p.id));
  const fit = fitPart(item, boardItem, busy);
  if (!fit.wiring.length) return null;
  const wired = item.pins.some((p) => nets.of(placed.uid, p.id));
  return (
    <section className={`fit ${fit.level}`}>
      <h3>
        {text(nameOf(board, boardItem))}: {text(FIT[fit.level])}
      </h3>
      <Reasons reasons={fit.reasons} />
      <Rest pins={fit.rest} />
      {fit.level === 'ok' && !fit.rest.length && !wired && (
        <Button
          look="main"
          icon="wire"
          label={text(T.autoWire)}
          onClick={() => {
            let next = project;
            for (const [part, pin] of fit.wiring) {
              const kind = item.pins.find((p) => p.id === part)?.kind;
              const free = WIRE_COLORS.filter((c) => c !== 'red' && c !== 'black');
              const wire: Wire = { id: freshId(next, 'w'), from: [placed.uid, part], to: [board.uid, pin], color: kind === 'supply' ? 'red' : kind === 'ground' ? 'black' : free[next.wires.length % free.length]! };
              next = { ...next, wires: [...next.wires, wire] };
            }
            edit(next);
          }}
        />
      )}
    </section>
  );
}

export function Reasons({ reasons }: { reasons: { level: keyof typeof FIT; text: { tr: string; en: string } }[] }) {
  const text = useText();
  return (
    <ul className="reasons">
      {reasons.map((r) => (
        <li key={r.text.en} className={r.level}>
          <Icon name={r.level === 'ok' ? 'good' : r.level === 'unknown' ? 'unknown' : r.level === 'no' ? 'danger' : 'warn'} size={16} />
          <span>{text(r.text)}</span>
        </li>
      ))}
    </ul>
  );
}

/** Pins the suggested wiring leaves to the reader. */
export function Rest({ pins }: { pins: string[] }) {
  const text = useText();
  if (!pins.length) return null;
  return <p className="quiet">{`${text(T.byHand)} ${pins.join(', ')}`}</p>;
}

function WireCard({ project, items, wire, onPick }: Props & { wire: Wire }) {
  const text = useText();
  const lang = useApp((s) => s.lang);
  const side = ([uid, pin]: End) => {
    const placed = project.items.find((i) => i.uid === uid);
    const item = placed && items.get(placed.item);
    return (
      <button type="button" onClick={() => onPick({ type: 'pin', uid, pin })}>
        {placed && item ? text(nameOf(placed, item)) : uid} <code>{pin}</code>
      </button>
    );
  };
  return (
    <>
      <Head title={text(T.wire)} onClose={() => onPick(null)} />
      <ul className="links">
        <li>{side(wire.from)}</li>
        <li>{side(wire.to)}</li>
      </ul>
      <h3>{text(T.color)}</h3>
      <div className="colors">
        {WIRE_COLORS.map((c) => (
          <button key={c} type="button" aria-label={COLOR_NAMES[c][lang]} title={COLOR_NAMES[c][lang]} aria-pressed={wire.color === c} style={{ background: WIRE_TONES[c] }} onClick={() => edit({ ...project, wires: project.wires.map((w) => (w.id === wire.id ? { ...w, color: c } : w)) })} />
        ))}
      </div>
      <div className="actions">
        <Button icon="trash" label={text(T.remove)} onClick={() => (edit({ ...project, wires: project.wires.filter((w) => w.id !== wire.id) }), onPick(null))} />
      </div>
    </>
  );
}

const COLOR_NAMES = {
  red: { tr: 'Kırmızı', en: 'Red' },
  black: { tr: 'Siyah', en: 'Black' },
  yellow: { tr: 'Sarı', en: 'Yellow' },
  green: { tr: 'Yeşil', en: 'Green' },
  blue: { tr: 'Mavi', en: 'Blue' },
  orange: { tr: 'Turuncu', en: 'Orange' },
  purple: { tr: 'Mor', en: 'Purple' },
  white: { tr: 'Beyaz', en: 'White' },
} as const;

export function duplicate(project: Project, placed: Placed, item: Item): string {
  const uid = freshId(project, 'i');
  const { name: _, ...rest } = placed;
  const copy: Placed = { ...rest, uid, at: [placed.at[0] + (placed.rot % 180 ? item.size[1] : item.size[0]) + 5.08, placed.at[1]] };
  edit({ ...project, items: [...project.items, { ...copy, at: snap(copy, item, project, app().items) }] });
  return uid;
}
