import '../style-motion.css';
import { cellKind, namesOf, type Motion } from '@coff/project';
import { ROLLS } from '@coff/robot';
import { useApp, useText } from '../store.ts';
import { M } from '../texts-motion.ts';
import { Button } from './Button.tsx';
import { useNumber, usePercent } from './numbers.ts';
import type { RobotState } from './RobotView.tsx';

/** A load appears like this: a full bottle of water on the plate. */
const LOAD = { grams: 500, high: 60 } as const;
const CELLS = { left: 100, faster: 60 } as const;
const FASTER = [1, 10, 60, 600] as const;

interface RangeProps {
  label: string;
  /** What the slider says now. */
  says: string;
  min: number;
  max: number;
  step: number;
  value: number;
  onChange: (value: number) => void;
}

function Range({ label, says, onChange, ...rest }: RangeProps) {
  return (
    <label>
      <span>{label}</span>
      <b>{says}</b>
      <input type="range" {...rest} aria-valuetext={says} onChange={(e) => onChange(+e.target.value)} />
    </label>
  );
}

/** What makes a robot more like a real one: a load, batteries that get empty, noise, motors that are not alike. */
export function MotionPanel({ project, items, fit, run, setDrive }: RobotState) {
  const text = useText();
  const lang = useApp((s) => s.lang);
  const number = useNumber();
  const percent = usePercent();
  const motion: Motion = project.drive?.motion ?? {};
  const rolls = ROLLS.has(fit.body);
  const set = (change: { [K in keyof Motion]?: Motion[K] | undefined }, name: string) => {
    const now = Object.fromEntries(Object.entries({ ...motion, ...change }).filter(([, v]) => v !== undefined)) as Motion;
    setDrive({ motion: Object.keys(now).length ? now : undefined }, `motion.${name}`);
  };
  const { load, cells, noise = 0, unlike = 0 } = motion;
  const batteries = project.items.filter((p) => cellKind(p.item));
  const mm = (v: number) => `${number(v / 10)} cm`;
  const far = load?.ahead ?? 0;
  const left = run?.life?.cells?.left;
  const names = left && left.size > 1 ? namesOf(project, items, lang) : undefined;
  if (!rolls && !fit.eyes.length) return null;
  return (
    <>
      <h3>{text(M.title)}</h3>
      <div className="sliders">
        {rolls && (
          <>
            <Range label={text(M.load)} says={load ? `${number(load.grams)} g` : text(M.none)} min={0} max={3000} step={50} value={load?.grams ?? 0} onChange={(grams) => set({ load: grams ? { ...LOAD, ...load, grams } : undefined }, 'load')} />
            {load && (
              <>
                <Range label={text(M.loadHigh)} says={mm(load.high)} min={10} max={300} step={10} value={load.high} onChange={(high) => set({ load: { ...load, high } }, 'high')} />
                <Range label={text(M.loadAhead)} says={far ? `${mm(Math.abs(far))} ${text(far > 0 ? M.ahead : M.behind)}` : text(M.middle)} min={-60} max={60} step={5} value={far} onChange={(ahead) => set({ load: { grams: load.grams, high: load.high, ...(ahead && { ahead }) } }, 'ahead')} />
              </>
            )}
          </>
        )}
        {fit.eyes.length > 0 && <Range label={text(M.noise)} says={noise ? text(M.times).replace('{}', number(noise)) : text(M.noiseOff)} min={0} max={4} step={0.5} value={noise} onChange={(v) => set({ noise: v || undefined }, 'noise')} />}
        {noise > 0 && <p className="quiet">{text(M.noiseNote)}</p>}
        {rolls && fit.wheels.length > 1 && <Range label={text(M.unlike)} says={unlike ? percent(unlike / 100) : text(M.none)} min={0} max={30} step={1} value={unlike} onChange={(v) => set({ unlike: v || undefined }, 'unlike')} />}
        {unlike > 0 && <p className="quiet">{text(M.unlikeNote)}</p>}
        {rolls && (
          <label className="check">
            <input type="checkbox" checked={!!cells} disabled={!batteries.length && !cells} onChange={(e) => set({ cells: e.target.checked ? CELLS : undefined }, 'cells')} />
            {text(M.cells)}
          </label>
        )}
        {rolls && !batteries.length && <p className="quiet">{text(M.noCells)}</p>}
        {cells && (
          <>
            <Range label={text(M.cellsLeft)} says={percent(cells.left / 100)} min={0} max={100} step={5} value={cells.left} onChange={(left) => set({ cells: { ...cells, left } }, 'left')} />
            <label>
              <span>{text(M.cellsFaster)}</span>
              <select value={cells.faster} onChange={(e) => set({ cells: { ...cells, faster: +e.target.value } }, 'faster')}>
                {[...new Set([...FASTER, cells.faster])].sort((a, b) => a - b).map((v) => (
                  <option key={v} value={v}>
                    {v === 1 ? text(M.asReal) : text(M.faster).replace('{}', number(v))}
                  </option>
                ))}
              </select>
            </label>
          </>
        )}
      </div>
      {cells && left && (
        <>
          <ul className="robot-rows">
            {[...left].map(([uid, left]) => (
              <li key={uid}>
                <span style={{ flex: 1 }}>{names?.get(uid) ?? text(M.battery)}</span>
                <meter min={0} max={100} low={20} value={Math.max(0, left)} />
                <b>{`${percent(Math.round(Math.max(0, left)) / 100)}, ${number(run!.life!.cells!.hand(uid)!.volts)} V`}</b>
              </li>
            ))}
          </ul>
          {[...left.values()].some((v) => v <= 0) && <p className="quiet" role="status">{text(M.cellsOut)}</p>}
          <div className="presses">
            <Button label={text(M.refill)} onClick={() => run!.refill()} />
          </div>
        </>
      )}
    </>
  );
}
