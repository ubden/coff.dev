import '../style-worlds.css';
import type { Drive, Items, PinSource, Project } from '@coff/project';
import type { Toys } from '@coff/world3d';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type RefObject } from 'react';
import { openWorldEditor, type WorldPen } from '../code/cm-world.ts';
import type { Run } from '../run.ts';
import { useSaving } from '../saving.ts';
import { useApp, useText } from '../store.ts';
import { T } from '../texts.ts';
import { W, WORLD_FUNCTIONS } from '../texts-worlds.ts';
import { filled } from '../worlds/answer.ts';
import { worldFor, WORLDS } from '../worlds/templates.ts';
import { WORLD_STEP, WorldLife, worldParts } from '../worlds/world-life.ts';
import { Button } from './Button.tsx';
import { SceneTools } from './SceneTools.tsx';

export interface OwnWorldState {
  project: Project;
  items: Items;
  run: Run | null;
  life: WorldLife | undefined;
  /** What draws it. */
  toys: RefObject<Toys | null>;
  setDrive: (change: { [K in keyof Drive]?: Drive[K] | undefined }, name?: string) => void;
}

/** The world of a circuit, or nothing when it has none. Without power it only stands there. `board`: the pins of a real one. */
export function useOwnWorld(project: Project, items: Items, run: Run | null, setDrive: OwnWorldState['setDrive'], on: boolean, board: PinSource | null = null): OwnWorldState | undefined {
  const toys = useRef<Toys | null>(null);
  const [waiting, setWaiting] = useState<WorldLife>();
  const latest = useRef<WorldLife>(undefined);
  const code = on ? project.drive?.world?.code : undefined;
  const off = !run;
  // Another place on the desk or another program on a board is no reason to build it again.
  const parts = useMemo(() => (code === undefined ? '' : JSON.stringify(worldParts(project, items))), [project.items, items, code]);
  useEffect(() => {
    if (!off || code === undefined) return;
    const life = new WorldLife(project, items, latest.current);
    setWaiting((latest.current = life));
    return () => (life.close(), setWaiting(undefined));
  }, [off, code, parts, board]);
  useEffect(() => {
    if (!board || !waiting) return;
    const stop = board.subscribe(() => undefined);
    let [last, due] = [performance.now(), 0];
    let frame = requestAnimationFrame(function tick(at) {
      frame = requestAnimationFrame(tick);
      due = Math.min(0.1, due + Math.max(0, at - last) / 1000);
      last = at;
      while (due >= WORLD_STEP && waiting.goOn(board)) due -= WORLD_STEP;
    });
    return () => (cancelAnimationFrame(frame), stop());
  }, [board, waiting]);
  return code === undefined ? undefined : { project, items, run, life: run?.world ?? waiting, toys, setDrive };
}

/** Draws the words of a world again when they change. Its shapes are drawn elsewhere, fifty times a second. */
function useWorld(life: WorldLife | undefined): void {
  const subscribe = useCallback((changed: () => void) => life?.subscribe(changed) ?? (() => undefined), [life]);
  useSyncExternalStore(subscribe, () => (life ? `${life.built} ${life.trouble?.text.en} ${life.said} ${life.says.at(-1)}` : ''));
}

/** The scene of a world that the person has written. */
export function OwnWorldView(props: OwnWorldState & { beside?: boolean; onBeside?: (on: boolean) => void }) {
  const { project, run, toys, life } = props;
  const text = useText();
  const look = useApp((s) => s.look);
  const host = useRef<HTMLDivElement>(null);
  const [scene, setScene] = useState<Toys | null>(null);
  const [flat, setFlat] = useState(false);
  const [failed, setFailed] = useState(false);
  useWorld(life);
  const latest = useRef(life);
  latest.current = life;
  useEffect(() => {
    let gone = false;
    let made: Toys | null = null;
    import('@coff/world3d')
      .then(({ Toybox, FlatToys }) => {
        if (gone) return;
        const events = { pick: (id: number | null) => id !== null && latest.current?.click(id) };
        try {
          made = new Toybox(host.current!, events);
        } catch {
          made = new FlatToys(host.current!, events);
          setFlat(true);
        }
        toys.current = made;
        setScene(made);
      })
      .catch(() => !gone && setFailed(true));
    return () => {
      gone = true;
      made?.destroy();
      toys.current = null;
    };
  }, []);
  useEffect(() => scene?.setLook(look), [scene, look]);
  useEffect(() => {
    if (!scene || !life) return;
    const show = () => scene.show(life.floor, life.toys);
    show();
    return life.subscribe(show);
  }, [scene, life]);
  useSaving(flat ? null : scene, !!run);
  return (
    <>
      <div className="drawing" ref={host} role="img" aria-label={text(W.scene)}>
        {!scene && <p className="empty">{text(failed ? T.noGraphics : T.loading)}</p>}
      </div>
      {scene && <SceneTools scene={scene} name={project.name} beside={props.beside} onBeside={props.onBeside} />}
      {life?.trouble ? <p className="ribbon short">{troubleIn(life, text)}</p> : flat ? <p className="ribbon">{text(W.flat)}</p> : null}
    </>
  );
}

