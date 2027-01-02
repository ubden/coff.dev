import '../style-feed.css';
import type { Target } from '@coff/canvas';
import { drawItem, titleOf, toSvg, type Item } from '@coff/catalog';
import { FEED_MOST, feedersOf, feedOf, FEEDS, hasSource, nameOf, type Feed, type Items, type Placed, type Project } from '@coff/project';
import { useEffect, useMemo, useRef } from 'react';
import { entries, type Entry } from 'virtual:catalogue';
import type { Run } from '../run.ts';
import { batteryFor, SOURCES, sourcesOn, withBattery, withFeed } from '../sources.ts';
import { edit, loadItem, say, useText } from '../store.ts';
import { FEED } from '../texts-feed.ts';
import { T } from '../texts.ts';
import { Button } from './Button.tsx';
import { Icon } from './Icon.tsx';
import { useNumber } from './numbers.ts';
import { Thumb } from './Thumb.tsx';
import { plugIn, useWhyOff } from './why-off.ts';

const LOOKS = { computer: ['laptop', 44, 44], charger: ['wall-charger', 34, 38], bank: ['power-bank', 24, 42] } as const;

/** The other end of a cable, as it lies on the desk. */
function Picture({ feed }: { feed: Feed }) {
  const svg = useMemo(() => {
    if (feed === 'none') return '';
    const [use, w, h] = LOOKS[feed];
    const item = { id: use, size: [w, h], pins: [], drawing: [{ use, at: [w / 2, h / 2] }], limits: {} } as unknown as Item;
    return toSvg(drawItem(item), [-2, -2, w + 4, h + 4], `feed-${feed}`);
  }, [feed]);
  if (!svg) return <span className="feed-picture"><Icon name="plug" size={26} /></span>;
  return <span className="feed-picture" dangerouslySetInnerHTML={{ __html: svg }} />;
}

/** Where a board gets its power from, in a word or two. */
export function FeedName({ project, items, placed }: { project: Project; items: Items; placed: Placed }) {
  const text = useText();
  const feed = feedOf(project, items, placed);
  const [way] = feed === 'none' ? feedersOf(project, items, placed.uid) : [];
  return <>{way ? text(FEED.byPin).replace('{}', way.pin) : text(FEED.names[feed])}</>;
}

/** Puts the battery that suits this board on the desk and wires it. */
async function wireBattery(project: Project, items: Items, placed: Placed): Promise<void> {
  const fits = batteryFor(items.get(placed.item)!);
  const battery = fits && (await loadItem(fits.id));
  if (battery) edit(withBattery(project, items, placed, fits.pin, battery));
}

/** The ways a board can get its power, with the one it has now marked. */
export function FeedChoice({ project, items, placed, item, onNew }: { project: Project; items: Items; placed: Placed; item: Item; /** Something new lies on the desk. */ onNew?: (() => void) | undefined }) {
  const text = useText();
  const now = feedOf(project, items, placed);
  const fits = batteryFor(item);
  const battery = fits && entries.find((e) => e.id === fits.id);
  return (
    <>
      <div className="feeds" role="radiogroup" aria-label={text(FEED.title)}>
        {FEEDS.map((feed) => (
          <button key={feed} type="button" role="radio" aria-checked={feed === now} onClick={() => feed !== now && (edit(withFeed(project, placed.uid, feed)), feed !== 'none' && onNew?.())}>
            <Picture feed={feed} />
            <strong>{text(FEED.names[feed])}</strong>
            <span>{text(FEED.notes[feed])}</span>
          </button>
        ))}
      </div>
      {battery && fits ? (
        <>
          <div className="actions">
            <Button icon="battery" label={text(FEED.battery)} onClick={() => void wireBattery(project, items, placed).then(onNew)} />
          </div>
          <p className="quiet">{text(FEED.batteryAt).replace('{0}', text(titleOf(battery))).replace('{1}', fits.pin)}</p>
        </>
      ) : (
        <p className="quiet">{text(FEED.noBattery)}</p>
      )}
    </>
  );
}

/** What a board takes from its cable or its battery right now. */
export function FeedNow({ run, uid }: { run: Run; uid: string }) {
  const text = useText();
  const number = useNumber();
  const taken = run.takes(uid);
  if (!taken) return null;
  const { amps, own, known, feed, pin } = taken;
  const milliamps = Math.round(amps * 1000);
  const few = (a: number) => number(a * 1000 < 10 ? Number((a * 1000).toPrecision(2)) : Math.round(a * 1000));
  const volts = pin === undefined ? undefined : run.solved.volts(uid, pin);
  return (
    <div className="budget">
      {feed === 'none' ? (
        volts !== undefined && <p>{text(FEED.onPin).replace('{0}', pin!).replace('{1}', number(Math.round(volts * 100) / 100)).replace('{2}', few(amps))}</p>
      ) : (
        <>
          <p>{text(FEED.draws).replace('{0}', number(milliamps)).replace('{1}', number(FEED_MOST[feed]))}</p>
          <meter min={0} max={FEED_MOST[feed]} high={FEED_MOST[feed] * 0.8} optimum={0} value={Math.min(milliamps, FEED_MOST[feed])} aria-label={text(T.power)} />
        </>
      )}
      {known !== 'board' && <p className="quiet">{known ? text(FEED.chip).replace('{0}', few(own)) : text(FEED.unknown)}</p>}
    </div>
  );
}

