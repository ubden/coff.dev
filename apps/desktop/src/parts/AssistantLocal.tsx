import { useState, type FormEvent } from 'react';
import { ALLOW_LM_STUDIO, allowOllama, systemHere } from '../assistant/connect.ts';
import { keys } from '../assistant/keys.ts';
import { cleanAddress, inCloud, isHere, PROGRAMS, settings } from '../assistant/settings.ts';
import { useKeys, useSettings } from '../assistant/use.ts';
import { installed } from '../shell.ts';
import { useText } from '../store.ts';
import { A, fill } from '../texts-assistant.ts';
import { KeyField } from './AssistantKey.tsx';
import { Command, Hint, ModelChoice, NowAsk, Outside, Trouble, useModels } from './AssistantModels.tsx';

const [OLLAMA, LM_STUDIO] = PROGRAMS;
const SITE = { Ollama: 'https://ollama.com/download', 'LM Studio': 'https://lmstudio.ai' } as const;
/** Models that can use tools. */
const LIBRARY = 'https://ollama.com/search?c=tools';
const portOf = (address: string): string => new URL(address).port;

/** A model on this computer, or at any address that speaks the same protocol. */
export function LocalWay() {
  const text = useText();
  const { service: chosen, address, model } = useSettings();
  const service = chosen === 'other' ? 'other' : 'local';
  // Both programs share one address, and their port tells them apart when the page opens. Afterwards only the buttons change it, not what is typed.
  const [picked, setPicked] = useState(portOf(address.local) === portOf(LM_STUDIO.address) ? LM_STUDIO : OLLAMA);
  const program = service === 'other' ? undefined : picked;
  const now = address[service];
  const pick = (p: (typeof PROGRAMS)[number]) => {
    if (program === p) return;
    // Back from another address the one that was typed here is still right.
    settings.change({ service: 'local', address: picked === p ? address : { ...address, local: p.address } });
    setPicked(p);
  };
  return (
    <>
      <div className="switch" role="group" aria-label={text(A.runs)}>
        {PROGRAMS.map((p) => (
          <button key={p.name} type="button" aria-pressed={program === p} onClick={() => pick(p)}>
            {p.name}
          </button>
        ))}
        <button type="button" aria-pressed={!program} onClick={() => settings.change({ service: 'other' })}>
          {text(A.another)}
        </button>
      </div>
      <Place key={program?.name ?? 'other'} service={service} name={program?.name} />
      {now && (
        <section className="assistant-part">
          <h2>{text(A.leaves)}</h2>
          <p>{text(service === 'other' || !isHere(now) ? fill(A.leavesThere, new URL(now).host) : inCloud(model[service]) ? A.leavesCloud : A.leavesHere)}</p>
        </section>
      )}
    </>
  );
}

