import type { Text } from '@coff/catalog';
import { choiceOf, sentence, type Blank, type Field, type Kind, type Tile, type Tree } from '@coff/tiles';
import { memo, type ReactNode } from 'react';
import type { Finding } from '../code/cm-findings.ts';
import { Icon } from '../parts/Icon.tsx';
import { drawerOf } from './drawers.ts';
import { Sign } from './Sign.tsx';
import { TILES } from './texts-tiles.ts';
import { plainBlank } from './walk.ts';

/** Draws blocks. What a program says is put into the page as text and never as anything else. */

/** What all blocks of a window have in common. As long as it is the same, a block whose letters are the same is not drawn again. */
export interface Look {
  lang: 'tr' | 'en';
  /** What hangs on a pin, by the word for it in the program. */
  pins: ReadonlyMap<string, string>;
  /** Does what the button of a mistake says. Without it the blocks are only looked at. */
  fix?: (finding: Finding, which: number) => void;
}
/** The mistakes by the block that they belong to. */
export interface Told {
  own: ReadonlyMap<string, readonly Finding[]>;
  /** The same for every block around it, as a word to compare. */
  key: ReadonlyMap<string, string>;
}
export const NOTHING_TOLD: Told = { own: new Map(), key: new Map() };

const SAME = new WeakMap<Tile, string>();
/** Everything that can be seen of a block as one word. Two blocks with the same word look the same. */
export function wordOf(tile: Tile): string {
  let word = SAME.get(tile);
  if (word !== undefined) return word;
  const of = (f: Field): string => (f.tile ? wordOf(f.tile) : f.list ? `[${f.list.map(of).join('\u0002')}]` : f.text);
  const fields = Object.entries(tile.fields).map(([name, f]) => `${name}=${of(f)}`);
  const inner = (tiles: readonly Tile[]): string => tiles.map(wordOf).join('\u0003');
  word = [tile.kind, ...fields, ...(tile.notes ?? []).map((n) => `${n.where}:${n.text}`), tile.mouth ? `{${inner(tile.mouth.tiles)}}` : '', tile.arms ? `/${inner(tile.arms)}` : ''].join('\u0001');
  SAME.set(tile, word);
  return word;
}

interface Props {
  tree: Tree;
  tile: Tile;
  look: Look;
  told: Told;
  /** Only so many lines of each mouth. */
  few?: number | undefined;
}
const isSame = (a: Props, b: Props): boolean => (a.few === b.few || (!a.tile.mouth && !b.tile.mouth)) && a.look === b.look && a.tree.kinds === b.tree.kinds && a.told.key.get(a.tile.id) === b.told.key.get(b.tile.id) && wordOf(a.tile) === wordOf(b.tile);

/** Lines of blocks, one below the other. A block that only moved keeps its place in the page. */
export function Lines({ tree, tiles, look, told, few, top }: Omit<Props, 'tile'> & { tiles: readonly Tile[]; top?: boolean }) {
  const seen = new Map<string, number>();
  return tiles.slice(0, few).map((tile, i) => {
    const word = wordOf(tile);
    const short = `${word.length}${word.slice(0, 160)}`;
    const n = seen.get(short) ?? 0;
    seen.set(short, n + 1);
    return (
      <div key={`${short}${n}`} className={tile.shape === 'event' ? 'tl-at is-far' : 'tl-at'} data-at={top ? tile.id : `.${i}`} role="treeitem">
        <TileLine tree={tree} tile={tile} look={look} told={told} few={few} />
      </div>
    );
  });
}

