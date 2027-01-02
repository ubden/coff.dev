import '../style-scene.css';
import type { Target } from '@coff/canvas';
import type { Items, Project } from '@coff/project';
import { SceneLife, siteOf, workersOf, type Job, type Worker } from '@coff/robot';
import type { Diorama } from '@coff/world3d';
import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import type { Player } from '../driver.ts';
import { holdWith } from '../grasp.ts';
import { useSaving } from '../saving.ts';
import { jobsWith, type SceneChange } from '../scene-jobs.ts';
import { useApp, useText } from '../store.ts';
import { S } from '../texts-scene.ts';
import { T } from '../texts.ts';
import { useFresh } from '../use-link-life.ts';
import { Button } from './Button.tsx';
import { SceneFacts } from './SceneFacts.tsx';
import { SceneTools } from './SceneTools.tsx';

export interface SceneState {
  project: Project;
  items: Items;
  run: Player | null;
  /** The pins of a real board bring the place to life. */
  real?: boolean;
  /** The place as it is now. Without power it only stands there. */
  life: SceneLife;
  /** Changes what the project knows about its place. Changes with the same name are undone together. */
  setScene: (change: SceneChange, name?: string) => void;
  /** What draws it. */
  diorama: RefObject<Diorama | null>;
}

/** The place around a circuit, or nothing when it has none. */
export function useScene(project: Project, items: Items, run: Player | null, setScene: SceneState['setScene'], on = true): SceneState | undefined {
  const diorama = useRef<Diorama | null>(null);
  const waiting = useMemo(() => (on && project.scene ? new SceneLife(project, items) : undefined), [on, project.scene, project.items, project.wires, items]);
  const life = run?.scene ?? waiting;
  return on && project.scene && life ? { project, items, run, life, setScene, diorama } : undefined;
}

export function SceneView(props: SceneState & { picked: Target | null; onPick: (target: Target | null) => void; onHold: ReturnType<typeof holdWith>; /** Shows its numbers, and what can happen, in the scene. */ facts?: boolean }) {
  const { project, items, run, life } = props;
  const text = useText();
  useFresh(!!props.real);
  const look = useApp((s) => s.look);
  const host = useRef<HTMLDivElement>(null);
  const [scene, setSceneOf] = useState<Diorama | null>(null);
  const [failed, setFailed] = useState(false);
  const [spots, setSpots] = useState(false);
  /** A part is pulled around, over this spot or over none. */
  const [over, setOver] = useState<Job | 'none' | null>(null);
  const latest = useRef(props);
  latest.current = props;

  useEffect(() => {
    let gone = false;
    let made: Diorama | null = null;
    import('@coff/world3d')
      .then(({ Diorama }) => {
        if (gone) return;
        made = new Diorama(host.current!, {
          pick: (uid) => latest.current.onPick(uid === null ? null : { type: 'item', uid }),
          move: (figure, [x, y]) => latest.current.run?.inScene((s) => s.model.put(figure, x, y)),
          hold: (...what) => latest.current.onHold(...what),
          over: (job) => setOver(job === null ? 'none' : (siteOf(latest.current.project.scene!.place).jobs.find((j) => j.id === job) ?? 'none')),
          give(job, w) {
            setOver(null);
            if (job !== null) give(latest.current, job, w);
          },
        });
        latest.current.diorama.current = made;
        setSceneOf(made);
      })
      .catch(() => !gone && setFailed(true));
    return () => {
      gone = true;
      made?.destroy();
      latest.current.diorama.current = null;
    };
  }, []);

  useEffect(() => scene?.setLook(look), [scene, look]);
  useEffect(() => {
    if (!scene) return;
    scene.setSkills(workersOf(project, items));
    scene.show(project, items);
    scene.setLife(life, run?.source ?? null);
  }, [scene, project, items, life, run]);
  useEffect(() => scene?.setJobs(spots), [scene, spots]);
  useSaving(scene, !!run);

  const { news } = life.model;
  return (
    <>
      <div className="drawing" ref={host}>
        {!scene && <p className="empty">{text(failed ? T.noGraphics : T.loading)}</p>}
      </div>
      {scene && <SceneTools scene={scene} name={project.name} />}
      <p className="ribbon scene-news" role="status" hidden={!over && !news}>
        {over ? (over === 'none' ? text(S.dropNowhere) : text(S.dropHere).replace('{}', text(over.name))) : news && text(news)}
      </p>
      {props.facts && run?.scene && <SceneFacts life={run.scene} />}
      <div className="sights">
        {props.facts && run?.scene ? (
          run.scene.model.site.acts.map(({ id, name }) => <Button key={id} label={text(name)} onClick={() => run.inScene((s) => s.model.act(id))} />)
        ) : (
          <label className="cables">
            <input type="checkbox" checked={spots} onChange={(e) => setSpots(e.target.checked)} />
            {text(S.spots)}
          </label>
        )}
      </div>
    </>
  );
}

/** Gives a job to a part. */
export const give = ({ project, life, setScene }: Pick<SceneState, 'project' | 'life' | 'setScene'>, job: string, w: Worker | null): void => setScene({ jobs: jobsWith(project.scene?.jobs, life.crew, job, w) });
