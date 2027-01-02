import type { Target } from '@coff/canvas';
import { brandOf, FEATURES, isFeatureName, titleOf, type Item, type PropValues } from '@coff/catalog';
import { beside, fitPart, freshId, type End, type Placed, type Project } from '@coff/project';
import { doesHere, isIdle, missingOn } from '@coff/sketch';
import { useMemo, useState } from 'react';
import { entries } from 'virtual:catalogue';
import { Button } from '../parts/Button.tsx';
import { DeskView } from '../parts/DeskView.tsx';
import { Icon } from '../parts/Icon.tsx';
import { Guide, Reasons, Rest } from '../parts/Inspector.tsx';
import { Linked, LinkScope } from '../parts/Linked.tsx';
import { LimitTable, PinFacts, PropFields } from '../parts/Pins.tsx';
import { UsedIn } from '../parts/UsedIn.tsx';
import { app, edit, go, loadItem, routeHash, useApp, useBoards, useItem, useText } from '../store.ts';
import { COMPARE, FIT, PIN_KIND, T } from '../texts.ts';
import { FIRST_BOARDS } from './CompareScreen.tsx';

const TABS = ['overview', 'pins', 'wiring', 'compat', 'sources'] as const;
type Tab = (typeof TABS)[number];

export function ItemScreen({ id }: { id: string }) {
  const text = useText();
  const item = useItem(id);
  if (!entries.some((e) => e.id === id)) return <p className="empty">{text(T.nothingFound)}</p>;
  if (!item) return <p className="empty">{text(T.loading)}</p>;
  return <Page item={item} />;
}

function Page({ item }: { item: Item }) {
  const text = useText();
  const items = useApp((s) => s.items);
  const [tab, setTab] = useState<Tab>('overview');
  const [picked, setPicked] = useState<Target | null>(null);
  const [pointed, setPointed] = useState<End[]>([]);
  const [flashed, setFlashed] = useState<Target[]>([]);
  const [props, setProps] = useState<PropValues>({});
  const project = useMemo((): Project => ({ format: 1, name: '', items: [{ uid: 'x', item: item.id, at: [0, 0], rot: 0, ...(item.props ? { props } : {}) }], wires: [] }), [item, props]);

  const pin = picked?.type === 'pin' ? item.pins.find((p) => p.id === picked.pin) : undefined;
  const shape = picked?.type === 'symbol' ? item.drawing.find((s) => s.id === picked.id) : undefined;
  /** Something of it does nothing in here yet. */
  const idle = isIdle(item) || missingOn(item).length > 0;
  const compares = item.kind === 'part' && item.category !== 'breadboard';
  const tabs = TABS.filter((t) => (t === 'wiring' ? !!item.guide?.length : t === 'compat' ? compares : true));

  return (
    <LinkScope project={project} items={items} onShow={setFlashed} onTake={(e) => void loadItem(e.id).then((i) => i && place(i, {}))}>
      <div className="item">
        <section className="item-drawing">
          <DeskView project={project} items={items} picked={picked} pointed={pointed} flashed={flashed} locked fitKey={item.id} onPick={(t) => (setPicked(t?.type === 'item' ? null : t), setFlashed([]))} />
          {!picked && <p className="hint">{text(T.tapDrawing)}</p>}
        </section>
        <section className="item-text">
          <Button look="plain" icon="back" label={text(T.back)} onClick={() => history.back()} />
          {brandOf(item) && <p className="over">{brandOf(item)}</p>}
          <h1>{text(titleOf(item))}</h1>
          <p className="lead">
            <Linked words={item.summary} uid="x" />
          </p>
          {!!item.features?.length && <p className="features">{item.features.flatMap((f) => (isFeatureName(f.what) ? <span key={f.what}>{text(FEATURES[f.what])}</span> : []))}</p>}
          <p className={`does ${idle ? 'idle' : ''}`}>
            <Icon name={idle ? 'unknown' : 'good'} size={16} />
            <span>
              <strong>{text(T.inSimulator)}:</strong> {text(doesHere(item))}
            </span>
          </p>
          <div className="actions">
            <Button look="main" icon="plus" label={text(T.addToDesk)} onClick={() => void place(item, props)} />
            {item.kind === 'board' && <Button label={text(COMPARE.withOthers)} onClick={() => go({ screen: 'compare', ids: [item.id, ...FIRST_BOARDS.filter((id) => id !== item.id)].slice(0, 3) })} />}
          </div>
          <UsedIn id={item.id} />
          {pin && (
            <div className="card">
              <h2>{pin.id}</h2>
              <PinFacts item={item} pin={pin} uid="x" />
            </div>
          )}
          {shape?.title && shape.info && (
            <div className="card">
              <h2>{text(shape.title)}</h2>
              <p>
                <Linked words={shape.info} uid="x" skip={shape.id} />
              </p>
            </div>
          )}
          <div className="tabs" role="tablist">
            {tabs.map((t) => (
              <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => setTab(t)}>
                {text({ overview: T.limits, pins: T.pins, wiring: T.wiring, compat: T.compat, sources: T.sources }[t])}
              </button>
            ))}
          </div>
          {tab === 'overview' && (
            <>
              {item.props && <PropFields props={item.props} values={props} onChange={(n, v) => setProps({ ...props, [n]: v })} />}
              <LimitTable item={item} props={props} />
            </>
          )}
          {tab === 'pins' && <PinTable item={item} onPick={(p) => setPicked({ type: 'pin', uid: 'x', pin: p })} />}
          {tab === 'wiring' && <Guide item={item} uid="x" onPoint={(pins) => setPointed(pins.map((p) => ['x', p]))} />}
          {tab === 'compat' && <Compat item={item} />}
          {tab === 'sources' && <Sources item={item} />}
        </section>
      </div>
    </LinkScope>
  );
}

