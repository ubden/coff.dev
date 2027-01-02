import '../style-store.css';
import type { Text } from '@coff/catalog';
import { fromBytes, storedIn, toBytes, type StoredFiles as Place } from '@coff/sketch';
import { useMemo, useRef, useState } from 'react';
import { handOver } from '../save.ts';
import type { Run } from '../run.ts';
import { useText } from '../store.ts';
import { STORE } from '../texts-store.ts';
import { Button } from './Button.tsx';
import { CardBox, isCard } from './CardBox.tsx';
import { Icon } from './Icon.tsx';
import { useNumber } from './numbers.ts';

/** What a file from the computer may weigh. */
const MOST_BYTES = 1024 * 1024;
const MOST_LINES = 200;
const MOST_FILES = 200;
/** Letters of a text that are looked at. Lines can be very long. */
const MOST_LETTERS = 40_000;
/** Bytes in a row, and how many are shown first and in the end. */
const ROW = 8;
const FIRST = 64;
const MOST_SHOWN = 512;

/** The files on a memory card or in a board, the bytes of a memory chip and the values that a program keeps. */
export function Files({ run, uid }: { run: Run; uid: string }) {
  const card = run.slot(uid);
  const inside = [...run.chipsOf(uid), run.controller(uid)].filter((thing) => thing !== undefined);
  return (
    <>
      {card && <Stored run={run} uid={uid} thing={card} title={STORE.onCard} />}
      {inside.map((thing, i) => (
        <Stored key={i} run={run} uid={uid} thing={thing} title={card ? STORE.inBoard : STORE.files} />
      ))}
    </>
  );
}

