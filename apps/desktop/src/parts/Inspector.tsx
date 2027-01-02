import { brandOf, titleOf, type Item } from '@coff/catalog';
import { buildNets, checkProject, fitPart, freshId, nameOf, onlyItems, painted, pinKey, powerBudget, turnItems, wayOf, WIRE_COLORS, withCopy, withoutItems, type End, type Items, type Placed, type Project, type Wire } from '@coff/project';
import { itemsTarget, WIRE_TONES, type Target } from '@coff/canvas';
import { optionsOf, runsSketches } from '@coff/sketch';
import { Children, useMemo, type ReactNode } from 'react';
import { aboutFinding } from '../assistant/asks.ts';
import { useChatReady } from '../assistant/chat-desk.ts';
import { MOD } from '../files.ts';
import { openChip } from '../own-chips.ts';
import { openModel } from '../own-models.ts';
import { namesOf } from '../names.ts';
import { edit, go, useText } from '../store.ts';
import { CHIPS } from '../texts-chips.ts';
import { MODELS } from '../texts-models.ts';
import { D } from '../texts-desk.ts';
import { FEED } from '../texts-feed.ts';
import { C } from '../texts-chat.ts';
import { SWAP } from '../texts-swap.ts';
import { FIT, KEYS, T, WIRE_COLOR } from '../texts.ts';
import { BatteryLines } from './BatteryNow.tsx';
import { BoardOptions } from './BoardOptions.tsx';
import { BoardAlone, BoardList } from './BoardRun.tsx';
import { Button } from './Button.tsx';
import { ChatAsk } from './ChatAsk.tsx';
import { FeedChoice, FeedName, FeedNow, Unpowered } from './Feed.tsx';
import { Icon } from './Icon.tsx';
import { KeepSwitch } from './KeepSwitch.tsx';
import { Keys } from './Keys.tsx';
import { Linked } from './Linked.tsx';
import { LimitTable, PinFacts, PropFields } from './Pins.tsx';
import { useNumber } from './numbers.ts';
import { PinWire } from './PinWire.tsx';
import { ItemNow, PinNow, PowerPanel, type PowerState } from './Power.tsx';
import { Alike, UsedHere } from './UsedIn.tsx';
import { WayChoice, WireLines } from './WireWays.tsx';