const TileLine = memo(function TileLine({ tree, tile, look, told, few }: Props) {
  const kind = tree.kinds.get(tile.kind);
  const drawer = kind ? drawerOf(kind) : 'more';
  const raw = tile.kind === 'raw' || tile.kind === 'raw-mouth';
  const plainly = raw ? 'is-raw' : tile.kind === 'note' ? 'is-note' : '';
  const above = tile.notes?.find((n) => n.where === 'above');
  const behind = tile.notes?.filter((n) => n.where !== 'above') ?? [];
  const found = told.own.get(tile.id);
  const { mouth, arms } = tile;
  const lines = mouth && countLines(tile);
  return (
    <div className={`tl is-${tile.shape} ${plainly}`} data-drawer={drawer}>
      {above && <p className="tl-above">{above.text}</p>}
      <div className="tl-head">
        <Sign of={drawer} />
        <span className="tl-words">
          <Sentence tree={tree} tile={tile} kind={kind} look={look} />
        </span>
        {behind.map((n) => (
          <span key={n.from} className="tl-behind">
            {n.text}
          </span>
        ))}
        {mouth && look.fix && (
          <button type="button" className="tl-fold" tabIndex={-1} aria-hidden="true">
            <Icon name="down" size={14} />
            <span>{TILES.lines[look.lang].replace('{}', String(lines))}</span>
          </button>
        )}
      </div>
      {found && <Says found={found} look={look} />}
      {mouth && (
        <div className="tl-mouth" role="group">
          {mouth.tiles.length ? <Lines tree={tree} tiles={mouth.tiles} look={look} told={told} few={few} /> : <div className="tl-hollow" data-at=">" role="treeitem">{TILES.hollow[look.lang]}</div>}
        </div>
      )}
      {arms?.map((arm, i) => (
        <div key={i} className="tl-at tl-arm" data-at={`/${i}`} role="treeitem">
          <TileLine tree={tree} tile={arm} look={look} told={told} few={few} />
        </div>
      ))}
      {mouth && tile.shape !== 'arm' && <div className="tl-foot" />}
    </div>
  );
}, isSame);

/** The blocks in it, for the one line that is left when it is folded. */
function countLines(tile: Tile): number {
  const inner = [...(tile.mouth?.tiles ?? []), ...(tile.arms ?? [])];
  return inner.reduce((n, t) => n + 1 + countLines(t), 0);
}

function Says({ found, look }: { found: readonly Finding[]; look: Look }) {
  return (
    <div className="tl-says">
      {found.map((f) => (
        <div key={`${f.from}${f.text.en}`} className={`cm-says-line ${f.level}`}>
          <Icon name={f.level === 'wrong' ? 'danger' : 'warn'} size={15} />
          <span>{f.text[look.lang]}</span>
          {look.fix && f.fixes.length > 0 && (
            <span className="cm-says-fixes">
              {f.fixes.map((x, i) => (
                <button key={x.label.en} type="button" className="cm-fix" onClick={() => look.fix!(f, i)}>
                  {x.label[look.lang]}
                </button>
              ))}
            </span>
          )}
        </div>
      ))}
    </div>
  );
}

function Sentence({ tree, tile, kind, look }: { tree: Tree; tile: Tile; kind: Kind | undefined; look: Look }) {
  if (!kind) return <code>{tree.text.slice(tile.from, tile.to)}</code>;
  // A constant that holds a pin says behind its number what hangs there, as the text does.
  const made = Object.entries(kind.blanks ?? {}).find(([, b]) => b.is === 'new')?.[0];
  const held = made === undefined ? undefined : look.pins.get(tile.fields[made]?.text ?? '');
  return sentence(kind, look.lang).map((piece, i): ReactNode => {
    if ('words' in piece) return piece.words;
    const field = tile.fields[piece.blank];
    const blank = kind.blanks?.[piece.blank];
    if (!field || !blank) return null;
    if (field.tile) return <Value key={i} tree={tree} tile={field.tile} at={`:${piece.blank}`} blank={blank} look={look} held={held} />;
    if (field.list)
      return (
        <span key={i} className="tl-list">
          {field.list.map((f, n) => (f.tile ? <Value key={n} tree={tree} tile={f.tile} at={`:${piece.blank}.${n}`} blank={blank} look={look} /> : <Chip key={n} name={`${piece.blank}.${n}`} is="code" words={f.text} />))}
          <span className="tl-chip is-add" data-at={`~${piece.blank}.${field.list.length}`} title={TILES.another[look.lang]} role="treeitem">
            +
          </span>
        </span>
      );
    return <Chip key={i} name={piece.blank} is={blank.is === 'typed' ? blank.as : blank.is} words={choiceOf(blank, field.text, tree.speech)[look.lang]} {...((blank.is === 'name' || blank.is === 'new') && { live: field.text })} />;
  });
}

