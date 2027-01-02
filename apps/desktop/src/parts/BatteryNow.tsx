import '../style-battery.css';
import { batteriesIn, giveUps, lasts, nameOf, type Items, type Project } from '@coff/project';
import { useMemo } from 'react';
import type { Run } from '../run.ts';
import { useApp, useText } from '../store.ts';
import { CELLS, FASTER, spanWords } from '../texts-battery.ts';
import { Button } from './Button.tsx';
import { Icon } from './Icon.tsx';
import { useNumber } from './numbers.ts';

/** From here on a battery gets old before it gets empty. */
const SHELF = 10 * 365.25 * 86_400;

/** What is said about a battery of a circuit that runs. Undefined for other parts, and for the batteries of a robot that has its own clock for them. */
function useBattery(run: Run, uid: string) {
  const text = useText();
  const lang = useApp((s) => s.lang);
  const number = useNumber();
  const battery = run.batteries.all.find((b) => b.uid === uid);
  if (!battery || run.life?.cells) return undefined;
  const round = (n: number) => number(Number(n.toPrecision(n < 1 ? 2 : 3)));
  const used = run.batteries.used(uid);
  const { amps, seconds } = run.drawnFrom(uid);
  const boards = giveUps(run.project, run.items, uid, run.solved).filter((g) => run.hasPower(g.uid));
  const left = lasts(battery.kind, used, amps, boards);
  const partly = boards.some((g) => run.takes(g.uid)?.known !== 'board');
  const current = `${round(amps * 1000)} mA`;
  const called = (board: string) => {
    const placed = run.project.items.find((i) => i.uid === board)!;
    return text(nameOf(placed, run.items.get(placed.item)!));
  };
  const words =
    used >= 1 ? text(CELLS.empty)
    : amps < 5e-7 ? text(CELLS.nothing)
    : left.seconds > SHELF ? text(CELLS.aged)
    : text(run.batteries.age ? CELLS.lastsMore : CELLS.lasts).replace('{}', spanWords(left.seconds, lang));
  const why = amps < 5e-7 || used >= 1 ? '' : [seconds === undefined || seconds < 1 ? text(CELLS.now).replace('{}', current) : text(CELLS.mean).replace('{0}', current).replace('{1}', spanWords(seconds, lang)), ...(left.stops ? [text(CELLS.gives).replace('{0}', called(left.stops.uid)).replace('{1}', `${round(left.stops.volts)} V`)] : [])].join(' ');
  const { drained } = run;
  const over = drained?.uid === uid ? (drained.board === undefined ? text(CELLS.isOver).replace('{}', spanWords(drained.age, lang)) : text(CELLS.boardOff).replace('{0}', called(drained.board)).replace('{1}', spanWords(drained.age, lang)).replace('{2}', `${round(drained.volts)} V`)) : undefined;
  return {
    words,
    why,
    over,
    more: why && partly ? text(CELLS.more) : '',
    left: Math.max(0, 1 - used),
    // A new battery stands in the circuit with the volts on its label until somebody lets time pass.
    volts: run.batteries.age ? ` · ${round(run.batteries.gives(uid)!.volts)} V` : '',
  };
}

/** How long a battery lasts, and a faster clock for it. */
export function BatteryNow({ run, uid }: { run: Run; uid: string }) {
  const text = useText();
  const lang = useApp((s) => s.lang);
  const said = useBattery(run, uid);
  if (!said) return null;
  const { faster, age } = run.batteries;
  const at = Math.max(0, FASTER.findIndex((f) => f === faster));
  const speed = at ? text(CELLS.each).replace('{}', spanWords(FASTER[at]!, lang)) : text(CELLS.off);
  const percent = Math.round(said.left * 100);
  return (
    <div className="battery-now">
      <p className="battery-says">
        <Icon name="battery" />
        <span>
          <b>{said.words}</b>
          {said.why && <small>{said.why}</small>}
        </span>
      </p>
      {said.more && <p className="quiet">{said.more}</p>}
      {said.over && (
        <p className="note caution" role="status">
          <Icon name="warn" />
          <span>{said.over}</span>
        </p>
      )}
      <label className="battery-level">
        <span>{text(CELLS.left)}</span>
        <output>{`${lang === 'tr' ? `%${percent}` : `${percent}%`}${said.volts}`}</output>
        <meter min={0} max={1} low={0.2} optimum={1} value={said.left} aria-hidden="true" />
      </label>
      <label className="battery-level">
        <span>{text(CELLS.faster)}</span>
        <output>{speed}</output>
        {/* The label belongs to the first of the two, and that is the output. */}
        <input type="range" aria-label={text(CELLS.faster)} min={0} max={FASTER.length - 1} step={1} value={at} aria-valuetext={speed} onChange={(e) => run.drain(FASTER[e.target.valueAsNumber]!)} />
      </label>
      {age > 0 && (
        <p className="battery-age">
          <span>{`${text(CELLS.age)}: ${spanWords(age, lang)}`}</span>
          <Button icon="battery" label={text(CELLS.fresh)} onClick={() => run.freshCells()} />
        </p>
      )}
    </div>
  );
}

/** The batteries of a circuit, each with one sentence. */
export function BatteryLines({ project, items, run }: { project: Project; items: Items; run: Run | undefined }) {
  const text = useText();
  const all = useMemo(() => batteriesIn(project, items), [project, items]);
  if (!all.length || run?.life?.cells) return null;
  return (
    <>
      <h3>{text(CELLS.title)}</h3>
      {run ? (
        all.map(({ uid }) => <BatteryLine key={uid} run={run} uid={uid} named={all.length > 1} />)
      ) : (
        <p className="quiet">{text(CELLS.switchOn)}</p>
      )}
    </>
  );
}
function BatteryLine({ run, uid, named }: { run: Run; uid: string; named: boolean }) {
  const text = useText();
  const said = useBattery(run, uid);
  const placed = run.project.items.find((i) => i.uid === uid);
  return said && placed ? (
    <p className="battery-line">
      {named && <strong>{text(nameOf(placed, run.items.get(placed.item)!))}</strong>} {said.over ?? said.words}
    </p>
  ) : null;
}
