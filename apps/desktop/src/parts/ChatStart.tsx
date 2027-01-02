import { checkProject, type Items, type Project } from '@coff/project';
import { build, languageOf, runsLinux, runsSketches } from '@coff/sketch';
import type { Role } from '@coff/assistant';
import type { Text } from '@coff/catalog';
import { useMemo } from 'react';
import { moreOf } from '../program.ts';
import { chat, useChat, useMissing } from '../assistant/chat-desk.ts';
import { useSettings } from '../assistant/use.ts';
import { go, useText } from '../store.ts';
import { A, fill } from '../texts-assistant.ts';
import { C } from '../texts-chat.ts';
import { aboutFinding, aboutProgram, both } from '../assistant/asks.ts';
import { Button } from './Button.tsx';
import { Icon, type IconName } from './Icon.tsx';

interface Way {
  icon: IconName;
  role: Role;
  /** What stands on the button, where that is not the question itself. */
  label?: Text;
  asks: Text;
}

/** Questions that fit to what stands on the desk. */
function waysFor(project: Project, items: Items): Way[] {
  if (!project.items.length)
    return [
      { icon: 'wire', role: 'build', asks: C.buildLamp },
      { icon: 'moon', role: 'build', asks: C.buildNight },
      { icon: 'book', role: 'teach', asks: C.teachFirst },
    ];
  const out: Way[] = [];
  const finding = checkProject(project, items).find((f) => f.level !== 'info');
  if (finding) out.push({ icon: finding.level === 'danger' ? 'danger' : 'warn', role: 'find', label: both(C.findingStart, finding.title), asks: aboutFinding(finding) });
  for (const p of project.items) {
    const item = items.get(p.item);
    const problem = p.code?.trim() && item && runsSketches(item) ? build(p.code, item, languageOf(item, p.language), moreOf(project, p)).problem : undefined;
    if (!problem) continue;
    out.push({ icon: 'code', role: 'find', label: C.programStart, asks: aboutProgram(problem) });
    break;
  }
  if (!out.length) out.push({ icon: 'search', role: 'find', asks: C.notAsMeant });
  const board = project.items.some((p) => {
    const item = items.get(p.item);
    return p.code?.trim() && item && runsSketches(item) && !runsLinux(item);
  });
  return [...out, { icon: 'talk', role: 'ask', asks: C.whatDoes }, { icon: 'book', role: 'teach', asks: C.teachThis }, ...(board ? [{ icon: 'load', role: 'load', asks: C.loadThis } as const] : [])];
}

/** An empty chat: what the role is for, and some ways to begin. Nothing here sends anything. */
export function ChatStart({ project, items, onPhoto }: { project: Project; items: Items; onPhoto: () => void }) {
  const text = useText();
  const role = useChat((s) => s.role);
  const missing = useMissing();
  const { service } = useSettings();
  const ways = useMemo(() => waysFor(project, items), [project, items]);
  return (
    <div className="chat-start">
      <p>{text(C.start[role])}</p>
      {missing ? (
        <div className="chat-missing">
          <p className="note caution">
            <Icon name="key" />
            <span>{text(missing === 'key' ? fill(C.noKey, service === 'openai' ? 'OpenAI' : 'Claude') : C.noModel)}</span>
          </p>
          <Button look="main" icon="to" label={text(C.toSettings)} onClick={() => go({ screen: 'assistant' })} />
        </div>
      ) : (
        <>
          <h3>{text(C.tryThis)}</h3>
          <ul>
            {ways.map((w) => (
              <li key={w.asks.en}>
                <button type="button" onClick={() => chat.suggest(text(w.asks), w.role)}>
                  <Icon name={w.icon} />
                  <span>
                    {text(w.label ?? w.asks)}
                    <em>{text(A[w.role])}</em>
                  </span>
                </button>
              </li>
            ))}
            {!project.items.length && (
              <li>
                <button type="button" onClick={onPhoto}>
                  <Icon name="picture" />
                  <span>
                    {text(C.photoFirst)}
                    <em>{text(A.build)}</em>
                  </span>
                </button>
              </li>
            )}
          </ul>
        </>
      )}
      <p className="quiet">{text(C.canErr)}</p>
    </div>
  );
}
