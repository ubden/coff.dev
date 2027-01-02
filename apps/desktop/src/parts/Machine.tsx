import '../style-machine.css';
import type { Item } from '@coff/catalog';
import type { Placed } from '@coff/project';
import { boardOf, build, chipOf, isChipProgram, lineAt, Listing, planOf, readSaved, texts, wordOf, writeHex, type Language } from '@coff/sketch';
import { useEffect, useImperativeHandle, useMemo, useRef, useState, type ReactNode } from 'react';
import { LETTERS } from '../code/cm-room.ts';
import { dropCompiled } from '../code/compiled.ts';
import { keep, keptAs, setRoom, useRoom } from '../code/cm-kept.ts';
import { sentence } from '../code/asm-words.ts';
import { blinkAssembly, STARTER_ASSEMBLY } from '../code/start-asm.ts';
import { keepIn } from '../code/written.ts';
import { MOD } from '../files.ts';
import { hex, indexAt, linesFor, seek, written } from '../machine.ts';
import { boardsOf } from '../boards-alone.ts';
import { useOffers } from '../menu.ts';
import { handOver } from '../save.ts';
import { say, useApp, useText } from '../store.ts';
import { CODE } from '../texts-code.ts';
import { B } from '../texts-boards.ts';
import { FEED } from '../texts-feed.ts';
import { MACHINE } from '../texts-machine.ts';
import { M } from '../texts-menu.ts';
import { STARTER, STARTER_PYTHON, T } from '../texts.ts';
import { SWAP } from '../texts-swap.ts';
import { Button } from './Button.tsx';
import { CodeLanguage } from './CodeLanguage.tsx';
import { Monitor, type CodeProps, type Dock } from './CodePane.tsx';
import { Icon } from './Icon.tsx';
import { ListingView } from './ListingView.tsx';
import { useNumber } from './numbers.ts';
import { OpenCompiled, takeCompiled } from './OpenCompiled.tsx';
import { plugIn, useWhyOff } from './why-off.ts';

const NO_STOPS: readonly number[] = [];
const fill = (words: string, ...values: (string | number)[]): string => values.reduce<string>((w, v) => w.replace('{}', String(v)), words);

