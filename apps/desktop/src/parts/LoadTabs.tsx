import { kilobytes, type EspFile } from '@coff/board-link';
import { zip } from '@coff/project';
import { useEffect, useMemo, useRef, useState } from 'react';
import { entries } from 'virtual:catalogue';
import { codeDiff } from '../assistant/diff.ts';
import { COPIES_KEPT, dropCopy, useCopies, type Copy } from '../board/backups.ts';
import { loading } from '../board/loading.ts';
import { handOver } from '../save.ts';
import { useApp, useText } from '../store.ts';
import { fill, LOAD } from '../texts-load.ts';
import { Button } from './Button.tsx';
import { Icon } from './Icon.tsx';
import { Keep, Remark } from './Load.tsx';

/** So much of a file is shown. */
const SHOWN = 200_000;

/** Undefined: these bytes are no text. */
function textOf(data: Uint8Array): string | undefined {
  if (data.includes(0)) return undefined;
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(data);
  } catch {
    return undefined;
  }
}

const saveAs = (name: string, data: Uint8Array): void => handOver(new Blob([data as Uint8Array<ArrayBuffer>]), name.split('/').at(-1)!);

/** What a tab says while no board with MicroPython is connected. */
function Connect({ words, python }: { words: typeof LOAD.filesFirst; python: EspFile[] | undefined }) {
  const text = useText();
  const can = loading.target?.speaks;
  return (
    <div className="load-empty">
      <p>{text(can ? words : LOAD.talkOnlyPython)}</p>
      {can && <Button look="main" icon="plug" label={text(LOAD.connect)} disabled={!!loading.job || !loading.place} onClick={() => void loading.connect(python)} />}
      {can && !loading.place && <p className="quiet">{text(LOAD.noPlace)}</p>}
    </div>
  );
}

/** The files on a board with MicroPython. `own`: those of the project, to compare with. */
export function FilesOnBoard({ python, own }: { python: EspFile[] | undefined; own: EspFile[] | undefined }) {
  const text = useText();
  const { files, job } = loading;
  const [open, setOpen] = useState<{ name: string; data: Uint8Array } | undefined>();
  const [asked, setAsked] = useState<string | undefined>();
  const load = async (name: string, then: (data: Uint8Array) => void) => {
    const data = await loading.readFile(name);
    if (data) then(data);
  };
  if (!loading.python || !files) return <Connect words={LOAD.filesFirst} python={python} />;
  if (open) return <OneFile {...open} own={own?.find((f) => f.name === open.name)?.data} onBack={() => setOpen(undefined)} />;
  if (!files.length) return <p className="load-empty">{text(LOAD.filesNone)}</p>;
  return (
    <>
      <ul className="load-files">
        {files.map((f) => (
          <li key={f.name}>
            <Icon name={f.folder ? 'open' : 'code'} />
            {f.folder ? (
              <span>{f.name}</span>
            ) : (
              <button type="button" disabled={!!job} aria-label={text(fill(LOAD.openFile, f.name))} onClick={() => void load(f.name, (data) => setOpen({ name: f.name, data }))}>
                {f.name}
              </button>
            )}
            <small>{f.folder ? text(LOAD.folder) : text(kilobytes(f.size))}</small>
            {asked === f.name ? (
              <span className="load-ask" role="group" aria-label={text(fill(LOAD.deleteAsk, f.name))}>
                <span>
                  {text(fill(LOAD.deleteAsk, f.name))} {text(loading.keep ? LOAD.deleteKeeps : LOAD.deleteNot)}
                </span>
                <Button icon="trash" label={text(LOAD.deleteSure)} autoFocus disabled={!!job} onClick={() => (setAsked(undefined), void loading.removeFile(f.name))} />
                <Button look="plain" icon="close" label={text(LOAD.cancel)} onClick={() => setAsked(undefined)} />
              </span>
            ) : (
              <span className="load-do">
                {!f.folder && <Button look="plain" icon="save" label={text(fill(LOAD.copyFileOf, f.name))} disabled={!!job} onClick={() => void load(f.name, (data) => saveAs(f.name, data))} />}
                <Button look="plain" icon="trash" label={text(fill(LOAD.deleteFile, f.name))} disabled={!!job} onClick={() => setAsked(f.name)} />
              </span>
            )}
          </li>
        ))}
      </ul>
      {files.length >= 400 && <p className="quiet">{text(fill(LOAD.filesMost, 400))}</p>}
      <Keep />
    </>
  );
}

