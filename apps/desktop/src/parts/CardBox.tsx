import '../style-share.css';
import { CARD_ROOM, fitCard, readImage, writeImage, type CardFile, type Loose } from '@coff/project';
import { fromBytes } from '@coff/sketch';
import { useRef, useState } from 'react';
// The package gives these out together with everything else once its list knows them.
import { Disk, lay } from '../../../../packages/sketch/src/devices/store-files.ts';
import { handOver } from '../save.ts';
import { app, edit, useApp, useText } from '../store.ts';
import { CARD } from '../texts-card.ts';
import { Button } from './Button.tsx';
import { Icon } from './Icon.tsx';

/** Every file of the card with its name as people read it. */
const taken = (disk: Disk): Loose[] => disk.list().map(({ path }) => ({ name: fromBytes(path.slice(1)), data: (disk.read(path) ?? new Uint8Array(0)) as Uint8Array<ArrayBuffer> }));

const same = (a: readonly CardFile[], b: readonly CardFile[]): boolean => a.length === b.length && a.every((f) => b.some((g) => g.name === f.name && g.text === f.text && g.data === f.data));

/** Keeps the files of a memory card with the project, and turns the card into a file of its own and back. */
export function CardBox({ uid, disk, act }: { uid: string; disk: Disk; act: (what: () => void) => void }) {
  const text = useText();
  const input = useRef<HTMLInputElement>(null);
  const [told, setTold] = useState<{ words: string; wrong?: boolean; back?: Loose[] } | null>(null);
  const [kind, setKind] = useState<'FAT16' | 'FAT32'>('FAT16');
  const placed = useApp((s) => s.history.now.items.find((i) => i.uid === uid));
  if (!placed) return null;
  const { stored } = placed;
  const count = disk.list().length;
  const now = stored && fitCard(taken(disk)).files;

  const keep = (files: CardFile[] | undefined) => {
    const { now } = app().history;
    edit({ ...now, items: now.items.map((i) => (i.uid === uid ? (({ stored: _, ...rest }) => (files ? { ...rest, stored: files } : rest))(i) : i)) });
  };
  const keepNow = () => {
    const { files, over } = fitCard(taken(disk));
    keep(files);
    setTold(over ? { words: text(CARD.over).replace('{}', String(over)).replace('{}', String(CARD_ROOM.files)).replace('{}', String(CARD_ROOM.bytes / 1000)), wrong: true } : null);
  };
  const fill = (files: readonly Loose[]) => {
    let lost: string[] = [];
    act(() => {
      disk.clear();
      lost = lay(disk, files);
    });
    return lost;
  };
  const open = async (file: File | undefined) => {
    if (!file) return;
    try {
      const image = await readImage(file);
      const back = taken(disk);
      const lost = fill(image.files).length + image.over;
      setTold({ words: `${text(CARD.opened).replace('{}', String(image.files.length)).replace('{}', image.kind)}${lost ? ` ${text(CARD.lost).replace('{}', String(lost))}` : ''}`, back });
    } catch {
      setTold({ words: text(CARD.noImage), wrong: true });
    }
  };
  const save = () => {
    try {
      handOver(new Blob([writeImage(taken(disk), kind)], { type: 'application/octet-stream' }), text(CARD.fileName));
    } catch {
      setTold({ words: text(CARD.tooFull), wrong: true });
    }
  };

  return (
    <div className="stored card-box">
      <header>
        <strong>{text(CARD.withProject)}</strong>
      </header>
      <p className="quiet">{stored ? text(same(stored, now!) ? CARD.kept : CARD.changed).replace('{}', String(stored.length)) : text(CARD.notKept)}</p>
      <div className="actions">
        {(!stored || !same(stored, now!)) && <Button icon="save" label={text(stored ? CARD.again : CARD.keep)} disabled={!count && !stored} onClick={keepNow} />}
        {stored && <Button icon="trash" label={text(CARD.forget)} onClick={() => (keep(undefined), setTold(null))} />}
      </div>
      <header>
        <strong>{text(CARD.image)}</strong>
      </header>
      <p className="quiet">{text(CARD.imageText)}</p>
      <div className="actions">
        <Button icon="open" label={text(CARD.open)} title={text(CARD.openHint)} onClick={() => input.current?.click()} />
        <Button icon="save" label={text(CARD.save)} onClick={save} />
        <div className="switch" role="group" aria-label={text(CARD.format)}>
          {(['FAT16', 'FAT32'] as const).map((k) => (
            <button key={k} type="button" aria-pressed={kind === k} title={text(k === 'FAT16' ? CARD.fat16 : CARD.fat32)} onClick={() => setKind(k)}>
              {k}
            </button>
          ))}
        </div>
        <input ref={input} type="file" accept=".img,.bin,.raw,.ima" hidden onChange={(e) => (void open(e.target.files?.[0]), (e.target.value = ''))} />
      </div>
      {told && (
        <p className={`note ${told.wrong ? 'caution' : ''}`} role={told.wrong ? 'alert' : 'status'}>
          <Icon name={told.wrong ? 'warn' : 'good'} />
          <span>{told.words}</span>
          {told.back && told.back.length > 0 && <Button label={text(CARD.back)} onClick={() => (fill(told.back!), setTold(null))} />}
        </p>
      )}
    </div>
  );
}

/** A memory card, and not the flash of a board. */
export const isCard = (files: unknown): files is Disk => files instanceof Disk;