/** The code window of a board with a program that was compiled elsewhere: what it is, its instructions, and where it stands. */
export function Machine({ project, items, placed, item, run, only, onOnly, handle, onLanguage, onSwap, onPower, onClose, children }: CodeProps & { placed: Placed; item: Item; children: ReactNode }) {
  const text = useText();
  const number = useNumber();
  const lang = useApp((s) => s.lang);
  const id = useApp((s) => s.id);
  const room = useRoom();
  const { uid } = placed;
  const saved = placed.code ?? '';
  const key = `${id}.${uid}.compiled`;
  const made = useMemo(() => build(saved, item, 'compiled'), [saved, item]);
  const program = isChipProgram(made.program) ? made.program : undefined;
  const own = planOf(boardOf(item)?.chip.model ?? '');
  // A program for another chip cannot run here, but everybody may look at it.
  const read = useMemo(() => {
    try {
      const { image, file } = readSaved(saved);
      const plan = program?.load.plan ?? chipOf(image) ?? own;
      if (!plan) return undefined;
      const listing = new Listing(image.flash, plan, program?.names ?? image.marks);
      return { image, file, plan, listing, lines: linesFor(listing.rows, (at) => listing.label(at)), words: texts(image.flash) };
    } catch {
      return undefined;
    }
  }, [saved, program, own]);
  const lines = read?.lines ?? [];

  const [stops, setStops] = useState(() => (keptAs(key)?.text === saved ? keptAs(key)!.stops : NO_STOPS));
  const [chosen, setChosen] = useState(() => (keptAs(key)?.text === saved ? keptAs(key)!.top : lines[0]?.label === undefined ? 0 : 1));
  const [back, setBack] = useState<number[]>([]);
  useEffect(() => keep(key, { text: saved, state: undefined, stops, top: chosen }), [key, saved, stops, chosen]);
  const [sought, setSought] = useState('');
  const [found, setFound] = useState(true);
  const search = useRef<HTMLInputElement>(null);
  const [side, setSide] = useState<Dock['side']>('serial');

  const loaded = run?.programs.get(uid);
  const controller = run?.controller(uid);
  const fresh = loaded?.source === saved && loaded.language === 'compiled';
  const same = !!controller && !controller.problem && fresh && !run?.hand(uid)?.stopped;
  const hand = run?.hand(uid);
  /** Another board goes on when this one is stopped or paused. */
  const several = boardsOf(project, items).length > 1;
  const halted = same && (run!.paused || !!hand?.paused);
  const crashed = fresh && !!controller?.problem;
  const dark = useWhyOff(project, items, run, placed);
  const { problem } = made;
  const at = same ? 2 * wordOf(controller.machine.line) : undefined;
  const here = at !== undefined && run && (halted || run.pace < 0.2) && lines.length ? indexAt(lines, at) : undefined;
  useEffect(() => {
    if (fresh && controller) run!.stopAt(uid, new Set(stops.map((s) => lineAt(s >> 1))));
  }, [controller, stops, fresh]);
  // Step by step the listing goes along.
  useEffect(() => {
    if (halted && here !== undefined) setChosen(here);
  }, [halted, here]);

  useImperativeHandle(handle, () => ({ pinsFor: () => [], write: () => undefined }));
  const row = lines[chosen]?.row;
  const toggle = (at: number) => setStops((now) => (now.includes(at) ? now.filter((s) => s !== at) : [...now, at]));
  const goTo = (at: number) => (setBack((b) => [...b.slice(-30), chosen]), setChosen(indexAt(lines, at)));
  const look = () => {
    const i = seek(lines, sought, chosen);
    setFound(i !== undefined || !sought.trim());
    if (i !== undefined) setChosen(i);
  };
  const open = (next: string, name: string) => {
    onLanguage(uid, 'compiled', next);
    setStops(NO_STOPS);
    setBack([]);
    say({ tr: MACHINE.opened.tr.replace('{}', name), en: MACHINE.opened.en.replace('{}', name) }, { label: T.undo, run: () => (onLanguage(uid, 'compiled', saved), say(null)) });
  };
  const start = () => {
    setSide((now) => (problem ? 'problems' : now === 'problems' ? 'serial' : now));
    if (run) run.start(uid, saved, 'compiled');
    else onPower(true);
  };
  const stop = () => (several ? run!.alone([uid], { stopped: true, paused: false }) : onPower(false));
  const pause = () => (several && !run!.paused ? run!.alone([uid], { paused: !halted }) : run!.setPaused(!run!.paused));
  const notRunning = !same && M.notNow;
  useOffers('code', {
    'program.run': { run: () => (same ? run!.reset(uid) : start()), ...(same && { label: T.programAgain }) },
    'program.stop': { run: stop, not: run ? !!hand?.stopped && M.notNow : M.notNow, ...(several && { label: B.stop }) },
    'program.pause': { run: pause, not: notRunning, on: halted },
    'program.step': { run: () => run!.step(uid), not: notRunning },
    'program.search': { run: () => search.current?.select() },
  });
  const starter = (l: Language): string => (l === 'python' ? STARTER_PYTHON[lang] : l === 'assembly' ? (blinkAssembly(item) ?? STARTER_ASSEMBLY)[lang] : STARTER[lang]);

  const room8 = read ? 2 * read.plan.words : 0;
  const names = program?.names.filter((n) => n.where === 'flash' && n.kind !== 'data') ?? [];
  const cycles = row?.cycles && (row.cycles === '1' ? text(MACHINE.cycle) : fill(text(MACHINE.cycles), row.cycles));
  return (
    <>
      <header>
        {children}
        <Button look="plain" icon="swap" label={text(SWAP.title)} onClick={() => onSwap(uid)} />
        <CodeLanguage item={item} language="compiled" name={`${id}.${uid}`} code={() => saved} starter={starter} onChange={(to, code) => (keepIn(`${id}.${uid}`, 'compiled', saved), onLanguage(uid, to, code))} />
        <Button look="plain" icon="search" label={`${text(CODE.search)} (${MOD}F)`} onClick={() => search.current?.select()} />
        <label className="button plain code-letters" title={text(CODE.letters)}>
          <Icon name="letters" />
          <select aria-label={text(CODE.letters)} value={room.letters} onChange={(e) => setRoom({ letters: Number(e.target.value) })}>
            {LETTERS.map((n) => (
              <option key={n}>{n}</option>
            ))}
          </select>
        </label>
        {read && <Button look="plain" icon="save" label={text(MACHINE.saveHex)} onClick={() => handOver(new Blob([writeHex(read.image.flash)], { type: 'text/plain' }), `${read.file.replace(/\.\w+$/, '') || 'program'}.hex`)} />}
        {onOnly && <Button look="plain" icon={only ? 'narrow' : 'wide'} label={text(only ? CODE.narrow : CODE.wide)} aria-pressed={only} onClick={() => onOnly(!only)} />}
        <Button look="plain" icon="close" label={text(T.close)} onClick={onClose} />
      </header>
      <div className="machine-info">
        <div>
          <strong title={read?.file}>{read?.file || text(MACHINE.compiled)}</strong>
          <OpenCompiled item={item} onOpen={open} />
        </div>
        {read && (
          <details>
            <summary>
              <meter min={0} max={room8} value={read.image.size} aria-hidden="true" />
              {fill(text(MACHINE.size), number(read.image.size), Math.max(1, Math.round((100 * read.image.size) / room8)))}
              {!problem && <span>{fill(text(MACHINE.fits), read.plan.title)}</span>}
            </summary>
            <ul>
              <li>{fill(text(MACHINE.free), number(Math.max(0, room8 - read.image.size)))}</li>
              {!!program?.load.start && <li>{text(MACHINE.boot)}</li>}
              {!!program?.ram && <li>{fill(text(MACHINE.ram), number(program.ram))}</li>}
              {read.image.eeprom && <li>{fill(text(MACHINE.eeprom), number(read.image.eeprom.length))}</li>}
              {names.length > 0 && (
                <li>
                  {fill(text(MACHINE.functions), number(names.length))}
                  <ul className="machine-names">
                    {names.slice(0, 400).map((n) => (
                      <li key={`${n.at}${n.name}`}>
                        <button type="button" onClick={() => goTo(n.at)}>
                          {n.name}
                        </button>
                      </li>
                    ))}
                  </ul>
                </li>
              )}
              {read.words.length > 0 && (
                <li>
                  {text(MACHINE.words)}
                  <ul className="machine-names">
                    {read.words.map((w) => (
                      <li key={w.at}>
                        <button type="button" title={hex(w.at)} onClick={() => goTo(w.at)}>
                          {w.text}
                        </button>
                      </li>
                    ))}
                  </ul>
                </li>
              )}
            </ul>
          </details>
        )}
      </div>
      <div
        className="code-body machine-body"
        {...dropCompiled((f) => void takeCompiled(f, item, open))}
        onKeyDown={(e) => {
          if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
          if (e.key === 'Enter') start();
          else if (e.key.toLowerCase() === 'f') search.current?.select();
          else return;
          e.preventDefault();
        }}
      >
        <form
          role="search"
          onSubmit={(e) => {
            e.preventDefault();
            look();
          }}
        >
          <input ref={search} type="search" value={sought} placeholder={text(MACHINE.find)} aria-label={text(MACHINE.find)} spellCheck={false} onChange={(e) => (setSought(e.target.value), setFound(true))} />
          <Button look="plain" type="submit" icon="down" label={text(MACHINE.findNext)} disabled={!sought.trim()} />
          <span role="status">{found ? '' : text(MACHINE.foundNone)}</span>
          <Button look="plain" icon="back" label={text(MACHINE.back)} disabled={!back.length} onClick={() => (setChosen(back.at(-1)!), setBack(back.slice(0, -1)))} />
          {same && <Button look="plain" icon="code" label={text(MACHINE.follow)} onClick={() => goTo(at!)} />}
        </form>
        <ListingView lines={lines} chosen={Math.min(chosen, Math.max(0, lines.length - 1))} onChoose={setChosen} here={here} stops={new Set(stops)} onStop={toggle} onFollow={goTo} letters={room.letters} />
      </div>
      <div className="code-help machine-help">
        {dark ? (
          <>
            <button type="button" className="cm-fix" onClick={() => plugIn(project, uid, run)}>
              {text(FEED.plugIn)}
            </button>
            <p>{dark}</p>
          </>
        ) : row ? (
          <>
            {row.to !== undefined && (
              <button type="button" className="cm-fix" onClick={() => goTo(row.to!)}>
                {fill(text(MACHINE.toPlace), read!.listing.place(row.to))}
              </button>
            )}
            {row.kind === 'code' ? (
              <p>
                <code>{written(row)}</code> {text(sentence(row, row.args))} {cycles && <span title={text(MACHINE.cyclesHint)}>{cycles}.</span>} {!row.sure && text(MACHINE.unsure)}
              </p>
            ) : (
              <p>{row.kind === 'text' ? row.args[0] : text(MACHINE.unsure)}</p>
            )}
          </>
        ) : (
          <p>{text(MACHINE.listHint)}</p>
        )}
      </div>
      <div className="code-run">
        <Button look={same ? 'soft' : 'main'} icon={same ? 'turn' : 'play'} label={text(same ? T.programAgain : T.programRun)} title={`${MOD}Enter`} onClick={() => (same ? run!.reset(uid) : start())} />
        {run && (
          <>
            <Button look="plain" icon="stop" label={text(several ? B.stop : T.programStop)} disabled={several && !!hand?.stopped} onClick={stop} />
            {same && <Button look="plain" icon={halted ? 'play' : 'pause'} label={text(several ? (halted ? B.goOn : B.pause) : halted ? T.timeGo : T.timeStop)} onClick={pause} />}
            {same && <Button look="plain" icon="step" label={text(MACHINE.stepHint)} onClick={() => run.step(uid)} />}
          </>
        )}
        <span className={`code-state ${problem || crashed || dark ? 'wrong' : same ? 'on' : ''}`} role="status">
          {problem || crashed ? text(MACHINE.wrong) : dark ? text(hand?.unplugged ? B.states.unplugged : CODE.noPower) : hand?.stopped ? text(B.states.stopped) : halted ? fill(text(MACHINE.stoppedAt), read?.listing.label(at!) ?? hex(at!)) : text(same ? T.programOn : T.programReady)}
        </span>
      </div>
      <Monitor
        controller={controller}
        project={project}
        items={items}
        variables={fresh ? loaded : undefined}
        language="compiled"
        dock={{
          side,
          onSide: setSide,
          count: (problem ? 1 : 0) + (program?.warnings.length ?? 0),
          bad: !!problem,
          still: halted,
          problems:
            problem || program?.warnings.length ? (
              <ul className="problems">
                {[...(problem ? [problem] : []), ...(program?.warnings ?? [])].map((p) => (
                  <li key={p.text.en} className={p === problem ? 'wrong' : 'odd'}>
                    <p>
                      <Icon name={p === problem ? 'danger' : 'warn'} size={17} />
                      <span>{text(p.text)}</span>
                    </p>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="problems-none">
                <Icon name="good" />
                {text(CODE.noProblems)}
              </p>
            ),
        }}
      />
    </>
  );
}