/** One file of the board, next to the one of the project when there is one. */
function OneFile({ name, data, own, onBack }: { name: string; data: Uint8Array; own: Uint8Array | undefined; onBack: () => void }) {
  const text = useText();
  const [beside, setBeside] = useState(false);
  const words = useMemo(() => textOf(data), [data]);
  const mine = own && textOf(own);
  const lines = useMemo(() => (beside && words !== undefined && mine !== undefined ? codeDiff(words, mine) : []), [beside, words, mine]);
  return (
    <section className="load-one" aria-label={name}>
      <div className="load-bar">
        <Button look="plain" icon="back" label={text(LOAD.tabFiles)} autoFocus onClick={onBack} />
        <strong>{name}</strong>
        {words !== undefined && mine !== undefined && words !== mine && <Button icon="swap" label={text(LOAD.compareFile)} aria-pressed={beside} onClick={() => setBeside(!beside)} />}
        <Button icon="save" label={text(LOAD.copyFile)} onClick={() => saveAs(name, data)} />
      </div>
      {words !== undefined && words === mine && <p className="quiet">{text(LOAD.sameFile)}</p>}
      {beside && <p className="quiet">{text(LOAD.legend)}</p>}
      {words === undefined ? (
        <p>{text(LOAD.notText)}</p>
      ) : beside ? (
        <pre tabIndex={0} aria-label={name}>
          {lines.map(([sign, line], i) => (
            <span key={i} data-sign={sign}>
              {`${sign} ${line}\n`}
            </span>
          ))}
        </pre>
      ) : (
        <pre tabIndex={0} aria-label={name}>
          {words.slice(0, SHOWN)}
        </pre>
      )}
    </section>
  );
}

/** Python, line by line, with the board. What comes from it is only ever shown as text. */
export function Talk({ python }: { python: EspFile[] | undefined }) {
  const text = useText();
  const { talk, job, running } = loading;
  const [line, setLine] = useState('');
  const [choices, setChoices] = useState<string[]>([]);
  const past = useRef<string[]>([]);
  const at = useRef(0);
  /** The line for which the board had nothing to add. Then the key goes on to the next button. */
  const plain = useRef('');
  const paper = useRef<HTMLPreElement>(null);
  const low = useRef(true);
  useEffect(() => {
    const p = paper.current;
    if (p && low.current) p.scrollTop = p.scrollHeight;
  }, [talk, choices]);
  if (!loading.python) return <Connect words={LOAD.talkFirst} python={python} />;
  const back = (step: number) => {
    at.current = Math.max(0, Math.min(past.current.length, at.current + step));
    setLine(past.current[at.current] ?? '');
  };
  const complete = async () => {
    const found = await loading.complete(line);
    if (!found || (found.line === line && !found.choices.length)) plain.current = line;
    else setLine(found.line);
    setChoices(found?.choices ?? []);
  };
  const send = (words: string) => {
    void loading.type(words);
    low.current = true;
    setLine('');
    setChoices([]);
  };
  return (
    <div className="load-talk">
      <div className="load-bar">
        <Button icon="stop" label={text(LOAD.stop)} disabled={!!job && !running} onClick={() => (running ? loading.stop() : void loading.interrupt())} />
        <Button icon="turn" label={text(LOAD.talkRestart)} disabled={!!job} onClick={() => void loading.restart()} />
        <Button look="plain" icon="trash" label={text(LOAD.talkClear)} onClick={() => loading.clearTalk()} />
      </div>
      <pre
        ref={paper}
        tabIndex={0}
        aria-label={text(LOAD.tabTalk)}
        onScroll={(e) => {
          const p = e.currentTarget;
          low.current = p.scrollTop + p.clientHeight > p.scrollHeight - 24;
        }}
      >
        {talk || <em>{text(LOAD.talkEmpty)}</em>}
      </pre>
      {choices.length > 0 && (
        <p className="load-choice" role="status">
          {choices.slice(0, 60).join('  ')}
        </p>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (line.trim() && past.current.at(-1) !== line) past.current = [...past.current, line].slice(-200);
          at.current = past.current.length;
          send(line);
        }}
      >
        <input
          value={line}
          aria-label={text(LOAD.talkLine)}
          placeholder={text(LOAD.talkLine)}
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          onChange={(e) => (setLine(e.target.value), setChoices([]))}
          onPaste={(e) => {
            const words = e.clipboardData.getData('text');
            if (!/[\r\n]/.test(words.trim())) return;
            // The field would glue the lines together.
            e.preventDefault();
            send(line + words);
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
              e.preventDefault();
              back(e.key === 'ArrowUp' ? -1 : 1);
            } else if (e.key === 'Tab' && !e.shiftKey && line.trim() && line !== plain.current) {
              e.preventDefault();
              void complete();
            }
          }}
        />
      </form>
      <p className="quiet">{text(LOAD.talkHelp)}</p>
    </div>
  );
}