interface Props {
  project: Project;
  items: Items;
  picked: Target | null;
  onPick: (t: Target | null) => void;
  onPoint: (pins: End[]) => void;
  onWire: (from: End) => void;
  /** Asks for another board in the place of this one. */
  onSwap: (uid: string) => void;
  /** Something new lies on the desk, maybe out of sight. */
  onNew?: () => void;
  /** Only while the power is on. */
  power?: PowerState | null;
  /** A real board gives the values, so there is no power to switch on. */
  linked?: boolean;
  /** Stands here while nothing is picked, in place of the circuit. */
  children?: ReactNode;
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
      {picked?.type === 'items' ? (
        <GroupCard {...props} uids={picked.uids} />
      ) : wire ? (
        <WireCard {...props} wire={wire} />
      ) : placed && item && picked?.type === 'feed' ? (
        <FeedCard {...props} placed={placed} item={item} />
      ) : placed && item && picked?.type === 'pin' ? (
        <PinCard {...props} placed={placed} item={item} pin={picked.pin} />
      ) : placed && item && picked?.type === 'symbol' ? (
        <SymbolCard {...props} placed={placed} item={item} id={picked.id} />
      ) : placed && item ? (
        <ItemCard {...props} placed={placed} item={item} />
      ) : (
        // Several children are a list, also while none of them is there.
        Children.toArray(props.children).length ? props.children : <CircuitCard {...props} />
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

/** What the socket of a board is plugged into. */
function FeedCard({ project, items, placed, item, onPick, power, onNew }: Props & { placed: Placed; item: Item }) {
  const text = useText();
  return (
    <>
      <Head over={text(nameOf(placed, item))} title={text(FEED.title)} onClose={() => onPick(null)} />
      {power && <FeedNow run={power.run} uid={placed.uid} />}
      <FeedChoice project={project} items={items} placed={placed} item={item} onNew={onNew} />
    </>
  );
}

function CircuitCard({ project, items, onPoint, onPick, power, linked }: Props) {
  const text = useText();
  const number = useNumber();
  const findings = useMemo(() => checkProject(project, items), [project, items]);
  const budget = useMemo(() => powerBudget(project, items), [project, items]);
  const chats = useChatReady();
  return (
    <>
      <Head title={text(T.circuit)} />
      {power && <PowerPanel {...power} project={project} items={items} onPick={onPick} />}
      {power && <BoardList project={project} items={items} run={power.run} onPick={onPick} />}
      {!project.wires.length && !findings.length ? (
        <p className="quiet">{text(T.circuitEmpty)}</p>
      ) : findings.length ? (
        <>
          <h3>{text(T.problems)}</h3>
          <ul className="findings">
            {findings.map((f) => (
              <li key={f.rule + f.text.en}>
                <div
                  className={`finding goes ${f.level}`}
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
                    <button type="button" className="finding-title">
                      {text(f.title)}
                    </button>
                    <Linked words={f.text} ends={f.pins} />
                    {f.level !== 'info' && <ChatAsk about={aboutFinding(f)} />}
                  </span>
                </div>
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
                {text(b.name)} <code>{b.pin}</code>
                <em>{text(b.max === undefined ? T.powerLimitUnknown : T.gives).replace('{}', number(b.max ?? 0))}</em>
              </p>
              <p>
                <strong>{text(T.draws).replace('{}', number(b.steady))}</strong>
                {b.total > b.steady && <span>{text(T.drawsPeak).replace('{}', number(b.total))}</span>}
              </p>
              {b.max !== undefined && <meter min={0} max={b.max} high={b.max * 0.8} optimum={0} value={Math.min(b.total, b.max)} aria-label={text(T.power)} />}
              {b.unknown > 0 && <p className="quiet">{`${text(T.powerUnknown)}: ${b.unknown}`}</p>}
            </div>
          ))}
        </>
      )}
      {!linked && <BatteryLines project={project} items={items} run={power?.run} />}
      {project.items.length > 0 && (
        <>
          <h3>{text(T.onDesk)}</h3>
          <PlacedList project={project} items={items} onPick={onPick} />
        </>
      )}
      <details>
        <summary>{text(T.keys)}</summary>
        <dl className="keys">
          {[...KEYS, ...(chats ? [['A', C.key] as const] : [])].map(([key, what]) => (
            <div key={key}>
              <dt>
                <kbd>{key.replace('Mod+', MOD)}</kbd>
              </dt>
              <dd>{text(what)}</dd>
            </div>
          ))}
        </dl>
      </details>
      {!linked && <p className="quiet foot">{power ? `${text(T.powerAssumed)}${power.run.programs.size ? ` ${text(T.programAssumed)}` : ''}` : text(T.powerIsOff)}</p>}
    </>
  );
}

function PinCard({ project, items, placed, item, pin: id, onPick, onWire, power }: Props & { placed: Placed; item: Item; pin: string }) {
  const text = useText();
  const nets = useMemo(() => buildNets(project, items), [project, items]);
  const names = useMemo(() => namesOf(project, items, text), [project, items, text]);
  const pin = item.pins.find((p) => p.id === id);
  if (!pin) return null;
  const others = (nets.of(placed.uid, id)?.contacts ?? []).filter((c) => pinKey(c.placed.uid, c.pin.id) !== pinKey(placed.uid, id) && c.item.category !== 'breadboard');
  return (
    <>
      <Head over={text(nameOf(placed, item))} title={pin.id} onClose={() => onPick(null)} />
      {power && item.category !== 'breadboard' && <PinNow {...power} placed={placed} item={item} pin={id} />}
      <PinFacts item={item} pin={pin} uid={placed.uid} />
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
      <PinWire key={id} project={project} items={items} from={[placed.uid, id]} names={names} />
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
      <p>
        <Linked words={shape.info} uid={placed.uid} skip={id} />
      </p>
      <div className="actions">
        <Button icon="chip" label={text(nameOf(placed, item))} onClick={() => onPick({ type: 'item', uid: placed.uid })} />
      </div>
    </>
  );
}

function ItemButtons({ project, items, uids, onPick }: Props & { uids: string[] }) {
  const text = useText();
  return (
    <>
      <Button icon="turn" label={text(T.turn)} onClick={() => edit(turnItems(project, items, uids))} />
      <Button icon="copy" label={text(T.copy)} onClick={() => onPick(duplicate(project, items, uids))} />
      <Button icon="trash" label={text(T.remove)} onClick={() => (edit(withoutItems(project, uids)), onPick(null))} />
    </>
  );
}

/** Several items at once. */
function GroupCard(props: Props & { uids: string[] }) {
  const { project, items, uids, onPick } = props;
  const text = useText();
  const between = project.wires.filter((w) => uids.includes(w.from[0]) && uids.includes(w.to[0]));
  return (
    <>
      <Head title={text(T.manyPicked).replace('{}', String(uids.length))} onClose={() => onPick(null)} />
      <div className="actions">
        <ItemButtons {...props} />
      </div>
      {between.length > 0 && <WayChoice project={project} wires={between} />}
      <PlacedList project={project} items={items} uids={uids} onPick={onPick} />
    </>
  );
}

function PlacedList({ project, items, uids, onPick }: Pick<Props, 'project' | 'items' | 'onPick'> & { uids?: string[] }) {
  const text = useText();
  return (
    <ul className="links">
      {project.items.map((placed) => {
        const item = items.get(placed.item);
        return (
          item &&
          (!uids || uids.includes(placed.uid)) && (
            <li key={placed.uid}>
              <button type="button" onClick={() => onPick({ type: 'item', uid: placed.uid })}>
                {text(nameOf(placed, item))}
              </button>
            </li>
          )
        );
      })}
    </ul>
  );
}

function ItemCard(props: Props & { placed: Placed; item: Item }) {
  const { project, items, placed, item, onPick, onPoint, onSwap, power, linked, onNew } = props;
  const text = useText();
  const change = (next: Partial<Placed>, group = '') => edit({ ...project, items: project.items.map((i) => (i.uid === placed.uid ? { ...i, ...next } : i)) }, group);
  const rename = (name: string) => {
    const { name: _, ...rest } = placed;
    edit({ ...project, items: project.items.map((i) => (i.uid === placed.uid ? (name ? { ...rest, name } : rest) : i)) }, `${placed.uid}.name`);
  };
  return (
    <>
      <Head over={brandOf(item)} title={text(nameOf(placed, item))} onClose={() => onPick(null)} />
      {power && item.category !== 'breadboard' && <ItemNow {...power} placed={placed} item={item} />}
      {power && <Unpowered project={project} items={items} run={power.run} uid={placed.uid} onPick={onPick} />}
      {power && item.kind === 'board' && runsSketches(item) && <BoardAlone project={project} items={items} run={power.run} uid={placed.uid} />}
      <p className="lead">
        <Linked words={item.summary} uid={placed.uid} />
      </p>
      <div className="actions">
        {item.kind === 'board' && <Button look="main" icon="swap" label={text(SWAP.title)} onClick={() => onSwap(placed.uid)} />}
        {item.own && <Button look="main" icon="pen" label={text(item.own.model ? MODELS.edit : CHIPS.edit)} onClick={() => (item.own!.model ? openModel : openChip)(item.own!.name)} />}
        <ItemButtons {...props} uids={[placed.uid]} />
      </div>
      {item.kind === 'part' && item.category !== 'breadboard' && <AutoWire project={project} items={items} placed={placed} item={item} />}
      {item.props && (
        <>
          <h3>{text(T.settings)}</h3>
          <PropFields props={item.props} values={placed.props ?? {}} onChange={(name, value) => change({ props: { ...placed.props, [name]: value } }, `${placed.uid}.${name}`)} />
        </>
      )}
      {item.kind === 'board' && !linked && (
        <details>
          <summary>
            {text(FEED.title)} <FeedName project={project} items={items} placed={placed} />
          </summary>
          <FeedChoice project={project} items={items} placed={placed} item={item} onNew={onNew} />
        </details>
      )}
      {item.kind === 'board' && !linked && optionsOf(item, 'arduino').length > 0 && (
        <details>
          <summary>{text(D.options)}</summary>
          <BoardOptions placed={placed} item={item} />
        </details>
      )}
      {!linked && <KeepSwitch key={placed.uid} placed={placed} item={item} run={power?.run ?? null} />}
      <Keys
        placed={placed}
        item={item}
        onChange={(keys) => {
          const { keys: _, ...rest } = placed;
          edit({ ...project, items: project.items.map((i) => (i.uid === placed.uid ? (keys ? { ...rest, keys } : rest) : i)) });
        }}
      />
      {!!item.guide?.length && (
        <>
          <h3>{text(T.wiring)}</h3>
          <Guide item={item} uid={placed.uid} onPoint={(pins) => onPoint(pins.map((p) => [placed.uid, p]))} />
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
      {!item.own && <UsedHere id={item.id} />}
      {!item.own && <Alike item={item} />}
      {!item.own && (
        <div className="actions">
          <Button icon="book" label={text(T.open)} onClick={() => go({ screen: 'item', id: item.id })} />
        </div>
      )}
    </>
  );
}

export function Guide({ item, uid, onPoint }: { item: Item; uid: string; onPoint: (pins: string[]) => void }) {
  return (
    <ol className="guide" onPointerLeave={() => onPoint([])}>
      {item.guide!.map((s) => (
        <li key={s.text.en} onPointerEnter={() => onPoint(s.pins ?? [])}>
          <Linked words={s.text} uid={uid} />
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
  return (
    <ul className="reasons">
      {reasons.map((r) => (
        <li key={r.text.en} className={r.level}>
          <Icon name={r.level === 'ok' ? 'good' : r.level === 'unknown' ? 'unknown' : r.level === 'no' ? 'danger' : 'warn'} size={16} />
          <span>
            <Linked words={r.text} />
          </span>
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

function WireCard({ project, items, wire, onPick, power }: Props & { wire: Wire }) {
  const text = useText();
  const number = useNumber();
  const milliamps = Math.abs(power?.solved.wire(wire.id) ?? 0) * 1000;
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
      {power && (
        <section className="now">
          <h3>{text(T.powerNow)}</h3>
          <dl>
            <div>
              <dt>{text(T.current)}</dt>
              <dd>{milliamps > 5e-4 ? `${number(Number(milliamps.toPrecision(3)))} mA` : text(T.noCurrent)}</dd>
            </div>
          </dl>
        </section>
      )}
      <h3>{text(T.color)}</h3>
      <div className="colors">
        {WIRE_COLORS.map((c, i) => (
          <button key={c} type="button" aria-label={text(WIRE_COLOR[c])} title={`${text(WIRE_COLOR[c])} (${i + 1})`} aria-keyshortcuts={`${i + 1}`} aria-pressed={wire.color === c} style={{ background: WIRE_TONES[c] }} onClick={() => edit(painted(project, wire.id, c))} />
        ))}
      </div>
      <WayChoice project={project} wires={[wire]} />
      {wayOf(project, wire) === 'square' && <WireLines project={project} items={items} wire={wire} />}
      <div className="actions">
        <Button icon="trash" label={text(T.remove)} onClick={() => (edit({ ...project, wires: project.wires.filter((w) => w.id !== wire.id) }), onPick(null))} />
      </div>
    </>
  );
}

/** Copies items with the wires between them and says what to pick then. */
export function duplicate(project: Project, items: Items, uids: string[]): Target | null {
  const made = withCopy(project, onlyItems(project, uids), items);
  edit(made.project);
  return itemsTarget(made.uids);
}