const troubleIn = ({ trouble }: WorldLife, text: ReturnType<typeof useText>): string =>
  trouble!.line === undefined ? text(trouble!.text) : text(filled(W.line, [String(trouble!.line), text(trouble!.text)]));

/** Starts a world for a circuit that has none yet. */
export function OwnWorldEntry({ onStart }: { onStart: () => void }) {
  const text = useText();
  return (
    <>
      <h3>{text(W.title)}</h3>
      <p className="quiet">{text(W.hint)}</p>
      <div className="presses">
        <Button icon="code" label={text(W.start)} onClick={onStart} />
      </div>
    </>
  );
}

/** Pins of the boards with a wire on them, those that only give power left out. */
const usedPins = (project: Project, parts: ReturnType<typeof worldParts>): string[] => {
  const board = parts.find((p) => p.pins.length);
  return board ? board.pins.filter((pin) => project.wires.some((w) => [w.from, w.to].some(([uid, p]) => uid === board.uid && p === pin))) : [];
};

/** The program of a new world for this circuit. */
export const firstWorld = (project: Project, items: Items, lang: 'tr' | 'en'): string => {
  const parts = worldParts(project, items);
  return worldFor('lamp', lang, parts, usedPins(project, parts));
};

/** The program of the world with everything that helps to write it. */
export function OwnWorldPanel(props: OwnWorldState & { id: string; real: boolean; onLeave: () => void }) {
  const { project, items, run, life, setDrive, id, real } = props;
  const text = useText();
  const lang = useApp((s) => s.lang);
  const code = project.drive!.world!.code;
  const host = useRef<HTMLDivElement>(null);
  const pen = useRef<WorldPen>(null);
  const change = useRef(setDrive);
  change.current = setDrive;
  useWorld(life);
  const parts = useMemo(() => worldParts(project, items), [project.items, items]);

  useEffect(() => {
    pen.current = openWorldEditor(host.current!, { key: `${id}/world`, value: code, lang, label: text(W.code), changed: (next) => change.current({ world: { code: next } }, 'world') });
    return () => {
      pen.current?.close();
      pen.current = null;
    };
  }, [id, lang]);
  useEffect(() => pen.current?.set(code), [code]);
  const trouble = life?.trouble;
  useEffect(() => pen.current?.mark(code, trouble?.line, trouble?.text), [code, trouble, id, lang]);
  const begin = (which: string) => setDrive({ world: { code: worldFor(which, lang, parts, usedPins(project, parts)) } });
  return (
    <div className="robot-panel world-panel">
      <header className="card-head">
        <h2>{text(W.title)}</h2>
      </header>
      <p className="quiet">{text(real ? W.real : W.hint)}</p>
      <div className="code-pane world-code">
        <div className="editor" ref={host} />
      </div>
      <p className={`world-state ${trouble ? 'wrong' : ''}`} role="status">
        {trouble ? (
          trouble.line === undefined ? (
            text(trouble.text)
          ) : (
            <button type="button" onClick={() => pen.current?.go(trouble.line!)}>
              {troubleIn(life, text)}
            </button>
          )
        ) : (
          text(!life?.built ? W.starts : run || real ? W.goes : W.runs)
        )}
      </p>
      {!!life?.says.length && (
        <>
          <h3>{text(W.says)}</h3>
          <pre className="world-says">{life.says.join('\n')}</pre>
        </>
      )}
      <h3>{text(W.pick)}</h3>
      <div className="presses" title={text(W.pickHint)}>
        {WORLDS.map((w) => (
          <Button key={w.id} label={text(w.title)} title={text(w.tip)} onClick={() => begin(w.id)} />
        ))}
      </div>
      <details>
        <summary>{text(W.functions)}</summary>
        <dl className="world-words">
          {WORLD_FUNCTIONS.map(([words, what]) => (
            <div key={words}>
              <dt>
                <code>{words}</code>
              </dt>
              <dd>{text(what)}</dd>
            </div>
          ))}
        </dl>
        <p className="quiet">{text(W.more)}</p>
      </details>
      <details>
        <summary>{text(W.parts)}</summary>
        <p className="quiet">{text(W.partsHint)}</p>
        <ul className="world-parts">
          {parts.map((p) => (
            <li key={p.uid}>
              <code>{p.names[lang === 'tr' ? 0 : p.names.length - 1]}</code>
              {p.senses.length > 0 && <small>{text(W.gives).replace('{}', p.senses.join(', '))}</small>}
              {p.pins.length > 0 && <small>{text(W.tells).replace('{}', p.pins.join(', '))}</small>}
            </li>
          ))}
        </ul>
      </details>
      <div className="presses">
        <Button label={text(W.leave)} onClick={props.onLeave} />
      </div>
    </div>
  );
}