function Place({ service, name }: { service: 'local' | 'other'; name: (typeof PROGRAMS)[number]['name'] | undefined }) {
  const text = useText();
  const { address: all, model } = useSettings();
  const address = all[service];
  const mark = useKeys()[service];
  const [typed, setTyped] = useState(address);
  const [wrong, setWrong] = useState(false);
  const { step: last, list, trouble, ask } = useModels(service);
  // What came out belongs to the address that was asked, not to the one that is being typed.
  const step = last === 'asking' || typed === address ? last : 'idle';

  /** Takes the address that was typed. Undefined: it is none. */
  const place = async (): Promise<string | undefined> => {
    const clean = cleanAddress(typed);
    setWrong(!clean);
    if (!clean) return undefined;
    setTyped(clean);
    // A key was given for one place. It does not go to another one.
    if (mark && address && new URL(clean).origin !== new URL(address).origin) await keys.remove(service);
    if (clean !== address) settings.set('address', service, clean);
    return clean;
  };
  const look = async (e: FormEvent) => {
    e.preventDefault();
    const clean = await place();
    if (clean) await ask(clean, await keys.get(service));
  };
  const tryKey = async (key: string) => {
    const clean = await place();
    return clean ? ask(clean, key) : undefined;
  };

  const begins = name && !model[service] && !list.length;
  // A browser asks its person before a page from the internet reaches into the network at home.
  const shy = !installed() && !isHere(location.origin);
  return (
    <ol className="assistant-steps">
      {begins && (
        <li>
          <h2>{text(name === 'Ollama' ? A.getOllamaTitle : A.getLmStudioTitle)}</h2>
          <p>{text(name === 'Ollama' ? A.getOllama : A.getLmStudio)}</p>
          <div className="assistant-links">
            <Outside to={SITE[name]} label={text(fill(A.site, name))} />
            {name === 'Ollama' && <Outside to={LIBRARY} label={text(A.libraryOllama)} />}
          </div>
        </li>
      )}
      <li>
        <h2>{text(A.where)}</h2>
        <form className="assistant-form row" onSubmit={(e) => void look(e)}>
          <label>
            <span>{text(A.address)}</span>
            <input type="text" inputMode="url" autoComplete="off" spellCheck={false} value={typed} placeholder="http://localhost:8080/v1" aria-invalid={wrong} onChange={(e) => (setTyped(e.target.value), setWrong(false))} />
          </label>
          <button type="submit" className="button main" disabled={step === 'asking' || !typed.trim()}>
            <span>{text(step === 'asking' ? A.looking : A.lookFor)}</span>
          </button>
        </form>
        {name && step === 'idle' && !model[service] && <p className="quiet">{text(A.addressUsual)}</p>}
        {service === 'other' && <KeyField maybe service="other" step={step} onTry={tryKey} />}
        {wrong && <Hint level="caution">{text(A.addressWrong)}</Hint>}
        <div role="status">{step === 'here' && list.length > 0 && <Hint level="good">{text(name ? fill(A.found, name) : A.foundThere)}</Hint>}</div>
        {step === 'here' && !list.length && <Empty name={name} />}
        {step === 'network' && (
          <>
            <Hint level="caution">{text(fill(A.missing, address))}</Hint>
            <p>{text(name === 'Ollama' ? A.missingOllama : name ? A.missingLmStudio : A.missingThere)}</p>
            {shy && <p>{text(A.missingAsk)}</p>}
            {name && !begins && <Outside to={SITE[name]} label={text(fill(A.site, name))} />}
          </>
        )}
        {step === 'cors' && <Refused name={name} />}
        {trouble && step === trouble.kind && step !== 'network' && step !== 'cors' && <Trouble trouble={trouble} />}
      </li>
      {(list.length > 0 || (step === 'idle' && model[service])) && (
        <>
          <li>
            <h2>{text(A.chooseModel)}</h2>
            <ModelChoice service={service} list={list} note={A.smallNote} />
            <p className="quiet">{text(A.small)}</p>
            {name && <p className="quiet">{text(name === 'Ollama' ? A.memoryOllama : A.memoryLmStudio)}</p>}
          </li>
          <NowAsk />
        </>
      )}
    </ol>
  );
}

function Empty({ name }: { name: string | undefined }) {
  const text = useText();
  if (name !== 'Ollama') return <Hint level="caution">{text(name ? A.noneLmStudio : A.noneThere)}</Hint>;
  return (
    <>
      <Hint level="caution">{text(A.noneOllama)}</Hint>
      <Command words="ollama pull <model>" />
      <Outside to={LIBRARY} label={text(A.libraryOllama)} />
    </>
  );
}

/** The program is there, but does not answer to this page. */
function Refused({ name }: { name: string | undefined }) {
  const text = useText();
  const system = systemHere();
  return (
    <>
      <Hint level="caution">{text(name ? fill(A.refused, name) : A.refusedThere)}</Hint>
      <p>{text(name === 'Ollama' ? { windows: A.allowOllamaWindows, mac: A.allowOllamaMac, linux: A.allowOllamaLinux }[system] : name ? A.allowLmStudio : A.allowThere)}</p>
      <Command words={name === 'Ollama' ? allowOllama(system, location.origin) : name ? ALLOW_LM_STUDIO : location.origin} />
    </>
  );
}
