import { fitRobot } from '@coff/robot';
import { useMemo, useState } from 'react';
import { addCommand, CLONE, CONNECTED, shellHere, SHELLS, type Program, type Shell } from '../assistant/connect.ts';
import { measuredOf } from '../assistant/measured.ts';
import { READY, readWorld, readyText, type Ready } from '../assistant/ready.ts';
import { useFollowing } from '../assistant/use.ts';
import { app, edit, go, routeHash, say, undoStep, useApp, useProjectReady, useText } from '../store.ts';
import { A, fill } from '../texts-assistant.ts';
import { host } from '../host/host.ts';
import { T } from '../texts.ts';
import { Command, Hint, Outside } from './AssistantModels.tsx';
import { Button, CopyButton } from './Button.tsx';
import { FollowBox } from './FollowBox.tsx';
import { changed } from './RobotView.tsx';

/** Claude Code or Codex, which connect to our server with the subscription of the person. */
export function ProgramWay() {
  const text = useText();
  const [program, setProgram] = useState<Program>('claude');
  const [shell, setShell] = useState<Shell>(() => shellHere());
  const { name, site } = CONNECTED.find((p) => p.id === program)!;
  return (
    <>
      <p>{text(A.connectText)}</p>
      <div className="assistant-picks">
        <div className="switch" role="group" aria-label={text(A.program)}>
          {CONNECTED.map((p) => (
            <button key={p.id} type="button" aria-pressed={program === p.id} onClick={() => setProgram(p.id)}>
              {p.name}
            </button>
          ))}
        </div>
        <div className="switch" role="group" aria-label={text(A.system)}>
          {SHELLS.map((s) => (
            <button key={s.id} type="button" aria-pressed={shell === s.id} onClick={() => setShell(s.id)}>
              {s.name}
            </button>
          ))}
        </div>
      </div>
      <section className="assistant-part">
        <h2>{text(A.needs)}</h2>
        <ul className="assistant-needs">
          <li>
            <Outside to={site} label={text(fill(A.needsProgram, name))} />
          </li>
          <li>
            <Outside to="https://nodejs.org" label={text(A.needsNode)} />
          </li>
          <li>
            <Outside to="https://git-scm.com/downloads" label={text(A.needsGit)} />
          </li>
        </ul>
        <p className="quiet">{text(A.needsCopy)}</p>
      </section>
      <ol className="assistant-steps">
        <li>
          <p>{text(A.stepFolder)}</p>
          {shell === 'powershell' && <p className="quiet">{text(A.stepFolderWindows)}</p>}
          <p className="quiet">{text(A.stepInside)}</p>
        </li>
        <li>
          <p>{text(A.stepClone)}</p>
          <Command words={CLONE} />
        </li>
        <li>
          <p>{text(fill(A.stepAdd, name))}</p>
          <Command words={addCommand(program, shell)} />
        </li>
        <li>
          <p>{text(fill(A.stepStart, name))}</p>
          <Command words={program} />
        </li>
      </ol>
      {!host && <FollowBox />}
      <ReadyTexts />
    </>
  );
}

function ReadyTexts() {
  const text = useText();
  const lang = useApp((s) => s.lang);
  const project = useApp((s) => s.history.now);
  const items = useApp((s) => s.items);
  const ready = useProjectReady();
  const file = useFollowing()?.name;
  // There is no fault to find on an empty desk.
  const empty = !project.items.length;
  const [what, setWhat] = useState<Ready>(empty ? 'build' : 'find');
  const robot = useMemo(() => ready && !!fitRobot(project, items), [ready, project, items]);
  const measured = useMemo(() => measuredOf(project, items, lang), [project, items, lang]);
  const words = useMemo(() => (ready ? readyText(what, { project, items, lang, measured, file }) : ''), [ready, what, project, items, lang, measured, file]);
  const missing = what === 'world' && !robot ? A.noRobot : what === 'find' && empty ? A.noCircuit : undefined;
  return (
    <section className="assistant-part">
      <h2>{text(A.readyTitle)}</h2>
      <p>{text(A.readyText)}</p>
      <div className="chips" role="group" aria-label={text(A.readyTitle)}>
        {READY.map((r) => (
          <button key={r} type="button" className="chip" aria-pressed={what === r} onClick={() => setWhat(r)}>
            {text(A[r])}
          </button>
        ))}
      </div>
      {missing ? (
        <>
          <Hint>{text(missing)}</Hint>
          <a href={routeHash({ screen: 'lessons' })}>{text(A.toRobots)}</a>
        </>
      ) : (
        <>
          <textarea className="assistant-words" readOnly aria-label={text(A.copied)} value={words} />
          <div className="actions">
            <CopyButton label={text(A.copyText)} words={() => words} />
          </div>
          {what !== 'world' && !empty && <p className="quiet">{text(measured ? A.readyRan : A.readyRest)}</p>}
          {what === 'world' && <WorldBack />}
        </>
      )}
    </section>
  );
}

/** Takes the floor that an assistant made. */
function WorldBack() {
  const text = useText();
  const [answer, setAnswer] = useState('');
  const [wrong, setWrong] = useState(false);
  const put = () => {
    const things = readWorld(answer);
    setWrong(!things);
    if (!things) return;
    const project = app().history.now;
    edit({ ...project, drive: changed(project.drive, { things }) });
    setAnswer('');
    go({ screen: 'desk' });
    // A change of page clears the last notice.
    setTimeout(say, 50, A.worldDone, { label: T.undo, run: () => (undoStep(), say(null)) });
  };
  return (
    <div className="assistant-form">
      <label>
        <span>{text(A.worldBack)}</span>
        <textarea rows={4} spellCheck={false} value={answer} aria-invalid={wrong} onChange={(e) => (setAnswer(e.target.value), setWrong(false))} />
      </label>
      <Button look="main" icon="to" label={text(A.worldPut)} disabled={!answer.trim()} onClick={put} />
      {wrong && <Hint level="caution">{text(A.worldWrong)}</Hint>}
    </div>
  );
}