/** What lay on boards before something was written over it. */
export function Copies({ onBring }: { onBring: (copy: Copy) => void }) {
  const text = useText();
  const lang = useApp((s) => s.lang);
  const { copies, lasting } = useCopies();
  const [asked, setAsked] = useState<string | undefined>();
  const when = useMemo(() => new Intl.DateTimeFormat(lang === 'tr' ? 'tr-TR' : 'en-GB', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' }), [lang]);
  const save = (c: Copy) => {
    if (c.what !== 'files') return saveAs(c.files[0]!.name, c.files[0]!.data);
    if (c.files.length === 1) return saveAs(c.files[0]!.name, c.files[0]!.data);
    handOver(new Blob([zip(new Map(c.files.map((f) => [f.name, f.data])))], { type: 'application/zip' }), `${c.board}.zip`.replace(/[^\p{L}\p{N}. -]+/gu, ' '));
  };
  return (
    <>
      {!lasting && <Remark look="caution" icon="warn" words={LOAD.copiesLost} />}
      {copies.length === 0 ? (
        <p className="load-empty">{text(LOAD.copiesNone)}</p>
      ) : (
        <>
          <ul className="load-files">
            {copies.map((c) => {
              const name = `${c.board}, ${when.format(c.made)}`;
              const size = text(kilobytes(c.size ?? c.files.reduce((n, f) => n + f.data.length, 0)));
              return (
                <li key={c.key}>
                  <Icon name={c.what === 'files' ? 'open' : 'chip'} />
                  <span>
                    {c.board}
                    <small>{when.format(c.made)}</small>
                  </span>
                  {asked !== c.key && <small>{`${text(c.what === 'hex' ? LOAD.copyHex : c.what === 'bin' ? fill(LOAD.copyBin, `0x${(c.at ?? 0).toString(16)}`) : c.files.length === 1 ? LOAD.copyFileOne : fill(LOAD.copyFiles, c.files.length))}, ${size}`}</small>}
                  {asked === c.key ? (
                    <span className="load-ask" role="group" aria-label={text(fill(LOAD.copyDrop, name))}>
                      <span>{text(LOAD.copyDropAsk)}</span>
                      <Button icon="trash" label={text(LOAD.deleteSure)} autoFocus onClick={() => (setAsked(undefined), void dropCopy(c.key))} />
                      <Button look="plain" icon="close" label={text(LOAD.cancel)} onClick={() => setAsked(undefined)} />
                    </span>
                  ) : (
                    <span className="load-do">
                      <Button
                        icon="back"
                        label={text(LOAD.copyBack)}
                        aria-label={text(fill(LOAD.copyBackOf, name))}
                        disabled={!!loading.job || !entries.some((e) => e.id === c.id)}
                        onClick={() => onBring(c)}
                      />
                      <Button look="plain" icon="save" label={text(fill(LOAD.copySaveOf, name))} onClick={() => save(c)} />
                      <Button look="plain" icon="trash" label={text(fill(LOAD.copyDrop, name))} onClick={() => setAsked(c.key)} />
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
          <p className="quiet">{text(fill(LOAD.copiesKept, COPIES_KEPT.count))}</p>
        </>
      )}
    </>
  );
}
