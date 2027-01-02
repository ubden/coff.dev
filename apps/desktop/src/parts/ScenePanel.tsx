import { senseOf, type Text } from '@coff/catalog';
import { WEATHERS, type Scene } from '@coff/project';
import { siteOf, SITES, workersOf, type Job, type Setting, type Skill, type Worker } from '@coff/robot';
import type { KeyboardEvent } from 'react';
import { namesOf } from '../names.ts';
import { hiredOf } from '../scene-jobs.ts';
import { useText } from '../store.ts';
import { S, SKILLS } from '../texts-scene.ts';
import { useFresh } from '../use-link-life.ts';
import { Button } from './Button.tsx';
import { useNumber } from './numbers.ts';
import { clockOf, SceneFacts } from './SceneFacts.tsx';
import { give, type SceneState } from './SceneView.tsx';

type Weather = NonNullable<Scene['weather']>;

/** Seconds that a day can take. */
const DAYS: readonly (readonly [number, Text])[] = [
  [60, S.minute],
  [300, S.fiveMinutes],
  [3600, S.hour],
  [86_400, S.whole],
];
/** Millimetres of one step with an arrow key. */
const STRIDE = 12;
const ARROWS: Readonly<Record<string, readonly [number, number]>> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] };
/** Parts that can be mounted the other way round. */
const TURNS: ReadonlySet<Skill> = new Set<Skill>(['servo', 'motor', 'fan']);

const wordOf = (skill: Skill): Text => (skill in SKILLS ? SKILLS[skill as keyof typeof SKILLS] : senseOf({ id: skill as Parameters<typeof senseOf>[0]['id'] }).title);

interface Props extends SceneState {
  onPick: (uid: string) => void;
  onLeave: () => void;
}

/** Everything about an everyday place, next to the scene. */
export function ScenePanel(props: Props) {
  const { project, items, run, life, setScene, onLeave, real } = props;
  const text = useText();
  useFresh(!!real);
  const scene = project.scene!;
  const site = siteOf(scene.place);
  const { model } = life;
  const workers = workersOf(project, items);
  // Three lamps of one kind have a number each, the same as beside the program.
  const names = namesOf(project, items, text);
  const busy = site.jobs.filter((j) => life.crew.has(j.id));
  const free = site.jobs.filter((j) => !life.crew.has(j.id));
  const set = (id: string, v: number) => setScene({ set: { ...scene.set, [id]: v } }, `scene.${id}`);
  // The clock and the clouds of a running place may stand elsewhere than at its start, so it is told itself too.
  const setHour = (v: number) => (set('hour', v), run?.inScene(({ model }) => void (model.sky.hour = v)));
  const setWeather = (to: Weather) => (setScene({ weather: to }), run?.inScene(({ model }) => void (model.sky.weather = to)));
  const clock = site.settings.find((s) => s.id === 'hour');
  const walkers = site.figures.some((f) => f.kind !== 'fish');
  const walk = (id: string) => (e: KeyboardEvent) => {
    const way = ARROWS[e.key];
    if (!way || !run) return;
    e.preventDefault();
    e.stopPropagation();
    if (model.figure(id).away) return;
    run.inScene(({ model }) => {
      const f = model.figure(id);
      model.put(id, f.x + way[0] * STRIDE, f.y + way[1] * STRIDE);
    });
  };
  return (
    <div className="robot-panel scene-panel">
      <header className="card-head">
        <h2>{text(S.scene)}</h2>
      </header>
      <select aria-label={text(S.place)} value={site.id} onChange={(e) => setScene({ place: e.target.value, jobs: undefined, set: undefined })}>
        {SITES.map((s) => (
          <option key={s.id} value={s.id}>
            {text(s.title)}
          </option>
        ))}
      </select>
      {site.id !== scene.place && <p role="status">{text(S.unknown).replace('{}', scene.place)}</p>}
      <p className="quiet">{text(site.tip)}</p>
      {real && <p className="quiet">{text(S.real)}</p>}
      {run?.scene ? <SceneFacts life={run.scene} /> : <p className="quiet">{[S.first, ...(walkers ? [S.firstHand] : [])].map(text).join(' ')}</p>}
      {run?.scene && (
        <div className="presses" role="group" aria-label={text(S.happen)}>
          {site.acts.map(({ id, name }) => (
            <Button key={id} label={text(name)} onClick={() => run.inScene((s) => s.model.act(id))} />
          ))}
          <Button icon="undo" label={text(S.again)} onClick={() => run.inScene((s) => s.reset())} />
        </div>
      )}

      <h3>{text(S.jobs)}</h3>
      <p className="quiet">{text(busy.length ? S.jobsHint : S.noJobs)}</p>
      <ul className="scene-jobs">
        {busy.map((job) => (
          <JobRow key={job.id} {...{ props, job, workers, names }} />
        ))}
      </ul>
      {free.length > 0 && (
        <details className="scene-free">
          <summary>{text(S.open).replace('{}', String(free.length))}</summary>
          <ul className="scene-jobs">
            {free.map((job) => (
              <JobRow key={job.id} {...{ props, job, workers, names }} />
            ))}
          </ul>
        </details>
      )}

      <h3>{text(S.sky)}</h3>
      {clock && <Slide of={clock} value={run?.scene ? model.sky.hour : (scene.set?.hour ?? clock.start)} says={clockOf(model.sky)} set={setHour} />}
      <div className="scene-pair">
        <label>
          <span>{text(S.day)}</span>
          <select value={DAYS.some(([s]) => s === scene.day) ? scene.day : (scene.day ?? '')} onChange={(e) => setScene({ day: e.target.value ? Number(e.target.value) : undefined })}>
            <option value="">{text(S.still)}</option>
            {DAYS.map(([seconds, name]) => (
              <option key={seconds} value={seconds}>
                {text(name)}
              </option>
            ))}
            {scene.day !== undefined && !DAYS.some(([s]) => s === scene.day) && <option value={scene.day}>{`${scene.day} s`}</option>}
          </select>
        </label>
        <label>
          <span>{text(S.weather)}</span>
          <select value={run?.scene ? model.sky.weather : (scene.weather ?? 'clear')} onChange={(e) => setWeather(e.target.value as Weather)}>
            {WEATHERS.map((w) => (
              <option key={w} value={w}>
                {text(S[w])}
              </option>
            ))}
          </select>
        </label>
      </div>
      {site.settings.filter((s) => s !== clock).map((s) => (
        <Slide key={s.id} of={s} value={model.setting(s.id)} set={(v) => set(s.id, v)} />
      ))}

      {model.lively && (
        <label className="check">
          <input type="checkbox" checked={!!scene.alone} onChange={(e) => setScene({ alone: e.target.checked || undefined })} />
          {text(S.alone)}
        </label>
      )}
      {run?.scene && walkers && (
        <>
          <h3>{text(S.around)}</h3>
          <p className="quiet">{text(S.walk)}</p>
          <div className="presses">
            {model.figures
              .filter((f) => f.kind !== 'fish')
              .map((f) => (
                <button key={f.id} type="button" className="press walks" aria-label={text(S.walkOne).replace('{}', text(f.name))} aria-disabled={f.away} onKeyDown={walk(f.id)}>
                  <i className="dot" style={{ background: f.color }} />
                  {text(f.name)}
                  {f.away && <em>{text(S.away)}</em>}
                </button>
              ))}
          </div>
        </>
      )}
      <div className="presses foot">
        <Button label={text(S.leave)} onClick={onLeave} />
      </div>
    </div>
  );
}

