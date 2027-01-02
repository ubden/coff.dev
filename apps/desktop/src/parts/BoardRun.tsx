import type { Target } from '@coff/canvas';
import { feedOf, nameOf, type Items, type Project } from '@coff/project';
import { boardsOf, stateOf } from '../boards-alone.ts';
import { runTogether } from '../desk-menu.ts';
import type { Run } from '../run.ts';
import '../style-boards.css';
import { useText } from '../store.ts';
import { B } from '../texts-boards.ts';
import { Button } from './Button.tsx';

interface Props {
  project: Project;
  items: Items;
  run: Run;
}

/** How a board is doing, and what can be done to it while the others go on. */
export function BoardRun({ project, items, run, uid }: Props & { uid: string }) {
  const text = useText();
  const state = stateOf(run, uid);
  const placed = project.items.find((p) => p.uid === uid);
  const pulled = !!run.hand(uid)?.unplugged;
  const plug = placed && (pulled || feedOf(project, items, placed) !== 'none');
  const runs = state === 'on' || state === 'paused' || state === 'over' || state === 'stopped';
  return (
    <span className="board-run">
      <span className={`board-state ${state}`} role="status">
        {text(B.states[state])}
      </span>
      {runs && state !== 'over' && <Button look="plain" icon={state === 'stopped' ? 'play' : 'stop'} label={text(state === 'stopped' ? B.go : B.stop)} onClick={() => run.alone([uid], { stopped: state !== 'stopped', paused: false })} />}
      {(state === 'on' || state === 'paused') && <Button look="plain" icon={state === 'paused' ? 'play' : 'pause'} label={text(state === 'paused' ? B.goOn : B.pause)} onClick={() => (run.paused ? run.setPaused(false) : run.alone([uid], { paused: state !== 'paused' }))} />}
      {runs && state !== 'stopped' && <Button look="plain" icon="turn" label={text(B.again)} onClick={() => run.reset(uid)} />}
      {plug && <Button look="plain" icon="plug" label={text(pulled ? B.plug : B.pull)} aria-pressed={!pulled} onClick={() => run.alone([uid], { unplugged: !pulled })} />}
    </span>
  );
}

/** The same in the card of a board. */
export function BoardAlone({ uid, ...props }: Props & { uid: string }) {
  const text = useText();
  return (
    <section className="boards">
      <h3>{text(B.alone)}</h3>
      <BoardRun {...props} uid={uid} />
    </section>
  );
}

/** All boards of the desk in one list, when there are several. */
export function BoardList({ project, items, run, onPick }: Props & { onPick: (t: Target) => void }) {
  const text = useText();
  const boards = boardsOf(project, items);
  if (boards.length < 2) return null;
  return (
    <section className="boards">
      <header>
        <h3>{text(B.boards)}</h3>
        <Button icon="play" label={text(B.all)} onClick={() => runTogether(run, project, items)} />
      </header>
      <ul>
        {boards.map((uid) => {
          const placed = project.items.find((p) => p.uid === uid)!;
          return (
            <li key={uid}>
              <button type="button" onClick={() => onPick({ type: 'item', uid })}>
                {text(nameOf(placed, items.get(placed.item)!))}
              </button>
              <BoardRun project={project} items={items} run={run} uid={uid} />
            </li>
          );
        })}
      </ul>
      <p className="quiet">{text(B.note)}</p>
    </section>
  );
}
