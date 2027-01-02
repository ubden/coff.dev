import { nameOf, type End, type Items, type Project } from '@coff/project';
import { useEffect, useMemo, useRef, useState } from 'react';
import { clampOn, endsOf, touch, type Leads } from '../leads.ts';
import type { Run } from '../run.ts';
import { lanesOf, useScope } from '../scope-state.ts';
import { secondsText } from '../scope-units.ts';
import { useApp, useText } from '../store.ts';
import { T } from '../texts.ts';
import { F } from '../texts-frequency.ts';
import { LOGIC } from '../texts-logic.ts';
import { M } from '../texts-messages.ts';
import { O } from '../texts-meter.ts';
import { SCOPE } from '../texts-scope.ts';
import { useAnswer } from './answer.ts';
import { Analyzer } from './Analyzer.tsx';
import { Currents } from './Currents.tsx';
import { Frequencies, ViewSwitch, type View } from './Frequencies.tsx';
import { Icon } from './Icon.tsx';
import { Messages } from './Messages.tsx';
import { useNumber } from './numbers.ts';
import { Resistances } from './Resistances.tsx';
import { nice, Scope, SPANS, useSight } from './Scope.tsx';

/**
 * Colours of the red leads, checked against both backgrounds and for colour blindness. The fourth one differs from
 * the others in how bright it is as well; the letters say it again.
 */
export const LEADS = [
  { letter: 'A', dark: '#338ced', light: '#257de0' },
  { letter: 'B', dark: '#e76624', light: '#f47230' },
  { letter: 'C', dark: '#00a888', light: '#00b894' },
  { letter: 'D', dark: '#f0a8dc', light: '#a8327f' },
] as const;

export interface Channel {
  place: number;
  letter: string;
  color: string;
  end: End;
}

interface Props {
  run: Run;
  leads: Leads;
  project: Project;
  items: Items;
  blackNext: boolean;
  setBlackNext: (next: boolean) => void;
  setLeads: (leads: Leads) => void;
  /** Wires with the ammeter in them. */
  clamps: readonly string[];
  setClamps: (clamps: string[]) => void;
  onClose: () => void;
}