function Slide({ of: { name, unit, min, max, step }, value, says, set }: { of: Setting; value: number; says?: string; set: (v: number) => void }) {
  const text = useText();
  const number = useNumber();
  return (
    <label className="turn">
      <span>
        {text(name)}
        <b>{says ?? `${number(value)} ${unit}`}</b>
      </span>
      <input type="range" min={min} max={max} step={step} value={value} {...(says && { 'aria-valuetext': says })} onChange={(e) => set(e.target.valueAsNumber)} />
    </label>
  );
}

const keyOf = (w: { uid: string; no?: number }): string => `${w.uid} ${w.no ?? 0}`;

/** One thing of the place, and the part that does it. */
function JobRow({ props, job, workers, names }: { props: Props; job: Job; workers: readonly Worker[]; names: ReadonlyMap<string, string> }) {
  const { project, life, setScene, diorama, onPick, run } = props;
  const text = useText();
  const now = life.crew.get(job.id);
  const able = workers.filter((w, i) => job.takes.includes(w.skill) && workers.findIndex((o) => keyOf(o) === keyOf(w) && job.takes.includes(o.skill)) === i);
  const point = (on: boolean) => () => diorama.current?.point(on ? job.id : null);
  // The number of a lamp or a relay on a module comes first: the field is narrow and cuts the end of a long name.
  const nameOfWorker = (w: Worker): string => `${workers.some((o) => o.uid === w.uid && o.skill === w.skill && keyOf(o) !== keyOf(w)) ? `${(w.no ?? 0) + 1}. ` : ''}${names.get(w.uid)}`;
  const reading = now && run?.noticed(now.uid)?.sense;
  return (
    <li onPointerEnter={point(true)} onPointerLeave={point(false)} onFocus={point(true)} onBlur={point(false)}>
      <label>
        <span>
          {text(job.name)}
          {reading && <Felt sense={reading} skill={now.skill} />}
        </span>
        {able.length > 0 ? (
          <select value={now ? keyOf(now) : ''} onChange={(e) => give(props, job.id, able.find((w) => keyOf(w) === e.target.value) ?? null)}>
            <option value="">{text(S.nobody)}</option>
            {able.map((w) => (
              <option key={keyOf(w)} value={keyOf(w)}>
                {nameOfWorker(w)}
              </option>
            ))}
          </select>
        ) : (
          <em>{text(S.wants).replace('{}', job.takes.map((s) => text(wordOf(s))).join(', '))}</em>
        )}
      </label>
      {now && (
        <div className="presses">
          <Button look="plain" icon="search" label={`${text(S.show)}: ${nameOfWorker(now)}`} onClick={() => onPick(now.uid)} />
          {TURNS.has(now.skill) && (
            <button type="button" className={`press ${now.flipped ? 'down' : ''}`} aria-pressed={!!now.flipped} title={text(S.flipHint)} onClick={() => setScene({ jobs: { ...project.scene?.jobs, [job.id]: hiredOf(now, now.flipped ? undefined : true) } })}>
              {text(S.flip)}
            </button>
          )}
        </div>
      )}
    </li>
  );
}

/** What the sensor of this job feels right now. */
function Felt({ sense, skill }: { sense: Partial<Record<string, number>>; skill: Skill }) {
  const number = useNumber();
  const id = (sense[skill] !== undefined ? skill : Object.keys(sense)[0]) as Parameters<typeof senseOf>[0]['id'] | undefined;
  const value = id && sense[id];
  if (id === undefined || value === undefined) return null;
  const { unit, flips } = senseOf({ id });
  if (flips) return <b className={value ? 'feels' : ''}>{value ? '1' : '0'}</b>;
  return <b>{`${number(Math.round(value * 10) / 10)} ${unit}`}</b>;
}