function PinTable({ item, onPick }: { item: Item; onPick: (pin: string) => void }) {
  const text = useText();
  if (item.pins.length > 120) return <p className="quiet">{`${item.pins.length} ${text(T.pins).toLowerCase()}`}</p>;
  return (
    <table className="pins">
      <tbody>
        {item.pins.map((p) => (
          <tr key={p.id} onClick={() => onPick(p.id)}>
            <th scope="row">
              <button type="button">{p.id}</button>
            </th>
            <td>{text(PIN_KIND[p.kind])}</td>
            <td className="tags">{p.functions?.map((f) => <code key={f}>{f}</code>)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Compat({ item }: { item: Item }) {
  const text = useText();
  const boards = useBoards();
  const order = { ok: 0, extra: 1, unknown: 2, no: 3 };
  const rows = boards.map((board) => ({ board, fit: fitPart(item, board) })).sort((a, b) => order[a.fit.level] - order[b.fit.level]);
  return (
    <>
      <p className="quiet">{text(T.compatText)}</p>
      <Rest pins={rows[0]?.fit.rest ?? []} />
      <ul className="compat">
        {rows.map(({ board, fit }) => (
          <li key={board.id} className={`fit ${fit.level}`}>
            <h3>
              <a href={routeHash({ screen: 'item', id: board.id })}>{board.name}</a>
              <span>{text(FIT[fit.level])}</span>
            </h3>
            <Reasons reasons={fit.reasons} />
          </li>
        ))}
      </ul>
    </>
  );
}

function Sources({ item }: { item: Item }) {
  const text = useText();
  return (
    <>
      <p className={`state ${item.review.state}`}>
        <Icon name={item.review.state === 'checked' ? 'good' : 'unknown'} size={16} />
        {text(item.review.state === 'checked' ? T.checked : T.draft)}
      </p>
      <ul className="sources">
        {item.sources.map((s) => (
          <li key={s.id}>
            <a href={s.url} target="_blank" rel="noreferrer">
              {s.title}
            </a>
            <span>{`${text(T.read)} ${s.accessed}`}</span>
          </li>
        ))}
      </ul>
      <h3>{text(T.drawingFrom)}</h3>
      <p lang="en">{item.drawingSource}</p>
      {item.review.open && (
        <>
          <h3>{text(T.stillOpen)}</h3>
          <p lang="en">{item.review.open}</p>
        </>
      )}
    </>
  );
}

/** Puts the item next to what is on the desk and goes there. */
async function place(item: Item, props: PropValues): Promise<void> {
  await Promise.all(app().history.now.items.map((i) => loadItem(i.item)));
  const { history, items } = app();
  const now = history.now;
  const placed: Placed = { uid: freshId(now, 'i'), item: item.id, at: [0, 0], rot: 0, ...(Object.keys(props).length ? { props } : {}) };
  edit({ ...now, items: [...now.items, beside(placed, now, items)] });
  go({ screen: 'desk' });
}