/** Voltmeter, oscilloscope and logic analyzer in one, whose leads sit on pins of the drawing. Another side lists the messages. */
export function Meter({ run, leads, project, items, blackNext, setBlackNext, setLeads, clamps, setClamps, onClose }: Props) {
  const text = useText();
  const [side, setSide] = useState<'volts' | 'amps' | 'ohms' | 'talks' | 'waves' | 'logic'>(clamps.length ? 'amps' : 'volts');
  const [apart, setApart] = useState(false);
  const [view, setView] = useState<View>('times');
  const volts = side === 'volts';
  // A click on a wire asks for its current, one on a pin for its voltage.
  const before = useRef({ clamps: clamps.length, leads });
  useEffect(() => {
    if (clamps.length > before.current.clamps) setSide('amps');
    else if (leads !== before.current.leads) setSide((now) => (now === 'amps' ? 'volts' : now));
    before.current = { clamps: clamps.length, leads };
  }, [clamps, leads]);
  const [loose, setLoose] = useState(false);
  const look = useApp((s) => s.look);
  const number = useNumber();
  const [scope, set] = useScope(project);
  /** Nothing: as tall as what is unfolded needs it. */
  const [tall, setTall] = useState<boolean | null>(null);
  const high = tall ?? (side === 'logic' || (volts && !apart && !!(scope.trigger || scope.cursors || scope.table)));

  const black = leads.black;
  const channels: Channel[] = leads.red.flatMap((end, place) => {
    if (!end) return [];
    const { letter, dark, light } = LEADS[place]!;
    return [{ place, letter, color: look === 'light' ? light : dark, end }];
  });
  const lanes = useMemo(() => lanesOf(project), [project.scope, project.items]);
  useEffect(() => run.measure(side === 'logic' ? lanes : endsOf(leads)), [run, side, lanes, leads]);
  useEffect(() => () => run.measure([]), [run]);
  // Nobody writes messages down while nobody looks.
  const listens = side === 'talks' || side === 'logic' || (volts && channels.length > 0);
  useEffect(() => run.listenTo(listens), [run, listens]);
  useEffect(() => () => run.listenTo(false), [run]);

  const ends = channels.map((c) => c.end);
  const spreads = useAnswer(loose && volts && ends.length ? JSON.stringify([run.mark, ends, black]) : '', () => run.spread(ends, black));
  const sight = useSight(run, channels, black, scope, apart);
  const { span } = sight;
  const step = (by: number) => set({ span: SPANS[Math.max(0, Math.min(SPANS.length - 1, SPANS.indexOf(nice(span)) + by))]! });

  const foot = (
    <>
      <button type="button" className="chip" aria-pressed={blackNext} onClick={() => (black ? setLeads({ ...leads, black: null }) : setBlackNext(!blackNext))}>
        <i />
        {black ? endName(black, project, items, text) : blackNext ? text(T.blackNext) : text(T.blackGround)}
        {black && <Icon name="close" size={14} />}
      </button>
      {side !== 'ohms' && channels.length > (volts ? 0 : 1) && (
        <button type="button" className="chip" aria-pressed={loose} title={text(F.realHint)} onClick={() => setLoose(!loose)}>
          ± {text(F.real)}
        </button>
      )}
    </>
  );

  return (
    <section className={`meter ${high ? 'tall' : ''}`} aria-label={text(T.meter)}>
      <header>
        <div className="switch" role="group">
          <button type="button" aria-pressed={volts} title={text(T.meterHint)} onClick={() => setSide('volts')}>
            {text(M.volts)}
          </button>
          <button type="button" aria-pressed={side === 'amps'} title={text(O.ampsHint)} onClick={() => setSide('amps')}>
            {text(O.amps)}
          </button>
          <button type="button" aria-pressed={side === 'ohms'} title={text(O.hint)} onClick={() => setSide('ohms')}>
            {text(O.ohms)}
          </button>
          <button type="button" aria-pressed={side === 'talks'} title={text(M.hint)} onClick={() => setSide('talks')}>
            {text(M.messages)}
          </button>
          <button type="button" aria-pressed={side === 'logic'} title={text(LOGIC.hint)} onClick={() => setSide('logic')}>
            {text(LOGIC.logic)}
          </button>
          <button type="button" aria-pressed={side === 'waves'} title={text(F.hint)} onClick={() => setSide('waves')}>
            {text(F.frequency)}
          </button>
        </div>
        {side === 'waves' ? <ViewSwitch view={view} setView={setView} /> : side !== 'ohms' && <TimeSwitch run={run} />}
        <div className="spans" role="group" aria-label={text(T.span)} hidden={!volts}>
          <button type="button" className="button plain" aria-label={text(T.spanLess)} title={text(T.spanLess)} onClick={() => step(-1)}>
            <Icon name="minus" />
          </button>
          <button type="button" className="chip" aria-pressed={scope.span === undefined} title={text(T.spanAuto)} onClick={() => set({ span: scope.span === undefined ? span : undefined })}>
            {secondsText(span, number)}
          </button>
          <button type="button" className="button plain" aria-label={text(T.spanMore)} title={text(T.spanMore)} onClick={() => step(1)}>
            <Icon name="plus" />
          </button>
        </div>
        <div className="ends">
          {(volts || side === 'logic') && (
            <button type="button" className="button plain" aria-pressed={high} aria-label={text(high ? SCOPE.smaller : SCOPE.taller)} title={text(high ? SCOPE.smaller : SCOPE.taller)} onClick={() => setTall(!high)}>
              <Icon name={high ? 'down' : 'up'} />
            </button>
          )}
          <button type="button" className="button plain" aria-label={text(T.close)} title={text(T.close)} onClick={onClose}>
            <Icon name="close" />
          </button>
        </div>
      </header>
      {side === 'ohms' ? (
        <Resistances run={run} channels={channels} black={black} project={project} items={items} onOff={(end) => setLeads(touch(leads, end, false))}>
          <li className="black">{foot}</li>
        </Resistances>
      ) : side === 'amps' ? (
        <Currents run={run} wires={clamps.flatMap((id) => project.wires.find((w) => w.id === id) ?? [])} project={project} items={items} onOff={(id) => setClamps(clampOn(clamps, id))} />
      ) : side === 'talks' ? (
        <Messages run={run} project={project} items={items} />
      ) : side === 'logic' ? (
        <Analyzer run={run} lanes={lanes} project={project} items={items} scope={scope} set={set} />
      ) : side === 'waves' ? (
        <Frequencies view={view} run={run} channels={channels} black={black} project={project} items={items} loose={loose} onOff={(end) => setLeads(touch(leads, end, false))}>
          <li className="black">{foot}</li>
        </Frequencies>
      ) : (
        <Scope run={run} sight={sight} channels={channels} leads={leads} setLeads={setLeads} project={project} items={items} scope={scope} set={set} apart={apart} setApart={setApart} spreads={spreads} onZoom={step} onTalks={() => setSide('talks')}>
          {foot}
        </Scope>
      )}
    </section>
  );
}

const PACES = [1, 0.1, 0.01, 0.001];

/** Lets the time run slower, or stops it. */
export function TimeSwitch({ run }: { run: Run }) {
  const text = useText();
  return (
    <div className="times">
      <button type="button" className="button plain" aria-label={text(run.paused ? T.timeGo : T.timeStop)} title={text(run.paused ? T.timeGo : T.timeStop)} aria-pressed={run.paused} onClick={() => run.setPaused(!run.paused)}>
        <Icon name={run.paused ? 'play' : 'pause'} />
      </button>
      <div className="switch" role="group" aria-label={text(T.pace)}>
        {PACES.map((pace) => (
          <button key={pace} type="button" aria-pressed={run.pace === pace} title={pace === 1 ? text(T.paceReal) : text(T.paceSlow).replace('{}', String(1 / pace))} onClick={() => run.setPace(pace)}>
            {pace === 1 ? '1×' : `1/${1 / pace}`}
          </button>
        ))}
      </div>
    </div>
  );
}

type Say = ReturnType<typeof useText>;

/** What a part is called in this project. */
export function partName(uid: string, project: Project, items: Items, text: Say): string {
  const placed = project.items.find((i) => i.uid === uid);
  const item = placed && items.get(placed.item);
  return item ? text(nameOf(placed, item)) : uid;
}

export function endName([uid, pin]: End, project: Project, items: Items, text: Say): string {
  const placed = project.items.find((i) => i.uid === uid);
  const item = placed && items.get(placed.item);
  return item ? `${item.kind === 'board' ? '' : `${text(nameOf(placed, item))} `}${pin}`.trim() : pin;
}
