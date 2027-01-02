import type { Text } from '@coff/catalog';
import { writeProject } from '@coff/project';
import { useState } from 'react';
import { follow } from '../assistant/follow-desk.ts';
import { canFollow, chooseFile, chooseNew } from '../assistant/follow.ts';
import { useFollowing } from '../assistant/use.ts';
import { fileName } from '../files.ts';
import { fileAt, whyNot } from '../host/near-desk.ts';
import { app, go, useApp, useText } from '../store.ts';
import { A, fill } from '../texts-assistant.ts';
import { T } from '../texts.ts';
import { Hint } from './AssistantModels.tsx';
import { Button } from './Button.tsx';

/** Ties the desk to a file that an assistant changes too. */
export function FollowBox() {
  const text = useText();
  const now = useFollowing();
  const empty = useApp((s) => !s.history.now.items.length);
  /** The button that was pressed gave way to the other two. */
  const [free, setFree] = useState(false);
  const [problem, setProblem] = useState<Text | null>(null);

  const open = async () => {
    const file = await chooseFile(fileAt);
    if (file && !(await follow.open(file))) setProblem(file.lost?.().length ? whyNot(file) : A.followNot);
  };
  const make = async () => {
    const project = app().history.now;
    const words = writeProject(project);
    const file = await chooseNew(`${fileName(project.name || text(T.untitled))}.coff`, words);
    if (!file) return;
    follow.begin(file, words);
    go({ screen: 'desk' });
  };
  const dare = (what: () => Promise<void>) => {
    setProblem(null);
    void what().catch(() => setProblem(A.followFailed));
  };

  return (
    <section className="assistant-part">
      <h2>{text(A.followTitle)}</h2>
      <p>{text(A.followText)}</p>
      {!canFollow() ? (
        <Hint>{text(A.followCannot)}</Hint>
      ) : now ? (
        <>
          <Hint level="good">{text(fill(A.following, now.name))}</Hint>
          <div className="actions">
            <Button look="main" icon="to" label={text(A.toDesk)} onClick={() => go({ screen: 'desk' })} />
            <Button icon="close" label={text(A.unfollow)} onClick={() => (setFree(true), follow.stop())} />
          </div>
        </>
      ) : (
        <div className="actions">
          <Button icon="open" label={text(A.followOpen)} autoFocus={free} onClick={() => dare(open)} />
          <Button icon="save" label={text(A.followNew)} disabled={empty} onClick={() => dare(make)} />
        </div>
      )}
      {problem && <Hint level="caution">{text(problem)}</Hint>}
      {canFollow() && <p className="quiet">{text(A.followEnds)}</p>}
    </section>
  );
}
