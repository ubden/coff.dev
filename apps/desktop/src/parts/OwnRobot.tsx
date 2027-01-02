import '../style-motion.css';
import type { Text } from '@coff/catalog';
import { namesOf, type OwnJoint, type OwnRobot } from '@coff/project';
import { isWheelMotor, placeSuiting, type Fit } from '@coff/robot';
import { useRef, useState } from 'react';
import { robotIn } from '../own-robot-file.ts';
import { useApp, useText } from '../store.ts';
import { M } from '../texts-motion.ts';
import { R } from '../texts-robot.ts';
import { Button } from './Button.tsx';
import { useNumber } from './numbers.ts';
import type { RobotState } from './RobotView.tsx';

const KIND = { turns: M.jointTurns, spins: M.jointSpins, slides: M.jointSlides } as const;

/** Opens a robot from a file or a folder, and shows what was left out of it. */
export function OwnRobotPanel({ project, fit, setDrive }: RobotState) {
  const text = useText();
  const number = useNumber();
  const file = useRef<HTMLInputElement>(null);
  const folder = useRef<HTMLInputElement>(null);
  const [reading, setReading] = useState(false);
  /** What was said about the last file, and the robot that stood here then. */
  const [said, setSaid] = useState<{ notes: readonly Text[]; of: OwnRobot['meshes'] | undefined }>();
  const own = project.drive?.own;
  // Undo or another project brings another robot, and what was said about the last one would be wrong there.
  const notes = said && said.of === own?.meshes ? said.notes : [];

  const take = async (input: HTMLInputElement) => {
    const files = Array.from(input.files ?? []);
    input.value = '';
    if (!files.length) return;
    setReading(true);
    const { robot, notes } = await robotIn(files);
    setReading(false);
    setSaid({ notes, of: (robot ?? own)?.meshes });
    if (robot) setDrive({ own: robot, seats: undefined, ...(!own && { start: undefined }) });
  };
  const size = own && [own.name, number(own.links.length), number(own.joints.length)].reduce((words, v) => words.replace('{}', () => v), text(M.ownReady));
  return (
    <>
      <h3>{text(M.ownTitle)}</h3>
      <p className="quiet">{size ?? text(M.ownHint)}</p>
      <div className="presses" aria-busy={reading}>
        <Button icon="open" label={text(M.ownZip)} disabled={reading} onClick={() => file.current?.click()} />
        <Button icon="open" label={text(M.ownFolder)} disabled={reading} onClick={() => folder.current?.click()} />
        {own && <Button label={text(M.ownLeave)} onClick={() => (setSaid(undefined), setDrive({ own: undefined, seats: undefined, ...(fit.own && { place: placeSuiting({ ...fit, body: 'wheels' }) }) }))} />}
      </div>
      <input ref={file} type="file" accept=".urdf,.zip,.xml" aria-label={text(M.ownZip)} hidden onChange={(e) => void take(e.target)} />
      <input ref={folder} type="file" webkitdirectory="" aria-label={text(M.ownFolder)} hidden onChange={(e) => void take(e.target)} />
      <div role="status">
        {reading && <p className="quiet">{text(M.ownReading)}</p>}
        {!reading && notes.length > 0 && (
          <ul className="own-notes" aria-label={text(M.ownNotes)}>
            {notes.map((note, i) => (
              <li key={i}>{text(note)}</li>
            ))}
          </ul>
        )}
      </div>
    </>
  );
}

/** Which motor or servo of the circuit moves which joint, and on which link each sensor sits. */
export function JointRows({ project, items, fit, run, setDrive }: RobotState & { fit: Fit }) {
  const text = useText();
  const number = useNumber();
  const { robot: own, moves } = fit.own!;
  const movers = project.items.filter((p) => {
    const item = items.get(p.item);
    return !!item && (item.works?.as === 'servo' || isWheelMotor(item));
  });
  const lang = useApp((s) => s.lang);
  // Two motors of a kind get numbers, so that one can tell which of them is chosen.
  const names = namesOf(project, items, lang);
  const called = (uid: string) => names.get(uid) ?? uid;
  const change = (joints: OwnRobot['joints']) => setDrive({ own: { ...own, joints } });
  /** All of them are written down, so that a new choice for one joint leaves the others as they are. */
  const choose = (joint: number, uid: string) =>
    change(
      own.joints.map(({ by: _, ...j }, i): OwnJoint => {
        const now = i === joint ? uid : moves.find((m) => m.joint === i && m.uid !== uid)?.uid;
        return { ...j, ...(now && { by: now }) };
      }),
    );
  const flip = (joint: number) => change(own.joints.map(({ flipped, ...j }, i): OwnJoint => (i === joint ? { ...j, ...(!flipped && { flipped: true as const }) } : { ...j, ...(flipped && { flipped }) })));
  const sit = (uid: string, link: string) => {
    const { [uid]: _, ...eyes } = own.eyes ?? {};
    setDrive({ own: { ...own, eyes: link === '' ? eyes : { ...eyes, [uid]: +link } } });
  };
  const moving = own.joints.map((j, i) => ({ ...j, i })).filter((j) => j.kind !== 'fixed');
  return (
    <>
      <h3>{text(M.joints)}</h3>
      <ul className="own-joints">
        {moving.map((j) => {
          const move = moves.find((m) => m.joint === j.i);
          const at = run?.life && move?.servo ? run.life.bearing(move.uid) : undefined;
          return (
            <li key={j.i}>
              <span title={j.name}>
                {j.name} <small>{at === undefined ? text(KIND[j.kind as keyof typeof KIND]) : `${number(Math.round(at))}°`}</small>
              </span>
              {j.like ? (
                <small>{text(M.jointFollows).replace('{}', own.joints[j.like.joint]!.name)}</small>
              ) : (
                <>
                  <select aria-label={j.name} value={move?.uid ?? ''} onChange={(e) => choose(j.i, e.target.value)}>
                    <option value="">{text(M.jointFree)}</option>
                    {movers.map((p) => (
                      <option key={p.uid} value={p.uid}>
                        {called(p.uid)}
                      </option>
                    ))}
                  </select>
                  {move && (
                    <button type="button" className={`press ${j.flipped ? 'down' : ''}`} aria-pressed={!!j.flipped} aria-label={`${j.name}: ${text(R.flip)}`} onClick={() => flip(j.i)}>
                      {text(R.flip)}
                    </button>
                  )}
                </>
              )}
            </li>
          );
        })}
      </ul>
      {fit.eyes.length > 0 && (
        <>
          <h3>{text(M.eyesOn)}</h3>
          <ul className="own-joints">
            {fit.eyes.map((eye) => (
              <li key={eye.uid}>
                <span>{called(eye.uid)}</span>
                <select aria-label={called(eye.uid)} value={own.eyes?.[eye.uid] ?? eye.link ?? ''} onChange={(e) => sit(eye.uid, e.target.value)}>
                  <option value="">{text(M.eyeFront)}</option>
                  {own.links.map((l, i) => (
                    <option key={i} value={i}>
                      {l.name}
                    </option>
                  ))}
                </select>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}