function Chip({ name, is, words, live }: { name: string; is: string; words: string; live?: string }) {
  const lights = is === 'text' && lightsIn(words);
  return (
    <span className={`tl-chip is-${is}`} data-at={`~${name}`} role="treeitem">
      {lights ? <Lights rows={lights} /> : words || '\u00a0'}
      {live !== undefined && <i className="tl-live" data-name={live} />}
    </span>
  );
}

const Value = memo(function Value({ tree, tile, at, blank, look, held }: { tree: Tree; tile: Tile; at: string; blank: Blank | undefined; look: Look; held?: string | undefined }) {
  const kind = tree.kinds.get(tile.kind);
  const plain = plainBlank(tree, tile);
  // A variable may hold anything: then it has the shape of its blank.
  const gives = kind?.gives && kind.gives !== 'any' ? kind.gives : blank?.is === 'value' ? blank.of : 'any';
  const letters = tree.text.slice(tile.from, tile.to);
  const hangs = blank?.is === 'value' && blank.pin ? look.pins.get(letters) : held !== undefined && look.pins.get(letters) === held ? held : undefined;
  const field = plain === undefined ? undefined : tile.fields[plain];
  const color = colorOf(letters);
  return (
    <span className={`tl is-value gives-${gives} ${plain === undefined ? 'with-blanks' : 'is-plain'} ${tile.kind === 'raw-value' ? 'is-raw' : ''}`} data-at={at} data-drawer={kind ? drawerOf(kind) : 'more'} role="treeitem">
      {plain === undefined || !field ? (
        <Sentence tree={tree} tile={tile} kind={kind} look={look} />
      ) : (
        sentence(kind!, look.lang).map((p) => ('words' in p ? p.words : choiceOf(kind!.blanks![p.blank]!, field.text, tree.speech)[look.lang] || '\u00a0')).join('')
      )}
      {kind?.blanks?.[plain ?? '']?.is === 'name' && <i className="tl-live" data-name={field!.text} />}
      {color && <i className="tl-color" style={{ background: color }} />}
      {plain === 'text' && lightsIn(field!.text) && <Lights rows={lightsIn(field!.text)!} />}
      {hangs && <i className="tl-pin">{hangs}</i>}
    </span>
  );
}, (a, b) => a.at === b.at && a.look === b.look && a.held === b.held && a.blank === b.blank && a.tree.kinds === b.tree.kinds && wordOf(a.tile) === wordOf(b.tile) && a.tree.text.slice(a.tile.from, a.tile.to) === b.tree.text.slice(b.tile.from, b.tile.to));

/** A colour as programs write it: 0xFF8800 or "#ff8800". Undefined: it is none. */
export function colorOf(code: string): string | undefined {
  const m = /^(?:0x|["']#)([0-9a-f]{6})["']?$/i.exec(code.trim());
  return m ? `#${m[1]}` : undefined;
}
/** A picture for the 25 lights of a micro:bit: `09090:99999:...`. */
export function lightsIn(words: string): number[][] | undefined {
  if (!/^(?:[0-9]{5}[:\n]){4}[0-9]{5}[:\n]?$/.test(words)) return undefined;
  return words.split(/[:\n]/).slice(0, 5).map((row) => [...row].map(Number));
}
export const Lights = ({ rows }: { rows: readonly (readonly number[])[] }) => (
  <svg className="tl-lights" width="26" height="26" viewBox="0 0 10 10" aria-hidden="true">
    {rows.flatMap((row, y) => row.map((n, x) => <circle key={`${x}${y}`} cx={x * 2 + 1} cy={y * 2 + 1} r=".8" opacity={n ? 0.35 + n * 0.072 : 0.13} className={n ? 'on' : ''} />))}
  </svg>
);

/** A single block by itself: on the shelf, or in the hand. */
export function Alone({ tree, tile, look }: { tree: Tree; tile: Tile; look: Look }) {
  return tile.shape === 'value' ? <Value tree={tree} tile={tile} at="" blank={undefined} look={look} /> : <TileLine tree={tree} tile={tile} look={look} told={NOTHING_TOLD} />;
}

export type Say = (t: Text) => string;