function Stored({ run, uid, thing, title }: { run: Run; uid: string; thing: Parameters<typeof storedIn>[0]; title: Text }) {
  const text = useText();
  const stored = storedIn(thing);
  if (!stored) return null;
  const { files, cells, values } = stored;
  // A reader shows what is on the card that lies there.
  const card = 'site' in thing && thing.site.item.works?.as === 'mfrc522';
  return (
    <>
      {files && <FileList title={title} files={files} act={(what) => run.act(what)} />}
      {'site' in thing && isCard(files) && <CardBox uid={uid} disk={files} act={(what) => run.act(what)} />}
      {cells && (
        <div className="stored">
          <header>
            <strong>{text(card ? STORE.card : STORE.memory)}</strong>
          </header>
          <Bytes bytes={cells} />
          <p className="quiet">{text(card ? STORE.cardHint : STORE.memoryHint)}</p>
        </div>
      )}
      {values && (
        <div className="stored">
          <header>
            <strong>{text(STORE.values)}</strong>
          </header>
          <dl>
            {values.map(({ name, value }) => (
              <div key={name}>
                <dt>{name}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
        </div>
      )}
    </>
  );
}

function FileList({ title, files, act }: { title: Text; files: Place; act: (what: () => void) => void }) {
  const text = useText();
  const size = useSize();
  const input = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [wrong, setWrong] = useState<Text | null>(null);
  const [gone, setGone] = useState<{ path: string; bytes: Uint8Array } | null>(null);
  const list = files.list();

  const put = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > MOST_BYTES) return setWrong(STORE.big);
    const bytes = new Uint8Array(await file.arrayBuffer());
    // A program writes the name with the letters of its own text, and those are bytes.
    const path = toBytes(`/${file.name.normalize('NFC')}`);
    let done = false;
    act(() => (done = files.write(path, bytes)));
    setWrong(done ? null : STORE.noPlace);
    if (done) setOpen(path);
  };
  const remove = (path: string) => {
    const bytes = files.read(path);
    act(() => files.remove(path));
    setGone(bytes ? { path, bytes } : null);
  };

  return (
    <div className="stored" onDragOver={(e) => e.preventDefault()} onDrop={(e) => (e.preventDefault(), void put(e.dataTransfer.files[0]))}>
      <header>
        <strong>{text(title)}</strong>
        <span>
          {text(STORE.taken)} {size(files.used)} {text(STORE.of)} {size(files.room)}
        </span>
      </header>
      {list.length ? (
        <ul className="stored-files">
          {list.slice(0, MOST_FILES).map(({ path, size: bytes }) => (
            <li key={path}>
              <button type="button" className="stored-file" aria-expanded={open === path} onClick={() => setOpen(open === path ? null : path)}>
                <Icon name="book" />
                <b>{fromBytes(path.slice(1))}</b>
                <span>{size(bytes)}</span>
              </button>
              {open === path && <OpenFile files={files} path={path} onRemove={() => remove(path)} />}
            </li>
          ))}
        </ul>
      ) : (
        <p className="quiet">{text(STORE.none)}</p>
      )}
      {list.length > MOST_FILES && <p className="quiet">{text(STORE.many)}</p>}
      {gone && (
        <p className="note" role="status">
          <Icon name="trash" />
          <span>
            {fromBytes(gone.path.slice(1))} {text(STORE.gone)}
          </span>
          <Button label={text(STORE.back)} onClick={() => (act(() => files.write(gone.path, gone.bytes)), setGone(null))} />
        </p>
      )}
      {wrong && (
        <p className="note caution" role="alert">
          <Icon name="warn" />
          {text(wrong)}
        </p>
      )}
      <Button icon="plus" label={text(STORE.put)} title={text(STORE.putHint)} onClick={() => input.current?.click()} />
      <input ref={input} type="file" hidden onChange={(e) => (void put(e.target.files?.[0]), (e.target.value = ''))} />
    </div>
  );
}

function OpenFile({ files, path, onRemove }: { files: Place; path: string; onRemove: () => void }) {
  const text = useText();
  // The numbers of the desk change all the time, the file does not.
  const bytes = useMemo(() => files.read(path) ?? new Uint8Array(0), [files, path, files.version]);
  const words = useMemo(() => asText(bytes), [bytes]);
  const lines = words?.split('\n');
  const all = lines && lines.length <= MOST_LINES && bytes.length <= MOST_LETTERS;
  return (
    <div className="stored-open">
      {!bytes.length ? (
        <p className="quiet">{text(STORE.blank)}</p>
      ) : lines ? (
        <pre tabIndex={0} aria-label={fromBytes(path.slice(1))}>
          {lines.slice(0, MOST_LINES).join('\n')}
        </pre>
      ) : (
        <>
          <p className="quiet">{text(STORE.noText)}</p>
          <Bytes bytes={bytes} />
        </>
      )}
      {lines && !all && <p className="quiet">{text(STORE.more)}</p>}
      <div className="actions">
        <Button icon="save" label={text(STORE.save)} onClick={() => handOver(new Blob([bytes.slice()]), fromBytes(path.split('/').at(-1)!))} />
        <Button icon="trash" label={text(STORE.remove)} onClick={onRemove} />
      </div>
    </div>
  );
}

/** Bytes as numbers in base 16, with the letters that they stand for. */
function Bytes({ bytes }: { bytes: Uint8Array }) {
  const text = useText();
  const [most, setMost] = useState(FIRST);
  const shown = bytes.subarray(0, most);
  const rows = Array.from({ length: Math.ceil(shown.length / ROW) }, (_, i) => [...shown.subarray(i * ROW, (i + 1) * ROW)]);
  return (
    <>
      <div className="stored-bytes">
        {rows.map((row, i) => (
          <div key={i} className={row.every((b) => b === 255) ? 'free' : undefined}>
            <i>{hex(i * ROW, 3)}</i>
            <span>{row.map((b) => hex(b, 2)).join(' ').padEnd(ROW * 3 - 1)}</span>
            <span aria-hidden="true">{row.map((b) => (b >= 32 && b < 127 ? String.fromCharCode(b) : '·')).join('').padEnd(ROW)}</span>
          </div>
        ))}
      </div>
      {bytes.length > most && most < MOST_SHOWN && <Button label={text(STORE.showMore)} onClick={() => setMost(MOST_SHOWN)} />}
      {bytes.length > MOST_SHOWN && most === MOST_SHOWN && <p className="quiet">{text(STORE.moreBytes)}</p>}
    </>
  );
}

const hex = (value: number, digits: number): string => value.toString(16).toUpperCase().padStart(digits, '0');

/** The letters of a file, or undefined when it holds something else, such as a picture. */
function asText(bytes: Uint8Array): string | undefined {
  const cut = bytes.length > MOST_LETTERS;
  try {
    // `stream` forgives a letter that is cut in half at the end.
    const words = new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, MOST_LETTERS), { stream: cut });
    return /[\0-\x08\x0e-\x1f]/.test(words) ? undefined : words.replace(/\r\n/g, '\n');
  } catch {
    return undefined;
  }
}

/** Bytes as people write them: 120 bytes, 1.4 KB, 8 GB. Cards are sold in thousands, not in 1024. */
function useSize(): (bytes: number) => string {
  const number = useNumber();
  return (bytes) => {
    const step = [1e9, 1e6, 1e3].findIndex((s) => bytes >= s);
    if (step < 0) return `${number(bytes)} B`;
    const value = bytes / [1e9, 1e6, 1e3][step]!;
    return `${number(Number(value.toFixed(value < 10 ? 1 : 0)))} ${['GB', 'MB', 'KB'][step]}`;
  };
}