/** Boards that are off although the power is on, with what is missing. */
export function Unpowered({ project, items, run, uid, locked, onPick }: { project: Project; items: Items; run: Run; /** Only this one. */ uid?: string; /** Nothing on this desk can be changed. */ locked?: boolean; onPick: (t: Target) => void }) {
  return project.items.flatMap((placed) => {
    const item = items.get(placed.item);
    return item?.kind === 'board' && (uid === undefined || uid === placed.uid) ? [<Off key={placed.uid} {...{ project, items, run, placed, item, locked, onPick }} />] : [];
  });
}

function Off({ project, items, run, placed, item, locked, onPick }: { project: Project; items: Items; run: Run; placed: Placed; item: Item; locked: boolean | undefined; onPick: (t: Target) => void }) {
  const text = useText();
  const why = useWhyOff(project, items, run, placed);
  return why === undefined ? null : (
    <div className="finding caution">
      <Icon name="warn" />
      <span>
        <strong>{`${text(nameOf(placed, item))} ${text(FEED.off)}`}</strong>
        {why}
        {!locked && (
          <span className="actions">
            <Button icon="plug" label={text(FEED.plugIn)} onClick={() => plugIn(project, placed.uid, run)} />
            <Button look="plain" icon="to" label={text(FEED.change)} onClick={() => onPick({ type: 'feed', uid: placed.uid })} />
          </span>
        )}
      </span>
    </div>
  );
}

/** Says next to the switch where the power comes from. A click shows it in the drawing. */
export function SourceName({ project, items, onShow }: { project: Project; items: Items; onShow: (targets: Target[]) => void }) {
  const text = useText();
  const sources = useMemo(() => sourcesOn(project, items), [project, items]);
  if (!project.items.length) return null;
  const kinds = new Set(sources.map((s) => s.what));
  const words = !sources.length ? text(FEED.from.none) : kinds.size === 1 ? text(FEED.from[sources[0]!.what]) : text(FEED.from.several).replace('{}', String(sources.length));
  return (
    <button type="button" className={`source ${sources.length ? '' : 'none'}`} title={text(sources.length ? FEED.showSource : FEED.nothing)} disabled={!sources.length} onClick={() => onShow(sources.map((s) => s.target))}>
      {words}
    </button>
  );
}

/** Asked for power while there is nothing on the desk that gives any. */
export function NoSource({ project, items, onAdd, onReady, onClose }: { project: Project; items: Items; onAdd: (entry: Entry) => void; /** Now there is one: the power can go on. */ onReady: () => void; onClose: () => void }) {
  const text = useText();
  const box = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    box.current?.showModal();
    box.current?.querySelector<HTMLElement>('.feeds button')?.focus();
  }, []);
  const done = (act: () => void) => (box.current?.close(), act());
  const board = project.items.find((p) => items.get(p.item)?.kind === 'board');
  const fits = board && batteryFor(items.get(board.item)!);
  const list = SOURCES.flatMap((id) => entries.find((e) => e.id === id) ?? []);
  return (
    <dialog ref={box} className="sheet no-source" aria-label={text(FEED.nothing)} onClose={onClose} onClick={(e) => e.target === box.current && box.current.close()}>
      <div className="finds-body">
        <header>
          <div>
            <h2>{text(FEED.nothing)}</h2>
            <p>{text(FEED.nothingText)}</p>
          </div>
          <Button look="plain" icon="close" label={text(T.close)} onClick={() => box.current?.close()} />
        </header>
        {board ? (
          <div className="feeds">
            {FEEDS.filter((f) => f !== 'none').map((feed) => (
              <button key={feed} type="button" onClick={() => done(() => (edit(withFeed(project, board.uid, feed)), onReady()))}>
                <Picture feed={feed} />
                <strong>{text(FEED.names[feed])}</strong>
                <span>{text(FEED.notes[feed])}</span>
              </button>
            ))}
            {fits && (
              <button type="button" onClick={() => done(() => void wireBattery(project, items, board).then(onReady))}>
                <span className="feed-picture"><Thumb id={fits.id} width={52} height={52} /></span>
                <strong>{text(FEED.battery)}</strong>
                <span>{text(FEED.batteryAt).replace('{0}', text(titleOf(entries.find((e) => e.id === fits.id)!))).replace('{1}', fits.pin)}</span>
              </button>
            )}
          </div>
        ) : (
          <div className="feeds">
            {list.map((e) => (
              <button key={e.id} type="button" onClick={() => done(() => (onAdd(e), say(FEED.addThenWire)))}>
                <span className="feed-picture"><Thumb id={e.id} width={52} height={52} /></span>
                <strong>{text(titleOf(e))}</strong>
                <span>{text(e.summary)}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    </dialog>
  );
}

export { hasSource };
